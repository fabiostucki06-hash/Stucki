import { useEffect, useRef, useState } from 'react';
import Sheet from '../ui/Sheet';
import Spinner from '../ui/Spinner';
import DatumInput from '../ui/DatumInput';
import { DocActions, DocSummary } from '../ui/DocActions';
import { SFWarning } from '../Icons';
import { PartLink, PosWerte } from '../ui/DocForm';
import { exportRechnungPDF } from '../../lib/pdf-rechnung';
import { computeRechnungTotals, rechnungDocName, schlussReferenz, KLEINTEIL_BETRAG, KLEINTEIL_LABEL } from '../../lib/rechnung-totals';
import { mitMaterialHinweis } from '../../lib/offerte-docs';
import { festpreisSummen, positionsArt, positionsText } from '../../lib/sonderpositionen';
import { berechneFaelligAm, erstelltAm, fristTage, fristText, tageBisFaellig, wirksamVersendetAm } from '../../lib/zahlungsfrist';
import { formatDateCH, buildDocumentFilename, printWithFilename } from '../../lib/utils';
import type { Customer, Rechnung, RechnungStatus, RechnungKategorie, Position } from '../../types';

interface RechnungDetailProps {
  rechnung: Rechnung;
  customer: Customer | undefined;
  onClose: () => void;
  onUpdate: (upd: Rechnung) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onEdit: (r: Rechnung) => void;
  /** Anzahlungsrechnung only: creates the Schlussrechnung that deducts this Anzahlung. */
  onCreateSchlussrechnung?: (anzahlung: Rechnung) => Promise<void>;
  /** Number of an existing Schlussrechnung for this Anzahlung, if any. */
  schlussrechnungNumber?: number;
}

type StatusMeta = { c: string; l: string };
const ST_META: Record<RechnungStatus, StatusMeta> = {
  entwurf:   { c: 'var(--label2)', l: 'Entwurf'   },
  versendet: { c: 'var(--orange)', l: 'Versendet' },
  bezahlt:   { c: 'var(--green)',  l: 'Bezahlt'   },
  storniert: { c: 'var(--red)',    l: 'Storniert' },
};

const fCHF = (n: number) => n.toFixed(2);

const KATEGORIE_LABEL: Record<RechnungKategorie, string> = {
  reparatur: 'Reparatur', karosserie: 'Karosserie', inspektion: 'Inspektion', service: 'Service',
};

/** The fields that can be changed right in the detail view. */
type Aenderung = Partial<Pick<Rechnung, 'status' | 'versendetAm'>>;

