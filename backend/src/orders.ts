import { Prisma, type Channel, type Role, type User } from "@prisma/client";
import { z } from "zod";
import { db } from "./db";
import { HttpError } from "./errors";
import { priceLine } from "./pricing";

// Unknown fields (for example a price sent by a tablet) are dropped, never used.
export const orderBody = z.object({
    channel: z.enum(["COUNTER", "CAPTAIN", "TABLE_QR", "ORDER_DESK"]),
    clientOrderId: z.uuid(),
    tableId: z.uuid().optional(),
    localSeq: z.int().min(1).max(1_000_000).optional(),
    takenAt: z.iso.datetime({ offset: true }).optional(),
    queuedOffline: z.boolean().default(false),
    items: z
        .array(
            z.object({
                portionId: z.uuid(),
                qty: z.int().min(1).max(100),
                note: z.string().trim().max(200).optional(),
            }),
        )
        .min(1)
        .max(50),
});
export type OrderBody = z.infer<typeof orderBody>;

const STAFF_ROLES: Record<Channel, Role[]> = {
    CAPTAIN: ["CAPTAIN"],
    COUNTER: ["CASHIER", "SHIFT_MANAGER"],
    ORDER_DESK: ["CASHIER", "SHIFT_MANAGER"],
    TABLE_QR: [], // guests only
};

export type Actor = { kind: "staff"; user: User } | { kind: "guest"; tableId: string };

const withItems = {
    items: { orderBy: { lineNo: "asc" } },
} satisfies Prisma.OrderInclude;

// The business day starts at 06:00 India time (UTC+05:30), which is 00:30 UTC.
export function businessDate(at: Date): string {
    return new Date(at.getTime() - 30 * 60_000).toISOString().slice(0, 10);
}

async function nextNumber(tx: Prisma.TransactionClient, key: string): Promise<number> {
    const rows = await tx.$queryRaw<{ value: number }[]>`
        INSERT INTO "DailyCounter" ("key", "value") VALUES (${key}, 1)
        ON CONFLICT ("key") DO UPDATE SET "value" = "DailyCounter"."value" + 1
        RETURNING "value"`;
    return rows[0].value;
}

async function resolveOutlet(actor: Actor, body: OrderBody) {
    if (actor.kind === "guest") {
        if (body.channel !== "TABLE_QR") throw new HttpError(403, "Guests can only order from a table QR");
        const table = await db.diningTable.findUnique({ where: { id: actor.tableId } });
        if (!table?.active) throw new HttpError(404, "Table not found");
        const outlet = await db.outlet.findUniqueOrThrow({ where: { id: table.outletId } });
        return { outlet, table };
    }

    const { user } = actor;
    if (!STAFF_ROLES[body.channel].includes(user.role)) {
        throw new HttpError(403, `${user.role} cannot create ${body.channel} orders`);
    }
    const outlet = user.outletId
        ? await db.outlet.findFirst({ where: { id: user.outletId, companyId: user.companyId } })
        : null;
    if (!outlet) throw new HttpError(403, "Your account is not tied to a dhaba");

    if (!body.tableId) {
        if (body.channel === "CAPTAIN") throw new HttpError(400, "tableId is required");
        return { outlet, table: null };
    }
    const table = await db.diningTable.findFirst({
        where: { id: body.tableId, outletId: outlet.id, active: true },
    });
    if (!table) throw new HttpError(404, "Table not found");
    return { outlet, table };
}

