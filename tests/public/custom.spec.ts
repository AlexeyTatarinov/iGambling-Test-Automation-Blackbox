import { test } from '../../lib/fixtures';
import { customChecks, customCheckTest } from '../../lib/custom-checks';

// Checks added in the web UI (config/checks.json), logged out.
for (const { check, lang } of customChecks(false)) {
  test(`check: ${check.name} [${lang}]`, ({ page, site, problems }) => customCheckTest({ page, site, problems }, check, lang));
}
