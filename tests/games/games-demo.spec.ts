import { GAMES } from '../../config/games';
import { test } from '../../lib/fixtures';
import { DEMO_BUTTON, exerciseGame, launchGame, openGamePage } from '../../lib/games';

// Games are heavy: a trace of one weighs tens of megabytes. Screenshots and the retry video are enough.
test.use({ trace: 'off' });

for (const game of GAMES.filter((g) => g.demo)) {
  test(`demo: ${game.provider} – ${game.slug}`, async ({ page, site }) => {
    test.setTimeout(420_000);
    test.skip(site.disabledGames?.includes(game.slug) ?? false, `${game.slug} is disabled on ${site.id}`);
    await openGamePage(page, site.defaultLanguage, game);
    const frame = await launchGame(page, DEMO_BUTTON);
    await exerciseGame(page, frame, game);
  });
}
