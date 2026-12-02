# What to test (written 28-Nov, while you were away)
Nothing below has run on a real phone. No new native modules were added, so the APK you have runs the new code (except push, which needs Firebase).

## Setup (in this order)
1. [ ] **Supabase → SQL editor:** run `supabase/migrations/001_schedule_created_at.sql`. Without it, a time added or approved after it has passed is reported to the caregiver as "missed" (seen in rehearsal).
2. [ ] From `backend/`: `npm run dev`, then in a second terminal `npm run verify:tick` — the line that was SKIP must now PASS.
3. [ ] **Push to GitHub** (`git push`; I did not push). Render redeploys. Check the repo is public.
4. [ ] **Render → Environment:** set `CRON_SECRET` to the value in `backend/.env` (I replaced the placeholder with a random one).
5. [ ] **cron-job.org:** POST `https://medsathi-group-12.onrender.com/api/internal/tick`, header `X-Cron-Secret: <same value>`, every 5 minutes. "Test run" should answer 200 with three counts.
6. [ ] From `backend/`: `npm run seed -- --reset`. **This deletes everything for patient@medsathi.example** (medicines, times, doses, alerts, caregiver links).
7. [ ] Restart web with the live API, and Expo with `--clear` (`DEMO.md`, "one hour before").

### Push (Firebase, about 30 min, mostly build time; do it last, but start the build early)
8. [ ] Firebase console: new project, add Android app `com.medsathi.app`, download `google-services.json` into `mobile/`.
9. [ ] `mobile/app.json` → inside `"android"` add `"googleServicesFile": "./google-services.json"`. Commit both (Expo says this file may be committed; EAS only uploads files git does not ignore).
10. [ ] Firebase → Project settings → Service accounts → generate a key. **Keep it outside the repo.** `eas credentials` → Android → upload it as the FCM V1 key.
11. [ ] `eas build -p android --profile development`, install on both phones.
Until then the caregiver's Settings says "Alerts could not be set up on this phone", which is expected.

## Tests, most important first

### A. Today voice (new, Slice 9)
- [ ] "What's next?" reads the next dose.
- [ ] "Read my medicines" reads all of today.
- [ ] "I took my amlodipine" reads the medicine and time and asks; nothing is marked yet. Press the mic, "yes": marked.
- [ ] Same, then "no": not marked. Also try the on-screen Yes and No buttons.
- [ ] "I did not take my metformin": nothing changes.
- [ ] Say each real medicine name a few times. **Note what the app "heard" when it fails** — recognising drug names is the biggest unknown.
- [ ] "I took it" with two different medicines due asks which one.
- [ ] Spoken feedback on: switching to Today reads the summary once, in full. It is not repeated every minute.
- [ ] Spoken feedback on: switching to other tabs still says the tab name, fully.
- [ ] Nothing is read while the lock screen is up. Leave for over a minute to lock.
- [ ] Listening, then switch tab: the mic stops. Then check the Assistant mic still works, and the reverse.

### B. Assistant voice (Slice 8, still unchecked)
- [ ] Speak the goal from `DEMO.md`; the plan is read aloud.
- [ ] "approve": times appear on Today and Medicines. Reseed; "cancel": nothing saved.
- [ ] Switching tab during the readout stops it (the new tab name may be spoken).

### C. Caregiver (Slice 6, needs step 3)
- [ ] Caregiver sign-in: unlock is asked, and again after leaving the app. No Today tab, no dose reminders.
- [ ] First sign-in: the notification question comes **before** the unlock prompt, and they do not collide.
- [ ] Dashboard loads; "Mark as seen" works. Patient's code button is under Medicines.

### D. Alerts (Slice 5, needs steps 3–6)
- [ ] Patient Settings: "Alert my caregiver" turns on and stays on after reopening Settings. In airplane mode it says "Not saved".
- [ ] `npm run seed -- --miss` + tick: the dashboard shows the new missed dose.
- [ ] With Firebase: the caregiver phone gets the push, app closed and open. Tapping it opens the app. No medicine name in it.
- [ ] Patient setting off + another `--miss` + tick: no push, but the dashboard still shows it.
- [ ] Caregiver signs out, then `--miss` + tick: that phone gets nothing.
- [ ] Take a dose: the stock on Medicines goes down by one (reopen the tab).

### E. Accessibility
- [ ] TalkBack through Today (including the new mic button), Assistant, Settings and the caregiver view.
- [ ] 2x text + high contrast on every tab: nothing cut off.
- [ ] Left over from Slice 4: offline start with an expired sign-in.

### F. Last
- [ ] Run `DEMO.md` start to finish twice, reseeding in between. Record the backup video.

## What I checked here
- `verify`, `verify:care`, `verify:tick` against real Supabase and a local API (Expo push faked; one case waits for step 1).
- `npm run check:commands` in `mobile/`: voice phrases, including ones that must do nothing.
- Mobile type-checks and bundles. Speech, mic, push, permission prompts and TalkBack cannot be tested here.
- Headless Chrome on 7 web pages × 3 display modes: targets at least 48 px, every control named, no sideways scroll.
- Seed + assistant (real Claude) + approve + take + missed dose + tick + dashboard + acknowledge: passed twice, on the spare `stranger` account, which was emptied afterwards.
- Not re-run: `verify:agent` (assistant code is unchanged), and nothing was run against the live Render API.
