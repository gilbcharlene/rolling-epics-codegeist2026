import { describe, expect, it } from 'vitest';
import { goldenCases } from '../../src/core/goldens';
import { isRunning, loadEvalRun, runEvals, startEvalRun } from '../../src/shell/evals';
import { fixedLlm, memoryKeyValue } from './fakes';

describe('the eval run', () => {
  it('runs every case, saves progress and finishes', async () => {
    const kv = memoryKeyValue();
    const llm = fixedLlm('{"tickets":[]}');
    await startEvalRun(kv, 'run-1', 1000, 'claude-haiku-5-5', goldenCases.length);
    const run = await runEvals(kv, llm, 'claude-haiku-5-5', 'run-1', goldenCases);
    expect(llm.calls).toHaveLength(goldenCases.length);
    expect(run).toMatchObject({ status: 'done', total: goldenCases.length, promptVersion: 'weeding-v2' });
    expect(run?.results.map((result) => result.id)).toEqual(goldenCases.map((golden) => golden.id));
    expect(await loadEvalRun(kv)).toEqual(run);
  });

  it('records a failed LLM call against the case and carries on', async () => {
    const kv = memoryKeyValue();
    await startEvalRun(kv, 'run-1', 1000, 'claude-haiku-5-5', 2);
    const run = await runEvals(kv, fixedLlm(new RangeError('quota')), 'claude-haiku-5-5', 'run-1', goldenCases.slice(0, 2));
    expect(run?.results.map((result) => result.failures)).toEqual([['LLM call failed (RangeError)'], ['LLM call failed (RangeError)']]);
  });

  it('ignores a job for a run that was replaced', async () => {
    const kv = memoryKeyValue();
    await startEvalRun(kv, 'run-2', 1000, 'claude-haiku-5-5', 1);
    const llm = fixedLlm('{"tickets":[]}');
    expect(await runEvals(kv, llm, 'claude-haiku-5-5', 'run-1', goldenCases)).toBeNull();
    expect(llm.calls).toHaveLength(0);
  });

  it('treats a run as stuck after 15 minutes', async () => {
    const kv = memoryKeyValue();
    const run = await startEvalRun(kv, 'run-1', 0, 'claude-haiku-5-5', 1);
    expect(isRunning(run, 14 * 60 * 1000)).toBe(true);
    expect(isRunning(run, 15 * 60 * 1000)).toBe(false);
    expect(isRunning(null, 0)).toBe(false);
  });
});
