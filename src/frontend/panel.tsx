import { invoke, rovo } from '@forge/bridge';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  DynamicTable,
  Inline,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
  TagGroup,
  Text,
  Tooltip,
} from '@forge/react';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import {
  baseChoice,
  choiceLabels,
  decisionSummary,
  draftLabel,
  filterCounts,
  filterLabels,
  filters,
  isDraftChoice,
  reviewerLetter,
  shownRows,
  type Choice,
  type DraftChoice,
  type Filter,
} from '../core/cartview';
import { mustieNames } from '../core/types';
import { applyResultSchema, historyResponseSchema, panelResponseSchema, type HistoryResponse, type PanelView } from '../shared/views';
import { SeriesHistory } from './history';
import { SettingsTab } from './settings';

type Rolling = Extract<PanelView, { kind: 'rolling' }>;
type CartView = NonNullable<Rolling['cart']>;

const batchSize = 10;

const devResultSchema = z.object({ today: z.string().optional() });

const isChoice = (value: unknown): value is Choice => value === 'roll-over' || value === 'stay' || value === 'weed';

const valueOf = (option: unknown): unknown =>
  typeof option === 'object' && option !== null && 'value' in option ? option.value : undefined;

const choiceAppearance = (choice: Choice) => (choice === 'weed' ? 'removed' : 'success');

