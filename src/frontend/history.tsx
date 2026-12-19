import { invoke } from '@forge/bridge';
import {
  Badge,
  Box,
  Button,
  ButtonGroup,
  Heading,
  Inline,
  Link,
  LinkButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Stack,
  Tag,
  Text,
} from '@forge/react';
import { useState } from 'react';
import { restoreResultSchema, type HistoryPeriodView, type ReportView, type RestoreResultView, type SeriesDetailView } from '../shared/views';

const shownByDefault = 4;

const stateLabels = { closed: 'Closed', review: 'In review', current: 'Current' } as const;

const stateAppearance = { closed: 'default', review: 'moved', current: 'inprogress' } as const;

const defaultPeriod = (periods: readonly HistoryPeriodView[]): number | null =>
  (periods.find((period) => period.state === 'review') ?? periods.findLast((period) => period.state === 'closed') ?? periods.at(-1))?.period ?? null;

const Stat = ({ value, label }: { readonly value: number; readonly label: string }) => (
  <Box xcss={{ backgroundColor: 'color.background.neutral', padding: 'space.150', borderRadius: 'border.radius' }}>
    <Stack space="space.050">
      <Heading size="medium">{String(value)}</Heading>
      <Text size="small" color="color.text.subtle">
        {label}
      </Text>
    </Stack>
  </Box>
);

type Pending = { readonly key: string; readonly summary: string };

type ReportProps = {
  readonly report: ReportView;
  readonly siteUrl: string;
  readonly target: string | null;
  readonly onRestore: (key: string) => Promise<RestoreResultView>;
};

