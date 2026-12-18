// Demo catalog: categories (with Roman Urdu / Urdu synonyms) and 20 published listings.
// Seeded product imagery is illustrative demo material.
import type { PrismaClient } from "@prisma/client";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { putObject } from "../src/lib/storage";

const R = (rupees: number) => rupees * 100; // to paisa

export const CATEGORIES = [
  { slug: "projectors", nameEn: "Projectors & screens", nameUr: "پروجیکٹر اور اسکرین", synonyms: ["projector", "projectors", "projektor", "beamer", "screen", "پروجیکٹر", "presentation"] },
  { slug: "sound", nameEn: "Sound systems", nameUr: "ساؤنڈ سسٹم", synonyms: ["speaker", "speakers", "sound", "mic", "microphone", "mixer", "dj", "اسپیکر", "mike"] },
  { slug: "generators", nameEn: "Generators & UPS", nameUr: "جنریٹر اور یو پی ایس", synonyms: ["generator", "genset", "ups", "bijli", "جنریٹر", "power"] },
  { slug: "cameras", nameEn: "Cameras", nameUr: "کیمرے", synonyms: ["camera", "dslr", "mirrorless", "lens", "tripod", "کیمرہ", "video"] },
  { slug: "tents-furniture", nameEn: "Tents & furniture", nameUr: "خیمے اور فرنیچر", synonyms: ["tent", "shamiana", "chairs", "kursi", "kursiyan", "table", "خیمہ", "کرسی"] },
  { slug: "power-tools", nameEn: "Power tools", nameUr: "بجلی کے اوزار", synonyms: ["drill", "grinder", "tools", "auzar", "machine", "اوزار", "cutter"] },
  { slug: "ladders", nameEn: "Ladders & scaffolding", nameUr: "سیڑھیاں اور اسکیفولڈنگ", synonyms: ["ladder", "seerhi", "sirhi", "scaffolding", "سیڑھی"] },
  { slug: "cooling", nameEn: "Coolers & fans", nameUr: "کولر اور پنکھے", synonyms: ["cooler", "air cooler", "fan", "pankha", "ac", "کولر", "پنکھا"] },
  { slug: "lighting", nameEn: "Event lighting", nameUr: "ایونٹ لائٹنگ", synonyms: ["light", "lights", "lighting", "led", "par", "roshni", "روشنی"] },
  { slug: "screens", nameEn: "LED screens & TVs", nameUr: "ایل ای ڈی اسکرین اور ٹی وی", synonyms: ["led screen", "tv", "display", "smd", "monitor", "ٹی وی"] },
];

type Seed = {
  slug: string; branch: string; cat: string; titleEn: string; titleUr: string; description: string;
  specs: Record<string, string>; accessories: string[]; hourly?: number; daily?: number; deposit: number;
  delivery?: number; units: number; buffer?: number;
};

const LHR = "00000000-0000-4000-8000-000000000201";
const KHI = "00000000-0000-4000-8000-000000000202";
const BWP = "00000000-0000-4000-8000-000000000203";

