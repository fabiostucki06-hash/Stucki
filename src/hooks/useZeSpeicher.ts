import type { Dispatch, SetStateAction } from 'react';
import type { ArbeitRow, MaterialRow } from '../components/ui/DocForm';
import { useApp } from '../context/AppContext';
import { zeBetrag } from '../lib/ze';
import { gleicheQuelle, zeFahrzeug, zeFuer, type ZeQuelle } from '../lib/ze-memory';
import type { Vehicle } from '../types';

export interface ZeSpeicher {
  /** ✦ on an Arbeit line: fills in the stored ZE, or says why there are none. */
  suchen: (i: number) => void;
  /** Set when a line's ZE differ from the stored ones or aren't stored: what
      applies, and the label of the action that stores them. */
  status: (p: ArbeitRow | MaterialRow) => { text: string; aktion: string } | null;
  /** Explicitly stores a line's ZE for the vehicle. */
  speichern: (p: ArbeitRow | MaterialRow) => void;
}

/**
 * Stored ZE (lib/ze-memory) in the Offerte and Rechnung form. Only what the
 * workshop entered: no AI, no internet search. Without a match the ZE stay
 * empty, to be entered by hand once.
 */
export function useZeSpeicher(
  arbeit: ArbeitRow[], setArbeit: Dispatch<SetStateAction<ArbeitRow[]>>, vehicle: Vehicle | undefined, dokument: ZeQuelle,
): ZeSpeicher {
  const { zeEintraege, zeBestaetigen } = useApp();

  function suchen(i: number) {
    const pos = arbeit[i];
    if (!pos?.beschreibung.trim()) return;
    const setRow = (patch: Partial<ArbeitRow>) => setArbeit((a) => a.map((p, j) => (j === i ? { ...p, ...patch } : p)));
    const melden = (zeMeldung: string) => setRow({ zeMeldung });

    if (parseFloat(pos.ze) > 0 && !pos.zeAuto) return melden('Die eingetragenen ZE bleiben. Für gespeicherte ZE zuerst das Feld leeren.');
    if (!vehicle) return melden('Kein Fahrzeug gewählt – ZE werden pro Fahrzeug gespeichert.');
    if (!zeFahrzeug(vehicle)) return melden('Beim Fahrzeug fehlt Marke oder Modell – ohne diese werden keine ZE gespeichert.');
    const t = zeFuer(zeEintraege, 'arbeit', pos.beschreibung, vehicle);
    if (!t) return melden('Für diese Arbeit an diesem Fahrzeug sind noch keine ZE gespeichert. Bitte einmal von Hand eintragen.');
    setRow({ ze: t.ze, zeAuto: true, zeManuell: undefined, zeHint: t.hinweis, zeMeldung: undefined, preis: zeBetrag(parseFloat(t.ze)).toFixed(2) });
  }

  function status(p: ArbeitRow | MaterialRow) {
    const ze = parseFloat(p.ze ?? '');
    if (!(ze > 0) || p.beschreibung.trim().length < 3 || !vehicle || !zeFahrzeug(vehicle)) return null;
    const t = zeFuer(zeEintraege, p.typ, p.beschreibung, vehicle);
    if (!t) return p.zeManuell ? null : { text: 'Diese ZE sind nicht gespeichert.', aktion: 'Für dieses Fahrzeug speichern' };
    // Same value, or a correction in the document it was entered in (stored with the next save).
    if (parseFloat(t.ze) === ze || (p.zeManuell && gleicheQuelle(t.eintrag, dokument, vehicle.id))) return null;
    const nr = t.eintrag.quelle?.nr;
    return { text: `Gespeichert bleiben ${t.ze} ZE${nr ? ` (${nr})` : ''}.`, aktion: `Künftig ${ze} ZE verwenden` };
  }

  function speichern(p: ArbeitRow | MaterialRow) {
    if (vehicle) void zeBestaetigen(p, vehicle, dokument);
  }

  return { suchen, status, speichern };
}
