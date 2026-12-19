
import { GoogleGenAI } from "@google/genai";
import { env } from "./env.js";

export type AssistantUnderstanding = {
  itemQuery: string | null;
  categorySlug: string | null;
  useCase: string | null;
  quantity: number | null;
  requirements: string[];
  dayOffset: number | null;
  hour: number | null;
  minute: number | null;
  durationMinutes: number | null;
  budget: number | null;
  depositIncluded: boolean | null;
  city: string | null;
  delivery: boolean | null;
  clarification: string | null;
  readyToSearch: boolean;
  newRequest: boolean;
};

function parseUnderstanding(raw: string): AssistantUnderstanding | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;

    const data = value as Record<string, unknown>;

    const numberOrNull = (key: string, min: number, max: number) => {
      const v = data[key];
      return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max
        ? v
        : null;
    };

    return {
      itemQuery: typeof data.itemQuery === "string" ? data.itemQuery.slice(0, 200) : null,
      categorySlug: typeof data.categorySlug === "string" ? data.categorySlug.slice(0, 80) : null,
      useCase: typeof data.useCase === "string" ? data.useCase.slice(0, 300) : null,
      quantity: numberOrNull("quantity", 1, 50),
      requirements: Array.isArray(data.requirements)
        ? data.requirements.filter((v): v is string => typeof v === "string").slice(0, 10).map(v => v.slice(0, 150))
        : [],
      dayOffset: numberOrNull("dayOffset", 0, 365),
      hour: numberOrNull("hour", 0, 23),
      minute: numberOrNull("minute", 0, 59),
      durationMinutes: numberOrNull("durationMinutes", 1, 60 * 24 * 60),
      budget: numberOrNull("budget", 0, 1_000_000_000),
      depositIncluded: typeof data.depositIncluded === "boolean" ? data.depositIncluded : null,
      city: typeof data.city === "string" ? data.city.slice(0, 40) : null,
      delivery: typeof data.delivery === "boolean" ? data.delivery : null,
      clarification: typeof data.clarification === "string" ? data.clarification.slice(0, 300) : null,
      readyToSearch: data.readyToSearch === true,
      newRequest: data.newRequest === true,
    };
  } catch {
    return null;
  }
}

