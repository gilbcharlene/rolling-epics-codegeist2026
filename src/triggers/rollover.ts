import type { AsyncEvent } from '@forge/events';

export const handler = (event: AsyncEvent): void => {
  console.info('rollover event received', event.eventId);
};
