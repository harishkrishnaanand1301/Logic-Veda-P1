// Shows the three acceptance checks against a running server that has the sample data.
import { randomUUID } from "node:crypto";
import { tableToken } from "../src/auth";
import { db } from "../src/db";

const BASE = process.env.API_URL ?? "http://localhost:3000";

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(BASE + path, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
}

async function signIn(loginId: string) {
    const res = await post("/api/v1/auth/login", { loginId, credential: "1234" });
    if (res.status !== 200) throw new Error(`Sign in failed for ${loginId}: ${res.body.error}`);
    return { authorization: `Bearer ${res.body.token}` };
}

async function main() {
    const table = await db.diningTable.findFirstOrThrow({ where: { areaType: "AC" } });
    const portion = async (code: string) =>
        (await db.menuPortion.findFirstOrThrow({ where: { menuItem: { code } } })).id;
    const items = [
        { portionId: await portion("PR111"), qty: 2 },
        { portionId: await portion("PR138"), qty: 1 },
    ];
    const captain = await signIn("captain1");
    const sources = [
        ["COUNTER", await signIn("cashier1"), undefined],
        ["CAPTAIN", captain, table.id],
        ["TABLE_QR", { "x-table-token": tableToken(table.id) }, undefined],
        ["ORDER_DESK", await signIn("manager1"), table.id],
    ] as const;

    console.log("1. One two-item order from each source");
    let captainOrder = "";
    for (const [channel, headers, tableId] of sources) {
        const res = await post("/api/v1/orders", { channel, tableId, clientOrderId: randomUUID(), items }, headers);
        if (res.status !== 201) throw new Error(`${channel}: ${res.status} ${res.body.error}`);
        console.log(`   saved ${res.body.orderNumber}  source=${res.body.channel}  total=Rs ${res.body.totalPaise / 100}`);
        if (channel === "CAPTAIN") captainOrder = res.body.id;
    }

    console.log("2. Same items, sent with a fake price of Rs 1");
    const cheat = await post(
        "/api/v1/orders",
        { channel: "CAPTAIN", tableId: table.id, clientOrderId: randomUUID(), totalPaise: 100,
          items: items.map((i) => ({ ...i, ratePaise: 100 })) },
        captain,
    );
    console.log(`   server total is still Rs ${cheat.body.totalPaise / 100}`);

    console.log("3. Illegal status change: PLACED to SERVED");
    const bad = await post(`/api/v1/orders/${captainOrder}/status`, { status: "SERVED" }, captain);
    const after = await db.order.findUniqueOrThrow({ where: { id: captainOrder } });
    console.log(`   HTTP ${bad.status}: ${bad.body.error}`);
    console.log(`   status in database is still ${after.status}`);
}

main()
    .catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
