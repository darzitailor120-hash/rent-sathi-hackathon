// Reads a rental request written in English, Urdu or Roman Urdu into structured filters.
// Deterministic and local: no hosted AI, so it keeps working offline (spec U16).
// It only extracts filters; it never invents listings or prices.
import { CITIES } from "./cities";

export interface ParsedRequest {
  terms: string[];
  city?: string;
  /** Days from today in Pakistan time: 0 today, 1 tomorrow, 2 day after. */
  dayOffset?: number;
  /** Start time, 24-hour clock, Pakistan time. */
  hour?: number;
  minute?: number;
  durationMinutes?: number;
  /** Paisa. */
  budget?: number;
  depositIncluded?: boolean;
  delivery?: boolean;
}

// Pakistan has no daylight saving: always UTC+5.
export const PK_OFFSET_MINUTES = 5 * 60;

const WORD_NUMBERS: Record<string, number> = {
  ek: 1, aik: 1, one: 1, "ایک": 1,
  do: 2, two: 2, "دو": 2,
  teen: 3, three: 3, "تین": 3,
  char: 4, chaar: 4, four: 4, "چار": 4,
  panch: 5, paanch: 5, five: 5, "پانچ": 5,
  chay: 6, chhe: 6, cheh: 6, six: 6, "چھ": 6,
  saat: 7, seven: 7, "سات": 7,
  aath: 8, aat: 8, eight: 8, "آٹھ": 8,
  nau: 9, nine: 9, "نو": 9,
  das: 10, ten: 10, "دس": 10,
  gyarah: 11, eleven: 11, barah: 12, twelve: 12,
  pandrah: 15, bees: 20, pachas: 50, pachaas: 50,
};

// Words that carry no meaning for matching equipment.
const STOPWORDS = new Set([
  "i", "me", "my", "we", "a", "an", "the", "for", "to", "of", "in", "on", "at", "and", "or", "with", "need", "want", "needed",
  "please", "plz", "pls", "some", "rent", "hire", "book", "get", "find", "looking", "is", "are", "be", "it", "under", "within",
  "upto", "up", "max", "maximum", "around", "about", "near", "from", "by",
  "mujhe", "mujhay", "muje", "hamein", "humein", "chahiye", "chahye", "chaiye", "chahiay", "chahie", "ke", "ki", "ka", "ko",
  "liye", "liay", "lye", "lie", "hai", "hain", "he", "aur", "ya", "se", "par", "pe", "mein", "main", "mai", "me", "tak", "andar",
  "kam", "zyada", "koi", "kuch", "wala", "wali", "walay", "waly", "kiraye", "kiraya", "rental", "budget", "rs", "pkr", "rupay",
  "rupees", "rupee", "event", "function", "chahiyen", "dein", "do", "kar", "karna", "hoga", "hogi", "abhi",
  "کے", "کی", "کا", "کو", "لیے", "لئے", "چاہیے", "چاہئے", "مجھے", "ہمیں", "ہے", "ہیں", "اور", "یا", "سے", "پر", "میں", "تک",
  "کرایہ", "کرائے", "بجٹ", "روپے", "والا", "والی", "کوئی", "کچھ", "اندر", "کم",
]);

const urduDigits = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

function num(token: string): number | undefined {
  if (/^\d+(\.\d+)?$/.test(token)) return Number(token);
  return WORD_NUMBERS[token];
}

const NUM = String.raw`(\d+(?:\.\d+)?|[a-z]+|[؀-ۿ]+)`;

