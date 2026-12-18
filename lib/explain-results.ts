/** Adds readable explanations to stored results, using the current site settings. */
import { loadSites, type Site } from '../config/sites';
import { explain, type Explanation } from './explain';

export function explainer(): (r: { title: string; error?: string; project: string }) => Explanation | undefined {
  const sites = new Map<string, Site>(loadSites().map((s) => [s.id, s]));
  return (r) => (r.error ? explain(r, sites.get(r.project.split(':')[0])) : undefined);
}

export function withExplain<T extends { title: string; error?: string; project: string }>(list: T[]): (T & { explain?: Explanation })[] {
  const ex = explainer();
  return list.map((r) => ({ ...r, explain: ex(r) }));
}
