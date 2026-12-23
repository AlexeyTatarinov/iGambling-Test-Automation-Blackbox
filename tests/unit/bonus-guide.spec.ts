import { expect, test } from '@playwright/test';
import { Guide, GUIDE_KINDS, guideSteps } from '../../lib/bonus/guide';

test('the recording guide goes through every step and marks each one', () => {
  for (const [i, [kind]] of GUIDE_KINDS.entries()) {
    const g = new Guide();
    expect(g.take('9').mark).toBeUndefined();
    expect(g.take(String(i + 1)).mark).toBe(`kind ${kind}`);
    const marks: string[] = [];
    for (let n = 0; n < 50; n++) {
      const a = g.take('');
      marks.push(a.mark!);
      if (a.finish) break;
    }
    expect(marks).toEqual(guideSteps(kind).map((s) => (s.answer ? `${s.key} skipped` : s.key)));
  }
});

test('the recording guide waits for the login, keeps remarks and the node ID', () => {
  const g = new Guide('freespins');
  expect(g.take('', false).mark).toBeUndefined();
  expect(g.take('').mark).toBe('login');
  expect(g.take('не знаю точно').mark).toBeUndefined();
  expect(g.take('4242').mark).toBe('node id 4242');
  expect(g.take('карточка мигает').mark).toBe('note card: карточка мигает');
  expect(g.take('').mark).toBe('card');
});
