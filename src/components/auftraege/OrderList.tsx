import { useState } from 'react';
import { SFChevron, SFXmark } from '../Icons';
import { isOverdue, daysSince, formatDateCH } from '../../lib/utils';
import { SC, SO } from '../../constants/statuses';
import { exportOrderPDF } from '../../lib/pdf-auftrag';
import { auftragFrist, fristText, tageBisFaellig, wirksamVersendetAm } from '../../lib/zahlungsfrist';
import type { Customer, Order, Rechnung } from '../../types';
import { useApp } from '../../context/AppContext';

interface OrderListProps {
  orders: Order[];
  rechnungen: Rechnung[];
  customers: Customer[];
  onOrderClick: (o: Order) => void;
  onEditClick: (o: Order) => void;
  onNew: () => void;
}

export default function OrderList({ orders, rechnungen, customers, onOrderClick, onEditClick, onNew }: OrderListProps) {
  const { docKunde } = useApp();
  const [search, setSearch] = useState('');

  const filtered = search.trim()
    ? orders.filter((o) => {
        const c = customers.find((x) => x.id === o.customerId);
        const q = search.toLowerCase();
        return [c?.vorname, c?.nachname, c?.kennzeichen, c?.marke, c?.modell, `#${o.orderNumber}`]
          .some((v) => v?.toLowerCase().includes(q));
      })
    : orders;

  const sortByName = (a: Order, b: Order) => {
    const ca = customers.find((x) => x.id === a.customerId);
    const cb = customers.find((x) => x.id === b.customerId);
    const na = ca ? `${ca.nachname} ${ca.vorname}`.toLowerCase() : 'zzz';
    const nb = cb ? `${cb.nachname} ${cb.vorname}`.toLowerCase() : 'zzz';
    return na < nb ? -1 : na > nb ? 1 : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  };

  const done = filtered.filter((o) => o.status === 'abgeschlossen').sort(sortByName);

  return (
    <div style={{ padding: '0 16px' }}>
      <div className="page-head">
        <h1 className="sf-title1">Aufträge</h1>
        <button onClick={onNew} className="btn-tinted">+ Neue</button>
      </div>

      <div className="search-bar-wrap" style={{ padding: '0 0 12px' }}>
        <div className="search-bar">
          <span className="search-icon">⌕</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, Kennzeichen, Modell…"
            autoComplete="off"
          />
          {search && (
            <button onClick={() => setSearch('')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--label3)', padding: 0 }}>
              <SFXmark />
            </button>
          )}
        </div>
      </div>

      {SO.filter((s) => s !== 'abgeschlossen').map((s) => {
        const grp = filtered.filter((o) => o.status === s).sort(sortByName);
        if (!grp.length) return null;
        return (
          <div key={s}>
            <p className="section-header" style={{ paddingLeft: 0 }}>{SC[s].label} ({grp.length})</p>
            <div className="inset-grouped-list" style={{ marginBottom: 4 }}>
              {grp.map((o) => {
                const c = customers.find((x) => x.id === o.customerId);
                const ov = isOverdue(o, rechnungen); const dv = daysSince(o.statusChangedAt);
                const frist = auftragFrist(o, rechnungen);
                const versendet = wirksamVersendetAm(frist);
                const resttage = tageBisFaellig(frist);
                return (
                  <div key={o.id} className="list-row" tabIndex={0} onClick={() => onOrderClick(o)} style={ov ? { boxShadow: 'inset 2px 0 0 var(--red)' } : undefined}>
                    <div style={{ flex: 1 }}>
                      {ov && resttage === undefined && <div style={{ fontSize: 11, color: 'var(--red)', fontWeight: 600, marginBottom: 2 }}>Frist überschritten</div>}
                      <div style={{ fontWeight: 600, fontSize: 16 }}>#{o.orderNumber} – {c?.vorname ?? ''} {c?.nachname ?? ''}</div>
                      <div style={{ fontSize: 13, color: 'var(--label3)', marginTop: 1 }}>{docKunde(o)?.kennzeichen ?? ''} · {dv < 1 ? 'heute' : `${dv}T`}{versendet ? ` · ${frist.versendetAm ? 'Versendet' : 'Erstellt'} ${formatDateCH(versendet)}` : ''}</div>
                      {resttage !== undefined && (
                        <div style={{ marginTop: 4 }}>
                          <span className={`sp-badge ${resttage < 0 ? 'sp-badge-red' : resttage === 0 ? 'sp-badge-orange' : 'sp-badge-accent'}`}>{fristText(resttage)}</span>
                        </div>
                      )}
                    </div>
                    <button onClick={(e) => { e.stopPropagation(); exportOrderPDF(o, docKunde(o), rechnungen); }} className="excel-btn" title="PDF herunterladen">PDF</button>
                    <button onClick={(e) => { e.stopPropagation(); onEditClick(o); }} className="excel-btn" title="Bearbeiten">✎</button>
                    <span style={{ color: 'var(--label3)', marginLeft: 4 }}><SFChevron /></span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {done.length > 0 && (
        <details style={{ marginBottom: 8 }}>
          <summary style={{ padding: '8px 0', cursor: 'pointer', color: 'var(--label2)', fontWeight: 600, fontSize: 15, listStyle: 'none', userSelect: 'none', display: 'flex', alignItems: 'center', gap: 6 }}>
            ▶ Abgeschlossen ({done.length})
          </summary>
          <div className="inset-grouped-list" style={{ marginTop: 8 }}>
            {done.map((o) => {
              const c = customers.find((x) => x.id === o.customerId);
              return (
                <div key={o.id} className="list-row" tabIndex={0} onClick={() => onOrderClick(o)} style={{ opacity: 0.65 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 500, fontSize: 15 }}>#{o.orderNumber} – {c?.vorname ?? ''} {c?.nachname ?? ''}</div>
                    <div style={{ fontSize: 12, color: 'var(--label3)' }}>{formatDateCH(o.createdAt)}</div>
                  </div>
                  <button onClick={(e) => { e.stopPropagation(); exportOrderPDF(o, docKunde(o), rechnungen); }} className="excel-btn" title="PDF herunterladen">PDF</button>
                  <button onClick={(e) => { e.stopPropagation(); onEditClick(o); }} className="excel-btn" title="Bearbeiten">✎</button>
                  <span style={{ color: 'var(--label3)' }}><SFChevron /></span>
                </div>
              );
            })}
          </div>
        </details>
      )}

      {orders.length > 0 && filtered.length === 0 && (
        <div className="glass-panel" style={{ padding: 40, textAlign: 'center', color: 'var(--label3)' }}>Keine Aufträge gefunden.</div>
      )}
      {!orders.length && <div className="glass-panel" style={{ padding: 40, textAlign: 'center', color: 'var(--label3)' }}>Noch keine Aufträge.</div>}
    </div>
  );
}