export async function createOrder(actor: Actor, body: OrderBody) {
    const { outlet, table } = await resolveOutlet(actor, body);
    const key = { outletId_clientOrderId: { outletId: outlet.id, clientOrderId: body.clientOrderId } };

    const findRepeat = async () => {
        const order = await db.order.findUnique({ where: key, include: withItems });
        // A guest must never be shown someone else's order by reusing its ID.
        if (order && actor.kind === "guest" && (order.channel !== "TABLE_QR" || order.tableId !== actor.tableId)) {
            throw new HttpError(409, "clientOrderId already used");
        }
        return order;
    };

    const repeat = await findRepeat();
    if (repeat) return { order: repeat, created: false };

    try {
        const order = await db.$transaction(async (tx) => {
            const areaType = table?.areaType ?? "OPEN"; // no table means counter rates
            const portions = await tx.menuPortion.findMany({
                where: {
                    id: { in: body.items.map((i) => i.portionId) },
                    menuItem: { companyId: outlet.companyId },
                },
                include: {
                    menuItem: true,
                    rates: { where: { areaType } },
                    overrides: { where: { areaType, outletId: outlet.id } },
                },
            });
            const byId = new Map(portions.map((p) => [p.id, p]));
            const itemIds = portions.map((p) => p.menuItemId);
            const closed = new Set(
                (
                    await tx.menuAvailability.findMany({
                        where: { outletId: outlet.id, menuItemId: { in: itemIds }, available: false },
                    })
                ).map((a) => a.menuItemId),
            );
            const rules = await tx.pricingRule.findMany({
                where: { companyId: outlet.companyId, outletId: outlet.id, areaType, active: true },
            });

            // Assumption A-06: an order queued offline is accepted even if an item has since closed.
            const offline = body.channel === "CAPTAIN" && body.queuedOffline;

            const lines = body.items.map((item, index) => {
                const portion = byId.get(item.portionId);
                if (!portion) throw new HttpError(422, "Unknown menu item");
                const menuItem = portion.menuItem;
                const name = menuItem.nameEn ?? menuItem.nameHi ?? menuItem.code;
                const unavailable = !menuItem.active || closed.has(menuItem.id);
                if (unavailable && !offline) throw new HttpError(422, `${name} is not available`);
                const baseRatePaise = portion.overrides[0]?.ratePaise ?? portion.rates[0]?.ratePaise;
                if (baseRatePaise === undefined) throw new HttpError(422, `${name} has no rate`);

                return {
                    stationCode: menuItem.stationCode,
                    data: {
                        lineNo: index + 1,
                        menuItemId: menuItem.id,
                        portionId: portion.id,
                        nameSnapshot: name,
                        portionSnapshot: portion.name,
                        qty: item.qty,
                        note: item.note,
                        checkAvailability: unavailable,
                        ...priceLine({
                            baseRatePaise,
                            isMrp: menuItem.isMrp,
                            mrpPaise: menuItem.mrpPaise,
                            surchargesPaise: rules
                                .filter((r) => r.categoryId === menuItem.categoryId)
                                .map((r) => r.amountPaise),
                            qty: item.qty,
                        }),
                    },
                };
            });

            const day = businessDate(new Date());
            const number = await nextNumber(tx, `order:${outlet.id}:${day}`);
            const created = await tx.order.create({
                data: {
                    companyId: outlet.companyId,
                    outletId: outlet.id,
                    tableId: table?.id,
                    channel: body.channel,
                    takenById: actor.kind === "staff" ? actor.user.id : null,
                    orderNumber: `${outlet.code}-${day.replaceAll("-", "")}-${String(number).padStart(4, "0")}`,
                    clientOrderId: body.clientOrderId,
                    localSeq: body.localSeq,
                    takenAt: body.takenAt ? new Date(body.takenAt) : new Date(),
                    totalPaise: lines.reduce((sum, l) => sum + l.data.lineTotalPaise, 0),
                    items: { create: lines.map((l) => l.data) },
                },
                include: withItems,
            });

            // One ticket per item per station. Items without a station (counter goods) get none.
            const stations = await tx.station.findMany({ where: { outletId: outlet.id }, orderBy: { code: "asc" } });
            for (const station of stations) {
                for (const [index, line] of lines.entries()) {
                    if (line.stationCode !== station.code) continue;
                    await tx.kitchenTicket.create({
                        data: {
                            orderItemId: created.items[index].id,
                            outletId: outlet.id,
                            stationId: station.id,
                            sequenceNo: await nextNumber(tx, `ticket:${station.id}:${day}`),
                        },
                    });
                }
            }
            const missing = lines.find((l) => l.stationCode && !stations.some((s) => s.code === l.stationCode));
            if (missing) throw new HttpError(422, `No ${missing.stationCode} station at this dhaba`);

            return created;
        });
        return { order, created: true };
    } catch (error) {
        // Two copies of the same order arrived together: the database let only one in.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            const order = await findRepeat();
            if (order) return { order, created: false };
        }
        throw error;
    }
}

export async function getOrder(user: User, id: string) {
    if (!z.uuid().safeParse(id).success) throw new HttpError(404, "Order not found");
    const order = await db.order.findFirst({
        where: { id, companyId: user.companyId, ...(user.outletId ? { outletId: user.outletId } : {}) },
        include: withItems,
    });
    if (!order) throw new HttpError(404, "Order not found");
    return order;
}
