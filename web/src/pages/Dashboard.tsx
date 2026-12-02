// What a caregiver sees: view and acknowledge only (docs/API.md §Dashboard).
import { useEffect, useState } from 'react';
import { api } from '../api';
import { AcceptCode } from './Link';

type Person = { id: string; full_name: string; adherence_7d: number | null };
type Alert = { id: string; kind: 'missed_dose' | 'refill'; message: string; created_at: string; acknowledged_at: string | null };
type Data = {
  adherence_pct: number | null;
  missed: { dose_event_id: string; medication_name: string; date: string; time: string }[];
  low_stock: { medication_id: string; name: string; stock_qty: number; refill_threshold: number }[];
  alerts: Alert[];
  daily: { date: string; taken: number; missed: number; skipped: number }[];
};

const REFRESH_MS = 30_000;
const nameOf = (p: Person) => p.full_name || 'Unnamed person';

// The dates are already in the patient's timezone, so format them without shifting.
const dayName = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

function PersonDashboard({ person }: { person: Person }) {
  const [data, setData] = useState<Data | null>(null);
  const [updated, setUpdated] = useState('');
  const [error, setError] = useState('');
  const [ackError, setAckError] = useState('');
  const [marking, setMarking] = useState('');
  const [message, setMessage] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    // The next refresh is booked only after this one ends, so slow replies cannot pile up.
    async function load() {
      try {
        setData(await api<Data>(`/patients/${person.id}/dashboard?days=7`, 'GET', undefined, controller.signal));
        setUpdated(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
        setError('');
      } catch (err) {
        if (controller.signal.aborted) return;
        setError((err as Error).message);
      }
      if (!controller.signal.aborted) timer = setTimeout(load, REFRESH_MS);
    }
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [person.id, version]);

  async function acknowledge(alert: Alert) {
    setMarking(alert.id);
    setAckError('');
    setMessage('');
    try {
      await api(`/alerts/${alert.id}/ack`, 'POST');
      setMessage('Marked as seen.');
    } catch (err) {
      setAckError((err as Error).message);
    }
    setMarking('');
    // Restarts the refresh, which also drops any older reply still on its way.
    setVersion((v) => v + 1);
  }

  return (
    <>
      {error && (
        <div className="notice" role="alert">
          <p>{error}{data ? ` Showing what was loaded at ${updated}.` : ''}</p>
          <button className="button-secondary" onClick={() => setVersion((v) => v + 1)}>Try again</button>
        </div>
      )}
      {!data ? (
        !error && <p role="status">Loading…</p>
      ) : (
        <>
          <h2>Last 7 days: {nameOf(person)}</h2>
          {data.adherence_pct === null ? (
            <p>No doses were due in these 7 days.</p>
          ) : (
            <p><span className="figure tabular">{data.adherence_pct}%</span> of due doses taken</p>
          )}
          <div className="days-box">
            <table className="days tabular">
              <caption>Doses each day. A dose is missed 30 minutes after its time.</caption>
              <thead>
                <tr><th scope="col">Day</th><th scope="col">Taken</th><th scope="col">Missed</th><th scope="col">Skipped</th></tr>
              </thead>
              <tbody>
                {data.daily.map((d) => {
                  const due = d.taken + d.missed + d.skipped;
                  return (
                    <tr key={d.date}>
                      <th scope="row">
                        {dayName(d.date)}
                        {/* Decoration only: the numbers beside it say the same thing. */}
                        {due > 0 && <span className="bar" aria-hidden="true"><span style={{ width: `${(100 * d.taken) / due}%` }} /></span>}
                      </th>
                      <td data-label="Taken">{d.taken}</td><td data-label="Missed">{d.missed}</td><td data-label="Skipped">{d.skipped}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {data.alerts.length > 0 && (
            <>
              <h2>Alerts</h2>
              <p role="status">{message}</p>
              {ackError && <p className="notice" role="alert">{ackError}</p>}
              <ul className="rows">
                {data.alerts.map((a) => (
                  <li key={a.id}>
                    <div>
                      <p><strong>{a.message}</strong></p>
                      <p className="muted">
                        {new Date(a.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                    {a.acknowledged_at ? (
                      <p>Seen</p>
                    ) : (
                      <button
                        className="button-secondary"
                        aria-label={`Mark as seen: ${a.message}`}
                        disabled={marking !== ''}
                        onClick={() => acknowledge(a)}
                      >
                        Mark as seen
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}

          <h2>Missed doses</h2>
          {data.missed.length === 0 ? (
            <p>None in these 7 days.</p>
          ) : (
            <ul className="rows">
              {data.missed.map((m) => (
                <li key={m.dose_event_id}>
                  <p><strong className="missed">Missed</strong> {m.medication_name}</p>
                  <p className="tabular">{dayName(m.date)}, {m.time}</p>
                </li>
              ))}
            </ul>
          )}

          <h2>Running low</h2>
          {data.low_stock.length === 0 ? (
            <p>No medicine is running low.</p>
          ) : (
            <ul className="rows">
              {data.low_stock.map((m) => (
                <li key={m.medication_id}>
                  <p><strong>{m.name}</strong></p>
                  <p>{m.stock_qty} left</p>
                </li>
              ))}
            </ul>
          )}
          <p className="muted">Updated at {updated}. Refreshes every 30 seconds.</p>
        </>
      )}
    </>
  );
}

export function Dashboard() {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api<Person[]>('/care/patients', 'GET', undefined, controller.signal).then(
      (next) => { setPeople(next); setError(''); },
      (err: Error) => { if (!controller.signal.aborted) setError(err.message); },
    );
    return () => controller.abort();
  }, [version]);

  const person = people?.find((p) => p.id === chosen) ?? people?.[0];

  function linked(patientId: string) {
    setChosen(patientId);
    setAdding(false);
    setPeople(null);
    setVersion((v) => v + 1);
  }

  return (
    <>
      <h1>Caregiver</h1>
      {error ? (
        <div className="notice" role="alert">
          <p>{error}</p>
          <button className="button-secondary" onClick={() => { setError(''); setVersion((v) => v + 1); }}>Try again</button>
        </div>
      ) : people === null ? (
        <p role="status">Loading…</p>
      ) : !person ? (
        <>
          <p>You are not linked to anyone yet. Ask them to make a code on their Medicines page.</p>
          <AcceptCode onLinked={linked} />
        </>
      ) : (
        <>
          {people.length > 1 && (
            <div className="choices" role="group" aria-label="Person">
              {people.map((p) => (
                <button key={p.id} className="choice" aria-pressed={p.id === person.id} onClick={() => setChosen(p.id)}>
                  {nameOf(p)}
                </button>
              ))}
            </div>
          )}
          <PersonDashboard key={person.id} person={person} />
          <button className="button-secondary" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            Link another person
          </button>
          {adding && <AcceptCode onLinked={linked} />}
        </>
      )}
    </>
  );
}
