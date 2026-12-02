# MedSathi API

## Setup
1. Create a Supabase project (Data API on, "Automatically expose new tables" off is fine) and run `../supabase/schema.sql` in its SQL editor.
2. Put the `backend/.env` block of `../.env.example` into `backend/.env`.
3. `npm install && npm run dev`, and keep it running.
4. Set `DEMO_PASSWORD` in `.env`, then in a second terminal run `npm run verify`.

## Deploy (Render web service)
- Root directory: `backend`
- Build: `npm ci --include=dev && npm run build`
- Start: `npm start`
- Health check path: `/api/health`
- Environment: the `backend/.env` variables (Render sets `PORT`; leave out `DEMO_PASSWORD`).
