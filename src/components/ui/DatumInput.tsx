import { useEffect, useState } from 'react';
import { istDatum } from '../../lib/zahlungsfrist';

/** Date field that only reports complete dates. A date input is '' while a
    segment is missing, which must not clear the stored date: clearing counts
    once the field is left empty, a half-typed date goes back to the stored one.
    While nothing is stored the field shows `standard`, which is never stored by itself. */
export default function DatumInput({ id, value, standard, onCommit, className = 'cf-input' }: {
  id: string;
  value?: string;
  standard?: string;
  onCommit: (v: string | undefined) => void;
  className?: string;
}) {
  const angezeigt = value ?? standard ?? '';
  const [draft, setDraft] = useState(angezeigt);
  useEffect(() => { setDraft(angezeigt); }, [angezeigt]);

  return (
    <input
      id={id} type="date" className={className} value={draft} min="2000-01-01" max="2099-12-31"
      onChange={(e) => {
        const v = e.target.value;
        setDraft(v);
        if (istDatum(v) && v !== value) onCommit(v);
      }}
      onBlur={(e) => {
        const el = e.target;
        if (istDatum(el.value)) return;
        if (el.value === '' && !el.validity.badInput) {
          if (value) onCommit(undefined);
          setDraft(standard ?? '');
          return;
        }
        el.value = angezeigt;
        setDraft(angezeigt);
      }}
    />
  );
}
