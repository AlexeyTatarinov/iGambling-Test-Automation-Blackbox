import { expect, test } from '@playwright/test';
import { selectGames, type GameCheck } from '../../config/games';
import { answered } from '../../lib/games';

const game = (slug: string, enabled = true): GameCheck => ({ slug, enabled, provider: slug, section: 'slots', demo: true });

test('games can be split into several runs', () => {
  const all = [game('a'), game('b'), game('c', false)];
  const slugs = (only?: string, skip?: string) => selectGames(all, only, skip).map((g) => g.slug);
  expect(slugs()).toEqual(['a', 'b']);
  expect(slugs('', 'b')).toEqual(['a']);
  expect(slugs(' b , c')).toEqual(['b']);
});

test('a page that stopped answering does not hold the test', async () => {
  await expect(answered(new Promise(() => {}), 50)).rejects.toThrow('the game froze the page');
  expect(await answered(Promise.resolve(7), 50)).toBe(7);
});
