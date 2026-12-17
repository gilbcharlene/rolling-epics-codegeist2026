import { kvs, WhereConditions } from '@forge/kvs';
import { z } from 'zod';
import type { Cart } from '../core/cart';
import type { StoredReport } from '../core/history';
import { noDemoAges, type DemoAges } from '../core/seed';
import type { IssueKey, PeriodIndex } from '../core/types';
import type { StorePort, StoredPreview, StoredSeries } from './ports';
import { cartSchema, daySchema, journalSchema, storedPreviewSchema, storedReportSchema, metaFromSeries, seriesFromMeta, storedSeriesMetaSchema } from './schemas';

export type KeyValue = {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keysWithPrefix(prefix: string): Promise<readonly string[]>;
};

const seriesKey = (id: string): string => `series:${id}`;
const cartKey = (id: string, period: PeriodIndex): string => `cart:${id}:${String(period)}`;
const epicKey = (epic: IssueKey): string => `epic:${epic}`;
const journalKey = (id: string): string => `journal:${id}`;
const previewKey = (id: string): string => `preview:${id}`;
const demoAgesKey = 'demo-ages';
const demoAgesSchema = z.array(z.object({ key: z.string(), created: daySchema, updated: daySchema }));
const reportKey = (id: string, period: PeriodIndex): string => `report:${id}:${String(period)}`;

export class InvalidStoredRecordError extends Error {
  constructor(readonly key: string) {
    super(`Stored record failed validation: ${key}`);
    this.name = 'InvalidStoredRecordError';
  }
}

export const forgeKeyValue: KeyValue = {
  get: (key) => kvs.get<unknown>(key),
  set: async (key, value) => {
    await kvs.set(key, value);
  },
  delete: (key) => kvs.delete(key),
  keysWithPrefix: async (prefix) => {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
      const page = await (cursor === undefined ? query : query.cursor(cursor)).getMany();
      keys.push(...page.results.map((result) => result.key));
      cursor = page.nextCursor;
    } while (cursor !== undefined);
    return keys;
  },
};

const parsed = <T>(schema: z.ZodType<T>, key: string, value: unknown): T => {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new InvalidStoredRecordError(key);
  }
  return result.data;
};

export class KvsStore implements StorePort {
  constructor(private readonly kv: KeyValue = forgeKeyValue) {}

  async seriesIds(): Promise<readonly string[]> {
    return (await this.kv.keysWithPrefix('series:')).map((key) => key.slice('series:'.length));
  }

  async load(id: string): Promise<StoredSeries | null> {
    const raw = await this.kv.get(seriesKey(id));
    if (raw === undefined || raw === null) {
      return null;
    }
    const meta = parsed(storedSeriesMetaSchema, seriesKey(id), raw);
    const wanted = meta.periods.filter((period) => period.hasCart && !period.milestones.includes('closed'));
    const carts = new Map<PeriodIndex, Cart>();
    for (const period of wanted) {
      const key = cartKey(id, period.period);
      const cart = await this.kv.get(key);
      if (cart !== undefined && cart !== null) {
        carts.set(period.period, parsed(cartSchema, key, cart));
      }
    }
    return seriesFromMeta(meta, carts);
  }

  async save(series: StoredSeries): Promise<void> {
    await this.kv.set(seriesKey(series.id), metaFromSeries(series));
  }

  async saveCart(id: string, cart: Cart): Promise<void> {
    await this.kv.set(cartKey(id, cart.period), cart);
  }

  async saveDemoAges(ages: DemoAges): Promise<void> {
    const existing = await this.demoAges();
    const merged = new Map([...existing, ...ages]);
    await this.kv.set(demoAgesKey, [...merged].map(([key, age]) => ({ key, created: age.created, updated: age.updated })));
  }

  async demoAges(): Promise<DemoAges> {
    const raw = await this.kv.get(demoAgesKey);
    if (raw === undefined || raw === null) {
      return noDemoAges;
    }
    return new Map(parsed(demoAgesSchema, demoAgesKey, raw).map((entry) => [entry.key, { created: entry.created, updated: entry.updated }]));
  }

  async savePreview(preview: StoredPreview): Promise<void> {
    await this.kv.set(previewKey(preview.id), preview);
  }

  async preview(id: string): Promise<StoredPreview | null> {
    const key = previewKey(id);
    const raw = await this.kv.get(key);
    return raw === undefined || raw === null ? null : parsed(storedPreviewSchema, key, raw);
  }

  async deletePreview(id: string): Promise<void> {
    await this.kv.delete(previewKey(id));
  }

  async saveReport(id: string, stored: StoredReport): Promise<void> {
    await this.kv.set(reportKey(id, stored.report.period), stored);
  }

  async loadReport(id: string, period: PeriodIndex): Promise<StoredReport | null> {
    const key = reportKey(id, period);
    const raw = await this.kv.get(key);
    return raw === undefined || raw === null ? null : parsed(storedReportSchema, key, raw);
  }

  async seriesForEpic(epic: IssueKey): Promise<string | null> {
    const value = await this.kv.get(epicKey(epic));
    return typeof value === 'string' ? value : null;
  }

  async indexEpic(epic: IssueKey, id: string): Promise<void> {
    await this.kv.set(epicKey(epic), id);
  }

  async journal(id: string): Promise<ReadonlySet<string>> {
    const raw = await this.kv.get(journalKey(id));
    return new Set(raw === undefined || raw === null ? [] : parsed(journalSchema, journalKey(id), raw));
  }

  async addToJournal(id: string, entry: string): Promise<void> {
    const current = await this.journal(id);
    await this.kv.set(journalKey(id), [...current, entry]);
  }

  async clearJournal(id: string): Promise<void> {
    await this.kv.delete(journalKey(id));
  }
}
