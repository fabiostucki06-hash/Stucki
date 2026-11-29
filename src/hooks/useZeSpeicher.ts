import type { Dispatch, SetStateAction } from 'react';
import type { ArbeitRow, MaterialRow } from '../components/ui/DocForm';
import { useApp } from '../context/AppContext';
import { materialPreis, zeBetrag } from '../lib/ze';
import { istKorrektur, zeAuswahl, zeFahrzeug, zeFuer, type ZeQuelle } from '../lib/ze-memory';
import type { Vehicle, ZeEintrag } from '../types';

export interface ZeSpeicher {
  /** ✦ on an Arbeit line: fills in the stored ZE, or says why there are none. */
  suchen: (i: number) => void;
  /** Set when a line's ZE differ from the stored ones or aren't stored: what
      applies, and the label of the action that stores them. */
  status: (p: ArbeitRow | MaterialRow) => { text: string; aktion: string } | null;
  /** A line without ZE: the stored entries for the same or similar work to pick from. */
  auswahl: (p: ArbeitRow | MaterialRow) => ZeEintrag[];
  /** Takes a picked entry's ZE and remembers the line's wording for it. */
  waehlen: (p: ArbeitRow | MaterialRow, i: number, e: ZeEintrag) => void;
  /** Explicitly stores a line's ZE for the vehicle. */
  speichern: (p: ArbeitRow | MaterialRow) => void;
}

/**
 * Stored ZE (lib/ze-memory) in the Offerte and Rechnung form. Only what the
 * workshop entered: no AI, no internet search. Entries for similar work are
 * only offered; without a match the ZE stay empty, to be entered by hand once.
 */
export function useZeSpeicher(
  arbeit: ArbeitRow[], setArbeit: Dispatch<SetStateAction<ArbeitRow[]>>,
  setMaterial: Dispatch<SetStateAction<MaterialRow[]>>, vehicle: Vehicle | undefined, dokument: ZeQuelle,
): ZeSpeicher {
  const { zeEintraege, zeBestaetigen, zeVarianteMerken } = useApp();

  function suchen(i: number) {
    const pos = arbeit[i];
    if (!pos?.beschreibung.trim()) return;
    const setRow = (patch: Partial<ArbeitRow>) => setArbeit((a) => a.map((p, j) => (j === i ? { ...p, ...patch } : p)));
    const melden = (zeMeldung: string) => setRow({ zeMeldung });

    if (parseFloat(pos.ze) > 0 && !pos.zeAuto) return melden('Die eingetragenen ZE bleiben. Für gespeicherte ZE zuerst das Feld leeren.');
    if (!vehicle) return melden('Kein Fahrzeug gewählt – ZE werden pro Fahrzeug gespeichert.');
    if (!zeFahrzeug(vehicle)) return melden('Beim Fahrzeug fehlt Marke oder Modell – ohne diese werden keine ZE gespeichert.');
    const t = zeFuer(zeEintraege, 'arbeit', pos.beschreibung, vehicle);
    if (!t && auswahl(pos).length) return melden('Keine eindeutigen ZE gespeichert. Bitte einen Eintrag auswählen oder die ZE von Hand eintragen.');
    if (!t) return melden('Für diese Arbeit an diesem Fahrzeug sind noch keine ZE gespeichert. Bitte einmal von Hand eintragen.');
    setRow({ ze: t.ze, zeAuto: true, zeManuell: undefined, zeHint: t.hinweis, zeMeldung: undefined, preis: zeBetrag(parseFloat(t.ze)).toFixed(2) });
  }

  function status(p: ArbeitRow | MaterialRow) {
    const ze = parseFloat(p.ze ?? '');
    if (!(ze > 0) || p.beschreibung.trim().length < 3 || !vehicle || !zeFahrzeug(vehicle)) return null;
    const t = zeFuer(zeEintraege, p.typ, p.beschreibung, vehicle);
    if (!t) return p.zeManuell ? null : { text: 'Diese ZE sind nicht gespeichert.', aktion: 'Für dieses Fahrzeug speichern' };
    // Same value, or a correction in the document it was entered in (stored with the next save).
    if (parseFloat(t.ze) === ze || (p.zeManuell && istKorrektur(t, dokument, vehicle.id))) return null;
    const nr = t.eintrag.quelle?.nr;
    return { text: `Gespeichert bleiben ${t.ze} ZE${nr ? ` (${nr})` : ''}.`, aktion: `Künftig ${ze} ZE verwenden` };
  }

  function auswahl(p: ArbeitRow | MaterialRow): ZeEintrag[] {
    // "0" was entered on purpose: no ZE on this line.
    return String(p.ze ?? '').trim() || !vehicle ? [] : zeAuswahl(zeEintraege, p.typ, p.beschreibung, vehicle);
  }

  function waehlen(p: ArbeitRow | MaterialRow, i: number, e: ZeEintrag) {
    if (!vehicle) return;
    const ze = String(parseFloat(e.ze));
    const neu = { ze, zeAuto: true, zeManuell: undefined, zeHint: `Ausgewählt: ${ze} ZE – «${e.beschreibung}»${e.quelle?.nr ? ` (${e.quelle.nr})` : ''}` };
    if (p.typ === 'arbeit') {
      setArbeit((a) => a.map((r, j) => (j === i ? { ...r, ...neu, zeMeldung: undefined, preis: zeBetrag(parseFloat(ze)).toFixed(2) } : r)));
    } else {
      setMaterial((m) => m.map((r, j) => { const q = { ...r, ...neu }; return j === i ? { ...q, preis: materialPreis(q) } : r; }));
    }
    void zeVarianteMerken(p, e, vehicle, dokument);
  }

  function speichern(p: ArbeitRow | MaterialRow) {
    if (vehicle) void zeBestaetigen(p, vehicle, dokument);
  }

  return { suchen, status, auswahl, waehlen, speichern };
}
