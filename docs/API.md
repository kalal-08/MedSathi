# MedSathi API contract (source of truth — change here before code)

## §Conventions
- Base path `/api`. Auth: `Authorization: Bearer <supabase access_token>` on everything except health and internal.
- Errors: `{"error":{"code":"...","message":"..."}}` — 400 `bad_request`, 401 `unauthorized`, 403 `forbidden`, 404 `not_found`, 409 `conflict`, 502 `upstream`.
- JSON, snake_case. Timestamps ISO-8601; `time_of_day` is `HH:MM` in the patient's profile timezone; the server converts.
- `days_of_week`: 0=Sunday … 6=Saturday.

## §Auth & Profile
| Endpoint | Body | Response |
|---|---|---|
| `GET /health` | – | `{"ok":true}` |
| `GET /me` | – | profile row `{id,role,full_name,timezone,theme,high_contrast,text_scale,voice_mode,push_token,notify_caregiver_on_missed}` |
| `PATCH /me` | any of `{full_name,timezone,theme,high_contrast,text_scale,voice_mode,push_token,notify_caregiver_on_missed}` | updated profile |

- Sign-up/sign-in happen client-side with Supabase Auth; sign-up metadata `{role,full_name}` creates the profile.

## §Care
| Endpoint | Body | Response |
|---|---|---|
| `POST /care/invites` (patient) | – | `{"code":"K7PQ2M"}` |
| `POST /care/accept` (caregiver) | `{"code":"K7PQ2M"}` | `{"patient_id":"uuid"}` |
| `GET /care/patients` (caregiver) | – | `[{"id","full_name","adherence_7d":86}]` |

- A code is 6 characters, works once and expires after 24 hours. Asking again returns the unused one. Creating it is the patient's consent to let that person see their medicines and doses.
- `accept` ignores case and spaces; 404 if the code is wrong, used or expired. Repeating it is fine. 403 for the wrong role on all three.
- `adherence_7d` is `null` when no dose was due.

## §Medications
- Medication: `{id,name,generic_name,strength,form,instructions,fda_set_id,stock_qty,refill_threshold,active}`.

| Endpoint | Body | Response |
|---|---|---|
| `GET /medications?q=&active=true` | – | `[medication]` (own only; `q` matches name or generic name) |
| `POST /medications` | `{name, …optional medication fields}` | 201 medication |
| `PATCH /medications/:id` | partial medication | medication |
| `DELETE /medications/:id` | – | 204 (soft delete: `active=false`) |
| `POST /medications/:id/refill` | `{"qty":30}` | medication (stock increased) |
| `GET /drugs/search?q=metf` | – | `[{"name","generic_name","set_id"}]` (openFDA proxy) |

- List is sorted by name; omit `active` for both active and stopped. `GET /schedules` is own only, sorted by time; omit `medication_id` for all.
- `PATCH` also accepts `active` (`true` restarts a stopped medicine). `refill.qty` is a whole number ≥ 1; 409 if stock changed meanwhile.
- Drug search: at least 2 characters (else `[]`), at most 8 de-duplicated results; 502 if openFDA is unavailable.

## §Schedules
- Schedule: `{id,medication_id,time_of_day,days_of_week,dose_qty,with_food,source}`.

| Endpoint | Body | Response |
|---|---|---|
| `GET /schedules?medication_id=` | – | `[schedule]` |
| `POST /schedules` | `{medication_id,time_of_day,days_of_week?,dose_qty?,with_food?}` | 201 schedule |
| `DELETE /schedules/:id` | – | 204 |

