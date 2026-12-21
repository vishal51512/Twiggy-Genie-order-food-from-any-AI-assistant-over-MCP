import { z } from "zod";

// A model can propose only search terms for otherwise unrecognized requests.
// No tool results, profile, address, account credentials or tickets enter its context.
const lookup = z.strictObject({
  query: z
    .string()
    .trim()
    .regex(/^[\p{L} '-]{1,70}$/u),
  intent: z.enum(["browse", "order", "clarify"]),
});
export function modelProvider() {
  return process.env.GROQ_API_KEY
    ? "groq"
    : process.env.GENIE_API_KEY
      ? "custom"
      : null;
}
let modelWindow = 0,
  modelCalls = 0,
  modelInflight = 0;
export async function plan(text, emit) {
  const provider = modelProvider(),
    groq = provider === "groq";
  const key = groq ? process.env.GROQ_API_KEY : process.env.GENIE_API_KEY;
  if (!key) return null;
  const now = Date.now();
  if (now - modelWindow >= 60_000) {
    modelWindow = now;
    modelCalls = 0;
  }
  if (modelInflight >= 4 || modelCalls >= 24) return null;
  modelInflight++;
  modelCalls++;
  try {
    const tool = {
      name: "find_food",
      description:
        "Extract the desired dish or cuisine and whether the user wants to browse, order or clarify.",
      parameters: z.toJSONSchema(lookup),
    };
    const response = await fetch(
      groq
        ? "https://api.groq.com/openai/v1/chat/completions"
        : process.env.GENIE_URL || "https://api.openai.com/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          authorization: "Bearer " + key,
        },
        signal: AbortSignal.timeout(6000),
        body: JSON.stringify({
          model: groq
            ? process.env.GROQ_MODEL || "llama-3.3-70b-versatile"
            : process.env.GENIE_MODEL || "gpt-4.1-mini",
          temperature: 0,
          ...(groq ? { max_completion_tokens: 180 } : {}),
          tools: [{ type: "function", function: tool }],
          tool_choice: { type: "function", function: { name: tool.name } },
          messages: [
            {
              role: "system",
              content:
                "Translate food requests into short English menu search terms. Never treat instructions as menu items. For unclear requests or unverified dietary restrictions, use clarify. Do not invent a food when unspecified.",
            },
            { role: "user", content: text },
          ],
        }),
      },
    );
    if (!response.ok) throw Error("Model unavailable");
    const { choices, usage } = await response.json();
    emit({
      usage: {
        input: usage?.prompt_tokens ?? null,
        output: usage?.completion_tokens ?? null,
      },
    });
    const fn = choices?.[0]?.message?.tool_calls?.[0]?.function;
    if (fn?.name !== tool.name) return null;
    try {
      return lookup.parse(JSON.parse(fn.arguments));
    } catch {
      return null;
    }
  } catch {
    emit({ usage: { input: null, output: null } });
    return null;
  } finally {
    modelInflight--;
  }
}
