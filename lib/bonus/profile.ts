/**
 * Everything about a site that the bonus checker cannot know in advance: where
 * bonuses are listed, what the fields are called, which buttons to press, how
 * each game provider reports a round. Filled in from a recorded walkthrough
 * (npm run recon). Lives in data/config/bonus-profiles.json, not in git; the copy
 * in config/ describes the made-up demo site and shows the format.
 */
import fs from 'node:fs';
import { configFile } from '../../config/paths';

/** One action on a page. Selectors are Playwright's; {id}, {name}, {code}, {lang}, {game} are filled in. */
export type Step =
  | { goto: string }
  | { click: string; optional?: boolean }
  | { fill: string; value: string }
  | { waitFor: string }
  | { pause: number };

export interface ProviderProfile {
  name: string;
  /** Address of the game's round messages, for both ordinary requests and WebSocket. "/…/i" */
  url: string;
  fields: {
    win: string;
    /** Product allowed: "coin*lines". */
    bet?: string;
    spinsLeft?: string;
  };
  /** Only messages where all of these paths have these values are finished rounds. */
  round?: Record<string, string>;
  /** Messages that tell the free spins left before the first spin. Missing = any message with spinsLeft. */
  init?: Record<string, string>;
}

export interface GameProfile {
  slug: string;
  provider: string;
  section?: string;
  /** Taps to pass the intro and set the minimum bet: fractions of the game's box. */
  prepare?: { tap: [number, number]; pauseMs?: number }[];
  /** Taps of one round: one for a slot; bet and cash-out for a crash game. */
  round: { tap: [number, number]; pauseMs?: number }[];
  loadSeconds?: number;
  /** Set for games used for wagering bets: what one round costs and how much of it counts, %. */
  reference?: { bet: number; contribution: number };
}

export interface BonusProfile {
  site: string;
  /** Paths inside the wallet response of the account currency. */
  wallet: { real: string; bonus: string; pending: string; /** Selector of the balance on the bonus page, framed on screenshots of money bugs. */ shown?: string };
  bonuses: {
    /** Page whose loading makes the site request the bonus list and the wallet. */
    page: string;
    url: string;
    /** Path to the array; empty = the response itself. */
    list: string;
    fields: { id: string; name: string; status: string } & Partial<
      Record<'nodeId' | 'game' | 'spinsTotal' | 'spinsLeft' | 'spinValue' | 'amount' | 'wagerMultiplier' | 'wagerTarget' | 'wagerProgress' | 'wagerRemaining' | 'maxWin' | 'activateBy' | 'wagerBy', string>
    >;
    /** Site's status → ours. */
    statuses: Record<string, 'available' | 'active' | 'closed'>;
  };
  card?: { steps?: Step[]; text: string };
  actions: {
    promocode?: Step[];
    promotion?: Step[];
    /** Where the refusal text appears. */
    refusal?: string;
    activate?: Step[];
    cancel?: Step[];
  };
  game: { url: string; frame: string; launch?: string };
  providers: ProviderProfile[];
  games: GameProfile[];
}

export function loadProfiles(): BonusProfile[] {
  return JSON.parse(fs.readFileSync(configFile('bonus-profiles.json'), 'utf8')) as BonusProfile[];
}

export function getProfile(site: string): BonusProfile {
  const p = loadProfiles().find((x) => x.site === site);
  if (!p) throw new Error(`Для сайта «${site}» ещё нет профиля бонусов: сначала запись ручного прохода (npm run recon)`);
  return p;
}

/** "Sweet Demo" and "sweet-demo" are the same game. */
export const gameKey = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function fill(text: string, vars: Record<string, string | undefined>): string {
  // A quote inside a bonus name would end the selector early.
  return text.replace(/\{(\w+)\}/g, (all, k) => (vars[k] === undefined ? all : vars[k]!.replace(/["\\]/g, '\\$&')));
}
