import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import jwt from "jsonwebtoken";
import { db } from "./db";
import { HttpError } from "./errors";

function secret(): string {
    const value = process.env.JWT_SECRET;
    if (!value || value.length < 32) throw new Error("JWT_SECRET must be at least 32 characters");
    return value;
}

export function hashCredential(plain: string): string {
    const salt = randomBytes(16);
    return `${salt.toString("hex")}:${scryptSync(plain, salt, 32).toString("hex")}`;
}

function matches(plain: string, stored: string): boolean {
    const [salt, hash] = stored.split(":");
    return timingSafeEqual(scryptSync(plain, Buffer.from(salt, "hex"), 32), Buffer.from(hash, "hex"));
}

export async function login(loginId: string, credential: string) {
    const user = await db.user.findUnique({ where: { loginId } });
    if (!user || !user.active) throw new HttpError(401, "Wrong login or PIN");
    if (user.lockedUntil && user.lockedUntil > new Date()) {
        throw new HttpError(429, "Too many wrong tries. Try again later");
    }
    if (!matches(credential, user.credentialHash)) {
        // A 4-digit PIN is easy to guess, so lock after 5 wrong tries.
        const { failedAttempts } = await db.user.update({
            where: { id: user.id },
            data: { failedAttempts: { increment: 1 } },
        });
        if (failedAttempts >= 5) {
            await db.user.update({
                where: { id: user.id },
                data: { failedAttempts: 0, lockedUntil: new Date(Date.now() + 15 * 60_000) },
            });
        }
        throw new HttpError(401, "Wrong login or PIN");
    }
    await db.user.update({ where: { id: user.id }, data: { failedAttempts: 0, lockedUntil: null } });
    return {
        token: jwt.sign({ sub: user.id }, secret(), { expiresIn: "8h" }),
        companyId: user.companyId,
        outletId: user.outletId,
        role: user.role,
    };
}

// The user is re-read on every request, so switching an account off works at once.
export async function staffFromHeader(header: string | undefined) {
    if (!header?.startsWith("Bearer ")) throw new HttpError(401, "Sign in required");
    let userId: string;
    try {
        userId = String((jwt.verify(header.slice(7), secret(), { algorithms: ["HS256"] }) as jwt.JwtPayload).sub);
    } catch {
        throw new HttpError(401, "Sign in required");
    }
    const user = await db.user.findUnique({ where: { id: userId } });
    if (!user || !user.active) throw new HttpError(403, "Account is switched off");
    return user;
}

// Printed inside each table's QR code. Guests cannot change the table id without breaking it.
export function tableToken(tableId: string): string {
    const sig = createHmac("sha256", secret()).update(`table:${tableId}`).digest("base64url");
    return `${tableId}.${sig}`;
}

export function tableIdFromToken(token: string): string {
    const tableId = token.split(".")[0];
    const expected = Buffer.from(tableToken(tableId));
    const given = Buffer.from(token);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        throw new HttpError(401, "Invalid table QR code");
    }
    return tableId;
}
