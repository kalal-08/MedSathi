import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import { requireAuth } from './auth.js';
import { ApiError } from './errors.js';
import { agent } from './routes/agent.js';
import { care } from './routes/care.js';
import { dashboard } from './routes/dashboard.js';
import { doses } from './routes/doses.js';
import { drugs } from './routes/drugs.js';
import { internal } from './routes/internal.js';
import { me } from './routes/me.js';
import { medications } from './routes/medications.js';
import { schedules } from './routes/schedules.js';

// Node's default of 250 ms per address is too short for openFDA on slow networks (ETIMEDOUT).
setDefaultAutoSelectFamilyAttemptTimeout(2000);

const app = express();
// Any origin is fine: auth is a bearer token, not a cookie.
app.use(cors());
app.use(express.json({ limit: '100kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// Before requireAuth: the cron job has no user token.
app.use('/api', internal);

app.use('/api', requireAuth, me, medications, schedules, drugs, doses, agent, care, dashboard);

app.use(() => {
  throw new ApiError(404, 'Not found');
});

const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  let apiError: ApiError;
  if (err instanceof ApiError) apiError = err;
  else if (err?.type === 'entity.parse.failed') apiError = new ApiError(400, 'Invalid JSON');
  else {
    console.error(err);
    apiError = new ApiError(500, 'Something went wrong');
  }
  res.status(apiError.status).json({ error: { code: apiError.code, message: apiError.message } });
};
app.use(onError);

const port = Number(process.env.PORT) || 4000;
app.listen(port, () => console.log(`MedSathi API on :${port}`));