export async function understandAssistantMessage(
  messages: string[],
  categories: Array<{
    slug: string;
    nameEn: string;
    nameUr: string;
    synonyms: string[];
  }> = [],
): Promise<AssistantUnderstanding | null> {
  if (!env.GEMINI_API_KEY || messages.length === 0) return null;

  try {
    const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

    const startedAt = Date.now();
    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents: `
LANGUAGE RULES:
- Understand the user's message in any language, including Urdu, Hindi and Roman Urdu.
- Internally translate the complete request into English before extracting rental details.
- All extracted item names, category names, requirements and search terms must be in English.
- Preserve quantities, city names, dates, budget and other details accurately.
- Never ask the user to translate their message.
- Return the required JSON only, following the existing schema.
You are the language understanding engine for RentSathi, a Pakistani equipment rental marketplace.
Understand the renter's complete conversation, not just the latest message.

CONVERSATION CONTEXT RULES:
- Distinguish a new rental request from a follow-up to the current request.
- If the user explicitly changes the requested equipment or starts asking for a different rental, treat it as a NEW request.
- For a new request, ignore all previous request details, including item, quantity, city, budget, dates and duration.
- If the user changes only the city, replace the previous city with the new city. Do not combine both cities.
- If the user changes only the quantity, use the latest quantity.
- Keep previous details only when the user clearly refers to the same ongoing rental request.
- The latest explicit user instruction always overrides conflicting older information.

Languages:
- English
- Urdu script
- Roman Urdu
- Hindi
- Mixed languages and informal spelling

Your task is to extract the renter's actual rental intent.

Return ONLY valid JSON with these exact fields:
{
  "itemQuery": string or null,
  "categorySlug": string or null,
  "useCase": string or null,
  "quantity": number or null,
  "requirements": string[],
  "dayOffset": number or null,
  "hour": number or null,
  "minute": number or null,
  "durationMinutes": number or null,
  "budget": number or null,
  "depositIncluded": boolean or null,
  "city": string or null,
  "delivery": boolean or null,
  "clarification": string or null,
  "readyToSearch": boolean,
  "newRequest": false
}

Available database categories:
${JSON.stringify(categories)}

Select categorySlug only from this list.

Rules:
- Understand meaning, not exact keywords.
- itemQuery describes the equipment the renter wants.
- categorySlug must be the exact category slug when explicitly provided in the available category catalog; otherwise null.
- Never invent a category slug.
- Understand indirect requests and use cases. For example, a request for sound at a wedding may mean speakers or a sound system.
- Do not invent a specific product when the request is ambiguous.
- useCase describes what the renter plans to do.
- requirements contains important needs such as outdoor use, portability, power, size or capacity.
- quantity is the number of units requested, if stated.
- dayOffset is relative to today in Pakistan: today=0, tomorrow=1.
- Convert time to 24-hour format. For example, 6 PM = 18.
- Convert duration to minutes.
- Budget is in Pakistani rupees. Convert it to paisa by multiplying by 100. Example: Rs. 3000 = 300000.
- depositIncluded is true only when the renter explicitly includes the deposit in the budget; false when explicitly excluded; otherwise null.
- delivery is true when delivery is requested, false when pickup is requested, otherwise null.
- clarification is a short, natural follow-up question in the renter's language ONLY if essential information is still unclear. Otherwise null.
- readyToSearch is true when you understand which equipment is needed well enough to search the real catalog. Missing optional details do not prevent searching.
SEARCH-FIRST BEHAVIOR:
- Always try to search as soon as the user provides an equipment item.
- Do not ask for quantity, date, time, duration, budget or deposit unless absolutely necessary.
- If the user provides an item and city, set readyToSearch to true immediately.
- If the user provides only an item, search available listings without asking unnecessary questions.
- Use sensible defaults for optional rental details.
- Ask at most one clarification question, and only when the equipment item itself is unclear.
- Never keep asking questions when useful listings can already be shown.
- Never invent dates, prices, listings, availability or user preferences.
- Use null for unknown values and [] for no requirements.
- Short replies must be interpreted using the full conversation.
- Set newRequest to true when the latest user message starts a different rental request or replaces the previous equipment request.
- Set newRequest to false when the latest message is a follow-up to the same rental request, such as changing only the city, quantity or date.

Conversation:
${messages.map((m, i) => `${i + 1}. ${m}`).join("\n")}
`,
      config: {
        responseMimeType: "application/json",
      },
    });

    console.log(
      "Gemini transcription processing time:",
      Date.now() - startedAt,
      "ms",
    );

    return parseUnderstanding(response.text ?? "");
  } catch {
    return null;
  }
}

export async function transcribeAssistantAudio(
  audioBase64: string,
  mimeType: string,
): Promise<string | null> {
  if (!env.GEMINI_API_KEY || !audioBase64) return null;

  try {
    const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents: [
        {
          inlineData: {
            mimeType,
            data: audioBase64,
          },
        },
        {
          text: `
You are a multilingual speech transcription and translation engine.

Rules:
- Detect the spoken language automatically.
- Understand English, Urdu, Hindi, Roman Urdu and mixed languages.
- Translate the complete spoken request into clear, natural English.
- Preserve the exact meaning, item names, quantity, city, dates and requirements.
- Convert city and equipment names into their standard English names.
- Do not summarize or omit any information.
- Do not answer the user's question.
- Return ONLY the English translation.
          `,
        },
      ],
    });

    return response.text?.trim() || null;
    } catch (error) {
      console.error("Gemini audio transcription error:", error);
      return null;
    }
}