export const LISTINGS: Seed[] = [
  // Bahawalpur — Sana's Projector & Sound
  { slug: "epson-3500-projector-bwp", branch: BWP, cat: "projectors", titleEn: "Epson 3500-lumen HD projector", titleUr: "ایپسن 3500 لومن ایچ ڈی پروجیکٹر", description: "Bright full-HD projector for seminars, weddings and office presentations. Works in lit rooms.", specs: { Brightness: "3500 lumens", Resolution: "1920×1080", Inputs: "HDMI, VGA, USB" }, accessories: ["HDMI cable 10m", "Remote", "Carry bag"], hourly: 500, daily: 3000, deposit: 5000, delivery: 400, units: 3, buffer: 30 },
  { slug: "tripod-screen-100in-bwp", branch: BWP, cat: "projectors", titleEn: "100-inch tripod projector screen", titleUr: "100 انچ ٹرائی پوڈ پروجیکٹر اسکرین", description: "Portable matte-white screen on a sturdy tripod. Sets up in two minutes, no wall needed.", specs: { Size: "100 in (16:9)", Surface: "Matte white" }, accessories: ["Carry case"], hourly: 150, daily: 800, deposit: 2000, delivery: 300, units: 2 },
  { slug: "jbl-partybox-pair-bwp", branch: BWP, cat: "sound", titleEn: "JBL PartyBox speaker pair with 2 wireless mics", titleUr: "جے بی ایل پارٹی باکس اسپیکر جوڑی اور 2 وائرلیس مائیک", description: "Two powerful battery speakers with wireless microphones for mehndi, birthdays and small halls.", specs: { Power: "2 × 240 W", Battery: "Up to 12 hours" }, accessories: ["2 wireless mics", "Aux cable", "Chargers"], hourly: 800, daily: 4500, deposit: 15000, delivery: 400, units: 2, buffer: 60 },
  { slug: "honda-generator-3kva-bwp", branch: BWP, cat: "generators", titleEn: "Honda 3 kVA petrol generator", titleUr: "ہونڈا 3 کے وی اے پیٹرول جنریٹر", description: "Quiet petrol generator for load-shedding, outdoor events and small workshops. Fuel not included.", specs: { Output: "3 kVA", Fuel: "Petrol", Runtime: "~6 h per tank" }, accessories: ["Extension board"], daily: 3500, deposit: 20000, delivery: 600, units: 2, buffer: 60 },
  { slug: "air-cooler-large-bwp", branch: BWP, cat: "cooling", titleEn: "Large room air cooler (100 L)", titleUr: "بڑا روم ایئر کولر (100 لیٹر)", description: "High-airflow evaporative cooler for marquees and halls in summer heat. Needs a water supply.", specs: { Tank: "100 L", Airflow: "8000 m³/h" }, accessories: [], daily: 1500, deposit: 5000, delivery: 500, units: 6 },
  { slug: "led-par-lights-8-bwp", branch: BWP, cat: "lighting", titleEn: "LED par lights set of 8 with controller", titleUr: "8 ایل ای ڈی پار لائٹس کا سیٹ اور کنٹرولر", description: "Colour-changing stage lights with a DMX controller for stage, mehndi and DJ nights.", specs: { Lights: "8 × 54 W RGBW", Control: "DMX + sound active" }, accessories: ["DMX controller", "Stands ×2", "Cables"], daily: 4000, deposit: 10000, delivery: 400, units: 2 },
  { slug: "chairs-50-bwp", branch: BWP, cat: "tents-furniture", titleEn: "Plastic chairs — set of 50", titleUr: "پلاسٹک کرسیاں — 50 کا سیٹ", description: "Clean white stackable chairs for gatherings, dars and family events. Delivered stacked.", specs: { Quantity: "50", Colour: "White" }, accessories: [], daily: 1500, deposit: 3000, delivery: 800, units: 4 },

  // Lahore — Gulberg
  { slug: "sony-a7iii-kit-lhr", branch: LHR, cat: "cameras", titleEn: "Sony A7 III with 24-70mm lens", titleUr: "سونی اے 7 تھری اور 24-70 ملی میٹر لینس", description: "Full-frame mirrorless camera for events, shoots and video. Two batteries and a 128 GB card included.", specs: { Sensor: "24 MP full frame", Video: "4K 30p", Lens: "24-70mm f/4" }, accessories: ["2 batteries", "Charger", "128 GB card", "Bag"], hourly: 1200, daily: 7000, deposit: 60000, units: 2, buffer: 60 },
  { slug: "tripod-manfrotto-lhr", branch: LHR, cat: "cameras", titleEn: "Manfrotto video tripod with fluid head", titleUr: "مینفروٹو ویڈیو ٹرائی پوڈ فلوئڈ ہیڈ کے ساتھ", description: "Smooth fluid-head tripod for video interviews and steady photography. Supports up to 7 kg.", specs: { Load: "7 kg", Height: "Up to 170 cm" }, accessories: ["Quick-release plate", "Bag"], daily: 1500, deposit: 8000, units: 3 },
  { slug: "benq-4k-projector-lhr", branch: LHR, cat: "projectors", titleEn: "BenQ 4K home cinema projector", titleUr: "بین کیو 4K ہوم سنیما پروجیکٹر", description: "Sharp 4K projector for movie nights, match screenings and design reviews in darkened rooms.", specs: { Brightness: "2000 lumens", Resolution: "3840×2160" }, accessories: ["HDMI 2.1 cable", "Remote"], hourly: 900, daily: 5000, deposit: 25000, delivery: 500, units: 1, buffer: 30 },
  { slug: "bosch-hammer-drill-lhr", branch: LHR, cat: "power-tools", titleEn: "Bosch hammer drill with bit set", titleUr: "بوش ہیمر ڈرل اور بِٹ سیٹ", description: "Corded hammer drill for concrete, brick and wood. Comes with masonry and wood bits in a case.", specs: { Power: "750 W", Chuck: "13 mm" }, accessories: ["Bit set (15 pcs)", "Side handle", "Case"], hourly: 200, daily: 900, deposit: 5000, units: 4 },
  { slug: "angle-grinder-lhr", branch: LHR, cat: "power-tools", titleEn: "Makita angle grinder 4.5 inch", titleUr: "میکیٹا اینگل گرائنڈر 4.5 انچ", description: "Reliable grinder for cutting and polishing metal and tile. Safety guard and two discs included.", specs: { Power: "720 W", Disc: "115 mm" }, accessories: ["2 discs", "Guard", "Key"], hourly: 150, daily: 700, deposit: 4000, units: 3 },
  { slug: "aluminium-ladder-16ft-lhr", branch: LHR, cat: "ladders", titleEn: "Aluminium extension ladder 16 ft", titleUr: "ایلومینیم ایکسٹینشن سیڑھی 16 فٹ", description: "Lightweight two-section ladder for painting, wiring and solar panel cleaning. Anti-slip feet.", specs: { Height: "16 ft extended", Load: "150 kg" }, accessories: [], daily: 600, deposit: 3000, delivery: 400, units: 3 },
  { slug: "dj-sound-system-lhr", branch: LHR, cat: "sound", titleEn: "DJ sound system with mixer and subwoofer", titleUr: "ڈی جے ساؤنڈ سسٹم مکسر اور سب ووفر کے ساتھ", description: "Two tops, one subwoofer and a 4-channel mixer: enough for a 300-guest event. Setup help available.", specs: { Tops: "2 × 15 in", Sub: "1 × 18 in", Mixer: "4 channel" }, accessories: ["Mixer", "2 wired mics", "Stands", "Cables"], daily: 12000, deposit: 40000, delivery: 1500, units: 1, buffer: 120 },
  { slug: "smd-led-screen-lhr", branch: LHR, cat: "screens", titleEn: "SMD LED screen 8×6 ft", titleUr: "ایس ایم ڈی ایل ای ڈی اسکرین 8×6 فٹ", description: "Bright outdoor-capable LED wall for live feeds at weddings and conferences. Includes processor.", specs: { Size: "8 × 6 ft", Pitch: "P3.9" }, accessories: ["Video processor", "Truss stand"], daily: 25000, deposit: 80000, delivery: 3000, units: 1, buffer: 240 },
  { slug: "shamiana-tent-lhr", branch: LHR, cat: "tents-furniture", titleEn: "Shamiana tent 20×40 ft", titleUr: "شامیانہ خیمہ 20×40 فٹ", description: "Traditional printed shamiana for outdoor events, with poles and side walls. Installation included.", specs: { Size: "20 × 40 ft", Capacity: "~80 guests" }, accessories: ["Poles", "Side walls"], daily: 9000, deposit: 15000, delivery: 2500, units: 2, buffer: 240 },

  // Karachi — Clifton
  { slug: "epson-projector-khi", branch: KHI, cat: "projectors", titleEn: "Epson 4000-lumen office projector", titleUr: "ایپسن 4000 لومن آفس پروجیکٹر", description: "Business projector for boardrooms and training sessions, bright enough for daylight rooms.", specs: { Brightness: "4000 lumens", Resolution: "1280×800" }, accessories: ["HDMI cable", "Remote", "Bag"], hourly: 600, daily: 3500, deposit: 15000, delivery: 600, units: 2, buffer: 30 },
  { slug: "pedestal-fans-khi", branch: KHI, cat: "cooling", titleEn: "Pedestal fans — set of 4", titleUr: "پیڈسٹل پنکھے — 4 کا سیٹ", description: "Heavy-duty pedestal fans for halls, rooftops and outdoor gatherings in Karachi humidity.", specs: { Quantity: "4", Sweep: "24 in" }, accessories: [], daily: 1200, deposit: 4000, delivery: 500, units: 3 },
  { slug: "ups-inverter-khi", branch: KHI, cat: "generators", titleEn: "UPS inverter 2.5 kVA with battery", titleUr: "یو پی ایس انورٹر 2.5 کے وی اے بیٹری کے ساتھ", description: "Silent backup power for events and offices during outages. Runs lights, fans and laptops.", specs: { Output: "2.5 kVA", Battery: "200 Ah" }, accessories: ["Battery", "Cables"], daily: 2500, deposit: 25000, delivery: 800, units: 2, buffer: 60 },
  { slug: "wireless-mic-set-khi", branch: KHI, cat: "sound", titleEn: "Shure wireless microphone set (2 mics)", titleUr: "شور وائرلیس مائیکروفون سیٹ (2 مائیک)", description: "Professional dual wireless mics for speeches, nikah ceremonies and panel discussions.", specs: { Range: "90 m", Channels: "2" }, accessories: ["Receiver", "Batteries", "Case"], hourly: 400, daily: 2000, deposit: 15000, units: 2 },
];