const statusAppearance = (status: string) => (/progress|review/i.test(status) ? 'inprogress' : 'default');

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`;

const head = {
  cells: [
    { key: 'select', content: '', width: 4 },
    { key: 'ticket', content: 'Ticket', width: 26 },
    { key: 'history', content: 'History', width: 10 },
    { key: 'why', content: "Why it's in the cart (MUSTIE)", width: 26 },
    { key: 'recommendation', content: 'Recommendation', width: 13 },
    { key: 'decision', content: 'Your decision', width: 21 },
  ],
};

type CartProps = { readonly view: Rolling; readonly cart: CartView; readonly reload: () => Promise<void> };

const WeedingCart = ({ view, cart, reload }: CartProps) => {
  const [filter, setFilter] = useState<Filter>('all');
  const [drafts, setDrafts] = useState<ReadonlyMap<string, DraftChoice>>(new Map());
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulk, setBulk] = useState<Choice>('roll-over');
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [outcome, setOutcome] = useState<{ kind: 'success' | 'error' | 'warning'; text: string } | null>(null);

  const open = cart.rows.filter((row) => row.applied === null);
  const shown = shownRows(cart.rows, filter);
  const selectable = shown.filter((row) => row.applied === null);
  const counts = filterCounts(cart.rows);
  const decided = open.filter((row) => drafts.has(row.key)).length;
  const appliedCount = cart.rows.length - open.length;
  const allSelected = selectable.length > 0 && selectable.every((row) => selected.has(row.key));

  const decide = (entries: readonly (readonly [string, DraftChoice])[]) => {
    setDrafts((current) => {
      const next = new Map(current);
      for (const [key, choice] of entries) {
        const row = cart.rows.find((each) => each.key === key);
        if (row?.applied === null && row.options.includes(choice)) {
          next.set(key, choice);
        }
      }
      return next;
    });
  };

  const toggle = (key: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(selectable.map((row) => row.key)));
  };

  const apply = async () => {
    setConfirming(false);
    const choices = open.flatMap((row) => {
      const choice = drafts.get(row.key);
      return choice === undefined ? [] : [{ key: row.key, choice }];
    });
    const weeded = choices.filter((each) => baseChoice(each.choice) === 'weed').length;
    setProgress({ done: 0, total: choices.length });
    let applied = 0;
    let failure: string | null = null;
    for (let start = 0; start < choices.length && failure === null; start += batchSize) {
      const batch = choices.slice(start, start + batchSize);
      try {
        const result = applyResultSchema.parse(await invoke('applyCart', { choices: batch }));
        if (result.kind === 'applied') {
          applied += result.count;
          setProgress({ done: applied, total: choices.length });
        } else {
          failure = result.kind === 'failed' ? result.message : `Couldn't apply ${result.problems.map((each) => each.key).join(', ')}.`;
        }
      } catch {
        failure = "Couldn't reach Jira. Applied decisions are kept. Try again.";
      }
    }
    await reload();
    setProgress(null);
    setDrafts(new Map());
    setSelected(new Set());
    setOutcome(
      failure === null
        ? { kind: 'success', text: `Applied ${plural(applied, 'decision')}. ${plural(weeded, 'ticket')} closed.` }
        : { kind: 'error', text: `Applied ${plural(applied, 'decision')}. ${failure}` },
    );
  };

  const rows = shown.map((row) => {
    const draft = drafts.get(row.key);
    const flat = row.options.map((choice) => ({ label: draftLabel(choice), value: choice }));
    const reviewer = row.options.flatMap((choice) => {
      const letter = reviewerLetter(choice);
      return letter === null ? [] : [{ label: mustieNames[letter], value: choice }];
    });
    const options = [...flat.filter((option) => reviewerLetter(option.value) === null), ...(reviewer.length > 0 ? [{ label: 'Weed as', options: reviewer }] : [])];
    return {
      key: row.key,
      cells: [
        {
          key: 'select',
          content:
            row.applied === null ? (
              <Tooltip content={`Select ${row.key}`}>
                <Checkbox isChecked={selected.has(row.key)} onChange={() => { toggle(row.key); }} label="" id={`select-${row.key}`} />
              </Tooltip>
            ) : (
              ''
            ),
        },
        {
          key: 'ticket',
          content: (
            <Stack space="space.050">
              <Inline space="space.075" shouldWrap>
                <Link href={`${view.siteUrl}/browse/${row.key}`} openNewTab>
                  {row.key}
                </Link>
                <Text>{row.summary}</Text>
              </Inline>
              <Inline space="space.075" alignBlock="center">
                <Text size="small" color="color.text.subtle">
                  {row.issueType}
                </Text>
                <Lozenge appearance={statusAppearance(row.status)}>{row.status}</Lozenge>
              </Inline>
            </Stack>
          ),
        },
        { key: 'history', content: <Text size="small">{row.history}</Text> },
        {
          key: 'why',
          content: (
            <Stack space="space.050">
              {row.tags.length > 0 ? (
                <TagGroup>
                  {row.tags.map((tag) => (
                    <Tag key={tag.letter} text={tag.byAgent ? `${tag.name} · AI` : tag.name} />
                  ))}
                </TagGroup>
              ) : null}
              <Text size="small">{row.why}</Text>
            </Stack>
          ),
        },
        {
          key: 'recommendation',
          content: (
            <Stack space="space.050" alignInline="start">
              <Lozenge appearance={choiceAppearance(row.recommended)}>{choiceLabels[row.recommended]}</Lozenge>
              {row.applied === null && draft !== row.recommended ? (
                <Button appearance="subtle" spacing="compact" onClick={() => { decide([[row.key, row.recommended]]); }}>
                  Accept
                </Button>
              ) : null}
            </Stack>
          ),
        },
        {
          key: 'decision',
          content:
            row.applied === null ? (
              <Select
                spacing="compact"
                placeholder="Choose…"
                options={options}
                value={flat.find((option) => option.value === draft) ?? null}
                onChange={(option: unknown) => {
                  const value = valueOf(option);
                  if (isDraftChoice(value)) {
                    decide([[row.key, value]]);
                  }
                }}
              />
            ) : (
              <Lozenge appearance={choiceAppearance(row.applied)}>
                {`${choiceLabels[row.applied]} · applied`}
              </Lozenge>
            ),
        },
      ],
    };
  });

  const bulkOptions = (['stay', 'roll-over', 'weed'] as const).map((choice) => ({ label: choiceLabels[choice], value: choice }));
  const summary = decisionSummary(new Map(open.flatMap((row) => {
    const choice = drafts.get(row.key);
    return choice === undefined ? [] : [[row.key, baseChoice(choice)] as const];
  })));
  const undecided = open.length - decided;

  return (
    <Stack space="space.200">
      {outcome === null ? (
        <SectionMessage appearance="information" title={`Review window closes ${cart.closesOn} (${plural(cart.daysLeft, 'day')} left).`}>
          <Text>{cart.next === null ? "Anything you don't decide stays open." : `Anything you don't decide rolls over to ${cart.next}.`}</Text>
        </SectionMessage>
      ) : (
        <SectionMessage appearance={outcome.kind}>
          <Text>{outcome.text}</Text>
        </SectionMessage>
      )}

      <ButtonGroup label="Filter by recommendation">
        {filters.map((each) => (
          <Button key={each} isSelected={filter === each} onClick={() => { setFilter(each); }}>
            {`${filterLabels[each]} ${String(counts[each])}`}
          </Button>
        ))}
      </ButtonGroup>

      <Inline spread="space-between" alignBlock="center" shouldWrap space="space.100">
        <Inline space="space.150" alignBlock="center">
          <Checkbox id="select-all" label="Select all" isChecked={allSelected} onChange={toggleAll} />
          <Text>{`${String(decided + appliedCount)} of ${String(cart.rows.length)} decided`}</Text>
          <Box xcss={{ width: '120px' }}>
            <ProgressBar ariaLabel="Decided" value={cart.rows.length === 0 ? 0 : (decided + appliedCount) / cart.rows.length} />
          </Box>
        </Inline>
        {selected.size > 0 ? (
          <Inline space="space.100" alignBlock="center">
            <Text>{`${String(selected.size)} selected`}</Text>
            <Text>Set to</Text>
            <Select
              spacing="compact"
              options={bulkOptions}
              value={bulkOptions.find((option) => option.value === bulk)}
              onChange={(option: unknown) => {
                const value = valueOf(option);
                if (isChoice(value)) {
                  setBulk(value);
                }
              }}
            />
            <Button
              onClick={() => {
                const entries = [...selected].map((key) => [key, bulk] as const);
                const skipped = entries.filter(([key, choice]) => {
                  const row = cart.rows.find((each) => each.key === key);
                  return row?.applied === null && !row.options.includes(choice);
                }).length;
                decide(entries);
                setSelected(new Set());
                if (skipped > 0) {
                  const why = bulk === 'weed' ? 'pick a MUSTIE reason per row' : 'only in-progress tickets can stay';
                  setOutcome({ kind: 'warning', text: `Skipped ${plural(skipped, 'ticket')}: ${why}.` });
                }
              }}
            >
              Apply to selected
            </Button>
          </Inline>
        ) : (
          <Button isDisabled={open.length === 0} onClick={() => { decide(open.map((row) => [row.key, row.recommended] as const)); }}>
            Accept all recommendations
          </Button>
        )}
      </Inline>

      <DynamicTable head={head} rows={rows} emptyView={<Text>No tickets here.</Text>} />

      {progress === null ? (
        <Inline alignInline="end">
          <Button appearance="primary" isDisabled={decided === 0} onClick={() => { setConfirming(true); }}>
            {decided === 0 ? 'Review and apply' : `Review and apply ${plural(decided, 'decision')}`}
          </Button>
        </Inline>
      ) : (
        <Inline space="space.100" alignBlock="center" alignInline="end">
          <Spinner size="small" />
          <Text>{`Applying ${String(progress.done)} of ${String(progress.total)}…`}</Text>
        </Inline>
      )}

      <ModalTransition>
        {confirming ? (
          <Modal onClose={() => { setConfirming(false); }}>
            <ModalHeader>
              <ModalTitle>{`Apply ${plural(decided, 'decision')}?`}</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                {summary.map((each) => (
                  <Inline key={each.choice} spread="space-between">
                    <Lozenge appearance={choiceAppearance(each.choice)}>{choiceLabels[each.choice]}</Lozenge>
                    <Text weight="semibold">{String(each.count)}</Text>
                  </Inline>
                ))}
                {undecided > 0 ? (
                  <Inline spread="space-between">
                    <Lozenge appearance="success">Undecided → roll over</Lozenge>
                    <Text weight="semibold">{String(undecided)}</Text>
                  </Inline>
                ) : null}
                <Text>Each ticket gets a comment recording the decision, its MUSTIE reason and you as approver. Weeded tickets are closed.</Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => { setConfirming(false); }}>
                Back
              </Button>
              <Button appearance="primary" onClick={() => void apply()}>
                Apply decisions
              </Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};

const DemoControls = ({ rolling, dev, reload }: { readonly rolling: boolean; readonly dev: boolean; readonly reload: () => Promise<void> }) => {
  const [message, setMessage] = useState('');
  const run = async (key: string, payload?: Record<string, string>) => {
    const result = await invoke(key, payload);
    const parsed = devResultSchema.safeParse(result);
    const today = parsed.success ? (parsed.data.today ?? null) : null;
    setMessage(today === null ? 'Done.' : `Queued for ${today}. Refresh in a minute.`);
    await reload();
  };
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Lozenge appearance="new">Demo</Lozenge>
      {rolling || !dev ? null : <Button spacing="compact" onClick={() => void run('devMakeRolling')}>Make rolling (dev)</Button>}
      {rolling ? <Button spacing="compact" onClick={() => void run('devRollOverNow', { stage: 'end' })}>Roll over now</Button> : null}
      {rolling ? <Button spacing="compact" onClick={() => void run('devRollOverNow', { stage: 'close' })}>Close window now</Button> : null}
      <Button spacing="compact" appearance="subtle" onClick={() => void reload()}>Refresh</Button>
      {message === '' ? null : <Text size="small">{message}</Text>}
    </Inline>
  );
};

