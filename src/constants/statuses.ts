import type { Offerte, OfferteStatus, OrderStatus } from '../types';

export interface StatusConfig {
  label: string;
  short: string;
  sysColor: string;
}

export const SC: Record<OrderStatus, StatusConfig> = {
  aufnahme:             { label: 'Aufnahme',           short: 'Aufnahme', sysColor: 'indigo' },
  offerte_versendet:    { label: 'Offerte versendet',   short: 'Offerte',  sysColor: 'orange' },
  offerte_bestaetigt:   { label: 'Offerte bestätigt',   short: 'Bestätigt',sysColor: 'green'  },
  teile_arbeit:         { label: 'Teile & Arbeit',      short: 'Arbeit',   sysColor: 'blue'   },
  zahlung_versendet:    { label: 'Zahlung versendet',   short: 'Zahlung',  sysColor: 'orange' },
  zahlung_erhalten:     { label: 'Zahlung erhalten',    short: 'Bezahlt',  sysColor: 'purple' },
  abgeschlossen:        { label: 'Abgeschlossen',       short: 'Fertig',   sysColor: 'gray'   },
};

export const SO: OrderStatus[] = [
  'aufnahme',
  'offerte_versendet',
  'offerte_bestaetigt',
  'teile_arbeit',
  'zahlung_versendet',
  'zahlung_erhalten',
  'abgeschlossen',
];

/** Offerte statuses with label and colour, in display order. */
export const OFFERTE_STATUS: Record<OfferteStatus, { label: string; color: string }> = {
  entwurf:       { label: 'Entwurf',       color: 'var(--label2)' },
  versendet:     { label: 'Versendet',     color: 'var(--orange)' },
  bestellt:      { label: 'Bestellt',      color: 'var(--accent-text)' },
  abgeschlossen: { label: 'Abgeschlossen', color: 'var(--green)' },
  abgelehnt:     { label: 'Abgelehnt',     color: 'var(--red)' },
};

export const OFFERTE_STATUS_LISTE = Object.keys(OFFERTE_STATUS) as OfferteStatus[];

/** The customer ordered it; stays true once it is completed. Such an Offerte
    has an Auftragsbestätigung and its parts can be ordered. */
export const istBestellt = (o: Pick<Offerte, 'status'>): boolean => o.status === 'bestellt' || o.status === 'abgeschlossen';

/** Offerten stored with the former status "Angenommen" (also by an app version
    still open on another device) are "Bestellt". Applied to every Offerte read
    from the database; the new value is stored with its next save. */
export const mitAktuellemStatus = (o: Offerte): Offerte =>
  (o.status as string) === 'angenommen' ? { ...o, status: 'bestellt' } : o;
