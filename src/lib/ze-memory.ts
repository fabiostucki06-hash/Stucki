import { normMotorcode } from './wartung';
import { zeBetrag } from './ze';
import { AEHNLICH_AB, aehnlichkeit, arbeitstext, gleicheArbeit, normTask, ohneIntervall } from './ze-task';
import type { Position, Vehicle, ZeEintrag, ZeFahrzeug } from '../types';

/* ZE the workshop entered, reused for the same work (table `ze_memory`).

   The first time a task is done on a vehicle its ZE are typed by hand. They are
   stored with the normalized task and all vehicle data that is entered (Marke,
   Modell, Motorkennbuchstabe, else engine text, 1. Inverkehrsetzung, Getriebe,
   Antrieb, Antriebsart, Steuertrieb, VIN). The next line with the same task on
   a matching vehicle gets exactly that ZE (all ZE are priced at the Std.Satz).

   - Only ZE a person typed (`zeManuell`) or explicitly confirmed are stored:
     nothing read from a PDF, estimated or copied.
   - The first value stays. Only the document it was entered in corrects it, or
     the user explicitly replaces it (zeErsetzen). Nothing else changes it.
   - The wording may differ (lib/ze-task): the same work is filled in, entries
     that are only similar are offered to pick from (zeAuswahl). A picked or
     confirmed wording is stored as a row of its own that points to the entry
     (`varianteVon`), so it always gives that entry's current ZE.
   - Without a match the ZE stay empty. */

const norm = (s?: string) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

