import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { HTTP_STATUS, type ApiErrorCode } from "@rentsathi/shared";
import { reportError } from "./monitoring";

export class AppError extends Error {
  constructor(
    public code: ApiErrorCode,
    message: string,
    public fieldErrors?: Record<string, string[]>,
    /** Extra machine-readable details, e.g. alternative dates on a 409. */
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = String(req.id ?? "");
  if (err instanceof ZodError) {
    const fe = err.flatten().fieldErrors as Record<string, string[]>;
    res.status(422).json({ code: "VALIDATION_FAILED", message: "Invalid input", fieldErrors: fe, requestId });
    return;
  }
  // body-parser errors: oversized uploads and malformed JSON are the client's fault.
  if (err?.type === "entity.too.large") {
    res.status(422).json({ code: "VALIDATION_FAILED", message: "File or request is too large", fieldErrors: { file: ["Too large"] }, requestId });
    return;
  }
  if (err?.type === "entity.parse.failed") {
    res.status(422).json({ code: "VALIDATION_FAILED", message: "Malformed JSON body", requestId });
    return;
  }
  if (err instanceof AppError) {
    res.status(HTTP_STATUS[err.code]).json({ ...err.extra, code: err.code, message: err.message, fieldErrors: err.fieldErrors, requestId });
    return;
  }
  // Two requests racing for the same unique row, or a write conflict the database resolved: a state conflict, not a crash.
  const pgCode = (err as { code?: string; meta?: { code?: string } })?.code;
  if (pgCode === "P2002" || pgCode === "P2034") {
    res.status(409).json({ code: "CONFLICT", message: "This changed at the same moment. Reload and try again.", requestId });
    return;
  }
  reportError(err, { where: "api", requestId, route: `${req.method} ${req.route?.path ?? req.path}` });
  res.status(500).json({ code: "INTERNAL", message: "Something went wrong", requestId });
};
