import type { Role, User } from "@prisma/client";
import { z } from "zod";
import { db } from "./db";
import { HttpError } from "./errors";
import { getOrder } from "./orders";

export const statusBody = z.object({
    status: z.enum(["PREPARING", "READY", "SERVED", "CANCELLED"]),
    reason: z.string().trim().min(3).max(200).optional(),
});

// Which status may follow which. SERVED and CANCELLED are final.
const NEXT: Record<string, string[]> = {
    PLACED: ["PREPARING", "CANCELLED"],
    PREPARING: ["READY", "CANCELLED"],
    READY: ["SERVED", "CANCELLED"],
    SERVED: [],
    CANCELLED: [],
};

function allowedRoles(from: string, to: string): Role[] {
    if (to === "PREPARING" || to === "READY") return ["KITCHEN", "SHIFT_MANAGER"];
    if (to === "SERVED") return ["CAPTAIN", "CASHIER", "SHIFT_MANAGER"];
    // Cancelling: once kitchen work has started, only a Shift Manager.
    return from === "PLACED" ? ["CAPTAIN", "CASHIER", "SHIFT_MANAGER"] : ["SHIFT_MANAGER"];
}

export async function changeStatus(user: User, orderId: string, body: z.infer<typeof statusBody>) {
    const order = await getOrder(user, orderId); // also checks company and dhaba
    const from = order.status;
    const to = body.status;
    const itemIds = order.items.map((i) => i.id);

    // Counter goods have no kitchen step, so they can be handed over directly.
    const noKitchen =
        from === "PLACED" && to === "SERVED" && (await db.kitchenTicket.count({ where: { orderItemId: { in: itemIds } } })) === 0;
    if (!NEXT[from]?.includes(to) && !noKitchen) throw new HttpError(409, `Cannot move an order from ${from} to ${to}`);
    if (!allowedRoles(from, to).includes(user.role)) throw new HttpError(403, `${user.role} cannot set ${to}`);
    if (to === "CANCELLED" && !body.reason) throw new HttpError(400, "A reason is required to cancel");

    await db.$transaction(async (tx) => {
        // Matching on the old status stops two people changing the same order at once.
        const { count } = await tx.order.updateMany({
            where: { id: order.id, status: from },
            data: {
                status: to,
                statusChangedById: user.id,
                statusChangedAt: new Date(),
                cancelReason: to === "CANCELLED" ? body.reason : undefined,
            },
        });
        if (count === 0) throw new HttpError(409, "The order was just changed. Reload and try again");
        if (to === "READY" || to === "CANCELLED") {
            await tx.kitchenTicket.updateMany({ where: { orderItemId: { in: itemIds } }, data: { status: to } });
        }
    });
    return getOrder(user, orderId);
}
