// Vercel Node serverless function (not part of the Vite app bundle / tsc -b build).
// Looks for a published labour time for one job on one exact vehicle
// configuration with Google Gemini + Google Search grounding (the ✦ button
// next to the ZE of an Arbeit line, after the workshop's own stored ZE):
//   POST /api/ze-lookup  { arbeit, fahrzeug: {...} }
//     → { ok: true, treffer: { ze, zitat, quelleText, quelleUrl } | null }
//   Authorization: Bearer <Supabase access token of the signed-in user>
//
// No guessing: the model only proposes a quote. Every page the search returned
// is opened here, and the ZE are calculated from the quote only when it passes
// the checks in _ze-beleg.ts. Otherwise treffer is null and the ZE stay empty.
// Proven results are kept in public.wartung_lookup_cache (schluessel "ze|…", a
// prefix no interval row uses), so the same question gets the same answer.
// Environment variables: GEMINI_API_KEY, GEMINI_MODEL (optional).

import type { VercelLikeRequest, VercelLikeResponse } from './import-part.js';
import { SUPA_KEY, SUPA_URL, supabaseUserId } from './_drive.js';
import { GeminiError, NOT_CONFIGURED, geminiGenerate, geminiKey, jsonAusText, zielUrl } from './_gemini.js';
import { belegtAufSeite, ersterCode, seiteLesen, zeAusZitat } from './_ze-beleg.js';

const FELDER = ['marke', 'modell', 'erstzulassung', 'motor', 'motorcode', 'antrieb', 'achsantrieb', 'getriebe'] as const;
type Fahrzeug = Partial<Record<typeof FELDER[number], string>>;

interface Treffer { ze: number; zitat: string; quelleText: string; quelleUrl: string }

const SYSTEM = `Du suchst für eine Schweizer Autowerkstatt eine veröffentlichte Arbeitszeit (Richtzeit) für genau eine Arbeit an genau einem Fahrzeug.

- Suche mit der Websuche nach Herstellerangaben und technischen Datenbanken (Richtzeiten, labor time, flat rate). Foren, Blogs, Videos und Werbeseiten zählen nicht.
- Die Quelle muss dieselbe Arbeit (gleicher Umfang) und dieselbe Konfiguration meinen: Marke, Modell, Baujahr, Motorkennbuchstabe, Getriebe, Antrieb. Nichts von anderen Motoren, Modellen oder ähnlichen Arbeiten übertragen.
- Nicht schätzen, nicht rechnen, keine üblichen Werte, keine Spannen. Eine allgemein beschriebene Reparatur ohne festen Umfang hat keine Richtzeit.
- zitat: die Stelle aus der Seite, die Arbeit und Zeit nennt, Zeichen für Zeichen abgeschrieben, in der Originalsprache, höchstens 300 Zeichen.

Antworte am Ende ausschliesslich mit einem JSON-Objekt:
{"gefunden":true|false,"gleicheArbeit":true|false,"gleicheKonfiguration":true|false,"quelleTyp":"hersteller|fachdaten|keine","quelleText":"<kurze Quellenangabe>","zitat":"<wörtliches Zitat oder leer>"}
Ohne eindeutige Quelle: gefunden false und leere Texte.`;

type KiAntwort = { gefunden?: unknown; gleicheArbeit?: unknown; gleicheKonfiguration?: unknown; quelleTyp?: unknown; quelleText?: unknown; zitat?: unknown };

const text = (s: unknown, max: number) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').slice(0, max) : '');

async function suchen(arbeit: string, f: Fahrzeug): Promise<Treffer | null> {
  const a = await geminiGenerate({
    system: SYSTEM,
    parts: [{ text: `Arbeit: ${arbeit}\n\nFahrzeug:\n${FELDER.filter((k) => f[k]).map((k) => `- ${k}: ${f[k]}`).join('\n')}` }],
    search: true,
    timeoutMs: 45_000,
  });
  const ki = jsonAusText<KiAntwort>(a.text);
  if (!ki) {
    console.error(`[ze-lookup] no JSON in the answer (finish=${a.finishReason ?? '?'}, ${a.text.length} chars)`);
    throw new GeminiError('Die Suche lieferte kein auswertbares Ergebnis – bitte erneut versuchen.', 502);
  }
  if (ki.gefunden !== true || ki.gleicheArbeit !== true || ki.gleicheKonfiguration !== true) return null;
  if (ki.quelleTyp !== 'hersteller' && ki.quelleTyp !== 'fachdaten') return null;
  const zitat = typeof ki.zitat === 'string' ? ki.zitat.trim() : '';
  const ze = zitat.length <= 400 ? zeAusZitat(zitat) : null;
  if (!ze) return null;

  const urls = [...new Set((await Promise.all(a.quellen.slice(0, 8).map((q) => zielUrl(q.uri)))).filter((u): u is string => !!u))];
  const fz = { marke: f.marke!, modell: f.modell!, motorcode: f.motorcode! };
  const ok = await Promise.all(urls.map(async (u) => {
    const seite = await seiteLesen(u);
    return !!seite && belegtAufSeite(seite, zitat, fz);
  }));
  const quelleUrl = urls.find((_, i) => ok[i]);
  if (!quelleUrl) return null;
  return { ze, zitat: text(zitat, 300), quelleText: text(ki.quelleText, 120) || new URL(quelleUrl).hostname, quelleUrl };
}

