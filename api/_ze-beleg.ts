// Proof check for researched labour times (leading underscore: not deployed as
// its own function). Used by api/ze-lookup.
//
// No guessing: the AI only proposes a quote. The ZE come from the quote itself,
// and only when that quote stands on a page the search really returned, names
// exactly one unambiguous time, and the page names the vehicle's make, model
// and engine code. Anything unclear counts as "not found".

/** Text to compare: lower case, single spaces, number ranges joined ("2 bis 3" → "2-3"). */
export function normText(s: string): string {
  return s.toLowerCase()
    .replace(/\//g, ' pro ')
    .replace(/(\d)\s*(?:-|–|—|\bbis\b|\bto\b)\s*(?=\d)/g, '$1-')
    .replace(/[^\p{L}\p{N}.,:-]+/gu, ' ')
    .replace(/(?<!\d)[.,:-]|[.,:-](?!\d)/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

/** Visible text of an HTML page. */
export function htmlText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(nbsp|#160);/gi, ' ').replace(/&(ndash|#8211);/gi, '–').replace(/&(mdash|#8212);/gi, '—')
    .replace(/&auml;/g, 'ä').replace(/&ouml;/g, 'ö').replace(/&uuml;/g, 'ü')
    .replace(/&Auml;/g, 'Ä').replace(/&Ouml;/g, 'Ö').replace(/&Uuml;/g, 'Ü').replace(/&szlig;/g, 'ß')
    .replace(/&#(\d{1,6});/g, (_, n: string) => { try { return String.fromCodePoint(Number(n)); } catch { return ' '; } })
    .replace(/&amp;/g, '&');
}

/** The phrase as whole words: "3 hours" is not found inside "2-3 hours". */
function enthaelt(text: string, phrase: string): boolean {
  return !!phrase && ` ${text} `.includes(` ${phrase} `);
}

const ZEIT = /(?<![\p{L}\p{N}.,:-])(\d+(?:[.,]\d+)?)\s*(stunden?|std|h|hours?|hrs?|minuten?|min|minutes?|mins)(?![\p{L}\p{N}])/gu;
const UNGENAU = /(?<!\p{L})(ca|circa|zirka|etwa|ungefähr|rund|mindestens|maximal|höchstens|über|unter|bis|ab|about|around|approx|approximately|roughly|up to|at least|over|under|between|zwischen|from|average|durchschnittlich|estimated|geschätzt)(?!\p{L})/u;

/** ZE (100 ZE = 60 min) of the one exact time in the quote; null for none,
    several, a range, an approximation or an implausible value. */
export function zeAusZitat(zitat: string): number | null {
  const t = normText(zitat);
  if (UNGENAU.test(t)) return null;
  // A range anywhere next to a unit, or a second time, makes the quote ambiguous.
  if (/\d-\d[\d.,]*\s*(stunden?|std|h|hours?|hrs?|min)/u.test(t)) return null;
  const treffer = [...t.matchAll(ZEIT)];
  if (treffer.length !== 1) return null;
  const n = Number(treffer[0][1].replace(',', '.'));
  const ze = Math.round((/^m/.test(treffer[0][2]) ? n / 60 : n) * 100);
  return ze >= 5 && ze <= 5000 ? ze : null;
}

export interface BelegFahrzeug { marke: string; modell: string; motorcode: string }

/** First token of the engine code field: "CABD (EA888)" → "cabd". */
export const ersterCode = (s: string): string => s.match(/[A-Za-z0-9]+/)?.[0]?.toLowerCase() ?? '';

/** Whether the page text proves the quote for this vehicle. */
export function belegtAufSeite(seite: string, zitat: string, f: BelegFahrzeug): boolean {
  const t = normText(seite), z = normText(zitat);
  if (z.length < 12 || z.length > 400) return false;
  const code = ersterCode(f.motorcode);
  return !!code && enthaelt(t, z) && enthaelt(t, normText(f.marke)) && enthaelt(t, normText(f.modell)) && enthaelt(t, code);
}

/** Public web address only: no IP literals, local names, ports or credentials. */
export function oeffentlicheUrl(u: string): URL | null {
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:' && x.protocol !== 'http:') return null;
    if (x.username || x.password || x.port) return null;
    const h = x.hostname.toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h) || /\.(local|internal|localhost|home|lan)$/.test(h)) return null;
    return x;
  } catch { return null; }
}

const MAX_BYTES = 2_000_000;

/** Visible text of a public HTML / text page; null when it can't be read. */
export async function seiteLesen(url: string): Promise<string | null> {
  try {
    const signal = AbortSignal.timeout(10_000);
    let ziel = oeffentlicheUrl(url);
    for (let i = 0; i < 4 && ziel; i++) {
      const r = await fetch(ziel, { redirect: 'manual', signal, headers: { Accept: 'text/html,text/plain', 'User-Agent': 'Mozilla/5.0 (compatible)' } });
      const weiter = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
      if (weiter) { ziel = oeffentlicheUrl(new URL(weiter, ziel).toString()); continue; }
      const typ = r.headers.get('content-type') ?? '';
      if (!r.ok || !r.body || !/^text\/(html|plain)/i.test(typ)) return null;
      const reader = r.body.getReader();
      const dec = new TextDecoder(/charset=["']?([\w-]+)/i.exec(typ)?.[1] ?? 'utf-8');
      let text = '', bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        text += dec.decode(value, { stream: true });
        if (bytes > MAX_BYTES) { await reader.cancel(); break; }
      }
      return htmlText(text);
    }
    return null;
  } catch { return null; }
}
