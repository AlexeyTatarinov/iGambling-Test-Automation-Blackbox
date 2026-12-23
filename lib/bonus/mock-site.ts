/**
 * A made-up casino on localhost for the demo and the tests: wallet, bonuses with
 * free spins or money, a slot that answers in form-encoded text and one that
 * answers over JSON. `defects` break it on purpose to prove the checker notices.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Site } from '../../config/sites';

export type Defect = 'wager-multiplier' | 'progress-stuck' | 'counter-stuck' | 'winnings-to-real' | 'card-text' | 'spin-value' | 'real-debited' | 'cancel-blocked' | 'deposit-bonus' | 'no-free-spins-mode';

export interface MockBonus {
  id: string;
  /** CRM promotion node. */
  nodeId?: string;
  /** The card names the multiplier only once wagering has started. */
  lateWager?: number;
  name: string;
  state: 'AVAILABLE' | 'ACTIVE' | 'CLOSED';
  type: 'freespins' | 'money';
  game?: string;
  spins?: number;
  spinsLeft?: number;
  spinValue?: number;
  amount?: number;
  /** Credited by the site for a deposit: percent of it. */
  percent?: number;
  wager: number;
  maxWin?: number;
  wagerTarget?: number;
  progress?: number;
  won?: number;
}

export interface MockState {
  real: number;
  bonus: number;
  bonuses: MockBonus[];
  defects: Set<Defect>;
  /** Win of each free spin in turn. */
  wins: number[];
  betCount: number;
  /** How far the wagering progress and the end of a bonus lag behind the bets, like on the real site. */
  lagMs: number;
}

export const mockBonus = (over: Partial<MockBonus> = {}): MockBonus => ({
  id: 'b-1',
  name: 'Giros de Bienvenida',
  state: 'AVAILABLE',
  type: 'freespins',
  game: 'sweet-demo',
  spins: 5,
  spinValue: 500,
  wager: 30,
  ...over,
});

