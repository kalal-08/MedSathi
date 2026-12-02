# Progress (update at the end of every slice — keep it short)

## Done
- Design docs, schema, Slice 1 (backend on Render), 1b (teal design). Slices 1–2 pushed 28-Nov.
- Slice 2: medicine/schedule/drug API + web screens (24 API + 26 headless UI checks).
- Slice 3 DONE: Expo SDK 58 shell, biometric lock, settings, WebView token bridge. Dev APK (EAS, arnabdutta01) verified on phone 28-Nov. Live API has Slice 2 routes.

- Slice 4 code done, phone check pending: `/today`, take, sync; native Today, SQLite cache + outbox, reminders, offline start. 16 API checks (local API) + offline sync test (mocked phone modules) pass.

- Slice 7 DONE and live (28-Nov, `verify:agent` passes against Render, model claude-sonnet-5-5): agent tools, loop, proposal store. `npm run verify:agent` (real Claude, openFDA, Supabase) passes; plan took 10–18 s.
- Slice 8 code done, phone check pending: web Assistant (browser only; 13 headless checks pass with real Claude, reject + approve) and native Assistant tab with voice (type-checks, Metro bundles; mic and speech NOT yet run on a phone).
- Slice 6 code done, not deployed, phone check pending: invite/accept, dashboard, alert ack, web Caregiver pages, app caregiver tabs + CaregiverLock. `npm run verify:care` (26 checks, local API + real Supabase) and 20 headless UI checks pass; app type-checks and bundles.

- Slice 5 code done, not deployed, push never reached a phone: tick, alerts, Expo push, stock use on take, consent toggle, token register/clear. `npm run verify:tick` passes (real Supabase, faked Expo; one case skipped until the migration is run).
- Slice 9 code done, phone check pending: Today voice commands (next, read, "I took my X" then "yes"), summary read on opening Today with spoken feedback on. `npm run check:commands` (mobile) and a headless web audit (48 px, names, no sideways scroll, 3 themes, 2x text) pass.
- Slice 10 done except phone run: `npm run seed -- --reset | --miss` (replaces seed.sql), docs/{ARCHITECTURE,DEMO,PHONE-TESTS}.md. Data path rehearsed twice on the spare account.
- 28-Nov, phone (user): push with app open and closed, consent toggle, caregiver view and re-lock, TalkBack, large text + high contrast all pass.

## Next
- Rehearse docs/DEMO.md twice (`npm run seed -- --reset` before each; it turns caregiver alerts off). Prepare the presentation.
- Offline start with an expired sign-in: not checked.

## Known issues / decisions
- Dashboard counts doses 30 min late as missed without writing. Until migration 001 runs, a time added after its hour today shows as missed. No unlinking yet.
- Live API https://medsathi-group-12.onrender.com sleeps after 15 idle min.
- Phone loads dev web over http: no HTTPS-only browser APIs (broke "Add a time", fixed). Laptop IP change: update mobile/.env WEB_URL, restart Expo with --clear.
- Web not deployed. Dev: `VITE_API_URL=<live>/api npm run dev -- --host`; mobile/.env WEB_URL = laptop LAN IP. Preview APK needs hosted https web + EAS env vars (`eas env:create`).
- All native modules for later slices are already in the build.  Everyone signs in once more after Slice 4 (new session key).
- Dose taken offline but uploaded after 30 min still alerts the caregiver. Editing a time = new schedule row. openFDA US names only (unknown names show "could not be checked"). Conflict table covers only a few label-sourced pairs (`agent/conflicts.ts`). Assistant/Dashboard mockups pre-redesign: follow DESIGN.md.
- Voice is tap-to-talk (en-IN); only exact phrases like "approve"/"cancel" count. After approval the app reloads the Medicines page (drops a half-filled form).
- Today voice mostly mishears drug names on the test phone (amlodipine, metformin). Tried recognizer hints and space-insensitive matching; stopped there. "I took it" with several doses waiting asks "which", which needs a name. Demo marks by button; voice on Today only reads.
- No undo for a take. Offline sign-out with an expired token may not work. Reminders cover today + tomorrow.
- Demo assumed morning of 29-Nov; code freeze 07:00. All under the repository root.
