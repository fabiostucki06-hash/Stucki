import { berechneFaelligAm, fristTage, fristText, tageBisFaellig } from '../../lib/zahlungsfrist';
import { formatDateCH } from '../../lib/utils';
import type { Rechnung } from '../../types';

/** "Zahlungsfrist" and "Fällig am" rows of a Rechnung, as its own view and its
    Auftrag show them. Nothing without a payment term (Vorkasse). */
export default function FristZeilen({ rechnung }: { rechnung: Rechnung }) {
  const frist = fristTage(rechnung);
  if (frist == null) return null;
  const faelligAm = berechneFaelligAm(rechnung);
  const resttage = tageBisFaellig(rechnung);
  return (
    <>
      <div className="rv-row">
        <span className="rv-label">Zahlungsfrist</span>
        <span className="rv-wert">{frist} Tage netto</span>
      </div>
      <div className="rv-row">
        <span className="rv-label">Fällig am</span>
        {resttage !== undefined && (
          <span className={`sp-badge no-print ${resttage < 0 ? 'sp-badge-red' : resttage === 0 ? 'sp-badge-orange' : 'sp-badge-accent'}`}>{fristText(resttage)}</span>
        )}
        <span className="rv-wert">{faelligAm ? formatDateCH(faelligAm) : '—'}</span>
      </div>
    </>
  );
}
