import express, { type ErrorRequestHandler } from "express";
import { z } from "zod";
import { login, staffFromHeader, tableIdFromToken } from "./auth";
import { HttpError } from "./errors";
import { createOrder, getOrder, orderBody, type Actor } from "./orders";
import { changeStatus, statusBody } from "./status";

export const app = express();
app.use(express.json({ limit: "50kb" }));

app.get(["/health", "/api/v1/health"], (req, res) => {
    res.status(200).json({ status: "success", message: "TableTurn API is running" });
});

const loginBody = z.object({ loginId: z.string().min(1).max(50), credential: z.string().min(4).max(100) });

app.post("/api/v1/auth/login", async (req, res) => {
    const { loginId, credential } = loginBody.parse(req.body);
    res.json(await login(loginId, credential));
});

app.post("/api/v1/orders", async (req, res) => {
    const qr = req.header("x-table-token");
    let actor: Actor;
    if (qr) {
        // Guest ordering is outside Release 1.0 in the design document, so it is off by default.
        if (process.env.ENABLE_QR_ORDERS !== "true") throw new HttpError(403, "Table QR ordering is not enabled");
        actor = { kind: "guest", tableId: tableIdFromToken(qr) };
    } else {
        actor = { kind: "staff", user: await staffFromHeader(req.header("authorization")) };
    }
    const { order, created } = await createOrder(actor, orderBody.parse(req.body));
    res.status(created ? 201 : 200).json(order);
});

app.post("/api/v1/orders/:id/status", async (req, res) => {
    const user = await staffFromHeader(req.header("authorization"));
    res.json(await changeStatus(user, req.params.id, statusBody.parse(req.body)));
});

app.get("/api/v1/orders/:id", async (req, res) => {
    const user = await staffFromHeader(req.header("authorization"));
    res.json(await getOrder(user, req.params.id));
});

const onError: ErrorRequestHandler = (error, req, res, next) => {
    if (error instanceof z.ZodError) {
        res.status(400).json({ error: "Invalid request", details: error.issues });
    } else if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message });
    } else if (error.status >= 400 && error.status < 500) {
        res.status(error.status).json({ error: "Invalid request" });
    } else {
        console.error(error);
        res.status(500).json({ error: "Something went wrong" });
    }
};
app.use(onError);
