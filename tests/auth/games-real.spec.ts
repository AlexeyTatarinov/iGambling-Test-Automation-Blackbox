import { GAMES } from '../../config/games';
import { attachJson, expect, test } from '../../lib/fixtures';
import { exerciseGame, gameFrame, openGamePage, REAL_BUTTON } from '../../lib/games';
import { parseMoney } from '../../lib/money';
import { BALANCE_URL, type WalletResponse } from '../../lib/wallet';

/**
 * Real-money spins on the funded test account. Off unless ALLOW_REAL_SPINS=1:
 * every run places real bets on production.
 */
for (const game of GAMES.filter((g) => g.realSpin)) {
  test(`real spin: ${game.provider} – ${game.slug} moves the wallet`, async ({ page, site, recorder }) => {
    test.skip(process.env.ALLOW_REAL_SPINS !== '1', 'real spins are off (ALLOW_REAL_SPINS=1 to enable)');
    test.skip(!game.spin, 'no spin coordinates for this game');

    await page.goto(`/${site.defaultLanguage}`);
    const before = (await recorder.waitFor<WalletResponse>(BALANCE_URL))[site.currency];

    await openGamePage(page, site.defaultLanguage, game);
    await page.getByRole('button', { name: REAL_BUTTON }).first().click();
    await exerciseGame(page, await gameFrame(page), game);

    const since = Date.now();
    await page.goto(`/${site.defaultLanguage}`);
    const after = (await recorder.waitFor<WalletResponse>(BALANCE_URL, { since }))[site.currency];
    const delta = after.available - before.available;
    await attachJson('wallet-before-after.json', { before, after, delta });
    test.info().annotations.push({ type: 'balance', description: `${before.available} → ${after.available} (${delta})` });

    // A spin either costs the bet or pays a win; an unchanged balance means the round never reached the wallet
    // (or paid exactly the bet: rare, re-run to confirm).
    expect.soft(delta, 'wallet did not change after the spin').not.toBe(0);

    const header = page.locator('a[href$="/my-account"]').filter({ hasText: site.currency }).first();
    const shown = parseMoney(await header.innerText());
    expect(shown?.amount, 'header balance after the spin differs from the wallet API').toBeCloseTo(after.available, 2);
  });
}
