import { invoke } from '@forge/bridge';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  CodeBlock,
  DynamicTable,
  EmptyState,
  Heading,
  Icon,
  Inline,
  Link,
  LinkButton,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
  User,
} from '@forge/react';
import { useCallback, useEffect, useState } from 'react';
import { evalRunResponseSchema, historyResponseSchema, projectSeriesSchema, seedResultSchema, type EvalRunView, type SeedResultView, type HistoryResponse, type ProjectSeriesView, type SeriesRowView } from '../shared/views';
import { SeriesHistory } from './history';
import { inputText } from './input';

const seriesFilters = ['all', 'review', 'ended'] as const;

type SeriesFilter = (typeof seriesFilters)[number];

const seriesFilterLabels: Record<SeriesFilter, string> = { all: 'All', review: 'Needs review', ended: 'Ended' };

const matches = (filter: SeriesFilter, row: SeriesRowView): boolean => {
  switch (filter) {
    case 'all':
      return true;
    case 'review':
      return row.needsReview;
    case 'ended':
      return row.ended;
  }
};

const reviewAppearance = (row: SeriesRowView) => (row.needsReview ? 'moved' : row.ended ? 'default' : 'new');

const wideColumns = ['ends', 'reporter'];

const headFor = (compact: boolean) => ({
  cells: [
    { key: 'series', content: 'Series', width: compact ? 34 : 20 },
    { key: 'period', content: 'Period', width: compact ? 18 : 13 },
    { key: 'current', content: 'Current epic', width: compact ? 22 : 27 },
    { key: 'review', content: 'Review', width: compact ? 26 : 16 },
    { key: 'ends', content: 'Ends', width: 12 },
    { key: 'reporter', content: 'Reporter', width: 12 },
  ].filter((cell) => !compact || !wideColumns.includes(cell.key)),
});

const Detail = ({ seriesId, onClose }: { readonly seriesId: string; readonly onClose: () => void }) => {
  const [state, setState] = useState<HistoryResponse | null>(null);
  const [error, setError] = useState(false);

  const reload = useCallback(async () => {
    try {
      setState(historyResponseSchema.parse(await invoke('getSeriesDetail', { seriesId })));
      setError(false);
    } catch {
      setError(true);
    }
  }, [seriesId]);

  useEffect(() => {
    setState(null);
    void reload();
  }, [reload]);

  return (
    <Box
      xcss={{
        width: '440px',
        minWidth: '440px',
        padding: 'space.200',
        backgroundColor: 'elevation.surface.raised',
        boxShadow: 'elevation.shadow.raised',
        borderRadius: 'border.radius',
      }}
    >
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="start">
          <Stack space="space.050">
            <Heading size="small">{state?.kind === 'series' ? state.detail.name : 'Series'}</Heading>
            {state?.kind === 'series' ? (
              <Inline space="space.100" alignBlock="center">
                <Text size="small" color="color.text.subtle">{`${state.detail.cadence} · Ends: ${state.detail.ends}`}</Text>
                <User accountId={state.detail.reporter} />
              </Inline>
            ) : null}
          </Stack>
          <Inline space="space.050">
            {state?.kind === 'series' ? (
              <LinkButton
                appearance="subtle"
                spacing="compact"
                href={`${state.detail.siteUrl}/browse/${(state.detail.periods.find((each) => each.state === 'current') ?? state.detail.periods.find((each) => each.state !== 'closed') ?? state.detail.periods.at(-1))?.epic ?? state.detail.id}`}
                target="_blank"
              >
                <Icon glyph="shortcut" label="Open current epic" />
              </LinkButton>
            ) : null}
            <Button appearance="subtle" spacing="compact" onClick={onClose}>
              <Icon glyph="cross" label="Close" />
            </Button>
          </Inline>
        </Inline>
        {error ? (
          <SectionMessage appearance="error">
            <Text>Couldn't load the series. Try again.</Text>
          </SectionMessage>
        ) : state === null ? (
          <Spinner />
        ) : state.kind === 'series' ? (
          <SeriesHistory detail={state.detail} reload={reload} showCartLink scrollHeight="360px" />
        ) : (
          <Text>This series is no longer available.</Text>
        )}
      </Stack>
    </Box>
  );
};

const DevSeed = ({ siteUrl }: { readonly siteUrl: string }) => {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SeedResultView | null>(null);

  const seed = async () => {
    setBusy(true);
    try {
      setResult(seedResultSchema.parse(await invoke('devSeed')));
    } catch {
      setResult({ kind: 'failed', message: 'Seeding stopped. Check the logs.' });
    }
    setBusy(false);
  };

  return (
    <Inline space="space.100" alignBlock="center">
      <Lozenge appearance="new">Demo</Lozenge>
      <Button spacing="compact" isDisabled={busy} onClick={() => { void seed(); }}>
        {busy ? 'Seeding…' : 'Seed demo backlog'}
      </Button>
      {result === null ? null : result.kind === 'seeded' ? (
        <Text>
          {`Created ${String(result.count)} tickets under `}
          <Link href={`${siteUrl}/browse/${result.epic}`} openNewTab>
            {result.epic}
          </Link>
          {'. Make it rolling from its ••• menu.'}
        </Text>
      ) : (
        <Text color="color.text.danger">{result.message}</Text>
      )}
    </Inline>
  );
};

const evalHead = {
  cells: [
    { key: 'case', content: 'Case', width: 30 },
    { key: 'checks', content: 'Checks', width: 14 },
    { key: 'result', content: 'Result', width: 10 },
    { key: 'details', content: 'Details', width: 46 },
  ],
};

