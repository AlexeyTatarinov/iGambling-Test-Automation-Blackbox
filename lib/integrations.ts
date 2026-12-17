/**
 * Bug trackers (ClickUp, Jira): the shape of the integration only.
 * A tracker pushes a confirmed bug as a task and later reads its status back.
 * Nothing is sent yet: createIssue() refuses until the integration is written.
 */
import type { Bug } from './bugs';
import { readEnvFile } from './store';

export interface TrackerIssue {
  ref: string;
  url: string;
  status?: string;
}

export interface Tracker {
  id: 'clickup' | 'jira';
  name: string;
  /** Keys in .env this tracker needs. */
  envKeys: string[];
  createIssue(bug: Bug): Promise<TrackerIssue>;
  fetchStatus(ref: string): Promise<string>;
}

class NotImplemented extends Error {
  status = 501;
  constructor(name: string) {
    super(`${name} integration is not implemented yet`);
  }
}

const clickup: Tracker = {
  id: 'clickup',
  name: 'ClickUp',
  envKeys: ['CLICKUP_TOKEN', 'CLICKUP_LIST_ID'],
  // POST https://api.clickup.com/api/v2/list/{list_id}/task  { name, markdown_description, priority, tags }
  async createIssue() {
    throw new NotImplemented('ClickUp');
  },
  async fetchStatus() {
    throw new NotImplemented('ClickUp');
  },
};

const jira: Tracker = {
  id: 'jira',
  name: 'Jira',
  envKeys: ['JIRA_URL', 'JIRA_EMAIL', 'JIRA_TOKEN', 'JIRA_PROJECT'],
  // POST {JIRA_URL}/rest/api/3/issue  { fields: { project: { key }, summary, description (ADF), issuetype: { name: 'Bug' } } }
  async createIssue() {
    throw new NotImplemented('Jira');
  },
  async fetchStatus() {
    throw new NotImplemented('Jira');
  },
};

export const TRACKERS: Tracker[] = [clickup, jira];

export function trackerStatus() {
  const env = { ...process.env, ...readEnvFile() };
  return TRACKERS.map((t) => ({ id: t.id, name: t.name, configured: t.envKeys.every((k) => !!env[k]), implemented: false }));
}
