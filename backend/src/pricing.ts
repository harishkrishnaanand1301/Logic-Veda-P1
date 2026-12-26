export interface PriceInput {
    baseRatePaise: number;
    isMrp: boolean;
    mrpPaise: number | null;
    surchargesPaise: number[];
    qty: number;
}

// All money is integer paise. Menu rates already include GST, so none is added here.
export function priceLine(input: PriceInput) {
    let ratePaise = input.baseRatePaise;
    let surchargePaise = input.surchargesPaise.reduce((sum, s) => sum + s, 0);
    if (input.isMrp) {
        if (input.mrpPaise === null) throw new Error("MRP item has no MRP set");
        ratePaise = input.mrpPaise; // the rate is the MRP, with no AC extra
        surchargePaise = 0;
    }
    return { ratePaise, surchargePaise, lineTotalPaise: (ratePaise + surchargePaise) * input.qty };
}