/** Parse one message. Later messages in a conversation override earlier fields (see mergeParsed). */
export function parseRequest(input: string): ParsedRequest {
  let s = ` ${urduDigits(input.toLowerCase()).replace(/[،,؟?!.]+(?=\s|$)/g, " ").replace(/(\d),(?=\d{3})/g, "$1").replace(/\s+/g, " ")} `;
  const out: ParsedRequest = { terms: [] };
  const consume = (re: RegExp, fn: (m: RegExpMatchArray) => boolean | void) => {
    s = s.replace(re, (...args) => {
      const m = args.slice(0, -2) as unknown as RegExpMatchArray;
      return fn(m) === false ? m[0] : " ";
    });
  };

  // --- Budget (before durations so "4k" is never read as hours) ---
  const money: number[] = [];
  const addMoney = (rupees: number) => { if (rupees > 0 && rupees <= 10_000_000) money.push(Math.round(rupees * 100)); };
  consume(new RegExp(String.raw` ${NUM} ?(k|hazar|hazaar|hazār|thousand|ہزار)(?= )`, "g"), (m) => {
    const n = num(m[1]!); if (n === undefined) return false; addMoney(n * 1000);
  });
  consume(new RegExp(String.raw` ${NUM} ?(lakh|lac|لاکھ)(?= )`, "g"), (m) => {
    const n = num(m[1]!); if (n === undefined) return false; addMoney(n * 100_000);
  });
  consume(/ (?:rs\.?|pkr|budget|بجٹ) ?(\d+(?:\.\d+)?)(?= )/g, (m) => addMoney(Number(m[1])));
  consume(/ (\d+(?:\.\d+)?) ?(?:rs|pkr|rupay|rupees|rupee|روپے)(?= )/g, (m) => addMoney(Number(m[1])));
  if (money.length) out.budget = Math.max(...money);

  // --- Deposit inside or outside the budget ---
  if (/deposit (samait|sameit|samet|including|included|ke sath|ke saath|mila kar|bhi)|including deposit|with deposit|ڈپازٹ (سمیت|ملا کر|کے ساتھ)|سمیت/.test(s)) out.depositIncluded = true;
  else if (/deposit (alag|ke ilawa|ke baghair|excluded|not included|separate)|without deposit|excluding deposit|ڈپازٹ (الگ|کے علاوہ)/.test(s)) out.depositIncluded = false;
  s = s.replace(/ (deposit|ڈپازٹ|samait|sameit|samet|including|included|excluding|alag|ilawa|سمیت|الگ)(?= )/g, " ");

  // --- Durations ---
  consume(new RegExp(String.raw` ${NUM} ?(ghante|ghantay|ghantay|ghanta|ghantey|ghnte|hours|hour|hrs|hr|h|گھنٹے|گھنٹہ|گھنٹوں)(?= )`, "g"), (m) => {
    const n = num(m[1]!); if (n === undefined) return false; out.durationMinutes = Math.round(n * 60);
  });
  consume(new RegExp(String.raw` ${NUM} ?(din|dino|days|day|دن)(?= )`, "g"), (m) => {
    const n = num(m[1]!); if (n === undefined) return false; out.durationMinutes = Math.round(n * 24 * 60);
  });
  consume(/ (poora din|pura din|sara din|saara din|full day|whole day|سارا دن|پورا دن)(?= )/g, () => { out.durationMinutes = 24 * 60; });
  consume(/ (adha din|aadha din|half day|آدھا دن)(?= )/g, () => { out.durationMinutes = 12 * 60; });

  // --- Day ---
  consume(/ (day after tomorrow|parson|parso|parsoon|parsun|پرسوں)(?= )/g, () => { out.dayOffset = 2; });
  consume(/ (tomorrow|kal|kl|کل)(?= )/g, () => { out.dayOffset = 1; });
  consume(/ (today|aaj|aj|tonight|آج)(?= )/g, () => { out.dayOffset = 0; });

  // --- Time of day ---
  let period: "am" | "pm" | undefined;
  consume(/ (subah|subha|morning|صبح)(?= )/g, () => { period = "am"; });
  consume(/ (dopahar|dopehar|afternoon|دوپہر)(?= )/g, () => { period = "pm"; });
  consume(/ (sham|shaam|evening|raat|night|شام|رات)(?= )/g, () => { period = "pm"; });
  consume(/ (\d{1,2})(?::(\d{2}))? ?(am|pm|baje|bajay|bje|bjy|بجے|o'clock)(?= )/g, (m) => {
    let h = Number(m[1]); const min = m[2] ? Number(m[2]) : 0;
    if (h > 23 || min > 59) return false;
    const suffix = m[3] === "am" || m[3] === "pm" ? m[3] : period;
    if (suffix === "pm" && h < 12) h += 12;
    else if (suffix === "am" && h === 12) h = 0;
    // "4 baje" with no morning/evening word: events in Pakistan are rarely before 8 am.
    else if (!suffix && h >= 1 && h <= 7) h += 12;
    out.hour = h; out.minute = min;
  });

  // --- Delivery ---
  if (/ (delivery|deliver|ghar par|ghar pe|home delivery|ڈیلیوری|گھر)(?= )/.test(s)) out.delivery = true;
  else if (/ (pickup|pick up|khud le|self pickup|خود)(?= )/.test(s)) out.delivery = false;
  s = s.replace(/ (delivery|deliver|ghar|home|pickup|pick|ڈیلیوری|گھر|خود)(?= )/g, " ");

  // --- City ---
  for (const c of CITIES) {
    const names = [c.nameEn.toLowerCase(), c.nameUr, c.slug];
    const hit = names.find((n) => s.includes(` ${n} `));
    if (hit) { out.city = c.slug; s = s.replace(` ${hit} `, " "); break; }
  }

  // --- Remaining words are what the renter needs ---
  out.terms = [...new Set(s.split(" ").filter((w) => w.length >= 2 && !STOPWORDS.has(w) && !/^\d+$/.test(w)))].slice(0, 8);
  return out;
}

/** Combine a conversation: later answers win, item words accumulate. */
export function mergeParsed(parts: ParsedRequest[]): ParsedRequest {
  const out: ParsedRequest = { terms: [] };
  for (const p of parts) {
    const { terms, ...rest } = p;
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v;
    out.terms = [...new Set([...out.terms, ...terms])];
  }
  out.terms = out.terms.slice(0, 8);
  return out;
}

/** Start instant (UTC) for a day offset and Pakistan clock time. */
export function pkStart(now: Date, dayOffset: number, hour: number, minute = 0): Date {
  const local = new Date(now.getTime() + PK_OFFSET_MINUTES * 60_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + dayOffset, hour, minute) - PK_OFFSET_MINUTES * 60_000);
}
