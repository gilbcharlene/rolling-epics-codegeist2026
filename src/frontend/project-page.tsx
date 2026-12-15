import { invoke } from '@forge/bridge';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
  User,
} from '@forge/react';
import { useCallback, useEffect, useState } from 'react';
import { historyResponseSchema, projectSeriesSchema, type HistoryResponse, type ProjectSeriesView, type SeriesRowView } from '../shared/views';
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

const head = {
  cells: [
    { key: 'series', content: 'Series', width: 20 },
    { key: 'period', content: 'Period', width: 13 },
    { key: 'current', content: 'Current epic', width: 27 },
    { key: 'review', content: 'Review', width: 16 },
    { key: 'ends', content: 'Ends', width: 12 },
    { key: 'reporter', content: 'Reporter', width: 12 },
  ],
};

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
    <Box xcss={{ width: '480px', padding: 'space.200', borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius' }}>
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="start">
          <Stack space="space.050">
            <Heading size="small">{state?.kind === 'series' ? state.detail.name : 'Series'}</Heading>
            {state?.kind === 'series' ? (
              <Text size="small" color="color.text.subtle">{`${state.detail.cadence} · Ends: ${state.detail.ends}`}</Text>
            ) : null}
          </Stack>
          <Button appearance="subtle" spacing="compact" onClick={onClose}>
            Close
          </Button>
        </Inline>
        {error ? (
          <SectionMessage appearance="error">
            <Text>Couldn't load the series. Try again.</Text>
          </SectionMessage>
        ) : state === null ? (
          <Spinner />
        ) : state.kind === 'series' ? (
          <SeriesHistory detail={state.detail} reload={reload} showCartLink />
        ) : (
          <Text>This series is no longer available.</Text>
        )}
      </Stack>
    </Box>
  );
};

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
    return <EmptyState header="No rolling epics" description="Open an epic and use Make rolling in its ••• menu." />;
  }

  const needle = query.trim().toLowerCase();
  const shown = view.rows.filter((row) => matches(filter, row) && (needle === '' || row.name.toLowerCase().includes(needle)));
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
            {row.currentName}
          </Link>
        ),
      },
      { key: 'review', content: <Lozenge appearance={reviewAppearance(row)}>{row.review}</Lozenge> },
      { key: 'ends', content: row.ends },
      { key: 'reporter', content: <User accountId={row.reporter} /> },
    ],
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
          <DynamicTable head={head} rows={rows} emptyView={<Text>No series match.</Text>} />
        </Box>
        {selected === null ? null : <Detail seriesId={selected} onClose={() => { setSelected(null); }} />}
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(<App />);
