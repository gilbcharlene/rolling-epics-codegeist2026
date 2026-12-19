import { invoke, view } from '@forge/bridge';
import ForgeReconciler, {
  Box,
  Button,
  DatePicker,
  DynamicTable,
  ErrorMessage,
  HelperMessage,
  Inline,
  Label,
  RadioGroup,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import { useEffect, useState } from 'react';
import { eligibilityRows } from '../core/eligibility';
import { dayOfIso } from '../core/period';
import {
  aheadOptions,
  defaultSetupForm,
  problemText,
  readSetup,
  repeatsOptions,
  unitOptions,
  type EndsChoice,
  type Repeats,
  type SetupForm,
} from '../core/setup';
import type { CustomUnit, Day } from '../core/types';
import { makeRollingResultSchema, setupInfoSchema, type MakeRollingResult, type SetupInfo } from '../shared/views';
import { inputText } from './input';

type Ready = Extract<SetupInfo, { kind: 'ready' }>;

const endsOptions: readonly { readonly value: EndsChoice; readonly label: string }[] = [
  { value: 'never', label: 'Never' },
  { value: 'after', label: 'After a number of periods' },
  { value: 'on', label: 'On a date' },
];

const isRepeats = (value: unknown): value is Repeats => repeatsOptions.some((option) => option.value === value);
const isUnit = (value: unknown): value is CustomUnit => unitOptions.some((option) => option.value === value);
const isEnds = (value: unknown): value is EndsChoice => endsOptions.some((option) => option.value === value);

const valueOf = (event: unknown): unknown =>
  typeof event === 'object' && event !== null && 'value' in event ? event.value : undefined;

const closeModal = () => {
  void view.close().catch(() => undefined);
};

const eligibilityHead = {
  cells: [
    { key: 'type', content: 'Issue type' },
    { key: 'older', content: 'Older than' },
    { key: 'untouched', content: 'Untouched for' },
    { key: 'checks', content: 'Checks' },
  ],
};

const eligibilityTable = eligibilityRows.map((row) => ({
  key: row.issueType,
  cells: [
    { key: 'type', content: row.issueType },
    { key: 'older', content: row.olderThan },
    { key: 'untouched', content: row.untouchedFor },
    { key: 'checks', content: row.checks },
  ],
}));

const SetupFormView = ({ info, today }: { readonly info: Ready; readonly today: Day }) => {
  const [form, setForm] = useState<SetupForm>(() => defaultSetupForm(today));
  const [closeStatus, setCloseStatus] = useState<string | null>(info.closeStatuses[0] ?? null);
  const [advanced, setAdvanced] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [tried, setTried] = useState(false);
  const [result, setResult] = useState<MakeRollingResult | null>(null);

  const update = (change: Partial<SetupForm>) => {
    setForm((current) => ({ ...current, ...change }));
  };

  const setup = readSetup(form, info.baseName, today);

  const submit = async () => {
    setTried(true);
    if (setup.kind === 'invalid') {
      return;
    }
    setSubmitting(true);
    try {
      const response = makeRollingResultSchema.parse(await invoke('submitSetup', { form, closeStatus }));
      setResult(response);
      if (response.kind === 'rolling') {
        void view.refresh().catch(() => undefined);
      }
    } catch {
      setResult({ kind: 'failed', message: "Couldn't make this epic rolling. Try again." });
    } finally {
      setSubmitting(false);
    }
  };

  if (result?.kind === 'rolling') {
    return (
      <Stack space="space.200">
        <SectionMessage appearance="success" title="This epic is now rolling.">
          <Text>{`It's now ${result.name}.${result.firstCart === null ? '' : ` Its first Weeding Cart is ready on ${result.firstCart}.`}`}</Text>
          {result.ahead.length > 0 ? <Text>{`Creating ${result.ahead.join(', ')} in the next minute.`}</Text> : null}
        </SectionMessage>
        <Inline alignInline="end">
          <Button appearance="primary" onClick={closeModal}>
            Close
          </Button>
        </Inline>
      </Stack>
    );
  }

  const statusOptions = info.closeStatuses.map((status) => ({ label: status, value: status }));

  return (
    <Stack space="space.200">
      <Text>Open a new epic every period. Unfinished work goes into the Weeding Cart for review.</Text>

      <Stack space="space.050">
        <Label labelFor="repeats">Repeats</Label>
        <Select
          inputId="repeats"
          options={repeatsOptions}
          value={repeatsOptions.find((option) => option.value === form.repeats)}
          onChange={(option: unknown) => {
            const value = valueOf(option);
            if (isRepeats(value)) {
              update({ repeats: value });
            }
          }}
        />
        {form.repeats === 'custom' ? (
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text>Every</Text>
            <Textfield id="every" type="number" min={1} width={80} value={form.every} onChange={(event) => { update({ every: inputText(event) }); }} />
            <Select
              inputId="unit"
              options={unitOptions}
              value={unitOptions.find((option) => option.value === form.unit)}
              onChange={(option: unknown) => {
                const value = valueOf(option);
                if (isUnit(value)) {
                  update({ unit: value });
                }
              }}
            />
            <Text>starting</Text>
            <DatePicker id="start" value={form.start} maxDate={info.today} onChange={(value) => { update({ start: value }); }} />
          </Inline>
        ) : null}
      </Stack>

      {setup.kind === 'valid' ? (
        <Box xcss={{ backgroundColor: 'color.background.neutral', padding: 'space.150', borderRadius: 'border.radius' }}>
          <Stack space="space.100">
            <Stack space="space.025">
              <Text size="small" color="color.text.subtle">This epic becomes</Text>
              <Text weight="semibold">{setup.preview.current}</Text>
            </Stack>
            {setup.preview.ahead.length > 0 ? (
              <Stack space="space.025">
                <Text size="small" color="color.text.subtle">Created now, for planning ahead</Text>
                {setup.preview.ahead.map((name) => <Text key={name} weight="semibold">{name}</Text>)}
              </Stack>
            ) : setup.preview.next === null ? (
              <Text>No next epic: the series ends with this one.</Text>
            ) : (
              <Stack space="space.025">
                <Text size="small" color="color.text.subtle">{`Next epic, opens ${setup.preview.nextOpens ?? ''}`}</Text>
                <Text weight="semibold">{setup.preview.next}</Text>
              </Stack>
            )}
          </Stack>
        </Box>
      ) : null}

      <Stack space="space.050">
        <Label labelFor="ends">Ends</Label>
        <RadioGroup
          name="ends"
          options={[...endsOptions]}
          value={form.ends}
          onChange={(event) => {
            const value = inputText(event);
            if (isEnds(value)) {
              update({ ends: value });
            }
          }}
        />
        {form.ends === 'after' ? (
          <Inline space="space.100" alignBlock="center">
            <Textfield id="after" type="number" min={1} width={80} value={form.afterPeriods} onChange={(event) => { update({ afterPeriods: inputText(event) }); }} />
            <Text>periods</Text>
          </Inline>
        ) : null}
        {form.ends === 'on' ? <DatePicker id="end-date" value={form.endDate} minDate={info.today} onChange={(value) => { update({ endDate: value }); }} /> : null}
      </Stack>

      <Inline>
        <Button appearance="subtle" onClick={() => { setAdvanced(!advanced); }}>
          {advanced ? 'Hide advanced settings' : 'Advanced settings'}
        </Button>
      </Inline>

      {advanced ? (
        <Stack space="space.200">
          <Inline space="space.300" shouldWrap>
            <Stack space="space.050">
              <Label labelFor="review-days">Review window (days)</Label>
              <Textfield id="review-days" type="number" min={1} width={100} value={form.reviewDays} onChange={(event) => { update({ reviewDays: inputText(event) }); }} />
            </Stack>
            {statusOptions.length > 0 ? (
              <Stack space="space.050">
                <Label labelFor="close-status">Close old epic as</Label>
                <Select
                  inputId="close-status"
                  options={statusOptions}
                  value={statusOptions.find((option) => option.value === closeStatus)}
                  onChange={(option: unknown) => {
                    const value = valueOf(option);
                    setCloseStatus(typeof value === 'string' ? value : null);
                  }}
                />
              </Stack>
            ) : null}
          </Inline>
          <Stack space="space.050">
            <Label labelFor="ahead">Create epics ahead</Label>
            <Select
              inputId="ahead"
              options={aheadOptions}
              value={aheadOptions.find((option) => option.value === form.ahead)}
              onChange={(option: unknown) => {
                const value = valueOf(option);
                if (typeof value === 'string') {
                  update({ ahead: value });
                }
              }}
            />
            <HelperMessage>For planning ahead. Weeding still happens every period.</HelperMessage>
          </Stack>
          <Stack space="space.050">
            <Label labelFor="pattern">New epic name</Label>
            <Textfield id="pattern" value={form.pattern} onChange={(event) => { update({ pattern: inputText(event) }); }} />
          </Stack>
          <Stack space="space.050">
            <Text weight="semibold">Weeding eligibility by issue type</Text>
            <DynamicTable head={eligibilityHead} rows={eligibilityTable} />
          </Stack>
        </Stack>
      ) : null}

      {tried && setup.kind === 'invalid'
        ? setup.problems.map((problem) => <ErrorMessage key={problem}>{problemText[problem]}</ErrorMessage>)
        : null}
      {result?.kind === 'invalid' ? result.problems.map((problem) => <ErrorMessage key={problem}>{problem}</ErrorMessage>) : null}
      {result?.kind === 'failed' ? <SectionMessage appearance="error"><Text>{result.message}</Text></SectionMessage> : null}
      {result?.kind === 'already-rolling' ? <SectionMessage appearance="information"><Text>This epic is already rolling.</Text></SectionMessage> : null}

      <Inline space="space.100" alignInline="end">
        <Button appearance="subtle" onClick={closeModal}>
          Cancel
        </Button>
        <Button appearance="primary" isDisabled={submitting} onClick={() => void submit()}>
          Make rolling
        </Button>
      </Inline>
    </Stack>
  );
};

const App = () => {
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    invoke('getSetup')
      .then((raw) => { setInfo(setupInfoSchema.parse(raw)); })
      .catch(() => { setError(true); });
  }, []);

  if (error) {
    return (
      <SectionMessage appearance="error">
        <Text>Couldn't load this epic. Try again.</Text>
      </SectionMessage>
    );
  }
  if (info === null) {
    return <Spinner />;
  }
  if (info.kind === 'rolling') {
    return (
      <Stack space="space.200">
        <Text>{`${info.name} is already rolling. Its Weeding Cart and settings are in the Rolling Epic panel.`}</Text>
        <Inline alignInline="end">
          <Button appearance="primary" onClick={closeModal}>
            Close
          </Button>
        </Inline>
      </Stack>
    );
  }
  const today = dayOfIso(info.today);
  return today === null ? <Text>Couldn't read today's date.</Text> : <SetupFormView info={info} today={today} />;
};

ForgeReconciler.render(<App />);
