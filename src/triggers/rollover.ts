import { InvocationError, InvocationErrorCode, type AsyncEvent } from '@forge/events';
import { z } from 'zod';
import { dayOfIso } from '../core/period';
import { noDemoAges } from '../core/seed';
import { ForgeJira } from '../shell/jira';
import { forgeLlm } from '../shell/forge-llm';
import { RateLimitedError } from '../shell/ports';
import { runRollover } from '../shell/rollover';
import { KvsStore } from '../shell/store';

const bodySchema = z.object({ seriesId: z.string().min(1), today: z.string().optional(), demo: z.boolean().optional() });

export const handler = async (event: AsyncEvent): Promise<InvocationError | undefined> => {
  const body = bodySchema.safeParse(event.body);
  if (!body.success) {
    console.error('rollover event rejected', { eventId: event.eventId });
    return undefined;
  }
  const today = body.data.today === undefined ? null : dayOfIso(body.data.today);
  try {
    const store = new KvsStore();
    const outcome = await runRollover(
      {
        jira: new ForgeJira(),
        store,
        demoAges: body.data.demo === true ? await store.demoAges() : noDemoAges,
        llm: forgeLlm,
        now: Date.now(),
        log: (message, details) => {
          console.info(message, { series: body.data.seriesId, ...details });
        },
      },
      body.data.seriesId,
      today,
    );
    console.info('rollover finished', { series: body.data.seriesId, outcome: outcome.kind });
    return undefined;
  } catch (error) {
    if (error instanceof RateLimitedError) {
      return new InvocationError({
        retryAfter: Math.min(900, Math.max(60, error.retryAfterSeconds)),
        retryReason: InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED,
      });
    }
    console.error('rollover failed', { series: body.data.seriesId, error: error instanceof Error ? error.name : 'unknown' });
    throw error;
  }
};
