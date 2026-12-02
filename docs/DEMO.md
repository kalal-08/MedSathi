# Demo script (about 12 minutes of live demo inside the 30)

## The day before / one hour before
1. Done once: everything under "Setup" in `PHONE-TESTS.md` (migration, push to GitHub, CRON_SECRET, cron job, Firebase).
2. Laptop and phone on the same Wi-Fi (a phone hotspot is the safest). `cd web && VITE_API_URL=https://medsathi-group-12.onrender.com/api npm run dev -- --host`
3. `mobile/.env`: `EXPO_PUBLIC_WEB_URL=http://<laptop IP>:5173`, then `cd mobile && npx expo start --dev-client --clear`.
4. `cd backend && npm run seed -- --reset` (replaces the demo patient's data; do it again after every rehearsal).
5. Wake the API: open https://medsathi-group-12.onrender.com/api/health
6. Record a backup video of one clean run.

Two phones are best (patient and caregiver). With one phone, use a laptop browser for the caregiver; a push needs the caregiver signed in on a phone.
Seeded: Asha (patient, patient@medsathi.example) and Ravi (caregiver, caregiver@medsathi.example); password = `DEMO_PASSWORD`.

## Script
| # | Show | Do | Say |
|---|---|---|---|
| 1 | Architecture | `ARCHITECTURE.md` on GitHub | Hybrid app, one API, database rules, bounded AI |
| 2 | Native: biometrics | Open Asha's app, unlock | Health data behind the phone's own lock |
| 3 | Theme + access | Settings: dark, high contrast, largest text; spoken feedback on; "Alert my caregiver" on | Native and web follow; consent is separate and off by default |
| 4 | Web layer | Medicines tab: search, open Amlodipine | Forms and search are web, inside the app |
| 5 | AI + voice | Assistant: speak "I have blood pressure and diabetes medicines. Make a simple schedule and tell me any precautions." | It reads the plan: each step with why, and a sourced warning |
| 6 | Trust | Say "approve" | Nothing was saved until now; it never sets a dose |
| 7 | Today + voice | Today tab (summary is read). Say "what's next", then "read my medicines". Mark one dose with the "Mark as taken" button | Voice reads the day aloud; marking is one large button |
| 8 | Offline | Airplane mode, mark another due dose, turn it off | Saved on the phone, uploads once |
| 9 | Reminder | Show the notification (add a time 2 minutes ahead before step 8) | Works without internet |
| 10 | Missed dose + push | `npm run seed -- --miss`, then run the tick (below) | Caregiver's phone gets the alert; no medicine name on the lock screen |
| 11 | Caregiver | Ravi unlocks, dashboard: adherence, missed, running low, "Mark as seen" | View only; he cannot change medicines |
| 12 | Close | Performance, scale, security from `ARCHITECTURE.md` | Include the limits honestly |

Run the tick at once instead of waiting up to 5 minutes (from `backend/`; `.env` must have the same secret as Render):
`curl -X POST -H "X-Cron-Secret: $(grep ^CRON_SECRET= .env | cut -d= -f2-)" https://medsathi-group-12.onrender.com/api/internal/tick`

## Watch out
- Step 5 only plans times if Amlodipine and Metformin have none: reseed after a rehearsal.
- Do not mark doses by voice in the demo: the test phone mishears drug names, and "I took it" asks which one when several are waiting.
- If asked: "Speech recognition struggled with drug names. We tried giving it the names to expect. The app marks nothing unless the name matches and you say yes, and every action has a button."
- Steps 7 and 8 each need a due dose. In a morning slot the assistant's two 08:00 doses cover both.
- The assistant's wording differs from run to run; the steps should be the same (Amlodipine 08:00, Metformin 08:00 and 20:00, one warning).
- A plan takes 10–20 s: explain the "nothing is saved" rule while it works.
- If voice fails (noisy room): type the goal, and use the on-screen buttons.
- If push fails: the dashboard shows the same alert within 30 s.
- With TalkBack on, turn spoken feedback off so two voices do not overlap.