const SeriesLine = ({ view }: { readonly view: Rolling }) => (
  <Inline space="space.075" alignBlock="center" shouldWrap>
    <Lozenge appearance="information">{`Rolling · ${view.cadence}`}</Lozenge>
    {view.chain.map((link, index) => (
      <Inline key={link.epic} space="space.075" alignBlock="center">
        {index > 0 ? <Text>→</Text> : null}
        {link.current ? (
          <Text weight="semibold">{link.label}</Text>
        ) : (
          <Link href={`${view.siteUrl}/browse/${link.epic}`}>{link.label}</Link>
        )}
      </Inline>
    ))}
  </Inline>
);

const App = () => {
  const [state, setState] = useState<{ dev: boolean; demo: boolean; view: PanelView } | null>(null);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState(0);

  const reload = useCallback(async () => {
    try {
      setState(panelResponseSchema.parse(await invoke('getPanel')));
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (error) {
    return (
      <SectionMessage appearance="error">
        <Text>Couldn't load the Rolling Epic panel. Try again.</Text>
      </SectionMessage>
    );
  }
  if (state === null) {
    return <Spinner />;
  }
  const { dev, demo, view } = state;
  if (view.kind === 'not-rolling') {
    return (
      <Stack space="space.150">
        <Text>Not rolling. Use Make rolling in the ••• menu.</Text>
        {dev ? <DemoControls rolling={false} dev reload={reload} /> : null}
      </Stack>
    );
  }
  return (
    <Stack space="space.200">
      <SeriesLine view={view} />
      {view.failure === null ? null : (
        <SectionMessage appearance="warning">
          <Text>{`The last rollover stopped at an error (${view.failure}). It retries on the next daily run.`}</Text>
        </SectionMessage>
      )}
      <Tabs id="rolling-panel" onChange={(index) => { setTab(index); }} selected={tab}>
        <TabList>
          <Tab>Weeding Cart</Tab>
          <Tab>History</Tab>
          <Tab>Settings</Tab>
        </TabList>
        <TabPanel>
          <Box xcss={{ paddingBlock: 'space.200', width: '100%' }}>
            <Stack space="space.200">
              {view.closed ? <Text>Review window closed. See History for the Weeding Report.</Text> : null}
              {view.nextCartOn === null ? null : <Text>{`Weeding Cart is ready on ${view.nextCartOn}.`}</Text>}
              {view.cart === null ? null : <WeedingCart view={view} cart={view.cart} reload={reload} />}
              <Inline>
                <Button onClick={() => void rovo.open({ type: 'forge', agentName: 'Weeding agent', agentKey: 'weeding-agent', prompt: 'What should I weed?' })}>
                  Ask Weeding agent
                </Button>
              </Inline>
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={{ paddingBlock: 'space.200', width: '100%' }}>{tab === 1 ? <HistoryTab /> : null}</Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={{ paddingBlock: 'space.200', width: '100%' }}>{tab === 2 ? <SettingsTab onChanged={reload} /> : null}</Box>
        </TabPanel>
      </Tabs>
      {demo ? <DemoControls rolling dev={dev} reload={reload} /> : null}
    </Stack>
  );
};

const HistoryTab = () => {
  const [state, setState] = useState<HistoryResponse | null>(null);
  const [error, setError] = useState(false);

  const reload = useCallback(async () => {
    try {
      setState(historyResponseSchema.parse(await invoke('getHistory')));
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (error) {
    return (
      <SectionMessage appearance="error">
        <Text>Couldn't load History. Try again.</Text>
      </SectionMessage>
    );
  }
  if (state === null) {
    return <Spinner />;
  }
  return state.kind === 'series' ? <SeriesHistory detail={state.detail} reload={reload} showCartLink={false} scrollHeight={null} /> : <Text>Not rolling.</Text>;
};

ForgeReconciler.render(<App />);