## §Doses
- `GET /today?date=YYYY-MM-DD` → `[{"dose_event_id","medication":{"id","name","strength"},"scheduled_for","time":"08:00","dose_qty":1,"with_food":true,"status":"pending"}]` (creates the day's events on first read).
- `POST /doses/:id/take` body `{"taken_at":"…","client_id":"uuid"}` → `{"dose_event_id","status":"taken","taken_at"}` (repeat with same `client_id` is a no-op).
- `POST /doses/sync` body `{"events":[{"client_id","dose_event_id","status":"taken|skipped","taken_at"}]}` → `{"applied":["client_id"],"skipped":["client_id"]}`.

- `date` defaults to today in the profile timezone. Events are created only for today up to 7 days ahead (never for past dates). Sorted by time. `time` is in the profile timezone.
- `/today` skips stopped medicines, and pending doses whose time was removed. Taken, missed and skipped doses stay.
- The first time a dose is marked `taken`, the medicine's `stock_qty` drops by `dose_qty` rounded up (never below 0).
- `pending` and `missed` doses can be taken or skipped. `/take` is 409 if another `client_id` already resolved the dose, 404 if not the caller's.
- `sync`: at most 100 events. `applied` includes repeats already stored with that `client_id`; `skipped` means the dose is gone or already resolved, so the client drops both. A `taken_at` in the future is stored as now.

## §Dashboard
- `GET /patients/:id/dashboard?days=7` (patient or linked caregiver, else 403) → `{"adherence_pct":86,"missed":[{"dose_event_id","medication_name","scheduled_for","date":"2026-11-28","time":"08:00"}],"low_stock":[{"medication_id","name","stock_qty","refill_threshold"}],"alerts":[alert],"daily":[{"date","taken":3,"missed":1,"skipped":0}]}`.
- `GET /alerts?patient_id=` → `[{"id","kind","message","created_at","acknowledged_at"}]` (`patient_id` defaults to the caller; newest first, at most 50).
- `POST /alerts/:id/ack` (caregiver) → alert. Repeating it keeps the first time. 403 for the patient, 404 if not visible.

- `days` is 1–30 (default 7): today and the days before it, in the patient's timezone. `date`/`time` are in that timezone too. `daily` is oldest first; `missed` is newest first.
- A dose counts as missed if it is stored as `missed`, or is still `pending` 30 minutes after its time (the medicine is active and the time still exists). Reading never changes data.
- `adherence_pct` = taken ÷ (taken + missed + skipped), rounded; `null` if that is zero. Doses not yet due are left out.
- A dose whose time was added after it was already due is never counted as missed (needs `schedules.created_at`, see `supabase/migrations`).
- A dose is only counted once it exists, which happens when the patient's phone reads `/today` (or the tick runs).
- `low_stock` is active medicines with `stock_qty <= refill_threshold`.

## §Agent
- Proposal shape: see `AGENT.md` §Proposal shape.

| Endpoint | Body | Response |
|---|---|---|
| `POST /agent/plan` | `{"goal","medication_ids"?,"wake_time"?:"07:00","sleep_time"?:"22:00"}` | proposal |
| `GET /agent/proposals/:id` | – | proposal |
| `POST /agent/proposals/:id/approve` | `{"step_ids":["s1"]}` | `{"status":"executed","results":[{"step_id","ok":true,"created":2}]}` |
| `POST /agent/proposals/:id/reject` | – | `{"status":"rejected"}` |

- `plan`: `goal` is 1–500 characters. `medication_ids` defaults to all active medicines; 400 if one is not yours or not active, or if there are none. Takes 10–45 s. 502 if the assistant is unavailable. A proposal may have no executable step (for example when a frequency is unknown: the `summary` asks).
- `approve`: `step_ids` must be executable steps of the proposal (400). Repeating it returns the stored result. If saving fails, the result is `{"status":"failed",…}` with `ok:false` and nothing is written. `created` leaves out times the medicine already has. 409 if rejected, expired or still being saved.
- `reject`: repeating it is fine; 409 after approval or expiry.

## §Internal
- `POST /internal/tick` header `X-Cron-Secret` → `{"missed_marked","alerts_created","pushes_sent"}`.
- cron-job.org calls it every 5 minutes (also keeps the Render free instance awake). Repeating it is safe.
- 401 without the right `X-Cron-Secret`, and always while `CRON_SECRET` is unset, `change-me` or shorter than 16 characters.
- In order: creates today's doses that are not yet 30 min late; marks `pending` doses 30 min late as `missed` (active medicine and existing time only); adds a `missed_dose` alert for each dose missed in the last 24 h; adds a `refill` alert for each active medicine with `stock_qty <= refill_threshold`, at most one per 24 h and one unacknowledged; sends pushes.
- Pushes (Expo) go to linked caregivers only if the patient's `notify_caregiver_on_missed` is true: one per patient per tick, for alerts under 1 h old. The text names the patient but no medicine, because it shows on a lock screen. A failed push is retried on the next tick; a token Expo reports as `DeviceNotRegistered` is cleared.
