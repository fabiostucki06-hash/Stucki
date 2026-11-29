import { useEffect, useRef, useState } from 'react';
import { FormCard, FormBar, SaveStatus, SummaryRow, VehicleSelect, PositionenEditor, arrayMove, fCHF, type ArbeitRow, type MaterialRow } from '../ui/DocForm';
import { computeRechnungTotals, KLEINTEIL_BETRAG, KLEINTEIL_LABEL, rechnungArt, rechnungDocName } from '../../lib/rechnung-totals';
import { useDokNummer } from '../../hooks/useDokNummer';
import { offerteNr } from '../../lib/offerte-docs';
import DatumInput from '../ui/DatumInput';
import { berechneFaelligAm, erstelltAm, STANDARD_FRIST, versandFuerNeueRechnung, wirksamVersendetAm } from '../../lib/zahlungsfrist';
import NummerField, { parseNummer } from '../ui/NummerField';
import { materialPreis, materialZeSumme, zeBetrag, zeMinuten } from '../../lib/ze';
import { ohneAltenFehler, zeAutomatisch } from '../../lib/ze-memory';
import { setMaterialFeld } from '../../lib/marge';
import { festpreisSummen } from '../../lib/sonderpositionen';
import { useAutoSave } from '../../hooks/useAutoSave';
import { useZeSpeicher } from '../../hooks/useZeSpeicher';
import { useApp } from '../../context/AppContext';
import { SFChevron } from '../Icons';
import { echteBeanstandungen, formatDateCH, materialZuerst } from '../../lib/utils';
import type { Customer, Order, Offerte, ArbeitPosition, MaterialPosition, Rechnung, RechnungKategorie } from '../../types';

type RechnungData = Omit<Rechnung, 'id' | 'rechnungNumber' | 'status' | 'createdAt'> & { rechnungNumber: number };

interface RechnungFormProps {
  customers: Customer[];
  orders: Order[];
  offerten: Offerte[];
  /** Auto-save: `existing` is the stored Rechnung (none yet for a new one, which
      creates it); resolves with the row as stored and rejects when the write failed. */
  onSave: (data: RechnungData, existing?: Rechnung, autoNummer?: boolean) => Promise<Rechnung>;
  /** "Fertig": everything is saved; `saved` is the stored Rechnung, if any. */
  onDone: (saved?: Rechnung) => void;
  initial?: Rechnung;
  /** Automatic Rechnungs-Nr.: the next free one for a new Rechnung, else the current one. */
  nummerVorschlag: number;
  /** Whether another Rechnung already has this number. */
  nummerVergeben: (n: number) => boolean;
}

const KATEGORIE_OPTS: [RechnungKategorie, string][] = [
  ['reparatur',  'Reparatur'],
  ['karosserie', 'Karosserie'],
  ['inspektion', 'Inspektion'],
  ['service',    'Service'],
];

const newArbeit   = (): ArbeitRow   => ({ typ: 'arbeit',   beschreibung: '', ze: '', stundenansatz: '80', preis: '', zeHint: '' });
/* Row-only UI state (zeAuto, zeMeldung) must never reach the rechnungen jsonb payload,
   so the persisted shape is spelled out instead of spreading the whole row. */
const toArbeitPosition = (p: ArbeitRow): ArbeitPosition => ({
  typ: 'arbeit',
  beschreibung: p.beschreibung,
  ze: p.ze,
  stundenansatz: p.stundenansatz,
  preis: p.preis,
  zeManuell: p.zeManuell || undefined,
  zeHint: p.zeHint,
});
const newMaterial = (): MaterialRow => ({ typ: 'material', beschreibung: '', menge: '1', stueckpreis: '', preis: '' });

