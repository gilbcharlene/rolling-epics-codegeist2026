import { invoke } from '@forge/bridge';
import ForgeReconciler, { Button, ButtonGroup, Inline, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';

const periodSchema = z.object({
  epic: z.string(),
  label: z.string(),
  milestones: z.string(),
  cart: z.number().nullable(),
  weeds: z.number().nullable(),
  agentReasons: z.number().nullable(),
});

const statusSchema = z.object({
  dev: z.boolean(),
  rolling: z.boolean(),
  failure: z.string().nullable(),
  periods: z.array(periodSchema),
});

const runSchema = z.object({ ok: z.boolean(), today: z.string().optional() });

type PeriodStatus = z.infer<typeof periodSchema>;
type Status = z.infer<typeof statusSchema>;

const periodLine = (period: PeriodStatus): string =>
  [
    `${period.epic} · ${period.label}`,
    period.milestones === '' ? 'open' : period.milestones,
    period.cart === null ? 'no cart' : `cart ${String(period.cart)} (${String(period.weeds ?? 0)} weed, ${String(period.agentReasons ?? 0)} agent reasons)`,
  ].join(' · ');

const App = () => {
  const [status, setStatus] = useState<Status | null>(null);
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    setStatus(statusSchema.parse(await invoke('devStatus')));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (key: string, payload?: Record<string, string>) => {
    const result = runSchema.parse(await invoke(key, payload));
    setMessage(result.ok ? (result.today === undefined ? 'Done.' : `Queued for ${result.today}. Refresh in a minute.`) : 'Not available.');
    await refresh();
  };

  if (status === null) {
    return <Spinner />;
  }
  return (
    <Stack space="space.150">
      {status.periods.length === 0 ? <Text>Not rolling.</Text> : status.periods.map((period) => <Text key={period.epic}>{periodLine(period)}</Text>)}
      {status.failure === null ? null : <SectionMessage appearance="error"><Text>{`Last run failed: ${status.failure}`}</Text></SectionMessage>}
      {status.dev ? (
        <Inline space="space.100" alignBlock="center">
          <ButtonGroup>
            {status.rolling ? null : <Button onClick={() => void run('devMakeRolling')}>Make rolling (dev)</Button>}
            {status.rolling ? <Button onClick={() => void run('devRollOverNow', { stage: 'end' })}>Roll over now</Button> : null}
            {status.rolling ? <Button onClick={() => void run('devRollOverNow', { stage: 'close' })}>Close window now</Button> : null}
            <Button appearance="subtle" onClick={() => void refresh()}>Refresh</Button>
          </ButtonGroup>
        </Inline>
      ) : null}
      {message === '' ? null : <Text>{message}</Text>}
    </Stack>
  );
};

ForgeReconciler.render(<App />);