const Report = ({ report, siteUrl, target, onRestore }: ReportProps) => {
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<RestoreResultView | null>(null);

  const restore = async () => {
    if (pending === null) {
      return;
    }
    setBusy(true);
    try {
      const result = await onRestore(pending.key);
      setOutcome(result.kind === 'restored' ? { kind: 'restored', target: `${pending.key} is back in ${result.target}.` } : result);
    } catch {
      setOutcome({ kind: 'failed', message: "Couldn't restore this ticket. Try again." });
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="baseline">
        <Heading size="small">{`${report.label} Weeding Report`}</Heading>
        <Text size="small" color="color.text.subtle">{`Closed ${report.closedOn}`}</Text>
      </Inline>
      {outcome === null ? null : (
        <SectionMessage appearance={outcome.kind === 'restored' ? 'success' : 'error'}>
          <Text>{outcome.kind === 'restored' ? outcome.target : outcome.message}</Text>
        </SectionMessage>
      )}
      <Inline space="space.150">
        <Stat value={report.finished} label="Finished" />
        <Stat value={report.rolledOver} label="Rolled over" />
        <Stat value={report.weeded.length} label="Weeded" />
      </Inline>
      {report.byReason.length === 0 ? null : (
        <Stack space="space.100">
          <Text weight="semibold">Weeded by reason</Text>
          {report.byReason.map((reason) => (
            <Inline key={reason.name} space="space.100" alignBlock="center">
              <Text>{reason.name}</Text>
              <Badge>{reason.count}</Badge>
            </Inline>
          ))}
        </Stack>
      )}
      {report.weeded.length === 0 ? null : (
        <Stack space="space.100">
          <Text weight="semibold">Weeded tickets</Text>
          {report.weeded.map((ticket) => (
            <Inline key={ticket.key} spread="space-between" alignBlock="center">
              <Stack space="space.025">
                <Inline space="space.100" alignBlock="center">
                  <Link href={`${siteUrl}/browse/${ticket.key}`} openNewTab>
                    {ticket.key}
                  </Link>
                  <Tag text={ticket.reason} />
                </Inline>
                <Text size="small">{ticket.summary}</Text>
              </Stack>
              {ticket.restored ? (
                <Lozenge appearance="success">Restored</Lozenge>
              ) : target === null ? null : (
                <Button appearance="subtle" spacing="compact" onClick={() => { setPending({ key: ticket.key, summary: ticket.summary }); }}>
                  Restore
                </Button>
              )}
            </Inline>
          ))}
        </Stack>
      )}
      {report.approvers.length === 0 ? <Text size="small" color="color.text.subtle">No decisions recorded.</Text> : null}
      <ModalTransition>
        {pending === null || target === null ? null : (
          <Modal onClose={() => { setPending(null); }}>
            <ModalHeader>
              <ModalTitle>{`Restore ${pending.key}?`}</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Text>{`${pending.key} ${pending.summary} reopens, loses its weeded label and moves to ${target}, with a comment.`}</Text>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => { setPending(null); }}>
                Cancel
              </Button>
              <Button appearance="primary" isDisabled={busy} onClick={() => void restore()}>
                {busy ? 'Restoring…' : 'Restore'}
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};

type HistoryProps = {
  readonly detail: SeriesDetailView;
  readonly reload: () => Promise<void>;
  readonly showCartLink: boolean;
  readonly scrollHeight: string | null;
};

export const SeriesHistory = ({ detail, reload, showCartLink, scrollHeight }: HistoryProps) => {
  const [selected, setSelected] = useState<number | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const chosen = selected ?? defaultPeriod(detail.periods);
  const earlier = Math.max(0, detail.periods.length - shownByDefault);
  const hidden = showEarlier ? 0 : earlier;
  const visible = detail.periods.slice(hidden);
  const period = detail.periods.find((each) => each.period === chosen) ?? null;
  const open = detail.periods.find((each) => each.state === 'current') ?? detail.periods.find((each) => each.state !== 'closed');
  const target = open?.name ?? null;

  const restore = async (key: string): Promise<RestoreResultView> => {
    const result = restoreResultSchema.parse(await invoke('restore', { seriesId: detail.id, period: chosen, key }));
    await reload();
    return result;
  };

  if (detail.periods.length === 0) {
    return <Text>No periods yet.</Text>;
  }

  return (
    <Stack space="space.200">
      <Inline space="space.100" shouldWrap alignBlock="center">
        {earlier === 0 ? null : (
          <Button appearance="subtle" spacing="compact" onClick={() => { setShowEarlier(!showEarlier); }}>
            {showEarlier ? 'Hide earlier' : `Earlier (${String(earlier)})`}
          </Button>
        )}
        <ButtonGroup label="Periods">
          {visible.map((each) => (
            <Button key={each.period} isSelected={each.period === chosen} onClick={() => { setSelected(each.period); }}>
              {each.label}
            </Button>
          ))}
        </ButtonGroup>
      </Inline>
      {period === null ? null : (
        <Box xcss={scrollHeight === null ? {} : { maxHeight: scrollHeight, overflow: 'auto' }}>
        <Stack space="space.150">
          <Stack space="space.050">
            <Inline space="space.100" alignBlock="center">
              <Link href={`${detail.siteUrl}/browse/${period.epic}`} openNewTab>
                {period.epic}
              </Link>
              <Lozenge appearance={stateAppearance[period.state]}>{stateLabels[period.state]}</Lozenge>
            </Inline>
            <Text>{period.name}</Text>
          </Stack>
          {period.report !== null ? (
            <Report key={period.period} report={period.report} siteUrl={detail.siteUrl} target={target} onRestore={restore} />
          ) : period.state === 'closed' ? (
            <Text>No Weeding Report was saved for this period.</Text>
          ) : (
            <Inline spread="space-between" alignBlock="center">
              <Text>{period.note}</Text>
              {showCartLink && period.state === 'review' ? (
                <LinkButton href={`${detail.siteUrl}/browse/${period.epic}`} target="_blank">
                  Open Weeding Cart
                </LinkButton>
              ) : null}
            </Inline>
          )}
        </Stack>
        </Box>
      )}
    </Stack>
  );
};
