import type { ReactNode } from 'react';
import { berechneFaelligAm, fristTage, fristText, tageBisFaellig, type FristAngaben } from '../../lib/zahlungsfrist';
import { formatDateCH } from '../../lib/utils';

/** "Zahlungsfrist" and "Fällig am" rows of a Rechnung or Auftrag. Nothing without a
    payment term (Vorkasse), unless `eingabe` (a field for the term) is given. */
export default function FristZeilen({ rechnung, eingabe }: { rechnung: FristAngaben; eingabe?: ReactNode }) {
  const frist = fristTage(rechnung);
  if (frist == null && !eingabe) return null;
  const faelligAm = berechneFaelligAm(rechnung);
  const resttage = tageBisFaellig(rechnung);
  return (
    <>
      <div className="rv-row">
        <span className="rv-label">Zahlungsfrist{eingabe ? ' (Tage)' : ''}</span>
        {eingabe || <span className="rv-wert">{frist} Tage netto</span>}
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
