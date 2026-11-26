/**
 * Google Gemini adapter — the platform's only generative-AI dependency.
 *
 * Design rules (see docs/MODEL_CARD.md § Generative AI):
 *  - Server-side only; the API key never reaches a browser.
 *  - Gemini never decides eligibility, ranking or acceptance. Those stay with the rule engine
 *    and the XGBoost models. Gemini explains, reviews, drafts, translates and guides navigation.
 *  - Inputs are de-identified: prompts are built from structured clinical facts (no names, IDs,
 *    phone numbers, Aadhaar/ABHA), and any free text from users passes through `redact()`.
 *  - Every call is audited (feature, model, token counts) without storing the content.
 *  - If no key is configured, or Gemini fails, features degrade gracefully.
 */
import { audit, type Actor } from '../audit/audit.js';

const KEY = process.env.GEMINI_API_KEY ?? '';
const MODELS = (process.env.GEMINI_MODEL ?? 'gemini-3-flash-preview').split(',').map((s) => s.trim()).filter(Boolean);
const TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS ?? 45000);

// Disabled under tests unless a test explicitly opts in (with a mocked fetch) via GEMINI_FORCE_ENABLE.
export const llmEnabled = () => KEY.length > 10 && (process.env.NODE_ENV !== 'test' || process.env.GEMINI_FORCE_ENABLE === 'true');
export const llmModel = () => MODELS[0];

/** Removes personal identifiers from free text before it leaves the server. */
export function redact(text: string): string {
  return text
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '[email]')
    .replace(/\b\d{2}-\d{4}-\d{4}-\d{4}\b/g, '[health-id]')
    .replace(/\b[2-9]\d{3}\s?\d{4}\s?\d{4}\b/g, '[aadhaar]')
    .replace(/(\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, '[phone]') // 9876543210, 98765 43210, 98765-43210
    .replace(/\b[A-Z]{2}-(RC|DC|LP|PL)-\d{4}-\d{6}\b/g, '[record-id]')
    .replace(/\bIN\d{10}\b/g, '[facility-id]');
}

// Simple per-key rate limiter (calls per minute).
const buckets = new Map<string, { n: number; reset: number }>();
export function allowCall(key: string, perMinute = 20): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < now) {
    buckets.set(key, { n: 1, reset: now + 60_000 });
    return true;
  }
  if (b.n >= perMinute) return false;
  b.n++;
  return true;
}

/** A conversation turn; `files` attaches documents (PDF or image) as inline data. */
export type Turn = { role: 'user' | 'model'; text: string; files?: { mimeType: string; data: string }[] };

/**
 * Reading uploaded documents sends identifiable content (names, signatures) to the model, which
 * redaction cannot remove. Allowed only where the data is fictional (demo / training deployments)
 * or when the State has a no-training data agreement (Gemini paid tier or Vertex AI) and sets
 * AI_DOCUMENT_READING=true.
 */
export const documentReadingAllowed = () =>
  process.env.AI_DOCUMENT_READING === 'true' || (process.env.AI_DOCUMENT_READING !== 'false' && (process.env.DEMO_LOGIN === 'true' || process.env.NODE_ENV !== 'production'));

export class LlmError extends Error {}

export async function generate(opts: { feature: string; actor: Actor; system: string; turns: Turn[]; json?: boolean; maxTokens?: number; temperature?: number }): Promise<string> {
  if (!llmEnabled()) throw new LlmError('Generative AI is not configured on this server');
  let lastErr: unknown = null;
  for (const model of MODELS) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: opts.system }] },
          contents: opts.turns.map((x) => ({ role: x.role, parts: [...(x.files ?? []).map((f) => ({ inline_data: { mime_type: f.mimeType, data: f.data } })), { text: x.text }] })),
          generationConfig: {
            temperature: opts.temperature ?? 0.3,
            maxOutputTokens: opts.maxTokens ?? 1200,
            ...(opts.json ? { responseMimeType: 'application/json' } : {}),
          },
          safetySettings: [
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
            { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
          ],
        }),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) throw new LlmError(data?.error?.message ?? `Gemini HTTP ${res.status}`);
      const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('').trim();
      if (!text) throw new LlmError(`Empty response (${data?.candidates?.[0]?.finishReason ?? 'unknown'})`);
      await audit(opts.actor, 'ai.llm_call', null, null, { feature: opts.feature, model: data.modelVersion ?? model, inTokens: data?.usageMetadata?.promptTokenCount ?? null, outTokens: data?.usageMetadata?.candidatesTokenCount ?? null });
      return text;
    } catch (e) {
      lastErr = e;
    } finally {
      clearTimeout(t);
    }
  }
  await audit(opts.actor, 'ai.llm_error', null, null, { feature: opts.feature, error: String((lastErr as Error)?.message ?? lastErr).slice(0, 200) });
  throw new LlmError('The AI service is unavailable right now. Please try again shortly.');
}

/** Parses a JSON object from a model reply, tolerating code fences. */
export function parseJson<T>(text: string): T {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  return JSON.parse(start >= 0 ? cleaned.slice(start, end + 1) : cleaned) as T;
}
