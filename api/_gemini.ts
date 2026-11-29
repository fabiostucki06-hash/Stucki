// Shared Google Gemini client for the api/ functions (REST, no SDK).
// Environment variables: GEMINI_API_KEY (primary AI provider), GEMINI_MODEL
// (optional override). ANTHROPIC_API_KEY stays an optional fallback in the
// endpoints that use this.

declare const process: { env: Record<string, string | undefined> };

/** Models in the order they are tried (stable, generateContent + Google Search;
    checked 2026-11-29). The 2.5 models are closed to new users. The last entry
    is Google's alias for its current Flash model, for when the others retire. */
export const GEMINI_MODELLE = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-flash-latest'];
/** Wait before the one automatic retry after a per-minute rate limit (429). */
const RETRY_429_MS = 2500;

// Trimmed: a key pasted into Vercel with a trailing newline would fail authentication.
export const geminiKey = (): string => process.env.GEMINI_API_KEY?.trim() ?? '';
export const anthropicKey = (): string => process.env.ANTHROPIC_API_KEY?.trim() ?? '';
/** GEMINI_MODEL, also as "models/…" or in quotes; '' when unset or not a model id. */
export function eigenesModell(): string {
  const m = (process.env.GEMINI_MODEL ?? '').trim().replace(/^["']|["']$/g, '').trim().replace(/^models\//, '');
  if (!m || /^[a-z0-9][a-z0-9.-]*$/i.test(m)) return m;
  console.error('[gemini] GEMINI_MODEL is not a model id, using the default');
  return '';
}

export const NOT_CONFIGURED = 'Kein KI-Schlüssel in Vercel konfiguriert (Umgebungsvariable GEMINI_API_KEY fehlt).';

/** Which quota a 429 hit, from Google's QuotaFailure details. */
export type QuotaArt = 'minute' | 'tag' | 'suche' | 'kein_kontingent' | 'unbekannt';

/** A failed Gemini call; `code` = the key itself is the cause, `status` = HTTP status for the client,
    `quota` / `detail` = the exact upstream reason of a rate limit. */
export class GeminiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: 'invalid_key' | 'quota',
    readonly quota?: QuotaArt, readonly detail?: string) { super(message); }
}

type GoogleFehler = {
  message?: string; status?: string;
  details?: { '@type'?: string; reason?: string; retryDelay?: string;
    violations?: { quotaId?: string; quotaMetric?: string; quotaValue?: string }[] }[];
};

/** Classifies a 429: per-minute limit, daily quota, Search-grounding quota, or no free quota at all (limit 0). */
function quotaAus(e: GoogleFehler | undefined): { art: QuotaArt; detail: string; wartenS?: number } {
  const v = (e?.details ?? []).flatMap((d) => d.violations ?? []);
  const ids = v.map((x) => `${x.quotaId ?? ''} ${x.quotaMetric ?? ''}`).join(' ');
  const retry = (e?.details ?? []).find((d) => d.retryDelay)?.retryDelay;
  const wartenS = retry ? Math.ceil(parseFloat(retry)) : undefined;
  const msg = e?.message ?? '';
  const art: QuotaArt =
    /search|grounding/i.test(ids) ? 'suche'
      : /limit:\s*0(?!\d)/i.test(msg) || v.some((x) => x.quotaValue === '0') ? 'kein_kontingent'
        : /PerDay/i.test(ids) ? 'tag'
          : /PerMinute/i.test(ids) ? 'minute'
            : 'unbekannt';
  const detail = [v.map((x) => x.quotaId).filter(Boolean).join(', '), wartenS ? `retry in ${wartenS}s` : '', msg.split('\n')[0]]
    .filter(Boolean).join(' | ').slice(0, 400);
  return { art, detail, wartenS };
}