export async function startMockSite(over: Partial<Omit<MockState, 'defects'>> & { defects?: Defect[] } = {}): Promise<{ url: string; state: MockState; /** A person credits a deposit in the back office. */ credit: (amount: number) => void; close: () => Promise<void> }> {
  const state: MockState = { real: 0, bonus: 0, bonuses: [mockBonus()], wins: [0, 1000, 0, 2500, 500], betCount: 0, lagMs: 0, ...over, defects: new Set(over.defects) };
  const bad = (d: Defect) => state.defects.has(d);
  const active = () => state.bonuses.find((b) => b.state === 'ACTIVE');

  const creditWinnings = (b: MockBonus) => {
    const won = Math.min(b.won ?? 0, b.maxWin ?? Infinity);
    if (!b.wager || bad('winnings-to-real')) state.real += won;
    else state.bonus += won;
    if (!b.wager || !won) b.state = 'CLOSED';
    else Object.assign(b, { wagerTarget: won * (bad('wager-multiplier') ? b.wager + 5 : b.wager), progress: 0 });
  };

  const api: Record<string, (q: URLSearchParams) => unknown> = {
    'GET /apg/v0/wallet/v1/account/balance': () => ({
      COP: { available: state.real, bonusCasino: state.bonus, bonusSports: 0, bonusTotal: state.bonus, pendingBet: 0, pendingWithdrawal: 0, total: state.real + state.bonus, productBalances: {} },
    }),
    'GET /api/bonuses': () => ({ data: { items: state.bonuses } }),
    'POST /api/activate': (q) => {
      const b = state.bonuses.find((x) => x.id === q.get('id'))!;
      b.state = 'ACTIVE';
      if (b.type === 'freespins') Object.assign(b, { spinsLeft: b.spins, won: 0 });
      else {
        state.bonus += b.amount!;
        Object.assign(b, { wagerTarget: b.amount! * (bad('wager-multiplier') ? b.wager + 5 : b.wager), progress: 0 });
      }
      return { ok: true };
    },
    'POST /api/cancel': (q) => {
      if (bad('cancel-blocked')) return { ok: false };
      const b = state.bonuses.find((x) => x.id === q.get('id'))!;
      b.state = 'CLOSED';
      state.bonus = 0;
      return { ok: true };
    },
    'POST /api/promo': (q) => {
      if (q.get('code') !== 'DEMO10') return { error: 'El código no existe' };
      state.bonuses.push(mockBonus({ id: 'promo-1', name: 'Bono DEMO10' }));
      return { ok: true };
    },
    // Provider A: text like "fs=4&tw=1000&c=50&l=10&na=s".
    'GET /provider-a/round': (q) => {
      const b = active();
      const fs = bad('no-free-spins-mode') ? undefined : b?.spinsLeft;
      if (q.get('action') === 'init') return `na=init${fs === undefined ? '' : `&fs=${fs}`}&c=50&l=10`;
      if (!b?.spinsLeft) return 'na=s&tw=0&c=50&l=10';
      const win = state.wins[(b.spins! - b.spinsLeft) % state.wins.length];
      b.won = (b.won ?? 0) + win;
      if (!bad('counter-stuck')) b.spinsLeft--;
      if (bad('real-debited')) state.real -= 500;
      const left = b.spinsLeft;
      if (left === 0) {
        creditWinnings(b);
        b.spinsLeft = undefined;
      }
      return `na=s&fs=${left}&tw=${win}&c=${bad('spin-value') ? 20 : 50}&l=10`;
    },
    // Provider B: JSON, plays from the wallet, real money first.
    'POST /provider-b/play': () => {
      const bet = 100;
      const win = state.betCount++ % 3 === 1 ? 150 : 0;
      const account = state.real >= bet ? 'real' : 'bonus';
      if (state[account] < bet) return { type: 'error' };
      state[account] += win - bet;
      const b = active();
      const later = (fn: () => void) => (state.lagMs ? void setTimeout(fn, state.lagMs) : fn());
      if (b?.wagerTarget && !bad('progress-stuck')) later(() => (b.progress = (b.progress ?? 0) + bet));
      // Less than any bet is left of a deposit bonus: written off at once, the bonus closes later.
      if (b?.percent && state.real + state.bonus < bet) {
        state.real = state.bonus = 0;
        later(() => (b.state = 'CLOSED'));
      }
      return { type: 'result', round: { stake: bet, payout: win } };
    },
  };

  const page = (title: string, body: string) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="margin:0;font-family:sans-serif">${body}</body>`;
  const bonusPage = page(
    'Mis bonos',
    `<header id="saldo" style="padding:12px;text-align:right"></header><input name="promo"><button id="apply">Aplicar</button><div id="promo-error" hidden></div><div id="list"></div>
     <script>
     const post = (p) => fetch(p, { method: 'POST' }).then((r) => r.json());
     const load = async () => {
       fetch('/apg/v0/wallet/v1/account/balance').then((r) => r.json()).then(({ COP: w }) => (saldo.textContent = 'Saldo: $ ' + w.available + ' · Bono: $ ' + w.bonusCasino));
       const { data } = await (await fetch('/api/bonuses')).json();
       list.replaceChildren(...data.items.filter((b) => b.state !== 'CLOSED').map((b) => {
         const d = document.createElement('article');
         d.dataset.bonus = b.id;
         const spins = b.spins ? b.spins + ' giros gratis en ' + b.game + '. ' : '';
         const wager = b.lateWager ? (b.wagerTarget ? b.lateWager : 0) : ${bad('card-text')} ? 20 : b.wager;
         d.innerHTML = '<h3></h3><p>' + spins + (wager ? 'Requisito de apuesta: x' + wager + '.' : 'Tus ganancias son tuyas.') + '</p>'
           + (b.state === 'AVAILABLE' ? '<button class="on">Activar</button>' : '<button class="off">Cancelar bono</button>');
         d.querySelector('h3').textContent = b.name;
         d.querySelector('button').onclick = async () => { await post((b.state === 'AVAILABLE' ? '/api/activate?id=' : '/api/cancel?id=') + b.id); load(); };
         return d;
       }));
     };
     apply.onclick = async () => {
       const r = await post('/api/promo?code=' + document.querySelector('[name=promo]').value);
       const box = document.getElementById('promo-error');
       if (r.error) { box.textContent = r.error; box.hidden = false; } else load();
     };
     load();
     </script>`,
  );
  const canvasGame = (script: string) => page('game', `<canvas id="c" width="600" height="400" style="width:100vw;height:100vh;background:#246"></canvas><script>${script}</script>`);
  const pages: Record<string, string> = {
    '/es/bonos': bonusPage,
    '/games/sweet-demo': canvasGame(`fetch('/provider-a/round?action=init'); c.onclick = (e) => { if (e.clientY / innerHeight > 0.7) fetch('/provider-a/round?action=spin'); };`),
    '/games/fast-demo': canvasGame(`c.onclick = (e) => { if (e.clientY / innerHeight > 0.7) fetch('/provider-b/play', { method: 'POST' }); };`),
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    const handler = api[`${req.method} ${url.pathname}`];
    if (handler) {
      const out = handler(url.searchParams);
      const text = typeof out === 'string';
      res.setHeader('content-type', text ? 'text/plain' : 'application/json');
      return void res.end(text ? out : JSON.stringify(out));
    }
    const game = /^\/es\/casino\/slots\/game\/([\w-]+)$/.exec(url.pathname)?.[1];
    const html = game ? page(game, `<iframe data-id="casino-game-iframe" src="/games/${game}" style="border:0;width:600px;height:400px"></iframe>`) : pages[url.pathname];
    res.statusCode = html ? 200 : 404;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(html ?? 'not found');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    state,
    credit: (amount) => {
      state.real += amount;
      const b = active();
      if (!b?.percent) return;
      b.amount = (amount * (bad('deposit-bonus') ? b.percent / 2 : b.percent)) / 100;
      state.bonus += b.amount;
      Object.assign(b, { wagerTarget: b.amount * (bad('wager-multiplier') ? b.wager + 5 : b.wager), progress: 0 });
    },
    close: () => new Promise((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}

/** Site settings for the made-up casino. */
export const mockSiteConfig = (baseUrl: string): Site => ({
  id: 'demo-casino-co',
  brand: 'DEMOCASINO',
  baseUrl,
  mirrors: [],
  geo: 'CO',
  currency: 'COP',
  languages: ['es'],
  defaultLanguage: 'es',
  locale: 'es-CO',
  timezoneId: 'America/Bogota',
  proxyEnv: 'PROXY_CO',
  viewport: { width: 800, height: 860 },
  routes: [],
  ignoredProblems: [],
  textAllowlist: [],
});
