import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { seed } from "../prisma/seed";
import { app } from "../src/app";
import { tableToken } from "../src/auth";
import { db } from "../src/db";
import { businessDate } from "../src/orders";

let base: string;
let server: ReturnType<typeof app.listen>;
let data: Awaited<ReturnType<typeof seed>>;
const tokens: Record<string, string> = {};

async function call(path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json", ...headers },
        body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json()) as any };
}
const as = (who: string) => ({ authorization: `Bearer ${tokens[who]}` });
const order = (channel: string, tableId: string | undefined, portionId: string, qty = 1, extra = {}) => ({
    channel, tableId, clientOrderId: randomUUID(), items: [{ portionId, qty }], ...extra,
});

before(async () => {
    // Wipes the database, so only ever point this at a throwaway test database.
    assert.match(process.env.DATABASE_URL ?? "", /test/, "DATABASE_URL must name a test database");
    await db.$executeRawUnsafe(`TRUNCATE "KitchenTicket","OrderItem","Order","MenuAvailability","PricingRule",
        "OutletRateOverride","PortionRate","MenuPortion","MenuItem","MenuCategory","Station","User",
        "DiningTable","Outlet","Company","DailyCounter" CASCADE`);
    data = await seed();
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    for (const loginId of ["captain1", "cashier1", "manager1", "kitchen1"]) {
        tokens[loginId] = (await call("/api/v1/auth/login", { loginId, credential: "1234" })).body.token;
    }
});
after(async () => {
    server.close();
    await db.$disconnect();
});

test("captain order: server prices it, adds the Murthal AC extra, ignores client prices", async () => {
    const body = { ...order("CAPTAIN", data.ac.id, data.dal.portionId, 2), totalPaise: 1 };
    const res = await call("/api/v1/orders", body, as("captain1"));
    assert.equal(res.status, 201);
    assert.equal(res.body.totalPaise, 48000);
    assert.equal(res.body.items[0].surchargePaise, 1000);
    assert.equal(await db.kitchenTicket.count({ where: { orderItem: { orderId: res.body.id } } }), 1);
    assert.equal((await call(`/api/v1/orders/${res.body.id}`, undefined, as("captain1"))).body.totalPaise, 48000);
});

test("open area has no extra", async () => {
    const res = await call("/api/v1/orders", order("CAPTAIN", data.open.id, data.dal.portionId), as("captain1"));
    assert.equal(res.body.totalPaise, 22000);
});

test("counter order for an MRP item: charged MRP, no kitchen ticket", async () => {
    const res = await call("/api/v1/orders", order("COUNTER", undefined, data.water.portionId, 3), as("cashier1"));
    assert.equal(res.status, 201);
    assert.equal(res.body.totalPaise, 6000);
    assert.equal(await db.kitchenTicket.count({ where: { orderItem: { orderId: res.body.id } } }), 0);
});

test("order desk order", async () => {
    const res = await call("/api/v1/orders", order("ORDER_DESK", undefined, data.chai.portionId, 4), as("manager1"));
    assert.equal(res.status, 201);
    assert.equal(res.body.totalPaise, 12000);
});

test("table QR: off by default, works when enabled, rejects a forged token", async () => {
    const body = order("TABLE_QR", undefined, data.chai.portionId);
    const headers = { "x-table-token": tableToken(data.ac.id) };
    assert.equal((await call("/api/v1/orders", body, headers)).status, 403);
    process.env.ENABLE_QR_ORDERS = "true";
    const res = await call("/api/v1/orders", body, headers);
    assert.equal(res.status, 201);
    assert.equal(res.body.tableId, data.ac.id);
    const forged = { "x-table-token": `${data.open.id}.${tableToken(data.ac.id).split(".")[1]}` };
    assert.equal((await call("/api/v1/orders", body, forged)).status, 401);
    const other = { "x-table-token": tableToken(data.open.id) };
    assert.equal((await call("/api/v1/orders", body, other)).status, 409);
});

test("the same order sent 10 times at once gives 1 order and 1 ticket", async () => {
    const body = order("CAPTAIN", data.open.id, data.dal.portionId);
    const results = await Promise.all(Array.from({ length: 10 }, () => call("/api/v1/orders", body, as("captain1"))));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.filter((r) => r.status === 200).length, 9);
    assert.equal(new Set(results.map((r) => r.body.id)).size, 1);
    assert.equal(await db.kitchenTicket.count({ where: { orderItem: { order: { clientOrderId: body.clientOrderId } } } }), 1);
});