/* ── Cache of proven results. A failing cache never blocks the search. ── */

const norm = (s?: string) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const cacheSchluessel = (f: Fahrzeug) =>
  ['ze', norm(f.marke), norm(f.modell), (f.erstzulassung ?? '').slice(0, 4), norm(f.motor), ersterCode(f.motorcode ?? ''),
    f.antrieb ?? '', f.achsantrieb ?? '', f.getriebe ?? ''].join('|');
const restHeaders = (token: string) => ({ apikey: SUPA_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });

async function cacheLesen(token: string, schluessel: string, vorlage: string): Promise<Treffer | null> {
  try {
    const q = new URLSearchParams({ select: 'data', schluessel: `eq.${schluessel}`, vorlage: `eq.${vorlage}`, belegt: 'is.true' });
    const r = await fetch(`${SUPA_URL}/rest/v1/wartung_lookup_cache?${q}`, { headers: restHeaders(token), signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const d = ((await r.json()) as { data?: Treffer }[])[0]?.data;
    // The ZE always follow from the stored quote.
    return d?.quelleUrl && d.zitat && zeAusZitat(d.zitat) === d.ze ? d : null;
  } catch { return null; }
}

async function cacheSchreiben(token: string, schluessel: string, vorlage: string, data: Treffer) {
  try {
    const r = await fetch(`${SUPA_URL}/rest/v1/wartung_lookup_cache?on_conflict=schluessel,vorlage`, {
      method: 'POST',
      headers: { ...restHeaders(token), Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ schluessel, vorlage, data, belegt: true, updated_at: new Date().toISOString() }]),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error(`[ze-lookup] cache ${r.status}`);
  } catch (e) { console.error('[ze-lookup] cache', e); }
}

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Nur POST' });
  const auth = req.headers?.authorization;
  const token = (Array.isArray(auth) ? auth[0] : auth)?.replace(/^Bearer\s+/i, '');
  if (!token || !(await supabaseUserId(token))) return res.status(401).json({ ok: false, error: 'Nicht angemeldet – bitte neu anmelden.' });

  const f: Fahrzeug = {};
  let arbeit = '';
  try {
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body ?? {}) as { arbeit?: unknown; fahrzeug?: Record<string, unknown> };
    arbeit = text(body.arbeit, 200);
    for (const k of FELDER) {
      const v = text(body.fahrzeug?.[k], 120);
      if (v) f[k] = v;
    }
  } catch {
    return res.status(400).json({ ok: false, error: 'Ungültiges JSON' });
  }
  if (arbeit.length < 3) return res.status(400).json({ ok: false, error: 'Beschreibung der Arbeit fehlt' });
  if (!f.marke || !f.modell || !ersterCode(f.motorcode ?? '')) {
    return res.status(400).json({ ok: false, error: 'Marke, Modell oder Motorkennbuchstabe fehlt' });
  }

  const schluessel = cacheSchluessel(f), vorlage = norm(arbeit);
  const bekannt = await cacheLesen(token, schluessel, vorlage);
  if (bekannt) return res.status(200).json({ ok: true, treffer: bekannt });
  if (!geminiKey()) return res.status(501).json({ ok: false, code: 'not_configured', error: NOT_CONFIGURED });

  try {
    const treffer = await suchen(arbeit, f);
    if (treffer) await cacheSchreiben(token, schluessel, vorlage, treffer);
    return res.status(200).json({ ok: true, treffer });
  } catch (e) {
    if (e instanceof GeminiError) {
      console.error(`[ze-lookup] Gemini ${e.status}${e.quota ? ` quota=${e.quota}` : ''}: ${e.detail ?? e.message}`);
      return res.status(e.status).json({ ok: false, error: e.message, ...(e.code ? { code: e.code } : {}) });
    }
    console.error('[ze-lookup]', e);
    return res.status(500).json({ ok: false, error: 'Unerwarteter Fehler bei der Suche' });
  }
}
