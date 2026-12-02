// Linking a patient and a caregiver with a one-time code (docs/API.md §Care).
import { useState, type FormEvent } from 'react';
import { api } from '../api';

/** Patient side. Pressing the button is the consent, so the page says what it shares first. */
export function InviteCode() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function make() {
    setBusy(true);
    setError('');
    try {
      setCode((await api<{ code: string }>('/care/invites', 'POST')).code);
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <section className="share">
      <h2>Share with a caregiver</h2>
      <p>
        A caregiver with your code can see your medicines, which doses you took or missed, and what is running low.
        They cannot change anything about your medicines.
      </p>
      {!code && (
        <button className="button-secondary" disabled={busy} onClick={make}>
          {busy ? 'Making a code…' : 'Yes, make a code'}
        </button>
      )}
      <div role="status">
        {code && (
          <>
            <p>Your code. Give it only to the person you trust.</p>
            {/* Spelled out for screen readers, which would otherwise read it as a word. */}
            <p className="code" aria-label={`Code: ${code.split('').join(' ')}`}>{code}</p>
            <p>It works once and stops working after 24 hours.</p>
          </>
        )}
      </div>
      {error && <p className="notice" role="alert">{error}</p>}
    </section>
  );
}

/** Caregiver side. */
export function AcceptCode({ onLinked }: { onLinked: (patientId: string) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function accept(event: FormEvent) {
    event.preventDefault();
    const tidy = code.replace(/\s/g, '').toUpperCase();
    if (tidy.length !== 6) return setError('The code has 6 letters and numbers.');
    setBusy(true);
    setError('');
    try {
      const { patient_id } = await api<{ patient_id: string }>('/care/accept', 'POST', { code: tidy });
      setCode('');
      onLinked(patient_id);
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <form onSubmit={accept}>
      <label>
        Code from the person you care for
        <input
          className="tabular"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          maxLength={12}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      {error && <p className="notice" role="alert">{error}</p>}
      <button className="button-primary" disabled={busy}>{busy ? 'Linking…' : 'Link'}</button>
    </form>
  );
}
