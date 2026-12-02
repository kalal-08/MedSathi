import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type Medication, type Schedule } from '../api';
import { MedForm } from './MedForm';

const FILTERS = { current: 'Current', low: 'Running low', stopped: 'Stopped' } as const;
type Filter = keyof typeof FILTERS;

export const isLow = (m: Medication) => m.stock_qty <= m.refill_threshold;

export function Medications({ footer }: { footer?: ReactNode }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('current');
  const [list, setList] = useState<Medication[] | null>(null);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState<Medication | 'new' | null>(null);
  const [version, setVersion] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const returning = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ active: String(filter !== 'stopped') });
      if (query.trim()) params.set('q', query.trim());
      try {
        const [meds, times] = await Promise.all([
          api<Medication[]>(`/medications?${params}`, 'GET', undefined, controller.signal),
          api<Schedule[]>('/schedules', 'GET', undefined, controller.signal),
        ]);
        setList(filter === 'low' ? meds.filter(isLow) : meds);
        setSchedules(times);
        setError('');
      } catch (err) {
        if (!controller.signal.aborted) setError((err as Error).message);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, filter, version]);

  // Keyboard and screen-reader users land on the heading after leaving the form.
  useEffect(() => {
    if (!editing && returning.current) heading.current?.focus();
    returning.current = editing !== null;
  }, [editing]);

  const close = useCallback((saved?: string) => {
    setEditing(null);
    setMessage(saved ?? '');
    setList(null);
    setVersion((v) => v + 1);
  }, []);

  if (editing) {
    const medication = editing === 'new' ? null : editing;
    return (
      <MedForm
        medication={medication}
        schedules={schedules.filter((s) => s.medication_id === medication?.id)}
        onClose={close}
      />
    );
  }

  return (
    <>
      <h1 ref={heading} tabIndex={-1}>Medicines</h1>
      <p role="status">{message}</p>
      <button className="button-primary" onClick={() => { setMessage(''); setEditing('new'); }}>
        Add a medicine
      </button>

      <label>
        Search by name
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div className="choices" role="group" aria-label="Show">
        {(Object.keys(FILTERS) as Filter[]).map((key) => (
          <button
            key={key}
            className="choice"
            aria-pressed={filter === key}
            onClick={() => { setList(null); setFilter(key); }}
          >
            {FILTERS[key]}
          </button>
        ))}
      </div>

      {error ? (
        <div className="notice" role="alert">
          <p>{error}</p>
          <button className="button-secondary" onClick={() => setVersion((v) => v + 1)}>Try again</button>
        </div>
      ) : list === null ? (
        <p role="status">Loading medicines…</p>
      ) : (
        <>
          <p role="status">
            {list.length === 0 ? 'No medicines match.' : `${list.length} ${list.length === 1 ? 'medicine' : 'medicines'}`}
          </p>
          <ul className="rows">
            {list.map((m) => {
              const times = schedules.filter((s) => s.medication_id === m.id).map((s) => s.time_of_day);
              return (
                <li key={m.id}>
                  <div>
                    <h2>{[m.name, m.strength].filter(Boolean).join(' ')}</h2>
                    {m.generic_name && <p className="muted">{m.generic_name}</p>}
                    <p className="tabular">{times.length ? `Times: ${times.join(', ')}` : 'No times set'}</p>
                    <p>
                      {isLow(m) ? <strong>Running low: {m.stock_qty} left</strong> : `${m.stock_qty} left`}
                    </p>
                  </div>
                  <button
                    className="button-secondary"
                    aria-label={`Edit ${m.name} ${m.strength ?? ''}`.trim()}
                    onClick={() => { setMessage(''); setEditing(m); }}
                  >
                    Edit
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {footer}
    </>
  );
}