export default function RechnungDetail({ rechnung: gespeichert, customer, onClose, onUpdate, onDelete, onEdit, onCreateSchlussrechnung, schlussrechnungNumber }: RechnungDetailProps) {
  /* Status and Versendedatum save right away, each writing the whole Rechnung.
     Changes are shown at once and written one after another on top of the
     last stored state, so a status tapped right after picking a date can't
     put the old date back. */
  const [offen, setOffen] = useState<Aenderung>({});
  const offenRef = useRef<Aenderung>({});
  const gesendet = useRef<Aenderung | null>(null);
  const wartend = useRef(0);
  const kette = useRef<Promise<void>>(Promise.resolve());
  const stand = useRef(gespeichert);
  useEffect(() => { stand.current = gespeichert; }, [gespeichert]);
  const rechnung: Rechnung = { ...gespeichert, ...offen };
  const saving = offen.status !== undefined;

  function speichern(aenderung: Aenderung) {
    offenRef.current = { ...offenRef.current, ...aenderung };
    setOffen(offenRef.current);
    wartend.current++;
    kette.current = kette.current.then(async () => {
      const paket = offenRef.current;
      try {
        // Already written together with an earlier change.
        if (paket !== gesendet.current) {
          const neu = { ...stand.current, ...paket };
          await onUpdate(neu);
          stand.current = neu;
          gesendet.current = paket;
        }
      } catch {
        // Reported by syncOk; the stored values show again below.
      } finally {
        if (--wartend.current === 0) {
          offenRef.current = {};
          gesendet.current = null;
          setOffen({});
        }
      }
    });
  }

  /** Opens the form with what is stored, once pending changes are written. */
  async function bearbeiten() {
    await kette.current;
    onEdit(stand.current);
  }

  const [creatingSchluss, setCreatingSchluss] = useState(false);
  /* Read-only view: only the status and the Versendedatum can be changed here. "Bearbeiten" opens the full
     edit form (RechnungForm), which edits positions, Auftragsart, Kleinteile and
     Zahlungsziel and saves itself. Everything shown here follows the prop. */
  const positionen: Position[] = rechnung.positionen ?? [];
  const kategorie: RechnungKategorie | '' = rechnung.kategorie ?? '';
  const kleinteilManuell: boolean | null = rechnung.kleinteilManuell ?? null;

  const sc = ST_META[rechnung.status] ?? ST_META.entwurf;
  const frist = fristTage(rechnung);
  const erstellt = erstelltAm(rechnung);
  const versendet = wirksamVersendetAm(rechnung);
  const faelligAm = berechneFaelligAm(rechnung);
  const resttage = tageBisFaellig(rechnung);
  const isOverdue = resttage !== undefined && resttage < 0;
  const isAnzahlung = rechnung.art === 'anzahlung';
  const isSchluss = rechnung.art === 'schluss';
  const docName = rechnungDocName(rechnung);

  /* ── live totals from local state ── */
  const anzProzent = rechnung.anzahlungProzent;
  const { totalMaterial: totM, totalArbeit: totA, totalZE: totZE, kleinteil, zwischensumme: total, gesamttotal, rechnungstotal, restbetrag, abzugAnzahlung, kleinteilApplied } =
    computeRechnungTotals(positionen, kategorie || undefined, kleinteilManuell, anzProzent, parseFloat(rechnung.anzahlungBetrag ?? '') || undefined);
  // Versandkosten / Pauschalen: part of totM, shown on their own.
  const fest = festpreisSummen(positionen);

  return (
    <Sheet
      title={`${docName} #${rechnung.rechnungNumber}`}
      onClose={onClose}
      full
      back
      barRight={<button onClick={bearbeiten} className="bar-btn">Bearbeiten</button>}
    >
      {isOverdue && (
        <div className="alert-banner alert-danger" style={{ marginBottom: 10 }}>
          <span className="alert-icon"><SFWarning /></span><span className="sf-subhead">Rechnung überfällig</span>
        </div>
      )}

      <DocSummary
        statusLabel={sc.l} statusColor={sc.c}
        title={rechnung.titel}
        amount={`CHF ${fCHF(rechnungstotal)}`}
        amountLabel={isAnzahlung ? 'Anzahlung' : isSchluss ? 'Restbetrag' : 'Total'}
        meta={[
          customer && <><strong style={{ color: 'var(--label)' }}>{customer.vorname} {customer.nachname}</strong>{[customer.telefon, customer.kennzeichen].filter(Boolean).map((v) => ` · ${v}`).join('')}</>,
          faelligAm && <span style={{ color: isOverdue ? 'var(--red)' : undefined }}>Zahlbar bis {formatDateCH(faelligAm)}{isOverdue ? ' (überfällig)' : ''}</span>,
        ]}
      >
        {(Object.entries(ST_META) as [RechnungStatus, StatusMeta][]).map(([s, meta]) => (
          <button
            key={s}
            onClick={() => speichern({ status: s })}
            disabled={saving}
            className={`pill-btn ${rechnung.status === s ? 'pill-btn-active' : 'pill-btn-inactive'}`}
            style={{ opacity: saving ? 0.5 : 1 }}
          >
            {saving && rechnung.status === s ? <Spinner size={12} /> : meta.l}
          </button>
        ))}
      </DocSummary>

      {/* ── Versand & Zahlungsfrist: the term runs from the Versendedatum, or the Erstelldatum while none is entered ── */}
      <div className="glass-panel rv-card">
        <div className="rv-row">
          <label className="rv-label" htmlFor="rd-versendet">
            Versendedatum
            {erstellt && <span className="rv-hinweis no-print">{rechnung.versendetAm ? `Leer = Erstelldatum (${formatDateCH(erstellt)})` : 'Wie Erstelldatum'}</span>}
          </label>
          <DatumInput id="rd-versendet" className="cf-input rv-datum" value={rechnung.versendetAm} standard={erstellt} onCommit={(v) => speichern({ versendetAm: v })} />
          <span className="rv-wert rv-print">{versendet ? formatDateCH(versendet) : '—'}</span>
        </div>
        {frist != null && (
          <>
            <div className="rv-row">
              <span className="rv-label">Zahlungsfrist</span>
              <span className="rv-wert">{frist} Tage netto</span>
            </div>
            <div className="rv-row">
              <span className="rv-label">Fällig am</span>
              {resttage !== undefined && (
                <span className={`sp-badge no-print ${isOverdue ? 'sp-badge-red' : resttage === 0 ? 'sp-badge-orange' : 'sp-badge-accent'}`}>{fristText(resttage)}</span>
              )}
              <span className="rv-wert">{faelligAm ? formatDateCH(faelligAm) : '—'}</span>
            </div>
          </>
        )}
      </div>

      {isAnzahlung ? (
        <div className="glass-panel doc-terms">
          <div className="ab-panel-title">Anzahlungsrechnung · {anzProzent ?? 50}% Vorkasse</div>
          <div className="sf-subhead" style={{ color: 'var(--label2)' }}>
            {rechnung.zahlungsbedingung || 'Vorkasse (Bar, TWINT, E-Banking)'}
          </div>
        </div>
      ) : (<>
      {isSchluss && (
        <div className="glass-panel doc-terms">
          <div className="ab-panel-title">{schlussReferenz(rechnung)}</div>
          <div className="sf-subhead" style={{ color: 'var(--label2)' }}>
            Alle Positionen der Offerte; die geleistete Anzahlung von CHF {fCHF(abzugAnzahlung)} wird abgezogen.
          </div>
        </div>
      )}
      <p className="section-header">Auftragsart</p>
      <div style={{ marginBottom: 16 }}>
        <span className="pos-chip" style={{ fontSize: 14, padding: '5px 12px' }}>{kategorie ? KATEGORIE_LABEL[kategorie] : 'Keine Auftragsart'}</span>
      </div>

      </>)}

      {/* ── Positionen – read-only; edited in the full form (Bearbeiten) ── */}
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 0 }}>
        <p className="section-header" style={{ margin: 0 }}>Positionen</p>
      </div>

      <div className="inset-grouped-list" style={{ marginBottom: 16, marginTop: 8 }}>
        {positionen.map((pos, i) => (
          <div
            key={i}
            className="pos-line"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 16px',
              borderBottom: '0.5px solid var(--sep)',
              minHeight: 52,
            }}
          >
            {/* Description + type badge */}
            <div className="pos-line-desc" style={{ flex: 1, minWidth: 0 }}>
              <div className="sf-subhead" style={{ overflowWrap: 'anywhere' }}>
                {positionsText(pos)}
              </div>
              <div style={{ fontSize: 10, color: pos.typ === 'material' && pos.art === 'versand' ? 'var(--orange)' : 'var(--label3)', textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: 2 }}>
                {pos.typ === 'arbeit' ? 'Arbeit' : <>{positionsArt(pos)}{pos.art ? ' · ohne Marge' : ''} <PartLink url={pos.link} /></>}
              </div>
            </div>

            <PosWerte pos={pos} />

            {/* Live line total */}
            <div className="pos-line-total" style={{
              fontWeight: 600, fontSize: 14, fontVariantNumeric: 'tabular-nums',
              color: 'var(--label)',
              flexShrink: 0, minWidth: 68, textAlign: 'right',
              letterSpacing: '-0.2px',
            }}>
              {pos.typ === 'arbeit' ? '—' : `CHF ${fCHF(parseFloat(pos.preis || '0'))}`}
            </div>

          </div>
        ))}

        {kleinteilApplied && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 16px',
              borderBottom: '0.5px solid var(--sep)',
              minHeight: 52,
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="sf-subhead">{KLEINTEIL_LABEL}</div>
              <div style={{ fontSize: 10, color: 'var(--label3)', textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: 2 }}>
                {kleinteilManuell != null
                  ? 'Manuell aktiviert'
                  : `Automatisch · ${kategorie ? KATEGORIE_LABEL[kategorie] : '—'}`}
              </div>
            </div>
            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--label)', fontVariantNumeric: 'tabular-nums', flexShrink: 0, minWidth: 68, textAlign: 'right', letterSpacing: '-0.2px' }}>
              CHF {fCHF(KLEINTEIL_BETRAG)}
            </div>
          </div>
        )}

        {/* ── Totals breakdown ── */}
        <div style={{ borderTop: '0.5px solid var(--sep)' }}>
          {/* Row 1: Summe — Material (price col) + Arbeit (ZE col) side by side */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 16px', borderBottom: '0.5px solid var(--sep)' }}>
            <div style={{ fontSize: 13, color: 'var(--label2)' }}>Summe</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 10, color: 'var(--label3)', marginBottom: 1 }}>Material</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--label)', fontVariantNumeric: 'tabular-nums' }}>CHF {fCHF(totM - fest.versand - fest.pauschalen)}</div>
              </div>
              {fest.pauschalen > 0 && (
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 10, color: 'var(--label3)', marginBottom: 1 }}>Pauschalen</div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>CHF {fCHF(fest.pauschalen)}</div>
                </div>
              )}
              {fest.versand > 0 && (
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 10, color: 'var(--label3)', marginBottom: 1 }}>Versand</div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--orange)' }}>CHF {fCHF(fest.versand)}</div>
                </div>
              )}
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 10, color: 'var(--label3)', marginBottom: 1 }}>
                  Arbeit{totZE > 0 ? ` · ${totZE} ZE` : ''}
                </div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--label)', fontVariantNumeric: 'tabular-nums' }}>CHF {fCHF(totA)}</div>
              </div>
              {kleinteil > 0 && (
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 10, color: 'var(--label3)', marginBottom: 1 }}>Kleinteil</div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>CHF {fCHF(kleinteil)}</div>
                </div>
              )}
            </div>
          </div>

          {/* Row 2: Zwischensumme — on an Anzahlung the full amount of all positions,
              of which the share below is due now */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 16px', borderBottom: '0.5px solid var(--sep)' }}>
            <div style={{ fontSize: 13, color: 'var(--label2)' }}>{anzProzent || isSchluss ? 'Gesamtbetrag gemäss Offerte (100%)' : 'Zwischensumme'}</div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>CHF {fCHF(anzProzent || isSchluss ? gesamttotal : total)}</div>
          </div>

          {/* Schlussrechnung: the already paid Anzahlung is deducted */}
          {isSchluss && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 16px', borderBottom: '0.5px solid var(--sep)' }}>
              <div style={{ fontSize: 13, color: 'var(--label2)' }}>
                abzüglich Anzahlung{rechnung.anzahlungRechnungNumber != null ? ` (Anzahlungsrechnung #${rechnung.anzahlungRechnungNumber})` : ''}
              </div>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--red)' }}>– CHF {fCHF(abzugAnzahlung)}</div>
            </div>
          )}

          {/* Anzahlung: the remaining share is deducted here and billed with the Schlussrechnung */}
          {anzProzent ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 16px', borderBottom: '0.5px solid var(--sep)' }}>
              <div style={{ fontSize: 13, color: 'var(--label2)' }}>Abzug Restbetrag {100 - anzProzent}% (folgt mit Schlussrechnung)</div>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--red)' }}>– CHF {fCHF(restbetrag)}</div>
            </div>
          ) : null}

          {/* Row 3: Rechnungstotal (Swiss-rounded to 0.05 CHF) */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', background: 'var(--surface-2)' }}>
            <div>
              <div className="sf-headline">{anzProzent ? `Anzahlung ${anzProzent}%` : isSchluss ? 'Restbetrag (zu bezahlen)' : 'Rechnungstotal'}</div>
              <div style={{ fontSize: 10, color: 'var(--label3)', marginTop: 1 }}>gerundet auf 5 Rp.</div>
            </div>
            <div style={{ fontWeight: 650, fontSize: 20, color: 'var(--label)', letterSpacing: '-0.4px', fontVariantNumeric: 'tabular-nums' }}>
              CHF {fCHF(rechnungstotal)}
            </div>
          </div>
        </div>
      </div>

      {(isAnzahlung || rechnung.notizen) && (
        <div style={{ background: 'var(--fill3)', borderRadius: 12, padding: '12px 14px', fontSize: 15, color: 'var(--label2)', marginBottom: 16, whiteSpace: 'pre-line' }}>
          {isAnzahlung ? mitMaterialHinweis(rechnung.notizen) : rechnung.notizen}
        </div>
      )}

      {/* ── Aktionen: one card (screen only). Anzahlung → Schlussrechnung is the next step. ── */}
      <DocActions
        primary={isAnzahlung && onCreateSchlussrechnung ? {
          key: 'schluss', label: 'Schlussrechnung erstellen', sub: `Restbetrag CHF ${fCHF(restbetrag)}${schlussrechnungNumber != null ? ` · #${schlussrechnungNumber} existiert bereits` : ''}`,
          busy: creatingSchluss,
          onClick: async () => {
            if (schlussrechnungNumber != null && !window.confirm(`Für diese Anzahlung existiert bereits Schlussrechnung #${schlussrechnungNumber}. Trotzdem eine weitere erstellen?`)) return;
            setCreatingSchluss(true);
            try { await onCreateSchlussrechnung(rechnung); } finally { setCreatingSchluss(false); }
          },
        } : undefined}
        documents={[
          { key: 'pdf', label: `${docName} PDF`, tone: 'green', onClick: () => exportRechnungPDF(rechnung, customer) },
          { key: 'print', label: 'Drucken', tone: 'secondary', onClick: () => printWithFilename(buildDocumentFilename(customer, docName, rechnung.rechnungNumber ?? '')) },
        ]}
        hint="PDFs werden zusätzlich auf Google Drive abgelegt."
        manage={[
          { key: 'del', label: `${docName} löschen`, tone: 'destructive', onClick: async () => { if (window.confirm(`${docName} löschen?`)) await onDelete(rechnung.id); } },
        ]}
      />
      <div className="doc-foot">Erstellt: {formatDateCH(rechnung.createdAt)} · {docName} #{rechnung.rechnungNumber}</div>
    </Sheet>
  );
}
