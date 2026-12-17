/** Cron jobs from settings.schedules; rebuilt whenever the settings change. */
import parser from 'cron-parser';
import cron, { type ScheduledTask } from 'node-cron';
import { loadSettings, type Schedule } from '../config/settings';
import { loadSites } from '../config/sites';
import { runs } from './runner';

let tasks: ScheduledTask[] = [];

export function projectsFor(kinds: string[], siteIds: string[]): string[] {
  const sites = loadSites().filter((s) => !siteIds.length || siteIds.includes(s.id));
  return kinds.flatMap((k) => (k === 'unit' ? ['unit'] : sites.map((s) => `${s.id}:${k}`)));
}

export function runSchedule(s: Schedule) {
  return runs().enqueue({
    projects: projectsFor(s.kinds, s.sites),
    label: s.name,
    trigger: 'schedule',
    scheduleId: s.id,
  });
}

export function startScheduler(): void {
  for (const t of tasks) t.stop();
  tasks = [];
  for (const s of loadSettings().schedules) {
    if (!s.enabled || !cron.validate(s.cron)) continue;
    tasks.push(cron.schedule(s.cron, () => void runSchedule(s)));
  }
}

export function nextRuns(): { id: string; next?: string; valid: boolean }[] {
  return loadSettings().schedules.map((s) => {
    try {
      return { id: s.id, valid: cron.validate(s.cron), next: s.enabled ? parser.parseExpression(s.cron).next().toISOString() : undefined };
    } catch {
      return { id: s.id, valid: false };
    }
  });
}