test("many different orders at once get unique numbers", async () => {
    const results = await Promise.all(
        Array.from({ length: 20 }, () => call("/api/v1/orders", order("CAPTAIN", data.open.id, data.chai.portionId), as("captain1"))),
    );
    assert.ok(results.every((r) => r.status === 201));
    assert.equal(new Set(results.map((r) => r.body.orderNumber)).size, 20);
});

test("refuses wrong role, no login, bad quantity, and closed items", async () => {
    const good = () => order("CAPTAIN", data.open.id, data.chai.portionId);
    assert.equal((await call("/api/v1/orders", good(), as("cashier1"))).status, 403);
    assert.equal((await call("/api/v1/orders", good())).status, 401);
    assert.equal((await call("/api/v1/orders", order("CAPTAIN", data.open.id, data.chai.portionId, 0), as("captain1"))).status, 400);
    await db.menuAvailability.create({ data: { outletId: data.outletId, menuItemId: data.chai.id, available: false } });
    assert.equal((await call("/api/v1/orders", good(), as("captain1"))).status, 422);
    const late = await call("/api/v1/orders", { ...good(), queuedOffline: true }, as("captain1"));
    assert.equal(late.status, 201);
    assert.equal(late.body.items[0].checkAvailability, true);
});

test("each source is saved with its name", async () => {
    const saved = await db.order.groupBy({ by: ["channel"] });
    assert.deepEqual(saved.map((o) => o.channel).sort(), ["CAPTAIN", "COUNTER", "ORDER_DESK", "TABLE_QR"]);
});

test("status moves in order; illegal moves are refused and change nothing", async () => {
    const created = await call("/api/v1/orders", order("CAPTAIN", data.open.id, data.dal.portionId), as("captain1"));
    const path = `/api/v1/orders/${created.body.id}/status`;
    const move = (status: string, who: string, reason?: string) => call(path, { status, reason }, as(who));
    const current = async () => (await db.order.findUniqueOrThrow({ where: { id: created.body.id } })).status;

    assert.equal((await move("SERVED", "captain1")).status, 409); // cannot skip the kitchen
    assert.equal((await move("READY", "kitchen1")).status, 409);
    assert.equal((await move("DONE", "manager1")).status, 400);
    assert.equal((await move("PREPARING", "captain1")).status, 403);
    assert.equal(await current(), "PLACED");

    assert.equal((await move("PREPARING", "kitchen1")).status, 200);
    assert.equal((await move("CANCELLED", "captain1", "wrong entry")).status, 403);
    assert.equal(await current(), "PREPARING");
    assert.equal((await move("READY", "kitchen1")).status, 200);
    assert.equal(await db.kitchenTicket.count({ where: { status: "READY", orderItem: { orderId: created.body.id } } }), 1);
    assert.equal((await move("SERVED", "captain1")).status, 200);
    assert.equal((await move("CANCELLED", "manager1", "delay")).status, 409); // served is final
    assert.equal(await current(), "SERVED");
});

test("cancelling needs a reason and also cancels the kitchen tickets", async () => {
    const created = await call("/api/v1/orders", order("CAPTAIN", data.open.id, data.dal.portionId), as("captain1"));
    const path = `/api/v1/orders/${created.body.id}/status`;
    assert.equal((await call(path, { status: "CANCELLED" }, as("captain1"))).status, 400);
    const res = await call(path, { status: "CANCELLED", reason: "guest changed mind" }, as("captain1"));
    assert.equal(res.status, 200);
    assert.equal(await db.kitchenTicket.count({ where: { status: "CANCELLED", orderItem: { orderId: created.body.id } } }), 1);
});

test("locks a PIN after 5 wrong tries", async () => {
    for (let i = 0; i < 5; i++) await call("/api/v1/auth/login", { loginId: "cashier1", credential: "0000" });
    assert.equal((await call("/api/v1/auth/login", { loginId: "cashier1", credential: "1234" })).status, 429);
});

test("business day changes at 06:00 India time", () => {
    assert.equal(businessDate(new Date("2026-12-24T05:59:00+05:30")), "2026-12-23");
    assert.equal(businessDate(new Date("2026-12-24T06:00:00+05:30")), "2026-12-24");
});