export default function RechnungForm({ customers, orders, offerten, onSave, onDone, initial, nummerVorschlag, nummerVergeben }: RechnungFormProps) {
  /* The Rechnung as last stored. The ref feeds the save chain (a quick second save
     must update the Rechnung the first one created), the state the render. */
  const savedRef = useRef<Rechnung | undefined>(initial);
  const [saved, setSaved] = useState<Rechnung | undefined>(initial);
  // A taken number is only used after "Trotzdem verwenden".
  const [dupOk, setDupOk] = useState<number | null>(null);
  const [selectedAuftragId, setSelectedAuftragId] = useState(initial?.auftragId ?? '');
  const [selectedOfferteId, setSelectedOfferteId] = useState('');
  const { vehiclesOf, docVehicle, naechsteNummer, zeEintraege, rechnungen } = useApp();
  const nummerung = useDokNummer(initial?.rechnungNumber, nummerVorschlag, () => naechsteNummer('rechnungen', initial ? rechnungArt(initial) : 'standard'));
  const { nummer, setNummer, vorschlag } = nummerung;
  const [cid,          setCid]          = useState(initial?.customerId ?? '');
  const [vid,          setVid]          = useState(() => (initial ? docVehicle(initial)?.id ?? '' : ''));
  const [titel,        setTitel]        = useState(initial?.titel ?? '');
  const [arbeit,       setArbeit]       = useState<ArbeitRow[]>(() => {
    const ap = (initial?.positionen ?? []).filter((p): p is ArbeitPosition => p.typ === 'arbeit');
    return ap.length ? ap.map((p) => ({ ...p, zeHint: ohneAltenFehler(p.zeHint) })) : [newArbeit()];
  });
  const [material,     setMaterial]     = useState<MaterialRow[]>(() => {
    const mp = (initial?.positionen ?? []).filter((p): p is MaterialPosition => p.typ === 'material');
    // A new Rechnung starts with an empty row to type into; a stored one without parts stays without.
    return mp.length || initial ? [...mp] : [newMaterial()];
  });
  const [notizen,      setNotizen]      = useState(initial?.notizen ?? '');
  const [kategorie,    setKategorie]    = useState<RechnungKategorie | ''>(initial?.kategorie ?? '');
  const [kleinteilManuell, setKleinteilManuell] = useState<boolean | null>(initial?.kleinteilManuell ?? null);
  const [zahlungsFrist, setZahlungsFrist] = useState(initial?.zahlungsFrist ?? '10');
  // Stored only when entered by hand; until then the Erstelldatum counts, which
  // for a Rechnung not saved yet is the day the form was opened.
  const [versendetAm,  setVersendetAm]  = useState<string | undefined>(initial?.versendetAm);
  // Taken over from the chosen Auftrag: replaced with another one, unlike a date entered by hand.
  const versandVomAuftrag = useRef<string | undefined>(undefined);
  function versandUebernehmen(auftrag: Order | undefined) {
    if (versendetAm && versendetAm !== versandVomAuftrag.current) return;
    versandVomAuftrag.current = versandFuerNeueRechnung(auftrag, rechnungen.filter((r) => r.id !== savedRef.current?.id));
    setVersendetAm(versandVomAuftrag.current);
  }
  const [geoeffnet] = useState(() => new Date().toISOString());
  const createdAt = saved?.createdAt ?? geoeffnet;
  const erstellt = erstelltAm({ createdAt });
  const versendet = wirksamVersendetAm({ versendetAm, createdAt });
  const faelligAm = berechneFaelligAm({ versendetAm, createdAt, zahlungsFrist, zahlungsbedingung: initial?.zahlungsbedingung });

  const [detailsOffen, setDetailsOffen] = useState(false);

  const selectedVehicle = vehiclesOf(cid).find((v) => v.id === vid);

  /* Another vehicle picked: rows whose ZE came from the memory (or have none yet)
     get the ZE stored for that vehicle. Skipped on open, so a stored document
     is not changed just by looking at it. */
  const vidGeprueft = useRef(vid);
  useEffect(() => {
    if (vidGeprueft.current === vid) return;
    // ZE typed for another vehicle stay on the line but aren't stored for this one.
    const gewechselt = !!vidGeprueft.current;
    vidGeprueft.current = vid;
    const fuerDieses = <R extends { zeManuell?: boolean }>(p: R): R => (gewechselt && p.zeManuell ? { ...p, zeManuell: undefined } : p);
    setArbeit((a) => a.map((alt) => {
      const p = fuerDieses(alt);
      const q = zeAutomatisch(p, 'arbeit', zeEintraege, selectedVehicle);
      if (q === p) return p.zeMeldung ? { ...p, zeMeldung: undefined } : p;
      const ze = parseFloat(q.ze) || 0;
      return { ...q, zeMeldung: undefined, preis: ze ? zeBetrag(ze).toFixed(2) : '' };
    }));
    setMaterial((m) => m.map((p) => (p.art ? p : zeAutomatisch(fuerDieses(p), 'material', zeEintraege, selectedVehicle))));
  }, [vid]); // eslint-disable-line react-hooks/exhaustive-deps

  const sortedAuftraege = [...orders].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const sortedOfferten  = [...offerten].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  function onAuftragSelect(auftragId: string) {
    setSelectedAuftragId(auftragId);
    setSelectedOfferteId('');
    const auftrag = orders.find((o) => o.id === auftragId);
    versandUebernehmen(auftrag);
    if (!auftrag) return;
    setCid(auftrag.customerId);
    setVid(docVehicle(auftrag)?.id ?? '');
    const positions = auftrag.positionen ?? [];
    const arbeitRows: ArbeitRow[] = positions
      .filter((p): p is ArbeitPosition => p.typ === 'arbeit')
      .map((p) => {
        const ze = parseFloat(p.ze) || 0;
        return { ...p, preis: ze ? zeBetrag(ze).toFixed(2) : '', zeHint: ohneAltenFehler(p.zeHint) };
      });
    const materialRows: MaterialRow[] = positions
      .filter((p): p is MaterialPosition => p.typ === 'material')
      .map((p) => {
        const fehlt = !p.preis && !(parseFloat(p.stueckpreis) || parseFloat(p.ze ?? ''));
        return { ...p, preis: p.preis || (fehlt ? '' : materialPreis(p)) };
      });
    setArbeit(arbeitRows.length ? arbeitRows : [newArbeit()]);
    setMaterial(materialRows);
    // Beanstandungen go into the Notizen (printed on the Rechnung). Those already
    // listed as an Arbeitsposition (Auftrag from an Offerte) aren't repeated.
    // auftrag.notizen are internal and must never be copied onto a Rechnung.
    const arbeitTexte = new Set(arbeitRows.map((p) => p.beschreibung.trim()));
    const bs = echteBeanstandungen(auftrag.beanstandungen).filter((b) => !arbeitTexte.has(b.trim()));
    if (bs.length) {
      const block = `Beanstandungen:\n${bs.map((b) => `- ${b}`).join('\n')}`;
      setNotizen((prev) => (prev.includes(block) ? prev : [block, prev.trim()].filter(Boolean).join('\n\n')));
    }
  }

  function onOfferteSelect(offerteId: string) {
    setSelectedOfferteId(offerteId);
    setSelectedAuftragId('');
    versandUebernehmen(undefined);
    if (!offerteId) return;
    const off = offerten.find((o) => o.id === offerteId);
    if (!off) return;
    setCid(off.customerId);
    setVid(docVehicle(off)?.id ?? '');
    if (!initial?.titel) setTitel(off.titel ?? `Offerte #${offerteNr(off)}`);
    const positions = off.positionen ?? [];
    const arbeitRows: ArbeitRow[] = positions
      .filter((p): p is ArbeitPosition => p.typ === 'arbeit')
      .map((p) => {
        const ze = parseFloat(p.ze) || 0;
        return { ...p, preis: ze ? zeBetrag(ze).toFixed(2) : '', zeHint: ohneAltenFehler(p.zeHint) };
      });
    const materialRows: MaterialRow[] = positions
      .filter((p): p is MaterialPosition => p.typ === 'material')
      .map((p) => {
        const fehlt = !p.preis && !(parseFloat(p.stueckpreis) || parseFloat(p.ze ?? ''));
        return { ...p, preis: p.preis || (fehlt ? '' : materialPreis(p)) };
      });
    setArbeit(arbeitRows.length ? arbeitRows : [newArbeit()]);
    setMaterial(materialRows);
  }

  const addA = () => setArbeit((a) => [...a, newArbeit()]);
  const remA = (i: number) => setArbeit((a) => a.filter((_, j) => j !== i));
  const updA = (i: number, k: string, v: string) => setArbeit((a) => {
    const n = [...a]; n[i] = { ...n[i], [k]: v };
    if (k === 'beschreibung' || k === 'ze') n[i].zeMeldung = undefined;
    // The ZE stored for this task and vehicle (lib/ze-memory); never a guess, and a ZE typed by hand stays.
    if (k === 'beschreibung') n[i] = zeAutomatisch(n[i], 'arbeit', zeEintraege, selectedVehicle);
    if (k === 'ze') { n[i].zeManuell = parseFloat(v) > 0 || undefined; n[i].zeHint = ''; n[i].zeAuto = false; }
    const ze = parseFloat(k === 'ze' ? v : n[i].ze) || 0;
    n[i].preis = ze ? zeBetrag(ze).toFixed(2) : '';
    return n;
  });
  const zeSpeicher = useZeSpeicher(arbeit, setArbeit, setMaterial, selectedVehicle, {
    art: 'rechnung', id: saved?.id, nr: saved && `${rechnungDocName(saved)} #${saved.rechnungNumber}`,
  });

  const addM = () => setMaterial((m) => [...m, newMaterial()]);
  const remM = (i: number) => setMaterial((m) => m.filter((_, j) => j !== i));
  /** Versandkosten / Pauschale: replaces untouched empty rows, so the list doesn't keep a blank line. */
  const insM = (row: MaterialRow) => setMaterial((m) => [
    ...m.filter((p) => p.art || p.beschreibung.trim() || p.stueckpreis || p.ek || p.ze),
    row.art ? row : zeAutomatisch(row, 'material', zeEintraege, selectedVehicle),
  ]);
  const updM = (i: number, k: string, v: string) => setMaterial((m) => {
    const n = [...m]; n[i] = setMaterialFeld(n[i], k, v);
    if (k === 'beschreibung' && !n[i].art) n[i] = zeAutomatisch(n[i], 'material', zeEintraege, selectedVehicle);
    if (k === 'ze') n[i] = { ...n[i], zeManuell: parseFloat(v) > 0 || undefined, zeAuto: false, zeHint: '' };
    if (k === 'stueckpreis' || k === 'menge' || k === 'ze' || k === 'ek' || k === 'marge') n[i].preis = materialPreis(n[i]);
    return n;
  });

  const ap = arbeit.filter((p) => p.beschreibung.trim());
  const mp = material.filter((p) => p.art || p.beschreibung.trim()).map(({ zeAuto, zeHint, ...p }) => p);
  // Versandkosten / Pauschalen are in totM; shown on their own lines.
  const fest = festpreisSummen(mp);
  const { totalMaterial: totM, totalArbeit: totA, totalZE: totZE, kleinteil, rechnungstotal, kleinteilApplied } =
    computeRechnungTotals([...ap, ...mp], kategorie || undefined, kleinteilManuell, initial?.anzahlungProzent, parseFloat(initial?.anzahlungBetrag ?? '') || undefined);

  const nr = parseNummer(nummer);
  // Only a changed number is checked: an existing duplicate doesn't block every save.
  const nrVergeben = nr != null && nr !== saved?.rechnungNumber && nummerVergeben(nr);
  const hatInhalt = !!titel.trim() || ap.length > 0 || mp.length > 0;

  /** Why the current input isn't saved (null: it is). A new Rechnung is only
      created once there is a customer and something to bill. */
  const hinweis =
    !cid && (saved || hatInhalt) ? 'Kunde fehlt – nicht gespeichert'
    : nr == null ? 'Ungültige Rechnungs-Nr. – nicht gespeichert'
    : nrVergeben && dupOk !== nr ? `Nr. ${nr} existiert bereits – nicht gespeichert`
    : null;
  // An untouched form simply has nothing to save yet, which needs no message.
  const speicherbar = !!cid && (!!saved || hatInhalt);

  const data: RechnungData | null = !speicherbar || hinweis || nr == null ? null : {
    rechnungNumber: nr, customerId: cid, vehicleId: vid || undefined, titel,
    positionen: materialZuerst([...mp, ...ap.map(toArbeitPosition)]), notizen,
    zahlungsFrist, versendetAm,
    kategorie: kategorie || undefined, kleinteilManuell,
    totalBetrag: rechnungstotal.toFixed(2), totalArbeit: totA.toFixed(2),
    totalMaterial: totM.toFixed(2), totalZE: totZE,
    auftragId: selectedAuftragId || undefined,
  };

  const autoSave = useAutoSave(data, async (d) => {
    const neu = !savedRef.current;
    const auto = neu && nummerung.istAuto();
    const r = await onSave(neu ? d : { ...d, rechnungNumber: nummerung.aktuell(d.rechnungNumber) }, savedRef.current, auto);
    savedRef.current = r;
    setSaved(r);
    if (neu) nummerung.uebernehmen(r.rechnungNumber, auto);
  }, { unsaved: !initial });

  /** Saves what's still pending, then closes. A failed save keeps the form open. */
  async function fertig() {
    if (hinweis && (saved || hatInhalt) && !window.confirm(`${hinweis}. Trotzdem schliessen?`)) return;
    if (await autoSave.flush()) onDone(savedRef.current);
  }

  /* import status summary */
  const importActive = selectedAuftragId || selectedOfferteId;
  const importPos = importActive
    ? (selectedAuftragId
        ? (orders.find((x) => x.id === selectedAuftragId)?.positionen ?? [])
        : (offerten.find((o) => o.id === selectedOfferteId)?.positionen ?? []))
    : [];
  const importACount = importPos.filter((p) => p.typ === 'arbeit').length;
  const importMCount = importPos.filter((p) => p.typ === 'material').length;
  const importHint = importActive
    ? (importACount + importMCount > 0
        ? `${importACount} Arbeits- + ${importMCount} Materialpos. übernommen`
        : 'Kunde übernommen, keine Positionen')
    : undefined;

  const rundung = rechnungstotal - (totM + totA + kleinteil);

  /* What the collapsed "Versand, Frist & Details" row shows */
  const kategorieLabel = KATEGORIE_OPTS.find(([k]) => k === kategorie)?.[1];
  const detailsText = [
    versendet ? `${versendetAm ? 'Versendet' : 'Erstellt'} ${formatDateCH(versendet)}` : '',
    faelligAm ? `Fällig ${formatDateCH(faelligAm)}` : zahlungsFrist ? `${zahlungsFrist} Tage` : '',
    kategorieLabel,
  ].filter(Boolean).join(' · ');

  return (
    <div className="df df-rechnung">

      {/* ── 1: Kunde & Details ── */}
      <FormCard title="Kunde & Details" hint={importHint}>
        <div className="df-grid">
          <div className="cf-field">
            <label className="cf-label">Aus Auftrag</label>
            <select
              className="cf-select"
              value={selectedAuftragId}
              onChange={(e) => onAuftragSelect(e.target.value)}
              style={{ color: selectedAuftragId ? 'var(--input-text)' : 'var(--input-placeholder)' }}
            >
              <option value="">Auftrag…</option>
              {sortedAuftraege.map((o) => {
                const c = customers.find((cu) => cu.id === o.customerId);
                const hasPos = (o.positionen ?? []).length > 0;
                return (
                  <option key={o.id} value={o.id}>
                    #{o.orderNumber}{hasPos ? '' : ' (keine Pos.)'} · {c ? `${c.vorname} ${c.nachname}` : '?'}
                  </option>
                );
              })}
            </select>
          </div>
          <div className="cf-field">
            <label className="cf-label">Aus Offerte</label>
            <select
              className="cf-select"
              value={selectedOfferteId}
              onChange={(e) => onOfferteSelect(e.target.value)}
              style={{ color: selectedOfferteId ? 'var(--input-text)' : 'var(--input-placeholder)' }}
            >
              <option value="">Offerte…</option>
              {sortedOfferten.map((off) => {
                const c = customers.find((cu) => cu.id === off.customerId);
                return (
                  <option key={off.id} value={off.id}>
                    #{offerteNr(off)}{off.titel ? ` – ${off.titel}` : ''} · {c ? `${c.vorname} ${c.nachname}` : '?'} · CHF {parseFloat(off.totalBetrag || '0').toFixed(2)}
                  </option>
                );
              })}
            </select>
          </div>
          <div className="cf-field df-span2">
            <label className="cf-label">Kunde *</label>
            <select
              className="cf-select"
              value={cid}
              onChange={(e) => setCid(e.target.value)}
              style={{ color: cid ? 'var(--input-text)' : 'var(--input-placeholder)' }}
            >
              <option value="">Auswählen…</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.vorname} {c.nachname}{c.kennzeichen ? ` – ${c.kennzeichen}` : ''}{vehiclesOf(c.id).length > 1 ? ` (+${vehiclesOf(c.id).length - 1})` : ''}</option>
              ))}
            </select>
          </div>
          <VehicleSelect customerId={cid} vehicleId={vid} onChange={setVid} />
          <div className="df-span2 df-nr-row">
            <NummerField
              label="Rechnungs-Nr." value={nummer} onChange={setNummer} vorschlag={vorschlag}
              vergeben={nrVergeben}
            />
            <div className="cf-field">
              <label className="cf-label">Betreff</label>
              <input className="cf-input" value={titel} onChange={(e) => setTitel(e.target.value)} placeholder="z.B. Service / Reparatur" />
            </div>
          </div>
        </div>

        <button
          type="button"
          className="df-more"
          aria-expanded={detailsOffen}
          aria-controls="rechnung-details"
          onClick={() => setDetailsOffen((o) => !o)}
        >
          <span className="df-more-chevron"><SFChevron size={14} /></span>
          <span className="df-more-label">Versand, Frist & Details</span>
          {!detailsOffen && <span className="df-more-value">{detailsText}</span>}
        </button>

        {detailsOffen && (
          <div id="rechnung-details" className="df-details">
            <div className="cf-field df-details-art">
              <label className="cf-label">Auftragsart</label>
              <select
                className="cf-select"
                value={kategorie}
                onChange={(e) => setKategorie(e.target.value as RechnungKategorie | '')}
                style={{ color: kategorie ? 'var(--input-text)' : 'var(--input-placeholder)' }}
              >
                <option value="">Keine Angabe</option>
                {KATEGORIE_OPTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </div>
            <div className="cf-field df-details-versand">
              <label className="cf-label" htmlFor="rf-versendet">Versendedatum</label>
              <DatumInput id="rf-versendet" value={versendetAm} standard={erstellt} onCommit={(v) => { versandVomAuftrag.current = undefined; setVersendetAm(v); }} />
            </div>
            <div className="cf-field">
              <label className="cf-label" htmlFor="rf-frist">Frist (Tage)</label>
              <input id="rf-frist" className="cf-input" type="number" inputMode="numeric" min={1} value={zahlungsFrist} onChange={(e) => setZahlungsFrist(e.target.value)} placeholder={STANDARD_FRIST} />
            </div>
            <div className="cf-field">
              <span className="cf-label">Fällig am</span>
              <div className="df-details-wert">{faelligAm ? formatDateCH(faelligAm) : '—'}</div>
            </div>
            {erstellt && (
              <p className="df-details-hinweis">
                {versendetAm
                  ? `Leeres Versendedatum = Erstelldatum (${formatDateCH(erstellt)}).`
                  : 'Solange nichts geändert wird, gilt das Erstelldatum als Versendedatum.'}
              </p>
            )}
          </div>
        )}
      </FormCard>

      {/* ── 2: Positionen ── */}
      <FormCard title="Positionen">
        <PositionenEditor
          arbeit={arbeit} material={material}
          onArbeitChange={updA} onArbeitAdd={addA} onArbeitRemove={remA} zeSpeicher={zeSpeicher}
          onMaterialChange={updM} onMaterialAdd={addM} onMaterialRemove={remM} onMaterialInsert={insM}
          onArbeitMove={(f, t) => setArbeit((a) => arrayMove(a, f, t))} onMaterialMove={(f, t) => setMaterial((m) => arrayMove(m, f, t))}
        />
      </FormCard>

      {/* ── 3: Zusammenfassung ── */}
      <FormCard title="Zusammenfassung">
        <div className="df-split">
          <div className="cf-field">
            <label className="cf-label">Notizen</label>
            <textarea
              className="cf-textarea"
              value={notizen}
              onChange={(e) => setNotizen(e.target.value)}
              placeholder="Interne Notizen zur Rechnung…"
              rows={4}
            />
          </div>
          <div>
            <SummaryRow label="Material" value={fCHF(totM - fest.versand - fest.pauschalen)} />
            {fest.versand > 0 && <SummaryRow label="Versandkosten" sub="ohne Marge" value={fCHF(fest.versand)} />}
            <SummaryRow label="Arbeit" sub={totZE ? `${totZE} ZE` : null} value={fCHF(totA)} />
            {fest.pauschalen > 0 && <SummaryRow label="Pauschalen" sub="Festpreis" value={fCHF(fest.pauschalen)} />}
            {(() => {
              const mz = materialZeSumme(material);
              return mz.ze > 0 && <SummaryRow label="inkl. ZE zu Material" sub={`${mz.ze} ZE = ${Math.round(zeMinuten(mz.ze))} Min.`} value={fCHF(mz.betrag)} />;
            })()}
            {/* Kleinteilepauschale: manual override of the per-Auftragsart default */}
            <SummaryRow
              label={
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={kleinteilApplied}
                      onChange={(e) => setKleinteilManuell(e.target.checked)}
                      style={{ width: 16, height: 16, accentColor: 'var(--blue)' }}
                    />
                    {KLEINTEIL_LABEL}
                  </label>
                  {kleinteilManuell != null && (
                    <button
                      type="button"
                      onClick={() => setKleinteilManuell(null)}
                      className="pill-btn pill-btn-inactive"
                      style={{ fontSize: 11, padding: '3px 10px' }}
                    >
                      Automatisch
                    </button>
                  )}
                </span>
              }
              value={kleinteilApplied ? fCHF(KLEINTEIL_BETRAG) : '—'}
            />
            {Math.abs(rundung) >= 0.005 && <SummaryRow label="Rappenrundung" value={fCHF(rundung)} />}
            <SummaryRow label="Total" value={fCHF(rechnungstotal)} total />
          </div>
        </div>
      </FormCard>

      <FormBar
        label="Total" value={fCHF(rechnungstotal)}
        status={(autoSave.status !== 'idle' || hinweis) ? (
          <SaveStatus
            status={autoSave.status} onRetry={autoSave.retry} hinweis={hinweis}
            action={nr != null && nrVergeben && dupOk !== nr && cid ? { label: 'Trotzdem verwenden', onClick: () => setDupOk(nr) } : undefined}
          />
        ) : undefined}
      >
        <button className="mf-btn-save" onClick={fertig}>Fertig</button>
      </FormBar>

    </div>
  );
}