const QUOTA_TEXT: Record<QuotaArt, string> = {
  minute: 'Gemini-Limit pro Minute erreicht – bitte in einer Minute erneut versuchen.',
  tag: 'Tageskontingent der Gemini API (Free Tier) aufgebraucht – morgen wieder verfügbar oder Abrechnung im Google AI Studio aktivieren.',
  suche: 'Die Google-Suche ist für den Gemini-Schlüssel nicht freigegeben oder ihr Kontingent ist aufgebraucht. Im Free Tier ist sie nicht enthalten – Abrechnung im Google AI Studio prüfen.',
  kein_kontingent: 'Das Gemini-Modell hat für diesen Schlüssel kein Kontingent (Limit 0) – Abrechnung im Google AI Studio prüfen.',
  unbekannt: 'Zu viele Anfragen an Gemini – bitte kurz warten und erneut versuchen.',
};

export type GeminiPart = { text: string } | { inline_data: { mime_type: string; data: string } };

export interface GeminiRequest {
  system?: string;
  parts: GeminiPart[];
  /** Grounding with Google Search. */
  search?: boolean;
  /** JSON output following this (JSON Schema subset) schema. */
  schema?: Record<string, unknown>;
  maxOutputTokens?: number;
  /** For the whole call, including retries and fallback models. */
  timeoutMs?: number;
}

export interface GeminiAntwort {
  text: string;
  finishReason?: string;
  /** Pages the Google Search grounding used (Google redirect links). */
  quellen: { uri: string; title?: string }[];
}

/** JSON Schema → Gemini responseSchema (OpenAPI subset): upper-case types, no additionalProperties. */
function geminiSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(geminiSchema);
  if (!s || typeof s !== 'object') return s;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
    if (k === 'additionalProperties') continue;
    if (k === 'type' && typeof v === 'string') out.type = v.toUpperCase();
    else if (k === 'properties' && v && typeof v === 'object') {
      out.properties = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([p, x]) => [p, geminiSchema(x)]));
    } else out[k] = geminiSchema(v);
  }
  return out;
}

