import { ALL_LANGS } from '../../config/sites';
import { test } from '../../lib/fixtures';
import { checkDictionaries, checkVisibleText } from '../../lib/i18n-checks';

// Logged-in pages have widgets a visitor never sees (loyalty, quests, bonus cards).
const PAGES = ['', '/promo', '/gamification', '/promo/history'];

for (const lang of ALL_LANGS) {
  test(`visible text is in ${lang} (logged in)`, async ({ page, site }) => {
    test.skip(!site.languages.includes(lang), `${site.id} has no ${lang}`);
    await checkVisibleText(page, site, lang, PAGES);
  });
}

test('translation dictionaries are complete (logged in)', async ({ page, recorder, site }) => {
  await checkDictionaries(page, recorder, site, PAGES);
});
