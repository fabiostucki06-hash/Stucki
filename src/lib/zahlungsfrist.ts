import type { Order, Rechnung } from '../types';

/** Payment term (days) used and printed when a Rechnung carries none. */
export const STANDARD_FRIST = '10';

const TAG_MS = 86_400_000;

/** Calendar days as UTC midnight, so neither the time zone nor the change
    to summer time can move a due date by a day. */
const alsUtc = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const alsIso = (utc: number): string => new Date(utc).toISOString().slice(0, 10);

/** A complete, real calendar date (yyyy-mm-dd). Rejects the intermediate years
    a date input reports while the year is typed ("0002", "0202"). */
export function istDatum(v?: string | null): v is string {
  if (!v || !/^20\d{2}-\d{2}-\d{2}$/.test(v)) return false;
  const t = alsUtc(v);
  return !Number.isNaN(t) && alsIso(t) === v;
}

/** Today's date on this device (yyyy-mm-dd). */
export function heuteIso(d = new Date()): string {
  return alsIso(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

type FristFelder = Pick<Rechnung, 'versendetAm' | 'createdAt' | 'zahlungsFrist' | 'zahlungsbedingung'>;

/** Erstelldatum as a calendar day (yyyy-mm-dd), the same day "Erstellt" shows. */
export function erstelltAm(r: Pick<Rechnung, 'createdAt'>): string | undefined {
  if (istDatum(r.createdAt)) return r.createdAt;
  const d = new Date(r.createdAt);
  return Number.isNaN(d.getTime()) ? undefined : heuteIso(d);
}

/** The date a Rechnung counts as sent: the entered Versendedatum, otherwise the
    Erstelldatum. Never stored, so clearing the Versendedatum goes back to it. */
export function wirksamVersendetAm(r: Pick<Rechnung, 'versendetAm' | 'createdAt'>): string | undefined {
  return istDatum(r.versendetAm) ? r.versendetAm : erstelltAm(r);
}

/** Payment term in days; null when there is none (Vorkasse: "0"). Free-text
    payment terms replace the standard term, not one entered explicitly. */
export function fristTage(r: FristFelder): number | null {
  const standard = r.zahlungsbedingung?.trim() ? '' : STANDARD_FRIST;
  const n = parseInt(r.zahlungsFrist?.trim() || standard, 10);
  return n > 0 ? n : null;
}

/** Versendedatum (Erstelldatum while none is entered) + Zahlungsfrist. */
export function berechneFaelligAm(r: FristFelder): string | undefined {
  const tage = fristTage(r);
  const ab = wirksamVersendetAm(r);
  if (!ab || tage == null) return undefined;
  const t = alsUtc(ab) + tage * TAG_MS;
  return t < Date.UTC(10000, 0, 1) ? alsIso(t) : undefined;
}

/** Days until the due date of an unpaid Rechnung (0 = due today, negative =
    overdue). Undefined without a due date, or once paid or cancelled. */
export function tageBisFaellig(r: FristFelder & Pick<Rechnung, 'status'>, heute = heuteIso()): number | undefined {
  const f = berechneFaelligAm(r);
  if (!f || r.status === 'bezahlt' || r.status === 'storniert') return undefined;
  return Math.round((alsUtc(f) - alsUtc(heute)) / TAG_MS);
}

/** "noch 5 Tage" / "heute fällig" / "3 Tage überfällig". */
export function fristText(tage: number): string {
  if (tage === 0) return 'heute fällig';
  const n = Math.abs(tage);
  const t = `${n} ${n === 1 ? 'Tag' : 'Tage'}`;
  return tage > 0 ? `noch ${t}` : `${t} überfällig`;
}

/* ── Auftrag ──
   An Auftrag stores no Versendedatum of its own: it shows the one of its
   Rechnung(en), worked out when read. Setting, changing or clearing the date on
   the Rechnung therefore always reaches the Auftrag, on every device, and
   saving an Auftrag can't bring an old date back. */

type AuftragLink = Pick<Order, 'id' | 'offertId'>;

/** The Rechnungen of an Auftrag, newest first, without cancelled ones. Linked by
    the Auftrag itself, otherwise by the Offerte both were created from. */
export function rechnungenZuAuftrag(o: AuftragLink, rechnungen: Rechnung[]): Rechnung[] {
  return rechnungen
    .filter((r) => r.status !== 'storniert' && (r.auftragId ? r.auftragId === o.id : !!r.offertId && r.offertId === o.offertId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/** Payment deadline of an Auftrag according to its Rechnungen: the days left on
    the unpaid one due first, no `resttage` once all are paid. Undefined when no
    Rechnung with a due date is linked; then the Auftrag's own term counts. */
export function auftragFrist(o: AuftragLink, rechnungen: Rechnung[]): { resttage?: number } | undefined {
  const mitFrist = rechnungenZuAuftrag(o, rechnungen).filter((r) => berechneFaelligAm(r));
  if (!mitFrist.length) return undefined;
  const offen = mitFrist.map((r) => tageBisFaellig(r)).filter((t): t is number => t !== undefined);
  return { resttage: offen.length ? Math.min(...offen) : undefined };
}