/** Placeholder photo: a teal card with the item name, clearly marked as a placeholder. */
async function placeholder(title: string, category: string) {
  const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">
    <rect width="1200" height="900" fill="#0f5e5c"/><rect x="40" y="40" width="1120" height="820" rx="24" fill="#faf7f2"/>
    <text x="600" y="400" font-family="sans-serif" font-size="56" font-weight="700" text-anchor="middle" fill="#1c1917">${esc(title.slice(0, 34))}</text>
    <text x="600" y="480" font-family="sans-serif" font-size="36" text-anchor="middle" fill="#57534e">${esc(category)}</text>
    <text x="600" y="800" font-family="sans-serif" font-size="28" text-anchor="middle" fill="#b45309">Placeholder image — demo data</text></svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
}

export async function seedCatalog(prisma: PrismaClient) {
  const cats: Record<string, string> = {};
  for (const [i, c] of CATEGORIES.entries()) {
    const row = await prisma.category.upsert({ where: { slug: c.slug }, update: { ...c, sortOrder: i }, create: { ...c, sortOrder: i } });
    cats[c.slug] = row.id;
  }

  for (const s of LISTINGS) {
    const branch = await prisma.branch.findUniqueOrThrow({ where: { id: s.branch } });
    const data = {
      organizationId: branch.organizationId, branchId: branch.id, categoryId: cats[s.cat]!, titleEn: s.titleEn, titleUr: s.titleUr,
      description: s.description, specs: s.specs, accessories: s.accessories,
      hourlyRate: s.hourly ? R(s.hourly) : null, dailyRate: s.daily ? R(s.daily) : null, deposit: R(s.deposit),
      delivery: s.delivery !== undefined, deliveryFee: R(s.delivery ?? 0), selfPickup: true,
      turnaroundMinutes: s.buffer ?? 0, status: "PUBLISHED" as const, publishedAt: new Date(),
    };
    const l = await prisma.listing.upsert({ where: { slug: s.slug }, update: {}, create: { slug: s.slug, ...data } });

    const legacyHash = createHash("sha256").update(s.slug).digest("hex");
    const imageKey = (hash: string) => `listing-photos/${hash.slice(0, 8)}-0000-4000-8000-${hash.slice(8, 20)}.webp`;
    const legacyKey = imageKey(legacyHash);
    const existing = await prisma.listingMedia.findMany({ where: { listingId: l.id }, select: { id: true, objectKey: true } });
    if (!existing.length || (existing.length === 1 && existing[0]?.objectKey === legacyKey)) {
      const illustrative = await readFile(new URL(`./demo-media/${s.slug}.webp`, import.meta.url)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
      if (illustrative || !existing.length) {
        const catName = CATEGORIES.find((c) => c.slug === s.cat)!.nameEn;
        const img = illustrative
          ? { data: illustrative, info: await sharp(illustrative).metadata() }
          : await placeholder(s.titleEn, catName);
        const sha256 = createHash("sha256").update(img.data).digest("hex");
        const objectKey = illustrative ? imageKey(createHash("sha256").update(s.slug).update(img.data).digest("hex")) : legacyKey;
        await putObject(objectKey, img.data).catch((e: NodeJS.ErrnoException) => { if (e.code !== "EEXIST") throw e; });
        const media = { objectKey, sha256, width: img.info.width, height: img.info.height };
        if (existing[0]) await prisma.listingMedia.update({ where: { id: existing[0].id }, data: media });
        else await prisma.listingMedia.create({ data: { listingId: l.id, ...media } });
      }
    }

    const prefix = s.slug.split("-").slice(0, 2).join("-").toUpperCase();
    for (let i = 1; i <= s.units; i++) {
      const assetTag = `${prefix}-${String(i).padStart(2, "0")}`;
      await prisma.unit.upsert({
        where: { organizationId_assetTag: { organizationId: branch.organizationId, assetTag } },
        update: {},
        create: { organizationId: branch.organizationId, listingId: l.id, assetTag, condition: "GOOD", status: "READY" },
      });
    }
  }
  return { categories: CATEGORIES.length, listings: LISTINGS.length };
}