export async function geminiGenerate(req: GeminiRequest): Promise<GeminiAntwort> {
  const key = geminiKey();
  const body: Record<string, unknown> = {
    contents: [{ role: 'user', parts: req.parts }],
    // No temperature: Google recommends the default for Gemini 3 and newer.
    generationConfig: {
      maxOutputTokens: req.maxOutputTokens ?? 16000,
      ...(req.schema ? { responseMimeType: 'application/json', responseSchema: geminiSchema(req.schema) } : {}),
    },
  };
  if (req.system) body.systemInstruction = { parts: [{ text: req.system }] };
  if (req.search) body.tools = [{ google_search: {} }];

  const ende = Date.now() + (req.timeoutMs ?? 110_000);
  const senden = async (model: string, inhalt: Record<string, unknown> = body): Promise<Response> => {
    try {
      return await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(inhalt),
        signal: AbortSignal.timeout(Math.max(1000, ende - Date.now())),
      });
    } catch (e) {
      throw new GeminiError((e as Error)?.name === 'TimeoutError' ? 'KI-Dienst antwortet nicht (Zeitüberschreitung)' : 'KI-Dienst nicht erreichbar (Netzwerk)', 502);
    }
  };
  type Json = {
    error?: GoogleFehler;
    promptFeedback?: { blockReason?: string };
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string;
      groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] } }[];
  } | null;
  const eigenes = eigenesModell();
  const modelle = [...new Set([eigenes, ...GEMINI_MODELLE].filter(Boolean))];
  const anfragen = async (m: string): Promise<{ r: Response; json: Json }> => {
    const r = await senden(m);
    return { r, json: (await r.json().catch(() => null)) as Json };
  };
  /** Whether the same model answers without Google Search: then only the search is blocked. */
  const gehtOhneSuche = async (m: string): Promise<boolean> => {
    try {
      const p = await senden(m, { contents: [{ role: 'user', parts: [{ text: 'OK' }] }], generationConfig: { maxOutputTokens: 16 } });
      await p.body?.cancel();
      return p.ok;
    } catch { return false; }
  };

  // The first rate limit is what gets reported: an unavailable fallback model must not hide it.
  let limit: GeminiError | null = null;
  let model = '';
  let antwort: { r: Response; json: Json } | undefined;
  for (model of modelle) {
    try {
      antwort = await anfragen(model);
    } catch (e) { throw limit ?? e; }
    if (antwort.r.status === 404) {
      console.error(`[gemini] 404 ${model}${model === eigenes ? ' (GEMINI_MODEL)' : ''}: ${antwort.json?.error?.message?.slice(0, 300) ?? ''}`);
      continue;
    }
    if (antwort.r.status !== 429) break;

    let q = quotaAus(antwort.json?.error);
    console.error(`[gemini] 429 ${model}: ${q.art} – ${q.detail}`);
    // Per-minute limit: wait briefly and retry exactly once. A daily / zero quota won't clear in seconds.
    if (q.art === 'minute' || q.art === 'unbekannt') {
      await new Promise((ok) => setTimeout(ok, Math.min(Math.max(RETRY_429_MS, (q.wartenS ?? 0) * 1000), 6000)));
      antwort = await anfragen(model);
      if (antwort.r.status === 404) continue;
      if (antwort.r.status !== 429) break;
      q = quotaAus(antwort.json?.error);
      console.error(`[gemini] 429 retry ${model}: ${q.art} – ${q.detail}`);
    }
    // Google often doesn't name the quota: find out whether it is the search.
    if (req.search && (q.art === 'unbekannt' || q.art === 'kein_kontingent') && await gehtOhneSuche(model)) {
      console.error(`[gemini] ${model} answers without Google Search: search not available for this key`);
      q = { ...q, art: 'suche' };
    }
    limit ??= new GeminiError(QUOTA_TEXT[q.art], 429, 'quota', q.art, `${model}: ${q.detail}`);
    // The search quota is shared by all models, and a model chosen on purpose isn't
    // replaced because of its quota. Otherwise the next model has its own.
    if (q.art === 'suche' || model === eigenes) throw limit;
  }
  if (!antwort) throw new GeminiError('KI-Dienst nicht erreichbar', 502);
  const { r, json } = antwort;
  if (limit && !r.ok) throw limit;

  if (!r.ok) {
    const msg = json?.error?.message ?? '';
    console.error(`[gemini] ${r.status} ${model}: ${json?.error?.status ?? ''} ${msg.slice(0, 300)}`);
    const schluessel = r.status === 401 || r.status === 403 || json?.error?.details?.some((d) => d.reason === 'API_KEY_INVALID') || /api key/i.test(msg);
    if (schluessel) throw new GeminiError('Der Gemini API Key in Vercel ist ungültig oder hat keinen Zugriff auf die Gemini API.', 502, 'invalid_key');
    if (r.status === 404) throw new GeminiError(`Kein Gemini-Modell verfügbar (versucht: ${modelle.join(', ')}) – in Vercel bei GEMINI_MODEL ein verfügbares Modell eintragen.`, 502);
    if (r.status === 400) throw new GeminiError(`Anfrage wurde abgelehnt: ${msg || 'ungültige Anfrage'}`, 422);
    throw new GeminiError(`KI-Dienst nicht erreichbar (${r.status})`, 502);
  }
  if (json?.promptFeedback?.blockReason) throw new GeminiError('Die Anfrage wurde vom KI-Dienst blockiert', 422);
  const c = json?.candidates?.[0];
  return {
    text: (c?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join(''),
    finishReason: c?.finishReason,
    quellen: (c?.groundingMetadata?.groundingChunks ?? []).flatMap((g) => (g.web?.uri ? [{ uri: g.web.uri, title: g.web.title }] : [])),
  };
}

/** The page behind a Google grounding redirect link (null when it can't be resolved). */
export async function zielUrl(uri: string): Promise<string | null> {
  if (!/^https:\/\/vertexaisearch\.cloud\.google\.com\/grounding-api-redirect\//.test(uri)) return uri;
  try {
    const r = await fetch(uri, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000) });
    return r.headers.get('location');
  } catch { return null; }
}

/** First JSON object in a model's text answer (tolerates ```json fences / prose around it). */
export function jsonAusText<T>(text: string): T | null {
  const s = text.indexOf('{'), e = text.lastIndexOf('}');
  if (s < 0 || e <= s) return null;
  try { return JSON.parse(text.slice(s, e + 1)) as T; } catch { return null; }
}
