import { ALL_LANGS } from '../../config/sites';
import { test } from '../../lib/fixtures';
import { checkDictionaries, checkVisibleText, I18N_PAGES } from '../../lib/i18n-checks';

for (const lang of ALL_LANGS) {
  test(`visible text is in ${lang} (logged out)`, async ({ page, site }) => {
    test.skip(!site.languages.includes(lang), `${site.id} has no ${lang}`);
    await checkVisibleText(page, site, lang, I18N_PAGES);
  });
}

test('translation dictionaries are complete (logged out)', async ({ page, recorder, site }) => {
  await checkDictionaries(page, recorder, site, I18N_PAGES);
});
