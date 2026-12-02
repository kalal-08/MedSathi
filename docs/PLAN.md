# MedSathi — build plan
All paths are relative to the repository root. Product name: **MedSathi** (app name, `app.json`, web `<title>`).

## §Architecture
```
 Expo app (native shell)                     React web (Render static)
 login · biometrics · Today · voice          meds · search · dashboard · agent approval
 notifications · SQLite cache · settings ──WebView + postMessage(token)──▶
          │                                              │
          └──────────── HTTPS + Supabase JWT ────────────┘
                                │
                    Express API (Render) ◀── cron-job.org /internal/tick (5 min)
                    │          │          │            │
           Supabase Postgres  Claude API  openFDA   Expo Push API
             (Auth + RLS)    (tool use)
```
- Performance: SQLite cache for Today, indexed per-patient queries, low agent effort, cron keeps Render warm.
- Scalability: stateless API (scale horizontally), idempotent sync and tick, agent bounded to 6 turns / 45 s.
- Security: RLS on every table with the caller's JWT, service role only for tick and invite accept, AI key server-side, approve-before-write, no secrets in git.

## §Design
- Goal: looks designed by a person. Claude Design (`DesignSync` or the Artifact `design` intent) for the system and key mockups; `design:design-system`, `design:design-critique`, `design:accessibility-review`, `design:ux-copy` for review.
- Tokens exported to `web/src/styles/tokens.css` and `mobile/src/theme.ts` (same values).
- Direction: calm, tactile, editorial — Apple Health meets a paper prescription card. Utility first.
- Colour: canvas `#F7F6F2`; white only for primary interactive surfaces; ink `#18181B`; one accent, teal `#0F766E`. Status colours for taken/missed/due only, always with words.
- Type: Atkinson Hyperlegible only, tabular numbers for times and doses, 18 px minimum, strong heading/body size contrast.
- Layout: single column, mobile first, generous padding, 1px lines and tint shifts for grouping, primary actions ≥52 px, visible focus rings.
- Banned: purple/indigo/blue gradients, glassmorphism, glows and shadows, cards inside cards, icons in pastel circles, taglines or motivational banners, faint grey text, emoji as icons, centred hero text.
- Themes: light, dark (neutral charcoal), high-contrast (black/white, yellow focus ring). WCAG AA min; AAA body text in high-contrast.

## §Cut list
- Android only. No OCR/photos. No SMS/email.
- Caregiver is view + acknowledge only. No proposal editing (approve a subset only).
- No realtime (dashboard polls 30 s). Offline writes: dose-taking only.
- No i18n. Tests are smoke scripts. No interaction database beyond openFDA + curated table.

## §Slices (★ demo-critical)

### Slice 1 ★ Foundation
- Goal: backend scaffold, schema applied, Supabase JWT middleware, `/health`, `/me`, on Render.
- Context: `supabase/schema.sql`; API §Conventions, §Auth & Profile.
- Files: `backend/{package.json,tsconfig.json,src/index.ts,src/auth.ts,src/db.ts,src/routes/me.ts}`, `.env.example`.
- Done: `/health` 200; `/me` 401 without token, profile with one; user A can't read user B.

### Slice 1b ★ Design system
- Goal: tokens, type, components; mockups of Today, Medications, Dashboard, Assistant.
- Context: PLAN §Design; CLAUDE.md §Hard rules.
- Files: `web/src/styles/tokens.css`, `mobile/src/theme.ts`, `docs/DESIGN.md` (≤40 lines).
- Done: 3 themes pass contrast checks; no banned tells; user signs off.

### Slice 2 ★ Web medications (load `docs/DESIGN.md`; so do 3, 4, 6, 8, 9)
- Goal: Vite app, dev login, medication list/search/filter/add/edit, drug autocomplete, schedules.
- Context: API §Medications, §Schedules; schema §medications, §schedules.
- Files: `backend/src/routes/{medications,schedules,drugs}.ts`, `web/src/{main.tsx,api.ts,auth.ts,pages/Medications.tsx,pages/MedForm.tsx}`.
- Done: "Metformin 500mg" 08:00 + 20:00 survives reload; filter works; labels and keyboard focus everywhere.

### Slice 3 ★ Mobile shell
- Goal: Expo dev build, Supabase login, biometric unlock (adds expo-secure-store), WebView token bridge, theme/text/contrast/voice settings.
- Context: PLAN §Architecture; API §Auth & Profile.
- Files: `mobile/{app.json,eas.json,App.tsx,src/auth.ts,src/theme.ts,src/screens/{Login,Settings,WebScreen}.tsx}`, `web/src/auth.ts`.
- Done: APK installs; fingerprint unlocks; WebView is logged in; dark + high contrast apply native and web.

### Slice 4 ★ Today and doses
- Goal: `/today`, take dose, native Today, local notifications, SQLite cache + outbox sync.
- Context: API §Doses; schema §dose_events.
- Files: `backend/src/routes/doses.ts`, `mobile/src/{db.ts,sync.ts,notifications.ts,screens/Today.tsx}`.
- Done: notification fires on the minute; airplane-mode take syncs once; TalkBack reads each row.

### Slice 5 Missed-dose and refill alerts
- Goal: tick, alerts, Expo push to caregivers, stock decrement.
- Context: API §Internal, §Dashboard; schema §alerts, §profiles.
- Files: `backend/src/{routes/internal.ts,push.ts}`.
- Done: 30-min-overdue dose → `missed` + caregiver push; one open refill alert per medicine.

### Slice 6 ★ Caregiver
- Goal: invite/accept, dashboard (adherence chart, missed, low stock, ack), caregiver lock.
- Context: API §Care, §Dashboard; schema §care_links, §rls.
- Files: `backend/src/routes/{care,dashboard}.ts`, `web/src/pages/{Dashboard,Link}.tsx`, `mobile/src/screens/CaregiverLock.tsx`.
- Done: caregiver sees 7-day adherence; cannot edit meds; chart has a text table.

### Slice 7 ★ Agent backend
- Goal: tools, loop, proposal store, approve/reject/expire.
- Context: AGENT.md (all); API §Agent; schema §agent_proposals.
- Files: `backend/src/agent/{tools.ts,loop.ts,openfda.ts,conflicts.ts,proposals.ts}`, `backend/src/routes/agent.ts`.
- Done: "BP + diabetes meds" → steps with "why" + ≥1 sourced warning; no write before approve; double approve = same result.

### Slice 8 ★ Agent UI and voice
- Goal: web approval screen; native voice goal with spoken readback.
- Context: AGENT §Proposal shape, §Voice flow; API §Agent.
- Files: `web/src/pages/Assistant.tsx`, `mobile/src/{voice.ts,screens/Assistant.tsx}`.
- Done: spoken goal → proposal read aloud; "approve" creates schedules seen on Today; reject changes nothing.

### Slice 9 Voice-first and accessibility pass
- Goal: voice commands on Today ("what's next", "I took my metformin"), auto-read on focus, 48 dp audit.
- Context: CLAUDE.md §Hard rules; AGENT §Voice flow.
- Files: `mobile/src/{voice.ts,screens/Today.tsx}` + a11y fixes.
- Done: take-dose works eyes-closed with TalkBack + voice; no colour-only status.

### Slice 10 ★ Demo hardening
- Goal: seed, architecture diagram, demo script, freeze.
- Context: PROGRESS.md; PLAN §Architecture.
- Files: `supabase/seed.sql`, `docs/DEMO.md`.
- Done: fresh seed + script runs end-to-end twice; cron keeps Render warm.

- If time runs out: cut slice 9, then 5. Slices 1–4 and 6–8 cover the demo outcome.
