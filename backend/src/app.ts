import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { pinoHttp } from "pino-http";
import { randomUUID } from "node:crypto";
import { env } from "./lib/env";
import { logger } from "./lib/logger";
import { errorHandler, AppError } from "./lib/errors";
import { csrfGuard, loadSession } from "./lib/session";
import { health } from "./routes/health";
import { auth } from "./routes/auth";
import { me } from "./routes/me";
import { dev } from "./routes/dev";
import { catalog } from "./routes/catalog";
import { owner } from "./routes/owner";
import { admin } from "./routes/admin";
import { adminManage } from "./routes/admin-manage";
import { favorites } from "./routes/favorites";
import { calendar } from "./routes/calendar";
import { packages } from "./routes/packages";
import { planning } from "./routes/planning";
import { bookings } from "./routes/bookings";
import { custody } from "./routes/custody";
import { operations } from "./routes/operations";
import { webhooks } from "./routes/webhooks";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");
  app.use(
    pinoHttp({
      logger,
      autoLogging: env.NODE_ENV !== "test",
      // 5xx are errors, 4xx warnings; a normal request is one short line.
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info"),
      customSuccessMessage: (req, res, ms) => `${req.method} ${(req as express.Request).originalUrl ?? req.url} ${res.statusCode} ${Math.round(ms)}ms`,
      customErrorMessage: (req, res, err) => `${req.method} ${(req as express.Request).originalUrl ?? req.url} ${res.statusCode} ${err.message}`,
      // In development, keep headers out of the log so the terminal stays readable.
      ...(env.isProd ? {} : {
        quietReqLogger: true,
        quietResLogger: true,
        serializers: { req: (r: { id: unknown }) => ({ id: r.id }), res: (r: { statusCode: number }) => ({ statusCode: r.statusCode }) },
      }),
      genReqId: (req, res) => {
        const incoming = req.headers["x-request-id"];
        const id = typeof incoming === "string" && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
        res.setHeader("x-request-id", id);
        return id;
      },
    }),
  );
  app.use(helmet());
  // The dashboard reads the statement file name from Content-Disposition.
  app.use(cors({ origin: env.allowedOrigins, credentials: true, exposedHeaders: ["Content-Disposition"] }));
  // Provider webhooks need the raw body and carry no browser Origin: mount before JSON parsing and CSRF.
  app.use("/api/v1", webhooks);
  app.use(express.json({ limit: "15mb" }));
  app.use(cookieParser());
  app.use(csrfGuard);
  app.use(loadSession);

  const v1 = express.Router();
  // planning before catalog: /listings/:slug/availability must not be shadowed.
  v1.use(health, auth, me, favorites, planning, catalog, owner, calendar, packages, bookings, custody, operations, admin, adminManage);
  if (!env.isProd) v1.use(dev);
  app.use("/api/v1", v1);

  app.use((_req, _res, next) => next(new AppError("NOT_FOUND", "Route not found")));
  app.use(errorHandler);
  return app;
}
