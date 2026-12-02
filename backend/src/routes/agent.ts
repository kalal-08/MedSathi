import { Router } from 'express';
import { model, runAgent } from '../agent/loop.js';
import { approveProposal, buildSteps, createProposal, getProposal, rejectProposal } from '../agent/proposals.js';
import { checkConflicts, isTime, newRun, type AgentMedication } from '../agent/tools.js';
import { ApiError } from '../errors.js';
import { idParam, isUuid, parseBody } from '../validate.js';

export const agent = Router();

const isIdList = (v: unknown, valid: (item: unknown) => boolean) =>
  Array.isArray(v) && v.length > 0 && v.length <= 30 && new Set(v).size === v.length && v.every(valid);

agent.post('/agent/plan', async (req, res) => {
  const { db, userId } = res.locals;
  const body = parseBody(
    req.body,
    {
      goal: (v) => typeof v === 'string' && v.trim() !== '' && v.length <= 500,
      medication_ids: (v) => isIdList(v, isUuid),
      wake_time: isTime,
      sleep_time: isTime,
    },
    ['goal'],
  );

  const [medications, schedules] = await Promise.all([
    db.from('medications').select('id,name,generic_name,strength,form,instructions').eq('patient_id', userId).eq('active', true).order('name'),
    db.from('schedules').select('medication_id,time_of_day').eq('patient_id', userId).order('time_of_day'),
  ]);
  if (medications.error || schedules.error) throw new ApiError(502, 'Could not load medicines');

  let chosen = medications.data;
  if (body.medication_ids) {
    const wanted = new Set((body.medication_ids as string[]).map((id) => id.toLowerCase()));
    chosen = chosen.filter((m) => wanted.has(m.id));
    if (chosen.length !== wanted.size) throw new ApiError(400, 'medication_ids must be your own active medicines');
  }
  if (!chosen.length) throw new ApiError(400, 'Add a medicine first');

  const list: AgentMedication[] = chosen.map((m) => ({
    ...m,
    times: schedules.data.filter((s) => s.medication_id === m.id).map((s) => s.time_of_day.slice(0, 5)),
  }));
  const run = newRun(list);
  const goal = (body.goal as string).trim();
  const { summary, refused } = await runAgent(
    run,
    JSON.stringify({
      request: goal,
      wake_time: body.wake_time ?? '07:00',
      sleep_time: body.sleep_time ?? '22:00',
      medicines: list,
    }),
  );
  // Checked here too, so a warning never depends on the model choosing to look.
  await checkConflicts(run, list.map((m) => m.generic_name || m.name));

  res.json(await createProposal(db, userId, { goal, summary, steps: buildSteps(run, refused), model: model() }));
});

agent.get('/agent/proposals/:id', async (req, res) => {
  const { db, userId } = res.locals;
  res.json(await getProposal(db, userId, idParam(req.params.id)));
});

agent.post('/agent/proposals/:id/approve', async (req, res) => {
  const { db, userId } = res.locals;
  const id = idParam(req.params.id);
  const { step_ids } = parseBody(
    req.body,
    { step_ids: (v) => isIdList(v, (s) => typeof s === 'string') },
    ['step_ids'],
  );
  res.json(await approveProposal(db, userId, id, step_ids));
});

agent.post('/agent/proposals/:id/reject', async (req, res) => {
  const { db, userId } = res.locals;
  res.json(await rejectProposal(db, userId, idParam(req.params.id)));
});