const zahl = (v?: string) => {
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** The vehicle as the memory compares it; null without Marke and Modell (nothing to match on). */
export function zeFahrzeug(v?: Partial<Vehicle>): ZeFahrzeug | null {
  const marke = norm(v?.marke), modell = norm(v?.modell);
  if (!v || !marke || !modell) return null;
  const ez = /^\d{4}/.test(v.erstzulassung ?? '') ? v.erstzulassung! : undefined;
  const vin = (v.chassisnummer ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return {
    marke, modell,
    motorcode: normMotorcode(v.motorcode) || undefined,
    motor: norm(v.motor) || undefined,
    jahr: ez ? parseInt(ez.slice(0, 4), 10) : undefined,
    erstzulassung: ez,
    getriebe: v.getriebe, antrieb: v.antrieb, achsantrieb: v.achsantrieb, steuertrieb: v.steuertrieb,
    vin: vin.length === 17 ? vin : undefined,
  };
}

/** The engine: its code, else its text. Undefined when neither is entered. */
const motorVon = (f: ZeFahrzeug) => f.motorcode ?? (f.motor && `text:${f.motor}`);

/** Attributes that change the work, besides Marke, Modell, engine and year. */
const MERKMALE = ['getriebe', 'antrieb', 'achsantrieb', 'steuertrieb'] as const;

/** One entry per task and vehicle configuration: identical vehicles share it.
    Without any engine data it belongs to the one vehicle only. */
export const zeId = (typ: ZeEintrag['typ'], task: string, f: ZeFahrzeug, vehicleId?: string) =>
  ['ze', typ, task, f.marke, f.modell, motorVon(f) ?? `fz:${f.vin ?? vehicleId ?? ''}`, f.jahr ?? '', ...MERKMALE.map((k) => f[k] ?? '')].join('|');

/** The very same car: same VIN, or the same vehicle record while not both have a (different) VIN. */
function gleichesAuto(e: ZeEintrag, f: ZeFahrzeug, vehicleId?: string): boolean {
  if (e.fz.vin && f.vin) return e.fz.vin === f.vin;
  return !!vehicleId && e.vehicleId === vehicleId;
}

/**
 * Whether a stored ZE applies to the vehicle (2 = the same car, 1 = another car
 * of the same configuration, 0 = no). Marke and Modell are always equal.
 * - Same car: data added since don't matter, but none may contradict.
 * - Another car: the same engine, and year, Getriebe, Antrieb, Antriebsart and
 *   Steuertrieb equal; one known on one side only is no match.
 */
function passt(e: ZeEintrag, f: ZeFahrzeug, vehicleId?: string): 0 | 1 | 2 {
  if (e.fz.marke !== f.marke || e.fz.modell !== f.modell) return 0;
  if (gleichesAuto(e, f, vehicleId)) {
    return (['motorcode', ...MERKMALE] as const).some((k) => e.fz[k] && f[k] && e.fz[k] !== f[k]) ? 0 : 2;
  }
  const motor = motorVon(f);
  if (!motor || motorVon(e.fz) !== motor || e.fz.jahr !== f.jahr) return 0;
  return MERKMALE.every((k) => (e.fz[k] || undefined) === (f[k] || undefined)) ? 1 : 0;
}

export interface ZeTreffer {
  ze: string;
  /** The entry whose ZE apply. */
  eintrag: ZeEintrag;
  /** The stored row whose wording matched: `eintrag` itself or a variant of it. */
  zeile: ZeEintrag;
  /** The wording is identical, the same work in other words, or the same except for a typo. */
  wortlaut: 'genau' | 'sinn' | 'tippfehler';
  /** "Gespeichert: 320 ZE für Subaru Levorg FB16 2017 (Offerte #12)". */
  hinweis: string;
}

const fzText = (f: ZeFahrzeug) =>
  [f.marke.length <= 3 ? f.marke.toUpperCase() : f.marke.replace(/^./, (c) => c.toUpperCase()), f.modell.replace(/^./, (c) => c.toUpperCase()), f.motorcode ?? f.motor, f.jahr].filter(Boolean).join(' ');

/** A stored row that applies to the vehicle, with the entry that gives its ZE. */
interface Kandidat { zeile: ZeEintrag; eintrag: ZeEintrag; rang: 1 | 2 }

/** All stored rows of the type that apply to the vehicle: the same car first,
    then the oldest. A variant only counts while its entry applies as well. */
function kandidaten(alle: ZeEintrag[], typ: ZeEintrag['typ'], f: ZeFahrzeug, vehicleId?: string): Kandidat[] {
  const liste: Kandidat[] = [];
  for (const zeile of alle) {
    if (zeile.typ !== typ) continue;
    const rang = passt(zeile, f, vehicleId);
    if (!rang) continue;
    const eintrag = zeile.varianteVon ? alle.find((x) => x.id === zeile.varianteVon) : zeile;
    if (!eintrag || eintrag.varianteVon || eintrag.typ !== typ || !zahl(eintrag.ze)) continue;
    if (eintrag !== zeile && !passt(eintrag, f, vehicleId)) continue;
    liste.push({ zeile, eintrag, rang });
  }
  return liste.sort((a, b) => b.rang - a.rang
    || (a.zeile.updatedAt === b.zeile.updatedAt ? (a.zeile.id < b.zeile.id ? -1 : 1) : a.zeile.updatedAt < b.zeile.updatedAt ? -1 : 1));
}

/**
 * The stored ZE for a line, or null: same type, matching vehicle (see passt)
 * and the same work. The identical wording comes first, then the same work in
 * other words, then one typo; within these the same car, then the oldest value.
 * Other wordings that disagree on the ZE give none: the user picks (zeAuswahl).
 */
export function zeFuer(alle: ZeEintrag[], typ: ZeEintrag['typ'], beschreibung: string, v?: Partial<Vehicle>): ZeTreffer | null {
  const task = normTask(beschreibung);
  const f = zeFahrzeug(v);
  if (task.length < 3 || !f) return null;
  const passende = kandidaten(alle, typ, f, v?.id);
  const treffer = ({ zeile, eintrag: e }: Kandidat, wortlaut: ZeTreffer['wortlaut']): ZeTreffer => ({
    ze: String(zahl(e.ze)), eintrag: e, zeile, wortlaut,
    hinweis: `Gespeichert: ${zahl(e.ze)} ZE für ${fzText(e.fz)}${e.quelle?.nr ? ` (${e.quelle.nr})` : ''}${e.task === task ? '' : ` – «${e.beschreibung}»`}`,
  });

  const genau = passende.find((k) => k.zeile.task === task);
  if (genau) return treffer(genau, 'genau');
  const text = arbeitstext(beschreibung, typ);
  for (const [stufe, wortlaut] of [[2, 'sinn'], [1, 'tippfehler']] as const) {
    const gleiche = passende.filter((k) => gleicheArbeit(text, arbeitstext(k.zeile.beschreibung, typ)) === stufe);
    if (!gleiche.length) continue;
    const [erste, ...weitere] = gleiche.filter((k) => k.rang === gleiche[0].rang);
    return weitere.some((k) => zahl(k.eintrag.ze) !== zahl(erste.eintrag.ze)) ? null : treffer(erste, wortlaut);
  }
  return null;
}

const MAX_AUSWAHL = 5;

/** Entries stored for the vehicle that are the same or similar work, best
    first, for the user to pick from. Stored values only. */
export function zeAuswahl(alle: ZeEintrag[], typ: ZeEintrag['typ'], beschreibung: string, v?: Partial<Vehicle>): ZeEintrag[] {
  const task = normTask(beschreibung);
  const f = zeFahrzeug(v);
  if (task.length < 3 || !f) return [];
  const text = arbeitstext(beschreibung, typ);
  const punkte = new Map<ZeEintrag, number>();
  for (const { zeile, eintrag } of kandidaten(alle, typ, f, v?.id)) {
    const p = zeile.task === task ? 2 : aehnlichkeit(text, arbeitstext(zeile.beschreibung, typ));
    if (p >= AEHNLICH_AB) punkte.set(eintrag, Math.max(p, punkte.get(eintrag) ?? 0));
  }
  // The sort is stable: equal points keep the order of kandidaten. Equal choices are listed once.
  const sortiert = [...punkte].sort((a, b) => b[1] - a[1]).map(([e]) => e);
  return sortiert.filter((e, i) => sortiert.findIndex((x) => x.task === e.task && zahl(x.ze) === zahl(e.ze)) === i).slice(0, MAX_AUSWAHL);
}

export interface ZeQuelle { art: 'offerte' | 'rechnung' | 'wartungsplan'; id?: string; nr?: string }

type Zeile = Pick<Position, 'typ' | 'beschreibung' | 'ze'> & { art?: string };

/** The part of a line the memory stores; null without ZE or task, and for Versand / Pauschale. */
function zeile(p: Zeile): { typ: ZeEintrag['typ']; task: string; beschreibung: string; ze: string } | null {
  const ze = zahl(p.ze);
  const beschreibung = ohneIntervall((p.beschreibung ?? '').trim());
  const task = normTask(beschreibung);
  return !ze || task.length < 3 || p.art ? null : { typ: p.typ, task, beschreibung, ze: String(ze) };
}

/** The stored value was entered in this very document (or this vehicle's
    Wartungsplan): changing it there is a correction. */
function gleicheQuelle(e: ZeEintrag, quelle: ZeQuelle, vehicleId?: string): boolean {
  if (!e.quelle || e.quelle.art !== quelle.art) return false;
  return quelle.art === 'wartungsplan' ? !!vehicleId && e.vehicleId === vehicleId : !!quelle.id && e.quelle.id === quelle.id;
}

/** Changing a line's ZE in this document corrects the stored entry: the same
    wording was entered here. Never through another wording, which may well be
    a different line of the same document. */
export const istKorrektur = (t: ZeTreffer, quelle: ZeQuelle, vehicleId?: string): boolean =>
  t.wortlaut === 'genau' && t.zeile === t.eintrag && gleicheQuelle(t.eintrag, quelle, vehicleId);

type Gelesen = NonNullable<ReturnType<typeof zeile>>;

/** A row as stored: the wording as entered, its canonical form and all vehicle data. */
function neueZeile(z: Gelesen, f: ZeFahrzeug, vehicleId: string | undefined, quelle: ZeQuelle, von?: string): ZeEintrag {
  const { kanon, tokens } = arbeitstext(z.beschreibung, z.typ);
  return { id: zeId(z.typ, z.task, f, vehicleId), ...z, kanon, tokens, fz: f, vehicleId, quelle, updatedAt: new Date().toISOString(), von };
}

/**
 * Rows to store after lines were saved for a vehicle. Only ZE typed by hand
 * (`zeManuell`): a task without a match is new; a stored value is corrected
 * only from its own source, otherwise the first one stays. Another wording
 * entered with the same ZE is stored as a variant. A task listed twice with
 * different ZE in the same document is ambiguous and not stored.
 */
export function zeLernen(positionen: Position[], v: Partial<Vehicle> | undefined, alle: ZeEintrag[], quelle: ZeQuelle, von?: string): ZeEintrag[] {
  const f = zeFahrzeug(v);
  if (!f) return [];
  const proTask = new Map<string, Gelesen | null>();
  for (const p of positionen) {
    const z = p.zeManuell ? zeile(p) : null;
    if (!z) continue;
    const key = `${z.typ}|${z.task}`;
    if (!proTask.has(key)) proTask.set(key, z);
    else if (proTask.get(key)?.ze !== z.ze) proTask.set(key, null);
  }
  const neu: ZeEintrag[] = [];
  for (const z of proTask.values()) {
    if (!z) continue;
    const t = zeFuer(alle, z.typ, z.beschreibung, v);
    const e = neueZeile(z, f, v?.id, quelle, von);
    if (!t) {
      // Two wordings of one new task with the same ZE: the second is a variant of the first.
      const text = arbeitstext(z.beschreibung, z.typ);
      const erste = neu.find((x) => !x.varianteVon && x.typ === z.typ && x.ze === z.ze && gleicheArbeit(arbeitstext(x.beschreibung, x.typ), text) === 2);
      neu.push(erste ? { ...e, varianteVon: erste.id } : e);
    } else if (t.ze === z.ze) {
      if (t.wortlaut !== 'genau') neu.push({ ...e, varianteVon: t.eintrag.id });
    } else if (istKorrektur(t, quelle, v?.id)) {
      neu.push({ ...t.eintrag, ze: z.ze, updatedAt: e.updatedAt, von });
    }
  }
  return neu;
}

/** The user explicitly confirmed a line's ZE for this vehicle: a new entry, or
    the stored one with the new value. A wording that only was a variant (or a
    typo) gets its own entry, so the entry it pointed to keeps its ZE. Null when
    there is nothing to store. */
export function zeErsetzen(p: Zeile, v: Partial<Vehicle> | undefined, alle: ZeEintrag[], quelle: ZeQuelle, von?: string): ZeEintrag | null {
  const f = zeFahrzeug(v);
  const z = zeile(p);
  if (!f || !z) return null;
  const t = zeFuer(alle, z.typ, z.beschreibung, v);
  const neu = neueZeile(z, f, v?.id, quelle, von);
  if (t && t.zeile === t.eintrag && t.wortlaut !== 'tippfehler') return { ...t.eintrag, ze: z.ze, quelle, updatedAt: neu.updatedAt, von };
  return t?.wortlaut === 'genau' ? { ...neu, id: t.zeile.id } : neu;
}

/** The user picked a stored entry for a line: its wording becomes a variant of
    that entry. A wording with its own entry keeps it (the pick then applies to
    the line only); one that is a variant already follows the new pick. */
export function zeVariante(
  p: Pick<Position, 'typ' | 'beschreibung'>, ziel: ZeEintrag, v: Partial<Vehicle> | undefined, alle: ZeEintrag[], quelle: ZeQuelle, von?: string,
): ZeEintrag | null {
  const f = zeFahrzeug(v);
  const z = zeile({ typ: p.typ, beschreibung: p.beschreibung, ze: ziel.ze });
  if (!f || !z || ziel.varianteVon || ziel.typ !== z.typ) return null;
  const neu = { ...neueZeile(z, f, v?.id, quelle, von), varianteVon: ziel.id };
  const t = zeFuer(alle, z.typ, z.beschreibung, v);
  if (t?.wortlaut !== 'genau') return neu;
  return t.zeile === t.eintrag || t.eintrag.id === ziel.id ? null : { ...neu, id: t.zeile.id };
}

type AutoZeile = { beschreibung: string; ze?: string; zeAuto?: boolean; zeHint?: string; zeManuell?: boolean };

/**
 * A form row after its description (or vehicle) changed: a ZE that is already
 * there stays as it is; otherwise the stored ZE for the task and vehicle is
 * filled in (`zeAuto`), and a ZE filled in that way is cleared again when
 * nothing matches any more. Never invents a value.
 */
export function zeAutomatisch<R extends AutoZeile>(r: R, typ: ZeEintrag['typ'], alle: ZeEintrag[], v?: Partial<Vehicle>): R {
  if (zahl(r.ze) && !r.zeAuto) return r;
  const t = zeFuer(alle, typ, r.beschreibung, v);
  if (t) {
    if (r.zeAuto && r.ze === t.ze && r.zeHint === t.hinweis) return r;
    return { ...r, ze: t.ze, zeAuto: true, zeHint: t.hinweis, zeManuell: undefined };
  }
  return r.zeAuto ? { ...r, ze: '', zeAuto: false, zeHint: '', zeManuell: undefined } : r;
}

/** "KI-Fehler" was stored as a line's hint by earlier versions. */
export const ohneAltenFehler = (hint?: string): string => (!hint || hint === 'KI-Fehler' ? '' : hint);

/**
 * Offerte from the Wartungsplan: Arbeit lines still without ZE get the ZE
 * stored for the task and vehicle. Lines of an item whose material already
 * carries ZE stay as they are (the work is billed with the part, never twice);
 * nothing is added, and without a match the ZE stays empty.
 */
export function mitGelernterArbeitZe(positionen: Position[], alle: ZeEintrag[], v?: Partial<Vehicle>): { positionen: Position[]; gefuellt: number } {
  const zeImMaterial = new Set(positionen.filter((p) => p.typ === 'material' && p.wartung && zahl(p.ze)).map((p) => p.wartung!));
  let gefuellt = 0;
  const neu = positionen.map((p): Position => {
    if (p.typ !== 'arbeit' || zahl(p.ze) || (p.wartung && zeImMaterial.has(p.wartung))) return p;
    const t = zeFuer(alle, 'arbeit', p.beschreibung, v);
    if (!t) return p;
    gefuellt++;
    return { ...p, ze: t.ze, zeHint: t.hinweis, preis: zeBetrag(zahl(t.ze)).toFixed(2) };
  });
  return { positionen: neu, gefuellt };
}
