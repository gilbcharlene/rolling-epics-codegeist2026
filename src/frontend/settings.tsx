import { invoke } from '@forge/bridge';
import {
  Button,
  DatePicker,
  DynamicTable,
  ErrorMessage,
  HelperMessage,
  Inline,
  Label,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  RadioGroup,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import { useCallback, useEffect, useState } from 'react';
import { limitOptions, type AheadChoice, type SettingsForm } from '../core/settings';
import { aheadOptions, type EndsChoice } from '../core/setup';
import {
  settingsViewSchema,
  stopRollingResultSchema,
  updateSettingsResultSchema,
  type SettingsView,
} from '../shared/views';
import { inputText } from './input';

const endsOptions: readonly { readonly value: EndsChoice; readonly label: string }[] = [
  { value: 'never', label: 'Never' },
  { value: 'after', label: 'After a number of periods' },
  { value: 'on', label: 'On a date' },
];

const isEnds = (value: unknown): value is EndsChoice => endsOptions.some((option) => option.value === value);
const isAhead = (value: unknown): value is AheadChoice => value === '0' || value === '1' || value === '2' || value === '3' || value === '4';

const valueOf = (event: unknown): unknown =>
  typeof event === 'object' && event !== null && 'value' in event ? event.value : undefined;

const eligibilityHead = {
  cells: [
    { key: 'type', content: 'Issue type', width: 28 },
    { key: 'older', content: 'Older than', width: 36 },
    { key: 'untouched', content: 'Untouched for', width: 36 },
  ],
};

type RollingSettings = Extract<SettingsView, { kind: 'rolling' }>;

const SettingsEditor = ({ initial, onChanged }: { readonly initial: RollingSettings; readonly onChanged: () => Promise<void> }) => {
  const [form, setForm] = useState<SettingsForm>(initial.form);
  const [saving, setSaving] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [outcome, setOutcome] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setForm(initial.form);
  }, [initial]);

  const update = (change: Partial<SettingsForm>) => {
    setForm((current) => ({ ...current, ...change }));
  };

  const updateEligibility = (issueType: string, field: 'maxAge' | 'maxUntouched', value: string) => {
    setForm((current) => ({
      ...current,
      eligibility: current.eligibility.map((row) => (row.issueType === issueType ? { ...row, [field]: value } : row)),
    }));
  };

  const save = async () => {
    setSaving(true);
    setProblems([]);
    setOutcome(null);
    try {
      const result = updateSettingsResultSchema.parse(await invoke('updateSettings', form));
      if (result.kind === 'saved') {
        setOutcome({
          kind: 'success',
          text: result.aheadIncreased ? 'Settings saved. Creating upcoming epics in the next minute.' : 'Settings saved.',
        });
        await onChanged();
      } else if (result.kind === 'invalid') {
        setProblems(result.problems);
      } else {
        setOutcome({ kind: 'error', text: result.message });
      }
    } catch {
      setOutcome({ kind: 'error', text: "Couldn't save settings. Try again." });
    } finally {
      setSaving(false);
    }
  };

  const stop = async () => {
    setStopping(true);
    setOutcome(null);
    try {
      const result = stopRollingResultSchema.parse(await invoke('stopRolling'));
      if (result.kind === 'stopped') {
        setOutcome({ kind: 'success', text: 'Stopped rolling. No further epics will be created.' });
        await onChanged();
      } else {
        setOutcome({ kind: 'error', text: result.message });
      }
    } catch {
      setOutcome({ kind: 'error', text: "Couldn't stop rolling. Try again." });
    } finally {
      setStopping(false);
      setConfirmStop(false);
    }
  };

  const statusOptions = initial.closeStatuses.map((status) => ({ label: status, value: status }));

  const eligibilityRows = form.eligibility.map((row) => ({
    key: row.issueType,
    cells: [
      { key: 'type', content: <Text>{row.issueType}</Text> },
      {
        key: 'older',
        content: (
          <Select
            spacing="compact"
            isDisabled={initial.stopped}
            options={limitOptions}
            value={limitOptions.find((option) => option.value === row.maxAge)}
            onChange={(option: unknown) => {
              const value = valueOf(option);
              if (typeof value === 'string') {
                updateEligibility(row.issueType, 'maxAge', value);
              }
            }}
          />
        ),
      },
      {
        key: 'untouched',
        content: (
          <Select
            spacing="compact"
            isDisabled={initial.stopped}
            options={limitOptions}
            value={limitOptions.find((option) => option.value === row.maxUntouched)}
            onChange={(option: unknown) => {
              const value = valueOf(option);
              if (typeof value === 'string') {
                updateEligibility(row.issueType, 'maxUntouched', value);
              }
            }}
          />
        ),
      },
    ],
  }));

  return (
    <Stack space="space.200">
      {initial.stopped ? (
        <SectionMessage appearance="information" title="Rolling stopped">
          <Text>This series no longer creates new epics. History is kept.</Text>
        </SectionMessage>
      ) : null}
      {outcome === null ? null : (
        <SectionMessage appearance={outcome.kind}>
          <Text>{outcome.text}</Text>
        </SectionMessage>
      )}
      {problems.map((problem) => (
        <ErrorMessage key={problem}>{problem}</ErrorMessage>
      ))}

      <Inline space="space.300" shouldWrap>
        <Stack space="space.050">
          <Label labelFor="settings-review-days">Review window (days)</Label>
          <Textfield
            id="settings-review-days"
            type="number"
            min={1}
            width={100}
            isDisabled={initial.stopped}
            value={form.reviewDays}
            onChange={(event) => { update({ reviewDays: inputText(event) }); }}
          />
        </Stack>
        {statusOptions.length > 0 ? (
          <Stack space="space.050">
            <Label labelFor="settings-close-status">Close old epic as</Label>
            <Select
              inputId="settings-close-status"
              isDisabled={initial.stopped}
              options={statusOptions}
              value={statusOptions.find((option) => option.value === form.closeStatus) ?? null}
              onChange={(option: unknown) => {
                const value = valueOf(option);
                update({ closeStatus: typeof value === 'string' ? value : null });
              }}
            />
          </Stack>
        ) : null}
      </Inline>

      <Stack space="space.050">
        <Label labelFor="settings-ahead">Create epics ahead</Label>
        <Select
          inputId="settings-ahead"
          isDisabled={initial.stopped}
          options={aheadOptions}
          value={aheadOptions.find((option) => option.value === form.ahead)}
          onChange={(option: unknown) => {
            const value = valueOf(option);
            if (isAhead(value)) {
              update({ ahead: value });
            }
          }}
        />
        <HelperMessage>For planning ahead. Weeding still happens every period.</HelperMessage>
      </Stack>

      <Stack space="space.050">
        <Label labelFor="settings-pattern">New epic name</Label>
        <Textfield
          id="settings-pattern"
          isDisabled={initial.stopped}
          value={form.pattern}
          onChange={(event) => { update({ pattern: inputText(event) }); }}
        />
      </Stack>

      <Stack space="space.050">
        <Label labelFor="settings-ends">Ends</Label>
        <RadioGroup
          name="settings-ends"
          isDisabled={initial.stopped}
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
            <Textfield
              id="settings-after"
              type="number"
              min={1}
              width={80}
              isDisabled={initial.stopped}
              value={form.afterPeriods}
              onChange={(event) => { update({ afterPeriods: inputText(event) }); }}
            />
            <Text>periods</Text>
          </Inline>
        ) : null}
        {form.ends === 'on' ? (
          <DatePicker
            id="settings-end-date"
            isDisabled={initial.stopped}
            value={form.endDate}
            minDate={initial.today}
            onChange={(value) => { update({ endDate: value }); }}
          />
        ) : null}
      </Stack>

      <Stack space="space.050">
        <Text weight="semibold">Weeding eligibility by issue type</Text>
        <DynamicTable head={eligibilityHead} rows={eligibilityRows} />
      </Stack>

      {initial.stopped ? null : (
        <Inline spread="space-between" alignBlock="center">
          <Button appearance="danger" isDisabled={saving || stopping} onClick={() => { setConfirmStop(true); }}>
            Stop rolling
          </Button>
          <Button appearance="primary" isDisabled={saving || stopping} onClick={() => { void save(); }}>
            {saving ? 'Saving…' : 'Save settings'}
          </Button>
        </Inline>
      )}

      <ModalTransition>
        {confirmStop ? (
          <Modal onClose={() => { setConfirmStop(false); }}>
            <ModalHeader>
              <ModalTitle>Stop rolling?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Text>The current epic stays as it is, and no further epics are created. History is kept.</Text>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => { setConfirmStop(false); }}>
                Cancel
              </Button>
              <Button appearance="danger" isDisabled={stopping} onClick={() => { void stop(); }}>
                {stopping ? 'Stopping…' : 'Stop rolling'}
              </Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};

export const SettingsTab = ({ onChanged }: { readonly onChanged: () => Promise<void> }) => {
  const [state, setState] = useState<SettingsView | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(settingsViewSchema.parse(await invoke('getSettings')));
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleChanged = async () => {
    await Promise.all([load(), onChanged()]);
  };

  if (error) {
    return (
      <SectionMessage appearance="error">
        <Text>Couldn't load Settings. Try again.</Text>
      </SectionMessage>
    );
  }
  if (state === null) {
    return <Spinner />;
  }
  return state.kind === 'rolling' ? <SettingsEditor initial={state} onChanged={handleChanged} /> : <Text>Not rolling.</Text>;
};
