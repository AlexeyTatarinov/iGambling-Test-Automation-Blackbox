import { expect, test } from '@playwright/test';
import { compareDictionaries, detectTextIssues, type DictSet } from '../../lib/i18n';

test('English widget text on a Spanish page is flagged (seen in production on /es/promo)', () => {
  const issues = detectTextIssues(['Welcome!', 'Quests', 'Historial de bonos', 'Programa de lealtad'], 'es');
  expect(issues.map((i) => i.text)).toEqual(['Welcome!', 'Quests']);
});

test('game and brand names are not flagged', () => {
  expect(detectTextIssues(['Gates of Olympus 1000', 'Sweet Bonanza', 'Book of the Dead', 'Casino en vivo'], 'es')).toEqual([]);
});

test('Spanish on a Portuguese page and Portuguese on a Spanish page', () => {
  expect(detectTextIssues(['Iniciar sesión'], 'pt')[0]?.problem).toBe('looks like es, page language is pt');
  expect(detectTextIssues(['Você ganhou'], 'es')[0]?.problem).toBe('looks like pt, page language is es');
});

test('leaked placeholders and keys', () => {
  const issues = detectTextIssues(['Disponible • %d', 'bonus_widget.title.main', 'Saldo: undefined'], 'es');
  expect(issues.map((i) => i.problem)).toEqual([
    'placeholder or technical value in UI',
    'looks like an untranslated key',
    'placeholder or technical value in UI',
  ]);
});

test('dictionary comparison: empty widget, missing key, placeholder mismatch', () => {
  const dicts: DictSet = new Map([
    [
      'en',
      new Map<string, Record<string, string>>([
        ['gamification-card', { title: 'Welcome!', quests: 'Quests' }],
        ['bonus-widget', { count: 'Available • %d', details: 'Bonus details', terms: 'Read the full terms here' }],
      ]),
    ],
    [
      'es',
      new Map<string, Record<string, string>>([
        ['gamification-card', {}],
        ['bonus-widget', { count: 'Disponible', terms: 'Read the full terms here' }],
      ]),
    ],
  ]);
  const issues = compareDictionaries(dicts, 'en').map((i) => `${i.severity} ${i.widget} ${i.key ?? ''}: ${i.problem}`);
  expect(issues).toEqual([
    'error gamification-card : dictionary is empty (2 keys in en)',
    'error bonus-widget count: placeholders differ: "Disponible" vs "Available • %d"',
    'error bonus-widget details: missing key',
    'warning bonus-widget terms: same text as en: "Read the full terms here"',
  ]);
});
