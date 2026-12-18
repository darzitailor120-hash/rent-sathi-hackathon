// Invoices: one per confirmed booking. The amounts are frozen when it is issued; only the payment
// status printed on the PDF follows the booking, so a later download shows "Paid" once the cash is in.
import PDFDocument from "pdfkit";
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { AppError } from "./errors";

type Tx = Prisma.TransactionClient;

export interface InvoiceData {
  reference: string;
  supplier: { name: string; address: string; city: string; phone: string };
  renter: { name: string; email: string };
  start: string;
  end: string;
  lines: { title: string; quantity: number; rent: number; deposit: number }[];
  rent: number;
  discount: number;
  deliveryFee: number;
  collectionFee: number;
  deposit: number;
  total: number;
  totalDue: number;
  paymentMethod: "ONLINE" | "ON_PICKUP";
}

/** Issues the invoice for a booking, or returns the one it already has. */
export async function issueInvoice(tx: Tx, bookingId: string, now = new Date()) {
  const existing = await tx.invoice.findUnique({ where: { bookingId } });
  if (existing) return existing;
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { lines: true, organization: true, branch: true, renter: true } });
  const data: InvoiceData = {
    reference: b.reference,
    supplier: { name: b.organization.name, address: `${b.branch.addressLine}, ${b.branch.area}`, city: b.branch.city, phone: b.organization.contactPhone },
    renter: { name: b.renter.name, email: b.renter.email },
    start: b.startAt.toISOString(), end: b.endAt.toISOString(),
    lines: b.lines.map((l) => ({ title: l.title, quantity: l.quantity, rent: l.rent, deposit: l.deposit })),
    rent: b.rent, discount: b.discount, deliveryFee: b.deliveryFee, collectionFee: b.collectionFee, deposit: b.deposit, total: b.total, totalDue: b.totalDue,
    paymentMethod: b.paymentMethod,
  };
  const [seq] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('invoice_number_seq') AS n`;
  const number = `INV-${now.getUTCFullYear()}-${String(seq!.n).padStart(6, "0")}`;
  return tx.invoice.create({ data: { number, bookingId, issuedAt: now, data: data as unknown as Prisma.InputJsonValue } });
}

export const rupees = (paisa: number) => `Rs ${(paisa / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
export const pkDateTime = (d: Date | string) =>
  new Date(d).toLocaleString("en-GB", { timeZone: "Asia/Karachi", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

/** "Paid online", "Paid at pickup", "Due at pickup" or "Cancelled", from the booking as it is now. */
async function paymentStatus(bookingId: string, method: InvoiceData["paymentMethod"]) {
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { payments: true } });
  if (b.status === "CANCELLED") return { label: "CANCELLED", paid: false };
  const paid = b.payments.some((p) => !p.extensionId && p.status === "SUCCEEDED");
  if (method === "ON_PICKUP") return paid ? { label: "PAID AT PICKUP", paid: true } : { label: "DUE AT PICKUP", paid: false };
  return { label: "PAID ONLINE", paid: true };
}

const INK = "#101828", MUTED = "#667085", LINE = "#E4E7EC", BRAND = "#0d6b54", GREEN = "#067647", AMBER = "#B54708";

export async function invoicePdf(invoiceId: string): Promise<{ number: string; filename: string; content: Buffer }> {
  const inv = await prisma.invoice.findUnique({ where: { id: invoiceId } });
  if (!inv) throw new AppError("NOT_FOUND", "Not found");
  const d = inv.data as unknown as InvoiceData;
  const status = await paymentStatus(inv.bookingId, d.paymentMethod);

  const doc = new PDFDocument({ size: "A4", margin: 48, info: { Title: `Invoice ${inv.number}`, Author: "RentSathi" } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const L = 48, R = doc.page.width - 48, W = R - L;
  const text = (s: string, x: number, y: number, o: { size?: number; color?: string; bold?: boolean; width?: number; align?: "left" | "right" } = {}) =>
    doc.font(o.bold ? "Helvetica-Bold" : "Helvetica").fontSize(o.size ?? 10).fillColor(o.color ?? INK).text(s, x, y, { width: o.width, align: o.align });
  const rule = (y: number) => doc.moveTo(L, y).lineTo(R, y).lineWidth(0.75).strokeColor(LINE).stroke();

  doc.rect(0, 0, doc.page.width, 8).fill(BRAND);
  text("RentSathi", L, 44, { size: 20, bold: true, color: BRAND });
  text("INVOICE", L, 40, { size: 24, bold: true, width: W, align: "right" });
  text(inv.number, L, 70, { color: MUTED, width: W, align: "right" });
  text(status.label, L, 86, { size: 10, bold: true, color: status.paid ? GREEN : AMBER, width: W, align: "right" });

  rule(116);
  const half = W / 2 - 12;
  text("BILLED TO", L, 132, { size: 8, bold: true, color: MUTED });
  text(d.renter.name, L, 146, { bold: true, width: half });
  text(d.renter.email, L, doc.y + 2, { color: MUTED, width: half });
  let left = doc.y;
  const c2 = L + W / 2 + 12;
  text("RENTED FROM", c2, 132, { size: 8, bold: true, color: MUTED });
  text(d.supplier.name, c2, 146, { bold: true, width: half });
  text(`${d.supplier.address}, ${d.supplier.city}`, c2, doc.y + 2, { color: MUTED, width: half });
  text(d.supplier.phone, c2, doc.y + 2, { color: MUTED, width: half });
  left = Math.max(left, doc.y) + 18;

  doc.roundedRect(L, left, W, 52, 8).fill("#F9FAFB");
  const facts: [string, string][] = [["Booking", d.reference], ["Issued", pkDateTime(inv.issuedAt)], ["Rental starts", pkDateTime(d.start)], ["Return by", pkDateTime(d.end)]];
  facts.forEach(([k, v], i) => {
    const x = L + 14 + i * ((W - 20) / 4);
    text(k, x, left + 12, { size: 8, color: MUTED });
    text(v, x, left + 25, { size: 9, bold: true, width: (W - 20) / 4 - 8 });
  });

  let y = left + 76;
  const cols = { qty: L + W * 0.52, rent: L + W * 0.62, dep: L + W * 0.81 }, colW = W * 0.19;
  text("ITEM", L, y, { size: 8, bold: true, color: MUTED });
  text("QTY", cols.qty, y, { size: 8, bold: true, color: MUTED });
  text("RENT", cols.rent, y, { size: 8, bold: true, color: MUTED, width: colW, align: "right" });
  text("DEPOSIT", cols.dep, y, { size: 8, bold: true, color: MUTED, width: colW, align: "right" });
  y += 16;
  rule(y);
  y += 10;
  for (const l of d.lines) {
    if (y > 700) { doc.addPage(); y = 60; }
    text(l.title, L, y, { width: W * 0.48 });
    const bottom = doc.y;
    text(String(l.quantity), cols.qty, y);
    text(rupees(l.rent), cols.rent, y, { width: colW, align: "right" });
    text(rupees(l.deposit), cols.dep, y, { width: colW, align: "right" });
    y = bottom + 8;
    rule(y);
    y += 10;
  }

  if (y > 560) { doc.addPage(); y = 60; }
  y += 6;
  const sx = L + W * 0.5, sw = W * 0.5;
  const row = (k: string, v: string, o: { bold?: boolean; size?: number } = {}) => {
    text(k, sx, y, { ...o, color: o.bold ? INK : MUTED });
    text(v, sx, y, { ...o, width: sw, align: "right" });
    y += (o.size ?? 10) + 9;
  };
  row("Rent", rupees(d.rent));
  if (d.discount) row("Kit discount", `- ${rupees(d.discount)}`);
  if (d.deliveryFee) row("Delivery", rupees(d.deliveryFee));
  if (d.collectionFee) row("Collection", rupees(d.collectionFee));
  row("Rental total", rupees(d.total), { bold: true });
  row("Refundable deposit", rupees(d.deposit));
  doc.moveTo(sx, y).lineTo(R, y).lineWidth(0.75).strokeColor(LINE).stroke();
  y += 10;
  row(status.paid ? "Total paid" : d.paymentMethod === "ON_PICKUP" ? "Total to pay at pickup" : "Total", rupees(d.totalDue), { bold: true, size: 13 });

  y += 18;
  const note = d.paymentMethod === "ON_PICKUP"
    ? "Please bring the full amount in cash when you collect the items. The owner returns your deposit in cash after checking the items."
    : "Your deposit goes back the same way you paid, after the owner has checked the returned items.";
  text(note, L, y, { size: 9, color: MUTED, width: W });
  text("This invoice was created by RentSathi for the owner named above. It is not a tax invoice.", L, doc.y + 6, { size: 9, color: MUTED, width: W });
  doc.end();
  return { number: inv.number, filename: `${inv.number}.pdf`, content: await done };
}
