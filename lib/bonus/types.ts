/** Shared types of the bonus checker. The plan's terms: request → account → steps → findings → verdict. */

export type BonusKind = 'freespins' | 'money' | 'coins' | 'freebet';

/** What a CRM colleague sends: how the bonus is meant to work. */
export interface BonusRequest {
  site: string;
  /** Exact name as the player sees it; may be empty when nodeId is given. */
  name: string;
  /** ID of the promotion node in the CRM. */
  nodeId?: string;
  kind: BonusKind;
  source: { type: 'manual'; /** Missing = given to every account of the pool. */ account?: string } | { type: 'promocode'; code: string } | { type: 'promotion' } | { type: 'deposit'; account: string };
  game?: string;
  spins?: number;
  spinValue?: number;
  /** Bonus money; for a deposit bonus worked out from the next three. */
  amount?: number;
  /** Real money a person credits in the CRM for this check. The bot never credits anything itself. */
  deposit?: number;
  percent?: number;
  maxBonus?: number;
  /** The author says the deposit is already there; the bot still looks. */
  funded?: boolean;
  winningsTo?: 'bonus' | 'real';
  /** 0 = no wagering. */
  wager: number;
  maxWin?: number;
  maxBet?: number;
  activateHours?: number;
  wagerHours?: number;
  keepOnBug?: boolean;
}

export interface Wallet {
  real: number;
  bonus: number;
  pending: number;
}

/** One bonus on the account, read from the site's own responses. Missing field = the site does not send it. */
export interface BonusInstance {
  id: string;
  /** ID of the CRM promotion node, if the site passes it on. */
  nodeId?: string;
  name: string;
  status: 'available' | 'active' | 'closed' | 'unknown';
  game?: string;
  spinsTotal?: number;
  spinsLeft?: number;
  spinValue?: number;
  amount?: number;
  wagerMultiplier?: number;
  wagerTarget?: number;
  wagerProgress?: number;
  maxWin?: number;
  activateBy?: string;
  wagerBy?: string;
}

/** One finished round as the game provider reported it. */
export interface Round {
  bet?: number;
  win: number;
  spinsLeft?: number;
}

/**
 * How far the bot may go on a real site:
 *   read  — only looks: finds the bonus and compares its terms (default);
 *   spins — also claims, activates, plays free spins and cancels the bonus;
 *   bets  — also places a few minimum bets with bonus money, and with the deposit credited for the check.
 */
export type Mode = 'read' | 'spins' | 'bets';

export type Verdict = 'passed' | 'bonus-bug' | 'text-bug' | 'partial' | 'not-verified' | 'stopped';

export interface Finding {
  level: 'ok' | 'bug' | 'text' | 'warn' | 'partial';
  text: string;
  /** The words on the bonus card this is about, to frame them on the screenshot. */
  seen?: string;
}

/** What to frame in red on a screenshot. Nothing inside a game: it is drawn as one picture. */
export type Spot = { at: 'card'; bonus: BonusInstance; /** Missing = the whole card. */ text?: string } | { at: 'balance' };

export interface Shot {
  file: string;
  /** Set when the picture shows a bug: what is wrong on it. */
  note?: string;
}

export interface CheckReport {
  verdict: Verdict;
  /** Why the check ended early. */
  reason?: string;
  /** The deposit is not on the account yet: ask a person again instead of reporting. */
  unfunded?: boolean;
  findings: Finding[];
  instanceId?: string;
  before?: Wallet;
  after?: Wallet;
  shots: Shot[];
  /** Account state after the clean-up. */
  cleanup: 'clean' | 'failed' | 'kept' | 'not-needed';
  seconds: number;
}

/** Ends the check with a verdict of its own; not a bug of the bonus. */
export class Stop extends Error {
  constructor(readonly verdict: Extract<Verdict, 'partial' | 'not-verified' | 'stopped'>, message: string) {
    super(message);
  }
}

/** What the engine needs from a site. The browser version is in web-driver.ts. */
export interface BonusDriver {
  wallet(): Promise<Wallet>;
  bonuses(): Promise<BonusInstance[]>;
  /** Enters the promo code or joins the promotion. Returns the site's refusal text, if any. */
  claim(req: BonusRequest): Promise<string | undefined>;
  /** Text of the bonus card; undefined when the profile does not say where it is. */
  cardText(b: BonusInstance): Promise<string | undefined>;
  activate(b: BonusInstance): Promise<void>;
  /** Opens a game; returns the free spins the game itself reports before the first spin. */
  openGame(slug: string): Promise<{ spinsLeft?: number }>;
  playRound(): Promise<Round>;
  closeGame(): Promise<void>;
  cancel(b: BonusInstance): Promise<void>;
  /** With a spot: a picture of that place in a red frame; without a frame if the place cannot be found. */
  screenshot(name: string, spot?: Spot): Promise<string | undefined>;
  /** Bet of the reference game that a request may use, smallest first. */
  referenceGames(): { slug: string; bet: number; contribution: number }[];
}
