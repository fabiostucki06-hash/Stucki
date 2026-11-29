import { normMotorcode } from './wartung';
import { zeBetrag } from './ze';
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
   - Without a match the ZE stay empty. */

const INTERVALL_ZUSATZ = /\s*\(Intervall [^)]*\)\s*$/;

const norm = (s?: string) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** "Bremsflüssigkeit wechseln (Intervall 2 Jahre)" → "bremsfluessigkeit wechseln". */
export function normTask(s: string): string {
  return s.replace(INTERVALL_ZUSATZ, '').toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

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
  eintrag: ZeEintrag;
  /** "Gespeichert: 320 ZE für Subaru Levorg FB16 2017 (Offerte #12)". */
  hinweis: string;
}

const fzText = (f: ZeFahrzeug) =>
  [f.marke.length <= 3 ? f.marke.toUpperCase() : f.marke.replace(/^./, (c) => c.toUpperCase()), f.modell.replace(/^./, (c) => c.toUpperCase()), f.motorcode ?? f.motor, f.jahr].filter(Boolean).join(' ');

/** The stored ZE for a line, or null: same type and task, matching vehicle
    (see passt). The same car comes first, then the oldest value. */
export function zeFuer(alle: ZeEintrag[], typ: ZeEintrag['typ'], beschreibung: string, v?: Partial<Vehicle>): ZeTreffer | null {
  const task = normTask(beschreibung);
  const f = zeFahrzeug(v);
  if (task.length < 3 || !f) return null;
  let best: { e: ZeEintrag; rang: number } | null = null;
  for (const e of alle) {
    if (e.typ !== typ || e.task !== task || !zahl(e.ze)) continue;
    const rang = passt(e, f, v?.id);
    if (!rang) continue;
    if (!best || rang > best.rang || (rang === best.rang && (e.updatedAt < best.e.updatedAt || (e.updatedAt === best.e.updatedAt && e.id < best.e.id)))) {
      best = { e, rang };
    }
  }
  if (!best) return null;
  const { e } = best;
  return { ze: String(zahl(e.ze)), eintrag: e, hinweis: `Gespeichert: ${zahl(e.ze)} ZE für ${fzText(e.fz)}${e.quelle?.nr ? ` (${e.quelle.nr})` : ''}` };
}

export interface ZeQuelle { art: 'offerte' | 'rechnung' | 'wartungsplan'; id?: string; nr?: string }

type Zeile = Pick<Position, 'typ' | 'beschreibung' | 'ze'> & { art?: string };

/** The part of a line the memory stores; null without ZE or task, and for Versand / Pauschale. */
function zeile(p: Zeile): { typ: ZeEintrag['typ']; task: string; beschreibung: string; ze: string } | null {
  const ze = zahl(p.ze);
  const beschreibung = (p.beschreibung ?? '').trim().replace(INTERVALL_ZUSATZ, '');
  const task = normTask(beschreibung);
  return !ze || task.length < 3 || p.art ? null : { typ: p.typ, task, beschreibung, ze: String(ze) };
}

/** The stored value was entered in this very document (or this vehicle's
    Wartungsplan): changing it there is a correction. */
export function gleicheQuelle(e: ZeEintrag, quelle: ZeQuelle, vehicleId?: string): boolean {
  if (!e.quelle || e.quelle.art !== quelle.art) return false;
  return quelle.art === 'wartungsplan' ? !!vehicleId && e.vehicleId === vehicleId : !!quelle.id && e.quelle.id === quelle.id;
}

/**
 * Entries to store after lines were saved for a vehicle. Only ZE typed by hand
 * (`zeManuell`): a task without a match is new; a stored value is corrected
 * only from its own source, otherwise the first one stays. A task listed twice
 * with different ZE in the same document is ambiguous and not stored.
 */
export function zeLernen(positionen: Position[], v: Partial<Vehicle> | undefined, alle: ZeEintrag[], quelle: ZeQuelle, von?: string): ZeEintrag[] {
  const f = zeFahrzeug(v);
  if (!f) return [];
  const proTask = new Map<string, ReturnType<typeof zeile>>();
  for (const p of positionen) {
    const z = p.zeManuell ? zeile(p) : null;
    if (!z) continue;
    const key = `${z.typ}|${z.task}`;
    if (!proTask.has(key)) proTask.set(key, z);
    else if (proTask.get(key)?.ze !== z.ze) proTask.set(key, null);
  }
  const updatedAt = new Date().toISOString();
  const neu: ZeEintrag[] = [];
  for (const z of proTask.values()) {
    if (!z) continue;
    const alt = zeFuer(alle, z.typ, z.beschreibung, v);
    if (!alt) neu.push({ id: zeId(z.typ, z.task, f, v?.id), ...z, fz: f, vehicleId: v?.id, quelle, updatedAt, von });
    else if (alt.ze !== z.ze && gleicheQuelle(alt.eintrag, quelle, v?.id)) neu.push({ ...alt.eintrag, ze: z.ze, updatedAt, von });
  }
  return neu;
}

/** The user explicitly confirmed a line's ZE for this vehicle: a new entry, or
    the stored one with the new value. Null when there is nothing to store. */
export function zeErsetzen(p: Zeile, v: Partial<Vehicle> | undefined, alle: ZeEintrag[], quelle: ZeQuelle, von?: string): ZeEintrag | null {
  const f = zeFahrzeug(v);
  const z = zeile(p);
  if (!f || !z) return null;
  const alt = zeFuer(alle, z.typ, z.beschreibung, v)?.eintrag;
  const updatedAt = new Date().toISOString();
  return alt
    ? { ...alt, ze: z.ze, quelle, updatedAt, von }
    : { id: zeId(z.typ, z.task, f, v?.id), ...z, fz: f, vehicleId: v?.id, quelle, updatedAt, von };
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
