import type { IssueKey } from '../core/types';
import type { JiraPort } from './ports';

export type PanelOutcome = 'added' | 'already-set' | 'failed';

export const showPanelOn = async (jira: Pick<JiraPort, 'showPanel'>, issue: IssueKey): Promise<PanelOutcome> => {
  try {
    return await jira.showPanel(issue);
  } catch {
    return 'failed';
  }
};
