import { Queue } from '@forge/events';
import { goldenCases } from '../core/goldens';
import type { EvalRunResponse } from '../shared/views';
import { isRunning, loadEvalRun, startEvalRun } from '../shell/evals';
import { weedingModel } from '../shell/forge-llm';
import { forgeKeyValue } from '../shell/store';
import { isDev, type HistoryContext } from './history';

const queue = new Queue({ key: 'evals' });

export const devEvalRun = async (context: HistoryContext): Promise<EvalRunResponse> =>
  isDev(context) ? { dev: true, run: await loadEvalRun(forgeKeyValue) } : { dev: false, run: null };

export const devRunEvals = async (context: HistoryContext): Promise<EvalRunResponse> => {
  if (!isDev(context)) {
    return { dev: false, run: null, started: false };
  }
  const now = Date.now();
  const current = await loadEvalRun(forgeKeyValue);
  if (isRunning(current, now)) {
    return { dev: true, run: current, started: false };
  }
  const run = await startEvalRun(forgeKeyValue, `run-${String(now)}`, now, weedingModel, goldenCases.length);
  await queue.push({ body: { runId: run.id } });
  return { dev: true, run, started: true };
};
