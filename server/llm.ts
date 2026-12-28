import { gemini, prefer as preferGemini, type GeminiOptions } from "./gemini";
import { groq, GROQ_MODELS } from "./groq";

export const usingGroq = () => process.env.LLM_PROVIDER === "groq";
export const providerName = () => usingGroq() ? "groq" : "gcp.gemini";
export const defaultModel = () => usingGroq() ? process.env.GROQ_MODEL ?? GROQ_MODELS[0] : process.env.GEMINI_MODEL ?? "auto";
export function modelKey() {
  const name = usingGroq() ? "GROQ_API_KEY" : "GEMINI_API_KEY";
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
export const prefer = (model: string) => { if (!usingGroq()) preferGemini(model); };
export function askModel(key: string, method: "generateContent" | "streamGenerateContent", body: any, options?: GeminiOptions) {
  return usingGroq() ? groq(key, method, body, options) : gemini(key, method, body, options);
}
