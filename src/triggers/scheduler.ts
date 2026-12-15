import { Queue } from '@forge/events';
import { isDue, todayIn } from '../shell/rollover';
import { KvsStore } from '../shell/store';

const queue = new Queue({ key: 'rollover' });
const pushLimit = 50;

export const run = async (): Promise<void> => {
  const store = new KvsStore();
  const now = Date.now();
  const due: string[] = [];
  for (const id of await store.seriesIds()) {
    try {
      const series = await store.load(id);
      if (series !== null && isDue(series, todayIn(series.timeZone, now))) {
        due.push(id);
      }
    } catch (error) {
      console.error('rollover check failed', { series: id, error: error instanceof Error ? error.name : 'unknown' });
    }
  }
  for (let start = 0; start < due.length; start += pushLimit) {
    await queue.push(due.slice(start, start + pushLimit).map((seriesId) => ({ body: { seriesId } })));
  }
  console.info('rollover check', { series: due.length });
};
