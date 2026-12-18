import sharp, { type Metadata } from "sharp";
import { createHash } from "node:crypto";
import { AppError } from "./errors";

const MB = 1024 * 1024;
export const PHOTO_MAX_BYTES = 8 * MB;
export const DOC_MAX_BYTES = 10 * MB;

const bad = (msg: string) => new AppError("VALIDATION_FAILED", msg, { file: [msg] });
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/**
 * Validates an image by its actual bytes (not the declared type), limits decoded size,
 * and re-encodes a display copy: auto-rotated, max 1600px, WebP, all metadata (EXIF/GPS) stripped.
 */
export async function processPhoto(input: Buffer) {
  if (!input.length) throw bad("Empty file");
  if (input.length > PHOTO_MAX_BYTES) throw bad("Photos must be 8 MB or smaller");
  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: 50_000_000 }).metadata();
  } catch {
    throw bad("This file is not a readable image");
  }
  if (!meta.format || !["jpeg", "png", "webp"].includes(meta.format)) throw bad("Use a JPEG, PNG or WebP photo");
  if ((meta.width ?? 0) < 200 || (meta.height ?? 0) < 150) throw bad("Photo is too small (min 200×150)");

  const { data, info } = await sharp(input, { limitInputPixels: 50_000_000 })
    .rotate()
    .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, sha256: sha256(input) };
}

/** Private verification document: PDF (≤10 MB) or image (≤8 MB), checked by magic bytes. Stored unmodified. */
export async function checkVerificationDoc(input: Buffer) {
  if (!input.length) throw bad("Empty file");
  if (input.subarray(0, 5).toString("latin1") === "%PDF-") {
    if (input.length > DOC_MAX_BYTES) throw bad("PDF must be 10 MB or smaller");
    return { ext: "pdf" as const, mimeType: "application/pdf", sha256: sha256(input) };
  }
  if (input.length > PHOTO_MAX_BYTES) throw bad("Images must be 8 MB or smaller");
  let fmt: string | undefined;
  try {
    fmt = (await sharp(input, { limitInputPixels: 50_000_000 }).metadata()).format;
  } catch {
    throw bad("Upload a PDF, JPEG or PNG");
  }
  if (fmt === "jpeg") return { ext: "jpg" as const, mimeType: "image/jpeg", sha256: sha256(input) };
  if (fmt === "png") return { ext: "png" as const, mimeType: "image/png", sha256: sha256(input) };
  throw bad("Upload a PDF, JPEG or PNG");
}