const foundReasons = (result: EvalRunView['results'][number]): string => {
  const found = result.tickets.flatMap((ticket) => ticket.signals.map((signal) => `${ticket.key} ${signal.letter}${signal.relatedKey === null ? '' : ` (${signal.relatedKey})`}`));
  return found.length === 0 ? 'No reasons' : found.join(', ');
};

const DevEvals = () => {
  const [run, setRun] = useState<EvalRunView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [showJson, setShowJson] = useState(false);

  const load = useCallback(async (key: 'devEvalRun' | 'devRunEvals') => {
    try {
      setRun(evalRunResponseSchema.parse(await invoke(key)).run);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    void load('devEvalRun');
  }, [load]);

  const running = run?.status === 'running';

  useEffect(() => {
    if (!running) {
      return undefined;
    }
    const timer = setInterval(() => { void load('devEvalRun'); }, 4000);
    return () => { clearInterval(timer); };
  }, [running, load]);

  const start = async () => {
    setBusy(true);
    await load('devRunEvals');
    setBusy(false);
  };

  const passed = run?.results.filter((result) => result.passed).length ?? 0;
  const rows = (run?.results ?? []).map((result) => ({
    key: result.id,
    cells: [
      { key: 'case', content: result.title },
      { key: 'checks', content: result.checks.join(', ') },
      { key: 'result', content: <Lozenge appearance={result.passed ? 'success' : 'removed'}>{result.passed ? 'Pass' : 'Fail'}</Lozenge> },
      { key: 'details', content: <Text size="small">{result.passed ? foundReasons(result) : result.failures.join('. ')}</Text> },
    ],
  }));

  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance="new">Dev</Lozenge>
        <Button spacing="compact" isDisabled={busy || running} onClick={() => { void start(); }}>
          {running ? `Running ${String(run.results.length)} of ${String(run.total)}…` : 'Run evals'}
        </Button>
        {run === null ? null : (
          <Text size="small" color="color.text.subtle">
            {`${String(passed)} of ${String(run.results.length)} passed · ${run.model} · ${run.promptVersion} · ${new Date(run.startedAt).toLocaleString()}`}
          </Text>
        )}
        {run !== null && run.results.length > 0 ? (
          <Button spacing="compact" appearance="subtle" onClick={() => { setShowJson(!showJson); }}>
            {showJson ? 'Hide JSON' : 'Show JSON'}
          </Button>
        ) : null}
      </Inline>
      {error ? <Text color="color.text.danger">Couldn't load the eval run. Try again.</Text> : null}
      {rows.length > 0 ? <DynamicTable head={evalHead} rows={rows} /> : null}
      {showJson && run !== null ? <CodeBlock language="json" text={JSON.stringify(run, null, 2)} /> : null}
    </Stack>
  );
};

const DemoTools = ({ view }: { readonly view: ProjectSeriesView }) => (
  <Stack space="space.200">
    {view.demo ? <DevSeed siteUrl={view.siteUrl} /> : null}
    {view.dev ? <DevEvals /> : null}
  </Stack>
);

const App = () => {
  const [view, setView] = useState<ProjectSeriesView | null>(null);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState<SeriesFilter>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setView(projectSeriesSchema.parse(await invoke('getProjectSeries')));
      } catch {
        setError(true);
      }
    })();
  }, []);

  if (error) {
    return (
      <SectionMessage appearance="error">
        <Text>Couldn't load Rolling Epics. Try again.</Text>
      </SectionMessage>
    );
  }
  if (view === null) {
    return <Spinner />;
  }
  if (view.rows.length === 0) {
    return (
      <Stack space="space.200">
        <EmptyState header="No rolling epics" description="Open an epic and use Make rolling in its ••• menu." />
        <DemoTools view={view} />
      </Stack>
    );
  }

  const needle = query.trim().toLowerCase();
  const shown = view.rows.filter((row) => matches(filter, row) && (needle === '' || row.name.toLowerCase().includes(needle)));
  const compact = selected !== null;
  const rows = shown.map((row) => ({
    key: row.id,
    cells: [
      {
        key: 'series',
        content: (
          <Button appearance="subtle" spacing="compact" isSelected={row.id === selected} onClick={() => { setSelected(row.id); }}>
            {row.name}
          </Button>
        ),
      },
      { key: 'period', content: row.cadence },
      {
        key: 'current',
        content: (
          <Link href={`${view.siteUrl}/browse/${row.currentEpic}`} openNewTab>
            {compact ? row.currentEpic : row.currentName}
          </Link>
        ),
      },
      { key: 'review', content: <Lozenge appearance={reviewAppearance(row)}>{row.review}</Lozenge> },
      { key: 'ends', content: row.ends },
      { key: 'reporter', content: <User accountId={row.reporter} /> },
    ].filter((cell) => !compact || !wideColumns.includes(cell.key)),
  }));

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <ButtonGroup label="Filter series">
          {seriesFilters.map((each) => (
            <Button key={each} isSelected={each === filter} onClick={() => { setFilter(each); }}>
              {`${seriesFilterLabels[each]} ${String(view.rows.filter((row) => matches(each, row)).length)}`}
            </Button>
          ))}
        </ButtonGroup>
        <Box xcss={{ width: '260px' }}>
          <Textfield
            placeholder="Search series"
            aria-label="Search series"
            value={query}
            onChange={(event) => { setQuery(inputText(event)); }}
          />
        </Box>
      </Inline>
      <Inline space="space.200" alignBlock="start">
        <Box xcss={{ flexGrow: 1 }}>
          <DynamicTable head={headFor(compact)} rows={rows} emptyView={<Text>No series match.</Text>} />
        </Box>
        {selected === null ? null : <Detail seriesId={selected} onClose={() => { setSelected(null); }} />}
      </Inline>
      <DemoTools view={view} />
    </Stack>
  );
};

ForgeReconciler.render(<App />);
