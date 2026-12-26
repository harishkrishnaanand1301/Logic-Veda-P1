// Sample data only. Rates are the examples quoted in the design document; load the real workbook later.
import { hashCredential, tableToken } from "../src/auth";
import { db } from "../src/db";

export async function seed() {
    const company = await db.company.create({ data: { name: "Pind Rasoi" } });
    const companyId = company.id;
    const outlet = await db.outlet.create({ data: { companyId, code: "MUR", name: "Murthal" } });
    const outletId = outlet.id;
    const open = await db.diningTable.create({ data: { outletId, areaType: "OPEN", tableNumber: 1 } });
    const ac = await db.diningTable.create({ data: { outletId, areaType: "AC", tableNumber: 41 } });
    await db.station.createMany({ data: ["TANDOOR", "MAIN", "HALWAI", "CHAI"].map((code) => ({ outletId, code })) });

    for (const [loginId, role] of [["captain1", "CAPTAIN"], ["cashier1", "CASHIER"], ["manager1", "SHIFT_MANAGER"], ["kitchen1", "KITCHEN"]] as const) {
        await db.user.create({
            data: { companyId, outletId, name: loginId, loginId, role, credentialHash: hashCredential("1234") },
        });
    }

    const category = async (nameEn: string) => (await db.menuCategory.create({ data: { companyId, nameEn } })).id;
    const curry = await category("Curry");
    const drinks = await category("Drinks");
    const mrp = await category("MRP Items");

    const item = async (code: string, nameEn: string, categoryId: string, stationCode: string | null,
        openPaise: number, acPaise: number, mrpPaise?: number) => {
        const menuItem = await db.menuItem.create({
            data: {
                companyId, code, nameEn, categoryId, stationCode, isMrp: mrpPaise !== undefined, mrpPaise,
                portions: {
                    create: {
                        name: "STANDARD",
                        rates: { create: [{ areaType: "OPEN", ratePaise: openPaise }, { areaType: "AC", ratePaise: acPaise }] },
                    },
                },
            },
            include: { portions: true },
        });
        return { id: menuItem.id, portionId: menuItem.portions[0].id };
    };

    const dal = await item("PR111", "Dal Makhani", curry, "MAIN", 22000, 23000);
    const chai = await item("PR138", "Chai", drinks, "CHAI", 3000, 3000);
    const water = await item("PR154", "Mineral Water 1L", mrp, null, 2000, 2000, 2000);

    await db.pricingRule.create({
        data: { companyId, outletId, areaType: "AC", categoryId: curry, amountPaise: 1000 },
    });
    return { companyId, outletId, open, ac, dal, chai, water };
}

if (require.main === module) {
    seed()
        .then((data) => {
            console.log("Sample logins: captain1, cashier1, manager1, kitchen1 (PIN 1234, development only)");
            console.log("Table ids:", { open: data.open.id, ac: data.ac.id });
            console.log("Portion ids:", { dal: data.dal.portionId, chai: data.chai.portionId, water: data.water.portionId });
            console.log("QR token for table 41:", tableToken(data.ac.id));
        })
        .finally(() => db.$disconnect());
}
