import { useRef, useState } from 'react';
import Sheet from '../ui/Sheet';
import Spinner from '../ui/Spinner';
import DatumInput from '../ui/DatumInput';
import { SFPlus, SFXmark, SFWarning } from '../Icons';
import { PartLink } from '../ui/DocForm';
import { DocActions, DocSummary } from '../ui/DocActions';
import PartsOrder from '../teile/PartsOrder';
import { isOverdue, daysSince, hoursSince, formatDateCH, isOfferteRef, echteBeanstandungen } from '../../lib/utils';
import { SC, SO } from '../../constants/statuses';
import { exportOrderPDF } from '../../lib/pdf-auftrag';
import { sumPositions } from '../../lib/offerte-docs';
import { positionsArt, positionsText } from '../../lib/sonderpositionen';
import FristZeilen from '../rechnungen/FristZeilen';
import { auftragFrist, berechneFaelligAm, erstelltAm, fristVonRechnung, rechnungenZuAuftrag, STANDARD_FRIST, tageBisFaellig, wirksamVersendetAm } from '../../lib/zahlungsfrist';
import { rechnungDocName } from '../../lib/rechnung-totals';
import type { ArbeitPosition, Customer, MaterialPosition, Order, OrderItem, OrderStatus, Rechnung } from '../../types';

/** sysColor of the status config → CSS colour. */
const STATUS_FARBE: Record<string, string> = {
  indigo: 'var(--indigo)', orange: 'var(--orange)', green: 'var(--green)', blue: 'var(--blue)',
  purple: 'var(--purple)', gray: 'var(--label2)',
};

interface OrderDetailProps {
  order: Order;
  /** All Rechnungen: the linked ones share the Versendedatum. */
  rechnungen: Rechnung[];
  customer: Customer | undefined;
  onClose: () => void;
  onUpdate: (upd: Order, cp: Partial<Customer> | null) => Promise<void>;
  /** Sets or clears the Versendedatum here and on the linked Rechnungen. */
  onVersand: (id: string, versendetAm: string | undefined) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  defaultEdit?: boolean;
}

