import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Drug, type Medication, type Schedule } from '../api';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

type TimeRow = {
  key: string;
  id?: string;
  time_of_day: string;
  days_of_week: number[];
  dose_qty: string;
  with_food: boolean;
};

const toRow = (s: Schedule): TimeRow => ({ ...s, key: s.id, dose_qty: String(s.dose_qty) });

// Not crypto.randomUUID(): it is missing on plain http, which is how the phone loads the dev server.
let newRows = 0;

const emptyRow = (): TimeRow => ({
  key: `new-${++newRows}`,
  time_of_day: '',
  days_of_week: EVERY_DAY,
  dose_qty: '1',
  with_food: false,
});

const unchanged = (row: TimeRow, saved: Schedule) =>
  row.time_of_day === saved.time_of_day &&
  Number(row.dose_qty) === saved.dose_qty &&
  row.with_food === saved.with_food &&
  [...row.days_of_week].sort().join() === [...saved.days_of_week].sort().join();

type Props = {
  medication: Medication | null;
  schedules: Schedule[];
  onClose: (message?: string) => void;
};

export function MedForm({ medication, schedules, onClose }: Props) {
  // Both track what the server already has, so retrying after an error never saves anything twice.
  const medId = useRef(medication?.id);
  const saved = useRef(new Map(schedules.map((s) => [s.id, s])));

  const [fields, setFields] = useState({
    name: medication?.name ?? '',
    generic_name: medication?.generic_name ?? null,
    fda_set_id: medication?.fda_set_id ?? null,
    strength: medication?.strength ?? '',
    form: medication?.form ?? '',
    instructions: medication?.instructions ?? '',
    stock_qty: String(medication?.stock_qty ?? 0),
    refill_threshold: String(medication?.refill_threshold ?? 7),
  });
  const [rows, setRows] = useState<TimeRow[]>(() => schedules.map(toRow));
  const [typed, setTyped] = useState('');
  const [drugs, setDrugs] = useState<Drug[]>([]);
  const [searchNote, setSearchNote] = useState('');
  const [refill, setRefill] = useState('');
  const [confirmingStop, setConfirmingStop] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  useEffect(() => heading.current?.focus(), []);

  useEffect(() => {
    setDrugs([]);
    setSearchNote('');
    if (typed.trim().length < 3) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearchNote('Searching drug names…');
      try {
        const found = await api<Drug[]>(`/drugs/search?q=${encodeURIComponent(typed)}`, 'GET', undefined, controller.signal);
        setDrugs(found);
        setSearchNote(found.length ? `${found.length} suggestions below` : 'No suggestions. You can keep the name you typed.');
      } catch (err) {
        if (!controller.signal.aborted) setSearchNote((err as Error).message);
      }
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [typed]);

  const set = (patch: Partial<typeof fields>) => setFields((f) => ({ ...f, ...patch }));
  const setRow = (key: string, patch: Partial<TimeRow>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  function pick(drug: Drug) {
    set({ name: drug.name, generic_name: drug.generic_name, fda_set_id: drug.set_id });
    setTyped('');
    nameInput.current?.focus();
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!fields.name.trim()) return setError('Enter the medicine name.');
    if (rows.some((r) => r.days_of_week.length === 0)) return setError('Choose at least one day for each time.');
    const slots = rows.map((r) => `${r.time_of_day} ${[...r.days_of_week].sort()}`);
    if (new Set(slots).size !== slots.length) return setError('The same time is listed twice.');

    run(async () => {
      const body = {
        name: fields.name.trim(),
        generic_name: fields.generic_name,
        fda_set_id: fields.fda_set_id,
        strength: fields.strength.trim() || null,
        form: fields.form.trim() || null,
        instructions: fields.instructions.trim() || null,
        refill_threshold: Number(fields.refill_threshold),
      };
      const stock_qty = Number(fields.stock_qty);
      if (medId.current) {
        // Stock changes only through "Add refill" once the medicine exists.
        await api(`/medications/${medId.current}`, 'PATCH', body);
      } else {
        medId.current = (await api<Medication>('/medications', 'POST', { ...body, stock_qty })).id;
      }

      // Add new and changed times before removing old ones, so a failure never loses a reminder.
      for (const row of rows) {
        const before = row.id ? saved.current.get(row.id) : undefined;
        if (before && unchanged(row, before)) continue;
        const created = await api<Schedule>('/schedules', 'POST', {
          medication_id: medId.current,
          time_of_day: row.time_of_day,
          days_of_week: row.days_of_week,
          dose_qty: Number(row.dose_qty),
          with_food: row.with_food,
        });
        saved.current.set(created.id, created);
        row.id = created.id;
      }
      const keep = new Set(rows.map((r) => r.id));
      for (const id of [...saved.current.keys()]) {
        if (keep.has(id)) continue;
        await api(`/schedules/${id}`, 'DELETE');
        saved.current.delete(id);
      }
      onClose(`Saved ${body.name}.`);
    });
  }

  function addRefill() {
    const qty = Number(refill);
    if (!Number.isInteger(qty) || qty < 1) return setError('Enter how many you added, as a whole number.');
    run(async () => {
      const updated = await api<Medication>(`/medications/${medId.current}/refill`, 'POST', { qty });
      set({ stock_qty: String(updated.stock_qty) });
      setRefill('');
      setMessage(`Stock is now ${updated.stock_qty}.`);
    });
  }

  const setActive = (active: boolean) =>
    run(async () => {
      if (active) await api(`/medications/${medId.current}`, 'PATCH', { active: true });
      else await api(`/medications/${medId.current}`, 'DELETE');
      onClose(`${active ? 'Restarted' : 'Stopped'} ${medication!.name}.`);
    });

  return (
    <>
      <h1 ref={heading} tabIndex={-1}>{medication ? 'Edit medicine' : 'Add a medicine'}</h1>
      <button className="button-secondary" onClick={() => onClose()} disabled={busy}>
        Back to medicines
      </button>

      <form onSubmit={save}>
        <label>
          Medicine name
          <input
            ref={nameInput}
            required
            maxLength={200}
            autoComplete="off"
            aria-describedby="name-help"
            value={fields.name}
            onChange={(e) => {
              // A typed name no longer matches the picked drug label.
              set({ name: e.target.value, generic_name: null, fda_set_id: null });
              setTyped(e.target.value);
            }}
          />
        </label>
        <p id="name-help" className="muted">
          {fields.generic_name ? `Generic name: ${fields.generic_name}` : 'Type 3 letters to see suggestions.'}
        </p>
        <p role="status">{searchNote}</p>
        {drugs.length > 0 && (
          <div className="suggestions">
            <ul className="rows" aria-label="Drug name suggestions">
              {drugs.map((d) => (
                <li key={d.set_id}>
                  <button type="button" onClick={() => pick(d)}>
                    <strong>{d.name}</strong>
                    {d.generic_name && d.generic_name.toLowerCase() !== d.name.toLowerCase() && <span>{d.generic_name}</span>}
                  </button>
                </li>
              ))}
            </ul>
            <p className="muted">Names from openFDA (US drug labels). Check the name against your prescription.</p>
          </div>
        )}

        <label>
          Strength, as on the pack (for example 500mg)
          <input maxLength={200} value={fields.strength} onChange={(e) => set({ strength: e.target.value })} />
        </label>
        <label>
          Form (for example tablet or syrup)
          <input maxLength={200} value={fields.form} onChange={(e) => set({ form: e.target.value })} />
        </label>
        <label>
          Instructions from your prescription
          <textarea rows={3} maxLength={1000} value={fields.instructions} onChange={(e) => set({ instructions: e.target.value })} />
        </label>

        <h2>Times</h2>
        {rows.length === 0 && <p>No times set.</p>}
        {rows.map((row, i) => (
          <fieldset key={row.key}>
            <legend>Time {i + 1}</legend>
            <label>
              Time
              <input type="time" required value={row.time_of_day} onChange={(e) => setRow(row.key, { time_of_day: e.target.value })} />
            </label>
            <label>
              How many each time
              <input type="number" required min="0.25" max="100" step="0.25" value={row.dose_qty} onChange={(e) => setRow(row.key, { dose_qty: e.target.value })} />
            </label>
            <label className="check">
              <input type="checkbox" checked={row.with_food} onChange={(e) => setRow(row.key, { with_food: e.target.checked })} />
              Take with food
            </label>
            <div className="choices" role="group" aria-label={`Days for time ${i + 1}`}>
              {DAYS.map((day, d) => (
                <button
                  key={day}
                  type="button"
                  className="choice"
                  aria-label={day}
                  aria-pressed={row.days_of_week.includes(d)}
                  onClick={() =>
                    setRow(row.key, {
                      days_of_week: row.days_of_week.includes(d)
                        ? row.days_of_week.filter((x) => x !== d)
                        : [...row.days_of_week, d].sort(),
                    })
                  }
                >
                  {row.days_of_week.includes(d) ? '✓ ' : ''}{day.slice(0, 3)}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="button-secondary"
              aria-label={`Remove time ${i + 1}`}
              onClick={() => setRows((all) => all.filter((r) => r.key !== row.key))}
            >
              Remove this time
            </button>
          </fieldset>
        ))}
        <button type="button" className="button-secondary" onClick={() => setRows((all) => [...all, emptyRow()])}>
          Add a time
        </button>

        <h2>Stock</h2>
        {medication ? (
          <p>{fields.stock_qty} left</p>
        ) : (
          <label>
            How many you have now
            <input type="number" required min="0" max="100000" step="1" value={fields.stock_qty} onChange={(e) => set({ stock_qty: e.target.value })} />
          </label>
        )}
        <label>
          Warn me when this many are left
          <input type="number" required min="0" max="100000" step="1" value={fields.refill_threshold} onChange={(e) => set({ refill_threshold: e.target.value })} />
        </label>

        {error && <p className="notice" role="alert">{error}</p>}
        <button className="button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save medicine'}</button>
      </form>

      {medication && (
        <section aria-label="Refill and stop">
          <label>
            Add refill: how many you added
            <input type="number" min="1" step="1" value={refill} onChange={(e) => setRefill(e.target.value)} />
          </label>
          <button className="button-secondary" onClick={addRefill} disabled={busy}>Add refill</button>
          <p role="status">{message}</p>

          {!medication.active ? (
            <button className="button-secondary" onClick={() => setActive(true)} disabled={busy}>Restart this medicine</button>
          ) : confirmingStop ? (
            <div className="notice">
              <p><strong>Stop {medication.name}?</strong> It moves to Stopped and you can restart it. Talk to your doctor before you stop taking a medicine.</p>
              <button className="button-secondary" onClick={() => setActive(false)} disabled={busy}>Yes, stop it here</button>{' '}
              <button className="button-secondary" onClick={() => setConfirmingStop(false)} disabled={busy}>No, keep it</button>
            </div>
          ) : (
            <button className="button-secondary" onClick={() => setConfirmingStop(true)}>Stop this medicine</button>
          )}
        </section>
      )}
    </>
  );
}
