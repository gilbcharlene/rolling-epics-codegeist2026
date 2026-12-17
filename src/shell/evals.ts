import { evaluateSnapshot, type EvalResult } from '../core/evalcase';
import { gradeCase, type GoldenCase } from '../core/goldens';
import { promptVersion } from '../core/prompt';
import { evalRunSchema, type EvalCaseResultView, type EvalRunView } from '../shared/views';
import type { LlmPort } from './ports';
import type { KeyValue } from './store';

const evalRunKey = 'eval-run';
const staleAfterMs = 15 * 60 * 1000;

export const loadEvalRun = async (kv: KeyValue): Promise<EvalRunView | null> => {
  const parsed = evalRunSchema.safeParse(await kv.get(evalRunKey));
  return parsed.success ? parsed.data : null;
};

export const isRunning = (run: EvalRunView | null, now: number): boolean => run !== null && run.status === 'running' && now - run.startedAt < staleAfterMs;

export const startEvalRun = async (kv: KeyValue, id: string, now: number, model: string, total: number): Promise<EvalRunView> => {
  const run: EvalRunView = { id, status: 'running', startedAt: now, model, promptVersion, total, results: [] };
  await kv.set(evalRunKey, run);
  return run;
};

const failed = (golden: GoldenCase, reason: string): EvalCaseResultView => ({
  id: golden.id,
  title: golden.title,
  checks: [...golden.checks],
  passed: false,
  failures: [reason],
  tickets: [],
});

const graded = (golden: GoldenCase, result: EvalResult): EvalCaseResultView => {
  const grade = gradeCase(golden, result);
  return {
    id: golden.id,
    title: golden.title,
    checks: [...golden.checks],
    passed: grade.passed,
    failures: [...grade.failures],
    tickets: result.tickets.map((ticket) => ({ key: ticket.key, signals: ticket.signals.map((signal) => ({ ...signal })) })),
  };
};

export const runEvals = async (kv: KeyValue, llm: LlmPort, model: string, runId: string, cases: readonly GoldenCase[]): Promise<EvalRunView | null> => {
  let run = await loadEvalRun(kv);
  if (run?.id !== runId) {
    return null;
  }
  for (const golden of cases) {
    let result: EvalCaseResultView;
    try {
      result = graded(golden, await evaluateSnapshot(golden.snapshot, model, (prompt) => llm.complete(prompt)));
    } catch (error) {
      result = failed(golden, `LLM call failed (${error instanceof Error ? error.name : 'unknown'})`);
    }
    run = { ...run, results: [...run.results, result] };
    await kv.set(evalRunKey, run);
  }
  run = { ...run, status: 'done' };
  await kv.set(evalRunKey, run);
  return run;
};
