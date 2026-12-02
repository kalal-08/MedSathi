# MedSathi (MedCompanion) — Microland Hackathon

Medicine companion for elderly users: dose schedules, missed-dose alerts, refill reminders,
caregiver dashboard, bounded AI assistant, accessibility-first (voice-first mode for blind users).
All code and docs live at the repository root; paths below are relative to it.
Case study: `docs/case-study.md`. Plan: `docs/PLAN.md`. API contract: `docs/API.md`. Agent: `docs/AGENT.md`.
**Live demo 29-Nov. Demo-quality, not production — but every shown flow must work end-to-end.**

## Session protocol (read this first)
1. Read `docs/PROGRESS.md` to see what's done and what's next. Don't re-explore the whole repo.
2. Work on ONE slice at a time. Read only the files that slice needs.
3. When the slice works: update `docs/PROGRESS.md` (done / next / known issues, max ~10 lines), commit only when explicitly requested.
4. Never push, never force anything, never delete user files without asking.

## Stack
- `mobile/` — Expo (React Native, TypeScript). EAS cloud builds (no local Android SDK).
  expo-local-authentication, expo-notifications, expo-sqlite, expo-speech, expo-speech-recognition,
  react-native-webview. Needs a dev build (not Expo Go) for voice + notifications.
- `web/` — React + Vite + TypeScript. Caregiver dashboard; also loaded in the app's WebView.
  Receives the auth token from the native shell via `postMessage`.
- `backend/` — Node + Express + TypeScript, Postgres (Supabase). Hosted on Render.
- AI — Claude API tool use, server-side only (`backend/src/agent/`). Tools: lookup_drug (openFDA),
  build_schedule, flag_conflicts, set_reminders.

## Hard rules
- **No medical advice.** AI organizes and summarizes; conflicts are flagged as
  "ask your doctor/pharmacist" warnings with a source. Never change doses.
- **User approves before any action** (saving reminders, notifying caregivers). Agent returns a
  proposal + "why" per step; a separate endpoint executes after approval.
- **Accessibility on every screen:** `accessibilityLabel`/`accessibilityRole` on all touchables,
  min 48dp touch targets, respects large-text and high-contrast themes, nothing conveyed by color alone.
- Secrets only in `.env` (never commit). Update `.env.example` when adding a variable.
- The API contract in `docs/API.md` is the source of truth; change it there first.
- Keep it simple: no new libraries/abstractions unless the slice needs them. No unrelated refactors.

## Commands
(web needs `web/.env`: the web block of `.env.example`)
- backend: `cd backend && npm run dev`
- web: `cd web && npm run dev`
- mobile: `cd mobile && npx expo start --dev-client`

## Don't read
`node_modules/`, `dist/`, `build/`, `.expo/`, lockfiles, `*.pptx` — unless debugging a specific library issue.
