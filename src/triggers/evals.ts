import type { AsyncEvent } from '@forge/events';
import { z } from 'zod';
import { goldenCases } from '../core/goldens';
import { runEvals } from '../shell/evals';
import { forgeLlm, weedingModel } from '../shell/forge-llm';
import { forgeKeyValue } from '../shell/store';

const bodySchema = z.object({ runId: z.string().min(1) });

export const handler = async (event: AsyncEvent): Promise<void> => {
  const body = bodySchema.safeParse(event.body);
  if (!body.success) {
    console.error('eval event rejected', { eventId: event.eventId });
    return;
  }
  const run = await runEvals(forgeKeyValue, forgeLlm, weedingModel, body.data.runId, goldenCases);
  console.info('eval run finished', {
    run: body.data.runId,
    passed: run?.results.filter((result) => result.passed).length ?? 0,
    total: run?.total ?? 0,
  });
};
