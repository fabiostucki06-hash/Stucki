import { vorlageVon } from './wartung';
import { arbeitstext, normTask } from './ze-task';
import type { MaterialPosition, Position, ServiceItem } from '../types';

/* Fixed ZE of the standard maintenance work in an Offerte from the
   Wartungsplan: the same on every vehicle, whatever was stored or learned for
   it. The ZE are on the part's material line, so the work has no Arbeit line;
   only the Inspektion is an Arbeit line.

   This applies to standard items only: those made from the Vorlage, and own
   items that name nothing but this work ("Ölwechsel", "Luftfilter ersetzen").
   Every other item keeps its own ZE (lib/wartung-teile, lib/ze-memory), also
   when its parts include e.g. Motoröl. */

export type StandardArt = 'oel' | 'luftfilter' | 'innenraumfilter' | 'bremsfluessigkeit';

/** The work whose fixed ZE a line carries, 'ohne' = a part covered by another
    line (no ZE), undefined = the line keeps what was entered. */
type Zuordnung = StandardArt | 'ohne' | undefined;

const STANDARD_ZE: Record<StandardArt, string> = { oel: '80', luftfilter: '20', innenraumfilter: '20', bremsfluessigkeit: '80' };
export const INSPEKTION_ZE = 50;

/** Material lines of a standard item without stored parts (the first one
    carries the ZE): the name only, no price, grade or brand. */
const MATERIAL: Record<StandardArt, string[]> = {
  oel: ['Motoröl', 'Ölfilter'],
  luftfilter: ['Luftfilter'],
  innenraumfilter: ['Innenraumfilter'],
  bremsfluessigkeit: ['Bremsflüssigkeit'],
};

/** Canonical parts (lib/ze-task) of the standard work. */
const TEIL = new Map<string, StandardArt>([
  ['motoroelwechsel', 'oel'], ['motoroel', 'oel'], ['oel', 'oel'], ['oelfilter', 'oel'],
  ['luftfilter', 'luftfilter'], ['innenraumfilter', 'innenraumfilter'], ['bremsfluessigkeit', 'bremsfluessigkeit'],
]);

/** The standard work a task consists of; [] when it names any other part, action or position. */
function artenVonArbeit(text: string): StandardArt[] {
  const a = arbeitstext(text, 'arbeit');
  if (a.geordnet || a.lage.length || a.aktionen.join() !== 'ersetzen') return [];
  const arten = a.teile.map((t) => TEIL.get(t));
  // The Ölfilter alone is not an oil change.
  if (a.teile.join() === 'oelfilter' || !arten.every((x): x is StandardArt => !!x)) return [];
  return [...new Set(arten)];
}

/** The standard work an item stands for; [] for all other items. */
export function standardArten(it: ServiceItem): StandardArt[] {
  const v = vorlageVon(it);
  if (!v) return artenVonArbeit(it.name);
  return v in STANDARD_ZE ? [v as StandardArt] : [];
}

/** What a part is by its name; the Ölfilter is covered by the Motoröl. */
function teilArt(text: string): StandardArt | 'oelfilter' | undefined {
  const t = normTask(text);
  if (/getriebe|differen[tz]ial|haldex|servo|hydraulik|kupplung|\batf\b|spuelung|reiniger|additiv|zusatz/.test(t)) return undefined;
  if (/\bbrems ?(?:fluessigkeit|oel)s?(?:wechsel)?\b/.test(t)) return 'bremsfluessigkeit';
  if (/\b(?:innenraum|pollen|mikro|kabinen)(?: ?luft)? ?filter\b|\bfilter innenraumluft\b|\bluftfilter innenraum\b/.test(t)) return 'innenraumfilter';
  if (/\b(?:motor ?)?luft ?filter(?:einsatz)?\b/.test(t)) return 'luftfilter';
  if (/\bmotor(?:en)? ?oel(?:wechsel)?\b|\boel ?wechsel\b|\b(?:0|5|10|15|20)w ?\d{2}\b/.test(t)) return 'oel';
  return /\boel ?filter(?:einsatz)?\b/.test(t) ? 'oelfilter' : undefined;
}

