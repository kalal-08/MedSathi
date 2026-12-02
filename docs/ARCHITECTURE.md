# MedSathi architecture

## Application
```mermaid
flowchart LR
  subgraph Phone["Android app (Expo / React Native)"]
    N["Native: sign-in, biometric lock, Today, voice,<br/>local reminders, settings"]
    DB[("SQLite: today's doses<br/>+ upload queue")]
    WV["WebView: Medicines, caregiver Dashboard"]
    N --- DB
    N -- "token by postMessage" --> WV
  end
  W["React web app (also in a browser)"]
  WV --- W
  API["Express API (Render)"]
  N -- "HTTPS + sign-in token" --> API
  W -- "HTTPS + sign-in token" --> API
  CRON["cron-job.org, every 5 min"] -- "/internal/tick + secret" --> API
  API --> SB[("Supabase: Auth + Postgres<br/>row-level security")]
  API -- "tool-use loop" --> AI["Claude API"]
  API --> FDA["openFDA drug labels"]
  API --> PUSH["Expo push service (FCM)"] --> N
```

## Assistant: nothing is saved before the user says yes
```mermaid
sequenceDiagram
  participant U as User
  participant A as API
  participant C as Claude
  U->>A: goal (spoken or typed)
  loop at most 6 turns, 45 s
    A->>C: goal + the user's own medicine list
    C->>A: tool calls (lookup_drug, build_schedule, flag_conflicts, set_reminders)
  end
  A->>U: proposal: steps, "why", sourced warnings
  U->>A: approve chosen steps, or reject
  A->>A: only now: save the reminder times
```

## Database
```mermaid
erDiagram
  profiles ||--o{ care_links : "patient / caregiver"
  profiles ||--o{ medications : owns
  profiles ||--o{ agent_proposals : asks
  profiles ||--o{ alerts : about
  medications ||--o{ schedules : "times"
  medications ||--o{ dose_events : "each dose"
  schedules ||--o{ dose_events : creates
  agent_proposals ||--o{ schedules : "saved after approval"
  dose_events ||--o| alerts : "missed"
  medications ||--o{ alerts : "missed or refill"
```
Full definition with keys and policies: `supabase/schema.sql`.

## Performance
- Today opens from SQLite on the phone, so it does not wait for the network; a dose can be taken offline.
- Indexes for the per-patient queries (medicines, times, doses by date).
- The assistant runs at low effort, with a limit of 6 turns and 45 s. A plan takes about 10–20 s.
- The 5-minute cron job also keeps the free Render server awake.

## Scalability
- The API keeps no session state, so more copies can run behind a load balancer.
- Uploads and the tick are safe to repeat: unique keys stop duplicate doses and alerts, and pushes are claimed before sending.
- **Limit today:** one tick handles all patients in a single pass (Supabase returns at most 1000 rows per query). For real traffic it would work in batches from a queue.

## Security and trust
- Row-level security on every table. User requests run with the user's own token, so the database enforces who sees what.
- The service key is server-only, used for the tick and for accepting a caregiver code.
- A caregiver can only view and mark alerts as seen. Linking needs a one-use code from the patient (24 h). Phone alerts need a second, separate consent.
- The caregiver view needs a fingerprint or screen lock, again after leaving the app. Push text names no medicine.
- AI: key on the server only; no tool writes data or has a dose field; ids are checked against the user's own medicines; openFDA text is treated as data; warnings say "ask your doctor or pharmacist" with a source. Plans are kept as an audit trail.
- Secrets stay in `.env` files that git ignores.
- **Not done (say so if asked):** no rate limit on the API or the assistant, no way to unlink a caregiver, no clinical interaction database (only openFDA plus a small hand-checked table).
