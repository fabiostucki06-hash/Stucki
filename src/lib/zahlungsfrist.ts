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
/** Everything the due date and its countdown are worked out from. */
export type FristAngaben = FristFelder & Pick<Rechnung, 'status'>;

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
export function fristTage(r: Pick<Rechnung, 'zahlungsFrist' | 'zahlungsbedingung'>): number | null {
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
export function tageBisFaellig(r: FristAngaben, heute = heuteIso()): number | undefined {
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
   An Auftrag and its Rechnungen share one Versendedatum. A change on either
   side is written to all of them (AppContext). With a linked Rechnung, the
   Auftrag reads the date from there: saving an Auftrag opened earlier can't
   bring an old date back. Its own copy counts without a linked Rechnung.
   While no date is entered, each document counts from its own Erstelldatum. */

type AuftragLink = Pick<Order, 'id' | 'offertId'>;

/** The Rechnungen of an Auftrag, newest first, without cancelled ones. Linked by
    the Auftrag itself, otherwise by the Offerte both were created from. */
export function rechnungenZuAuftrag(o: AuftragLink, rechnungen: Rechnung[]): Rechnung[] {
  return rechnungen
    .filter((r) => r.status !== 'storniert' && (r.auftragId ? r.auftragId === o.id : !!r.offertId && r.offertId === o.offertId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/** The linked Rechnungen sharing the Auftrag's Versendedatum. An Anzahlungsrechnung
    only until there is a Rechnung or Schlussrechnung: it was sent earlier and
    keeps its date, which must not start the term of the later one. */
export function versandRechnungen(o: AuftragLink, rechnungen: Rechnung[]): Rechnung[] {
  const alle = rechnungenZuAuftrag(o, rechnungen);
  const ohneAnzahlung = alle.filter((r) => r.art !== 'anzahlung');
  return ohneAnzahlung.length ? ohneAnzahlung : alle;
}

/** The Versendedatum entered for an Auftrag, if any. */
export function auftragVersendetAm(o: AuftragLink & Pick<Order, 'versendetAm'>, rechnungen: Rechnung[]): string | undefined {
  const verknuepft = versandRechnungen(o, rechnungen);
  const mitDatum = verknuepft.length ? verknuepft.find((r) => istDatum(r.versendetAm)) : o;
  return istDatum(mitDatum?.versendetAm) ? mitDatum.versendetAm : undefined;
}

/** The Versendedatum a new Rechnung for this Auftrag starts with: the Auftrag's,
    unless that is the one of an Anzahlungsrechnung. */
export function versandFuerNeueRechnung(o: Order | undefined, rechnungen: Rechnung[]): string | undefined {
  if (!o || versandRechnungen(o, rechnungen).some((r) => r.art === 'anzahlung')) return undefined;
  return auftragVersendetAm(o, rechnungen);
}

/** Ids of all documents sharing their Versendedatum with the given one, including itself. */
export function versandGruppe(start: { orderId?: string; rechnungId?: string }, orders: Order[], rechnungen: Rechnung[]) {
  const os = new Set(start.orderId ? [start.orderId] : []);
  const rs = new Set(start.rechnungId ? [start.rechnungId] : []);
  for (let vorher = -1; vorher !== os.size + rs.size;) {
    vorher = os.size + rs.size;
    for (const o of orders) {
      const verknuepft = versandRechnungen(o, rechnungen);
      if (!os.has(o.id) && !verknuepft.some((r) => rs.has(r.id))) continue;
      os.add(o.id);
      verknuepft.forEach((r) => rs.add(r.id));
    }
  }
  return { orders: [...os], rechnungen: [...rs] };
}

/** Whether a linked Rechnung sets the payment term; otherwise the Auftrag's own counts. */
export const fristVonRechnung = (o: AuftragLink, rechnungen: Rechnung[]): boolean =>
  versandRechnungen(o, rechnungen).some((r) => fristTage(r) != null);

/** Payment data of an Auftrag, for the same calculations as a Rechnung: counted
    from its Versendedatum or else its Erstelldatum. The term is the one of the
    linked Rechnung (the shortest unpaid one), otherwise its own. The countdown
    runs while payment is awaited, until the linked Rechnungen are paid. */
export function auftragFrist(o: Order, rechnungen: Rechnung[]): FristAngaben {
  const mitFrist = versandRechnungen(o, rechnungen).filter((r) => fristTage(r) != null);
  const offen = mitFrist.filter((r) => r.status !== 'bezahlt');
  const tage = mitFrist.length
    ? Math.min(...(offen.length ? offen : mitFrist).map((r) => fristTage(r)!))
    : fristTage({ zahlungsFrist: o.zahlungsFrist }) ?? 0;
  const laeuft = o.status === 'zahlung_versendet' && (!mitFrist.length || offen.length > 0);
  return {
    versendetAm: auftragVersendetAm(o, rechnungen), createdAt: o.createdAt,
    zahlungsFrist: String(tage), status: laeuft ? 'versendet' : 'bezahlt',
  };
}
