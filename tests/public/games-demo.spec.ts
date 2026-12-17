import { GAMES } from '../../config/games';
import { test } from '../../lib/fixtures';
import { DEMO_BUTTON, exerciseGame, gameFrame, openGamePage } from '../../lib/games';

for (const game of GAMES.filter((g) => g.demo)) {
  test(`demo: ${game.provider} – ${game.slug}`, async ({ page, site }) => {
    test.setTimeout(240_000);
    test.skip(site.disabledGames?.includes(game.slug) ?? false, `${game.slug} is disabled on ${site.id}`);
    await openGamePage(page, site.defaultLanguage, game);
    await page.getByRole('button', { name: DEMO_BUTTON }).first().click();
    const frame = await gameFrame(page);
    await exerciseGame(page, frame, game);
  });
}