export default function OrderDetail({ order, rechnungen, customer, onClose, onUpdate, onVersand, onDelete, defaultEdit }: OrderDetailProps) {
  const [edit, setEdit] = useState(defaultEdit ?? false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<OrderStatus>(order.status);
  const initialBs = () => { const b = echteBeanstandungen(order.beanstandungen); return b.length ? b : ['']; };
  const [bs, setBs] = useState(initialBs);
  const [notizen, setNotizen] = useState(order.notizen ?? '');
  const [items] = useState<OrderItem[]>(order.offertItems ?? []);
  const offB = order.offertBetrag ?? '';
  const [recB, setRecB] = useState(order.rechnungsBetrag ?? '');
  const [zahlungsFrist, setZahlungsFrist] = useState(order.zahlungsFrist ?? STANDARD_FRIST);
  const [cv, setCv] = useState(customer?.vorname ?? '');
  const [cn, setCn] = useState(customer?.nachname ?? '');
  const [ct, setCt] = useState(customer?.telefon ?? '');
  const [ck, setCk] = useState(customer?.kennzeichen ?? '');
  const [cm, setCm] = useState(customer?.modell ?? '');
  const [cma, setCma] = useState(customer?.marke ?? '');
  const [editCust, setEditCust] = useState(false);

  /* Picked date not stored yet. While viewing it is saved right away, while
     editing with "Sichern". */
  const [versandNeu, setVersandNeu] = useState<{ v: string | undefined } | null>(null);
  const versandLauf = useRef(0);
  const gespeichert = auftragFrist({ ...order, status, zahlungsFrist }, rechnungen);
  const frist = versandNeu ? { ...gespeichert, versendetAm: versandNeu.v } : gespeichert;
  const erstellt = erstelltAm(order);
  const versendet = wirksamVersendetAm(frist);
  const ov = status === 'zahlung_versendet' ? (tageBisFaellig(frist) ?? 0) < 0 : isOverdue({ ...order, status }, rechnungen);
  const posTotal = sumPositions(order.positionen ?? []).total;
  const d = daysSince(order.statusChangedAt); const hh = hoursSince(order.statusChangedAt);

  const addB = () => setBs((p) => [...p, '']);
  const updB = (i: number, v: string) => setBs((p) => { const n = [...p]; n[i] = v; return n; });
  const remB = (i: number) => setBs((p) => p.filter((_, j) => j !== i));
  // The Offerte reference isn't editable here; keep it in front of the edited lines
  // instead of dropping it on every save.
  const beanstandungen = () => [...(order.beanstandungen ?? []).filter(isOfferteRef), ...bs.filter((x) => x.trim())];
  // Textareas grow with their content, so long complaints stay fully visible.
  const grow = (el: HTMLTextAreaElement | null) => { if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; } };

  function cancelEdit() {
    setEdit(false); setEditCust(false);
    // Discarded edits must not ride along on the next status change (saveStatus).
    setBs(initialBs()); setNotizen(order.notizen ?? '');
    setZahlungsFrist(order.zahlungsFrist ?? STANDARD_FRIST); setVersandNeu(null);
  }

  async function versandAendern(v: string | undefined) {
    const lauf = ++versandLauf.current;
    setVersandNeu({ v });
    if (edit) return;
    try {
      await onVersand(order.id, v);
    } catch {
      // Reported by syncOk; the stored date shows again below.
    } finally {
      if (lauf === versandLauf.current) setVersandNeu(null);
    }
  }

  async function save() {
    setSaving(true);
    const upd: Order = { ...order, status, beanstandungen: beanstandungen(), notizen, offertItems: items, offertBetrag: offB, rechnungsBetrag: recB, zahlungsFrist };
    if (status !== order.status) upd.statusChangedAt = new Date().toISOString();
    const cp = editCust ? { vorname: cv, nachname: cn, telefon: ct, kennzeichen: ck, modell: cm, marke: cma } : null;
    try {
      await onUpdate(upd, cp);
      if (versandNeu) await onVersand(order.id, versandNeu.v);
      setVersandNeu(null); setEdit(false); setEditCust(false);
    } catch {
      // Reported by syncOk; the form stays open with the input.
    } finally {
      setSaving(false);
    }
  }

  async function saveStatus(ns: OrderStatus) {
    setStatus(ns); setSaving(true);
    const upd: Order = { ...order, status: ns, beanstandungen: beanstandungen(), notizen, offertItems: items, offertBetrag: offB, rechnungsBetrag: recB, zahlungsFrist, statusChangedAt: new Date().toISOString() };
    await onUpdate(upd, null); setSaving(false);
  }

  const inp2 = { display: 'block', width: '100%', background: 'var(--fill3)', border: 'none', borderRadius: 9, padding: '9px 12px', fontSize: 16, color: 'var(--label)', outline: 'none' } as const;

  return (
    <Sheet
      title={`Auftrag #${order.orderNumber}`} onClose={onClose} full back={!edit}
      barLeft={
        <div style={{ minWidth: 60, display: 'flex', alignItems: 'center', gap: 6 }}>
          {edit && <button onClick={save} disabled={saving} className="bar-btn" style={{ color: 'var(--blue)', fontWeight: 600 }}>{saving ? '…' : 'Sichern'}</button>}
        </div>
      }
      barRight={
        <div style={{ display: 'flex', gap: 4, minWidth: 60, justifyContent: 'flex-end' }}>
          {!edit && <button onClick={() => setEdit(true)} className="bar-btn">Bearbeiten</button>}
          {edit && <button onClick={cancelEdit} className="bar-btn" style={{ color: 'var(--label2)' }}>Abbrechen</button>}
        </div>
      }
    >
      {ov && (
        <div className="alert-banner alert-danger" style={{ marginBottom: 12 }}>
          <span className="alert-icon"><SFWarning /></span>
          <span className="sf-subhead">{status === 'offerte_versendet' ? 'Offerte >48h ohne Antwort' : 'Zahlung überfällig'}</span>
        </div>
      )}

      <DocSummary
        statusLabel={SC[status].label}
        statusColor={STATUS_FARBE[SC[status].sysColor] ?? 'var(--label2)'}
        amount={!edit && recB ? `CHF ${recB}` : !edit && posTotal > 0 ? `CHF ${posTotal.toFixed(2)}` : undefined}
        amountLabel={recB ? 'Rechnung' : 'Positionen'}
        meta={[
          !edit && customer && <><strong style={{ color: 'var(--label)' }}>{customer.vorname} {customer.nachname}</strong>{[customer.telefon, customer.kennzeichen].filter(Boolean).map((v) => ` · ${v}`).join('')}</>,
          <>Seit {d < 1 ? `${hh} Std.` : `${d} Tagen`} in diesem Status{saving && <>&nbsp;<Spinner size={12} /></>}</>,
        ]}
      >
        {SO.map((s) => (
          <button key={s} onClick={() => saveStatus(s)} disabled={saving} className={`pill-btn ${status === s ? 'pill-btn-active' : 'pill-btn-inactive'}`} style={{ opacity: saving ? 0.5 : 1 }}>
            {SC[s].short}
          </button>
        ))}
      </DocSummary>

      {edit && (
      <div className="inset-grouped-list" style={{ marginBottom: 16 }}>
        <div className="list-row" style={{ cursor: 'default' }}>
          <div style={{ flex: 1 }}>
            <div className="sf-headline">{customer?.vorname ?? ''} {customer?.nachname ?? ''}</div>
            <div className="sf-subhead" style={{ color: 'var(--label2)', marginTop: 3 }}>{customer?.telefon} · {customer?.kennzeichen}</div>
          </div>
          <button onClick={() => setEditCust((p) => !p)} style={{ background: 'none', border: 'none', color: 'var(--blue)', fontSize: 14, fontWeight: 600, cursor: 'pointer', padding: '4px 8px' }}>
            {editCust ? 'Fertig' : 'Bearbeiten'}
          </button>
        </div>
        {editCust && (
          <div style={{ padding: '12px 16px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {([['vorname', cv, setCv], ['nachname', cn, setCn], ['telefon', ct, setCt], ['kennzeichen', ck, setCk], ['marke', cma, setCma], ['modell', cm, setCm]] as [string, string, (v: string) => void][]).map(([k, v, setter]) => (
              <input key={k} value={v} onChange={(e) => setter(e.target.value)} placeholder={{ vorname: 'Vorname', nachname: 'Nachname', telefon: 'Telefon', kennzeichen: 'Kennzeichen', marke: 'Marke', modell: 'Modell' }[k]} style={inp2} />
            ))}
          </div>
        )}
      </div>
      )}

      <p className="section-header">Beanstandungen</p>
      {edit ? (
        <div style={{ marginBottom: 20 }}>
          {bs.map((b, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' }}>
              <textarea
                ref={grow} rows={1} value={b}
                onChange={(e) => { updB(i, e.target.value); grow(e.currentTarget); }}
                placeholder={`Beanstandung ${i + 1}`}
                style={{ ...inp2, flex: 1, resize: 'none', overflow: 'hidden', fontFamily: 'inherit', lineHeight: 1.35 }}
              />
              {bs.length > 1 && (
                <button onClick={() => remB(i)} style={{ background: 'rgba(239,68,68,0.10)', border: '1px solid rgba(239,68,68,0.22)', borderRadius: 9, width: 38, height: 38, color: 'var(--red)', cursor: 'pointer', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <SFXmark />
                </button>
              )}
            </div>
          ))}
          <button onClick={addB} style={{ width: '100%', background: 'var(--surface)', border: '1px dashed var(--border-strong)', borderRadius: 12, padding: 10, cursor: 'pointer', color: 'var(--blue)', fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <SFPlus size={16} /> Hinzufügen
          </button>
        </div>
      ) : (
        <div className="inset-grouped-list" style={{ marginBottom: 16 }}>
          {echteBeanstandungen(order.beanstandungen)
            .map((b, i) => (
              <div key={i} className="list-row" style={{ cursor: 'default', alignItems: 'flex-start' }}>
                <span style={{ fontWeight: 600, color: 'var(--blue)', marginRight: 8, fontSize: 13 }}>{i + 1}.</span>
                <span className="sf-subhead" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', minWidth: 0 }}>{b}</span>
              </div>
            ))}
        </div>
      )}


      {/* ── Positionen (copied from Offerte) ── */}
      {(order.positionen ?? []).length > 0 && (
        <>
          <p className="section-header">Positionen</p>
          <div className="inset-grouped-list" style={{ marginBottom: 16 }}>
            {(order.positionen ?? []).map((pos, i) => {
              const ap = pos.typ === 'arbeit'   ? (pos as ArbeitPosition)   : null;
              const mp = pos.typ === 'material' ? (pos as MaterialPosition) : null;
              return (
                <div key={i} className="list-row" style={{ cursor: 'default' }}>
                  <div style={{ flex: 1 }}>
                    <div className="sf-subhead">{positionsText(pos)}</div>
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--label2)', marginTop: 2, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      {ap
                        ? `Arbeit${ap.ze ? ` · ${ap.ze} ZE` : ''}`
                        : `${positionsArt(pos)}${mp?.menge ? ` · ${mp.menge}×` : ''}${mp?.stueckpreis ? ` · CHF ${mp.stueckpreis}/Stk` : ''}${mp?.ze ? ` · ${mp.ze} ZE` : ''}`
                      }
                      {mp && <> <PartLink url={mp.link} /></>}
                    </div>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--label)', flexShrink: 0 }}>
                    {ap ? '—' : `CHF ${parseFloat(pos.preis || '0').toFixed(2)}`}
                  </div>
                </div>
              );
            })}
            <div className="list-row" style={{ cursor: 'default', background: 'var(--surface-2)' }}>
              <div className="sf-headline" style={{ flex: 1 }}>Total Positionen</div>
              <div style={{ fontWeight: 650, fontSize: 20, color: 'var(--label)', letterSpacing: '-0.4px', fontVariantNumeric: 'tabular-nums' }}>
                CHF {sumPositions(order.positionen ?? []).total.toFixed(2)}
              </div>
            </div>
          </div>
        </>
      )}

      <PartsOrder
        docLabel={`Auftrag #${order.orderNumber}`}
        positionen={order.positionen ?? []}
        onSave={(positionen, materialStatus) => onUpdate({ ...order, positionen, materialStatus }, null)}
      />

      {edit && (
        <>
        <p className="section-header">Rechnung</p>
        <div className="form-section" style={{ marginBottom: 16 }}>
          <div style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--label2)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 3 }}>Rechnungsbetrag</div>
              <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--label2)' }}>Gesamtbetrag in CHF</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--label2)' }}>CHF</span>
              <input
                type="number"
                value={recB}
                onChange={(e) => setRecB(e.target.value)}
                placeholder="0.00"
                min={0}
                step="0.05"
                style={{ background: 'var(--input-bg)', border: '1.5px solid var(--input-border)', outline: 'none', fontSize: 20, fontWeight: 700, color: 'var(--label)', textAlign: 'right', width: 120, letterSpacing: '-0.4px', fontFamily: 'inherit', borderRadius: 8, padding: '4px 8px' }}
              />
            </div>
          </div>
        </div>
        </>
      )}

      {/* ── Versand & Zahlungsfrist: counted from the Versendedatum, or the Erstelldatum while none is entered ── */}
      <p className="section-header">Versand & Zahlungsfrist</p>
      <div className="glass-panel rv-card">
        <div className="rv-row">
          <label className="rv-label" htmlFor="od-versendet">
            Versendedatum
            {erstellt && <span className="rv-hinweis no-print">{frist.versendetAm ? `Leer = Erstelldatum (${formatDateCH(erstellt)})` : 'Wie Erstelldatum'}</span>}
          </label>
          <DatumInput id="od-versendet" className="cf-input rv-datum" value={frist.versendetAm} standard={erstellt} onCommit={versandAendern} />
          <span className="rv-wert rv-print">{versendet ? formatDateCH(versendet) : '—'}</span>
        </div>
        <FristZeilen
          rechnung={frist}
          eingabe={edit && !fristVonRechnung(order, rechnungen) && (
            <input
              className="cf-input rv-tage" type="number" inputMode="numeric" min={1} aria-label="Zahlungsfrist in Tagen"
              value={zahlungsFrist} onChange={(e) => setZahlungsFrist(e.target.value)} placeholder={STANDARD_FRIST}
            />
          )}
        />
        {rechnungenZuAuftrag(order, rechnungen).map((r) => {
          const datum = wirksamVersendetAm(r);
          const faellig = berechneFaelligAm(r);
          return (
            <div key={r.id} className="rv-row">
              <span className="rv-label">
                {rechnungDocName(r)} #{r.rechnungNumber}
                {datum && <span className="rv-hinweis">{r.versendetAm ? 'Versendet' : 'Erstellt'} {formatDateCH(datum)}</span>}
              </span>
              {faellig && <span className="rv-wert">Fällig {formatDateCH(faellig)}</span>}
            </div>
          );
        })}
      </div>

      {edit ? (
        <>
          <p className="section-header">Notizen</p>
          <div className="form-section" style={{ marginBottom: 16 }}>
            <textarea value={notizen} onChange={(e) => setNotizen(e.target.value)} placeholder="Interne Notizen…" rows={3} style={{ display: 'block', width: '100%', padding: '11px 16px', background: 'var(--input-bg)', border: '1.5px solid var(--input-border)', borderRadius: 8, outline: 'none', fontSize: 17, color: 'var(--label)', resize: 'vertical' }} />
          </div>
        </>
      ) : notizen ? (
        <div style={{ background: 'var(--fill3)', borderRadius: 12, padding: '12px 14px', fontSize: 15, color: 'var(--label2)', marginBottom: 16 }}>{notizen}</div>
      ) : null}

      <DocActions
        documents={[{ key: 'pdf', label: 'Auftrag PDF', onClick: () => exportOrderPDF(order, customer, rechnungen) }]}
        manage={[{ key: 'del', label: 'Auftrag löschen', tone: 'destructive', onClick: async () => { if (window.confirm('Auftrag wirklich löschen?')) await onDelete(order.id); } }]}
      />
      <div className="doc-foot" style={{ paddingBottom: 8 }}>Erstellt: {formatDateCH(order.createdAt)} · #{order.orderNumber}</div>
    </Sheet>
  );
}