/** Small parts that never stand for the item's work. */
const ZUBEHOER = /dicht|ring|schraube|stopfen|klammer|clip/;

const istTeil = (p: Position): p is MaterialPosition => p.typ === 'material' && !p.art;

/** What each line of an item carries; all undefined when it is no standard item. */
export function standardZeilen(it: ServiceItem, zeilen: Position[]): Zuordnung[] {
  const arten = standardArten(it);
  if (!arten.length) return zeilen.map(() => undefined);
  const vergeben = new Set<StandardArt>();
  const out = zeilen.map((p): Zuordnung => {
    const a = istTeil(p) ? teilArt(p.beschreibung) : undefined;
    if (!a) return undefined;
    if (a === 'oelfilter' || vergeben.has(a)) return 'ohne';
    vergeben.add(a);
    return a;
  });
  // A part entered by brand or number only ("MANN C 30 005") is the item's part.
  if (arten.length === 1 && !vergeben.has(arten[0])) {
    const i = zeilen.findIndex((p, j) => istTeil(p) && !out[j] && !!p.beschreibung.trim() && !ZUBEHOER.test(normTask(p.beschreibung)));
    if (i >= 0) out[i] = arten[0];
  }
  return out;
}

/** The fixed ZE of a line: '' = none, undefined = as entered. */
export const standardZeWert = (a: Zuordnung): string | undefined =>
  a === undefined ? undefined : a === 'ohne' ? '' : STANDARD_ZE[a];

/** An Arbeit line that only repeats the work billed with the item's material. */
function istDoppelt(text: string, arten: StandardArt[]): boolean {
  const a = teilArt(text);
  return artenVonArbeit(text).some((x) => arten.includes(x)) || (!!a && arten.includes(a === 'oelfilter' ? 'oel' : a));
}

/** A material line as generated here, with nothing entered on it (the ZE don't count). */
export const istPlatzhalter = (p: Position): boolean =>
  istTeil(p) && Object.values(MATERIAL).some((m) => m.includes(p.beschreibung.trim()))
  && p.menge === '1' && !(parseFloat(p.stueckpreis) > 0) && !p.ek && !p.link && !p.artikelnummer;

/**
 * The lines per item of an Offerte with the fixed ZE, each counted once per
 * Offerte. `texte` / `keys` = the generated Arbeit text and the key per item.
 * Standard items lose the Arbeit lines for this work (extra work entered on
 * them stays) and get their material line when there is none. The lines of all
 * other items stay as they are.
 */
export function mitStandardZe(items: ServiceItem[], zeilen: Position[][], texte: string[], keys: string[]): Position[][] {
  const vergeben = new Set<StandardArt>();
  const mitZe = items.map((it, i) => {
    const zuordnung = standardZeilen(it, zeilen[i]);
    return zeilen[i].map((p, j): Position => {
      const a = zuordnung[j];
      if (!a || p.typ !== 'material') return p;
      // Not typed for this vehicle: without zeManuell it is never learned as its own ZE (lib/ze-memory).
      const { ze, zeManuell, ...m } = p;
      if (a === 'ohne' || vergeben.has(a)) return m;
      vergeben.add(a);
      return { ...m, ze: STANDARD_ZE[a] };
    });
  });
  // Only after all stored lines: a part stored with another item isn't listed twice.
  return items.map((it, i) => {
    const arten = standardArten(it);
    if (!arten.length) return mitZe[i];
    const bleiben = mitZe[i].filter((p) =>
      p.typ !== 'arbeit' || (p.beschreibung.trim() !== texte[i].trim() && !istDoppelt(p.beschreibung, arten)));
    const hatTeile = bleiben.some(istTeil);
    const neu = arten.filter((a) => !vergeben.has(a)).flatMap((a) => {
      vergeben.add(a);
      return (hatTeile ? MATERIAL[a].slice(0, 1) : MATERIAL[a]).map((beschreibung, k): MaterialPosition => ({
        typ: 'material', beschreibung, menge: '1', stueckpreis: '', preis: '', ...(k === 0 && { ze: STANDARD_ZE[a] }), wartung: keys[i],
      }));
    });
    return [...neu, ...bleiben];
  });
}
