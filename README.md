# MedSathi

MedSathi is a medicine companion for elderly people and their caregivers, built as a hackathon prototype. It combines an Android app, a React web interface, and an AI assistant that proposes reminder schedules for the user to review.

## Problem and solution

Managing several medicines can make it difficult to remember dose times, track remaining stock, and tell caregivers when help is needed. Small text and complex screens add barriers for elderly and low-vision users.

MedSathi brings these tasks into a daily dose view with reminders, offline dose tracking, refill alerts, and a caregiver dashboard. Large touch targets, light/dark/high-contrast themes, readable text, and tap-to-talk controls support accessibility. Voice also has button alternatives because medicine names are not always recognized reliably.

## Main features

- **Medicine management:** add medicines, set schedules, search drug information, and track stock.
- **Daily doses:** view today's medicines, record a dose offline, and upload queued changes when connected.
- **Caregiver support:** link through a one-time code, view adherence and alerts, and enable caregiver push notifications through separate patient consent.
- **Bounded AI assistant:** speak or type a goal, review proposed reminder times and sourced warnings, then approve selected steps or cancel. Reminder schedules are saved only after approval.
- **Native capabilities:** biometric/device authentication for the caregiver view, SQLite caching, local reminders, and push notifications.

MedSathi organizes reminders; it does not prescribe, change doses, or provide clinical advice. Drug warnings direct users to a doctor or pharmacist.

## Architecture

```mermaid
flowchart LR
  Native[Expo / React Native Android app] --> Cache[(SQLite cache and upload queue)]
  Native --> WebView[React pages in WebView]
  Browser[React browser app] --> API[Express API]
  WebView --> API
  Native --> API
  API --> Supabase[Supabase Auth and Postgres with RLS]
  API --> Claude[Claude tool-use assistant]
  API --> FDA[openFDA drug labels]
  Tick[Scheduled alert check] --> API
  API --> Push[Expo push service]
  Push --> Native
```

The native shell owns device features and offline dose tracking; the web layer provides medicine forms and caregiver screens. The API coordinates database access, assistant proposals, and alert processing. User requests use their sign-in token with database row-level security; privileged keys stay on the server.

The assistant is bounded to six turns and a 45-second request window. Its tools build proposals rather than directly saving schedules. SQLite supports offline access, while unique database keys help prevent duplicate dose events and alerts when work is retried.

See [application and database architecture](docs/ARCHITECTURE.md), [API contract](docs/API.md), and [assistant design](docs/AGENT.md) for details.

## Repository structure

| Folder | Purpose |
| --- | --- |
| `mobile/` | Expo / React Native Android app and device features |
| `web/` | React + Vite medicine and caregiver interface |
| `backend/` | Express + TypeScript API, assistant, and alert processing |
| `supabase/` | Database schema and migrations |
| `docs/` | Architecture, demo instructions, and project status |

These folders are directly at the repository root.

## Run locally

Use Node.js 22 or newer for the backend and web app. Copy only the corresponding sections of [.env.example](.env.example) into `backend/.env`, `web/.env`, and `mobile/.env`. Never put server-only keys into web or mobile configuration or commit actual environment files.

Install dependencies in each application folder with `npm ci`, then run these commands in separate terminals from the repository root:

```sh
cd backend
npm run dev
```

```sh
cd web
npm run dev
```

```sh
cd mobile
npx expo start --dev-client
```

Mobile voice and notifications require an Expo development build rather than Expo Go. Configure reachable API and web URLs for a physical phone. Follow the [backend setup guide](backend/README.md) for Supabase prerequisites; for this repository layout, Render's backend root directory is `backend`.

## Documentation

- [Application and database architecture](docs/ARCHITECTURE.md)
- [API contract](docs/API.md) and [assistant design](docs/AGENT.md)
- [Live demo guide](docs/DEMO.md) and [phone checks](docs/PHONE-TESTS.md)
- [Development progress](docs/PROGRESS.md)

## Status and limitations

This is a hackathon prototype, not a production or clinically validated system. Existing progress notes record earlier testing and deployment status; they do not establish that hosted services are currently available.

Known limitations include unreliable voice recognition of medicine names, limited drug-conflict coverage, no caregiver unlink or dose undo, no API/assistant rate limiting, and possible caregiver alerts before a late offline upload arrives. Alert processing needs batching for larger workloads. Hosted web delivery, broader device testing, and clinical/privacy review remain follow-ups before real-world use.
