import { getFreshToken } from './supabase';
import type { Vehicle } from '../types';

/* Published labour time for one job on one vehicle configuration
   (api/ze-lookup). The server only returns a time whose quote it found on the
   source page itself. */

export interface ZeBeleg { ze: number; zitat: string; quelleText: string; quelleUrl: string }

const FELDER = ['marke', 'modell', 'erstzulassung', 'motor', 'motorcode', 'antrieb', 'achsantrieb', 'getriebe'] as const;
/** Just above the function's limit (vercel.json: 120 s). */
const TIMEOUT_MS = 125_000;

/** Vehicle data the search can't do without, by label. */
export function zeLookupFehlt(v: Vehicle): string[] {
  return ([['marke', 'Marke'], ['modell', 'Modell'], ['motorcode', 'Motorkennbuchstabe']] as const)
    .filter(([k]) => !v[k]?.trim()).map(([, label]) => label);
}

/** The proven labour time, or null when none was found. Rejects with a message to show. */
export async function zeBelegtSuchen(arbeit: string, v: Vehicle): Promise<ZeBeleg | null> {
  const token = await getFreshToken();
  if (!token) throw new Error('Nicht angemeldet – bitte neu anmelden.');
  const fahrzeug = Object.fromEntries(FELDER.filter((k) => v[k]).map((k) => [k, String(v[k])]));
  const abbruch = new AbortController();
  const timer = window.setTimeout(() => abbruch.abort(), TIMEOUT_MS);
  try {
    const r = await fetch('/api/ze-lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ arbeit: arbeit.trim(), fahrzeug }),
      signal: abbruch.signal,
    });
    const j = (await r.json().catch(() => null)) as { ok?: boolean; treffer?: ZeBeleg | null; error?: string } | null;
    if (!r.ok || !j?.ok) {
      throw new Error(j?.error || (r.status === 504 ? 'Zeitüberschreitung – bitte erneut versuchen.' : `Serverfehler (${r.status})`));
    }
    if (!j.treffer) return null;
    if (!(j.treffer.ze > 0) || !j.treffer.quelleUrl) throw new Error('Ungültige Antwort vom Server');
    return j.treffer;
  } catch (e) {
    if (abbruch.signal.aborted) throw new Error('Zeitüberschreitung – bitte erneut versuchen.');
    if (e instanceof TypeError) throw new Error('Server nicht erreichbar – Internetverbindung prüfen.');
    throw e;
  } finally {
    window.clearTimeout(timer);
  }
}
