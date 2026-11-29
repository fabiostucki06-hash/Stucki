import { useRef, type Dispatch, type SetStateAction } from 'react';
import type { ArbeitRow } from '../components/ui/DocForm';
import { useApp } from '../context/AppContext';
import { zeBetrag } from '../lib/ze';
import { zeBelegtSuchen, zeLookupFehlt } from '../lib/ze-lookup';
import { zeFuer } from '../lib/ze-memory';
import type { Vehicle } from '../types';

const VON_HAND = 'Bitte ZE von Hand eintragen.';

/**
 * The ✦ button of an Arbeit line (Offerte and Rechnung form): first the ZE the
 * workshop stored for this task and vehicle, then a published labour time with
 * a checked source (api/ze-lookup). Every other outcome leaves the ZE as they
 * are and says why under the line (`zeMeldung`); nothing is estimated.
 */
export function useZeSuche(arbeit: ArbeitRow[], setArbeit: Dispatch<SetStateAction<ArbeitRow[]>>, vehicle: Vehicle | undefined) {
  const { zeEintraege } = useApp();
  // The vehicle as it is when an answer arrives.
  const fzRef = useRef(vehicle);
  fzRef.current = vehicle;

  return async (i: number) => {
    const pos = arbeit[i];
    if (!pos?.beschreibung.trim() || pos.zeLoading) return;
    const setRow = (patch: Partial<ArbeitRow>) => setArbeit((a) => a.map((p, j) => (j === i ? { ...p, ...patch } : p)));
    const melden = (zeMeldung: string) => setRow({ zeMeldung });

    if (parseFloat(pos.ze) > 0 && !pos.zeAuto && !pos.zeKI) {
      return melden('Die eingetragenen ZE bleiben. Zum Suchen zuerst das ZE-Feld leeren.');
    }
    if (!vehicle) return melden('Kein Fahrzeug gewählt – ohne Fahrzeug ist keine ZE-Suche möglich.');

    const t = zeFuer(zeEintraege, 'arbeit', pos.beschreibung, vehicle);
    if (t) {
      return setRow({ ze: t.ze, zeAuto: true, zeKI: false, zeHint: t.hinweis, zeMeldung: undefined, preis: zeBetrag(parseFloat(t.ze)).toFixed(2) });
    }
    const fehlt = zeLookupFehlt(vehicle);
    if (fehlt.length) return melden(`Keine gespeicherten ZE. Für die Suche fehlt beim Fahrzeug: ${fehlt.join(', ')}.`);

    setRow({ zeLoading: true, zeMeldung: 'Keine gespeicherten ZE – belegte Arbeitszeit wird gesucht…' });
    let ergebnis: Partial<ArbeitRow>;
    try {
      const b = await zeBelegtSuchen(pos.beschreibung, vehicle);
      ergebnis = b
        ? { ze: String(b.ze), zeKI: true, zeAuto: false, zeHint: `${b.quelleText}: «${b.zitat}» (${b.quelleUrl})`, zeMeldung: undefined, preis: zeBetrag(b.ze).toFixed(2) }
        : { zeMeldung: `Keine gespeicherten ZE und keine belegte Arbeitszeit gefunden. ${VON_HAND}` };
    } catch (e) {
      console.error('[ZE-Suche]', e);
      ergebnis = { zeMeldung: `ZE-Suche fehlgeschlagen: ${e instanceof Error ? e.message : 'unbekannter Fehler'}` };
    }
    const fz = fzRef.current;
    const gleichesFz = JSON.stringify(fz && { ...fz, service: undefined }) === JSON.stringify({ ...vehicle, service: undefined });
    setArbeit((a) => a.map((p, j) => {
      // Replaced meanwhile (import from an Auftrag / Offerte): not this line's answer.
      if (j !== i || !p.zeLoading) return p;
      if (p.beschreibung !== pos.beschreibung || p.ze !== pos.ze || !gleichesFz) {
        return { ...p, zeLoading: false, zeMeldung: 'Arbeit, ZE oder Fahrzeug wurde während der Suche geändert – Ergebnis nicht übernommen.' };
      }
      return { ...p, ...ergebnis, zeLoading: false };
    }));
  };
}
