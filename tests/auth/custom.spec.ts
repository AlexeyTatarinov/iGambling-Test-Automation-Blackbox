import { test } from '../../lib/fixtures';
import { customChecks, customCheckTest } from '../../lib/custom-checks';

// Checks added in the web UI (config/checks.json), under the test account.
for (const { check, lang } of customChecks(true)) {
  test(`check: ${check.name} [${lang}]`, ({ page, site, problems }) => customCheckTest({ page, site, problems }, check, lang));
}
