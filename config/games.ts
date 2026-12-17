import fs from 'node:fs';
import { configFile } from './paths';

/**
 * One game per provider, stored in config/games.json (edited from the web UI).
 * Coordinates are fractions of the game iframe box ([0.5, 0.5] = centre) and
 * depend on the site viewport: calibrate them from a screenshot in the report.
 */
export interface GameCheck {
  /** false = kept in the list but not checked. */
  enabled?: boolean;
  provider: string;
  slug: string;
  section: 'slots' | 'live-casino' | 'instant-games';
  /** Whether the game page offers a demo mode. Live games usually do not. */
  demo: boolean;
  /** Where to tap to get past the intro / "tap to start" screen. */
  tapToStart?: [number, number];
  /** Spin button. Without it the test only checks that the game loads and reacts to a tap. */
  spin?: [number, number];
  /** Seconds to let the game load before checking it. */
  loadSeconds?: number;
  /** Include in the real-money spin check (needs ALLOW_REAL_SPINS=1 and a funded test account). */
  realSpin?: boolean;
}

export const GAMES_FILE = configFile('games.json');

export const GAMES: GameCheck[] = (JSON.parse(fs.readFileSync(GAMES_FILE, 'utf8')) as GameCheck[]).filter(
  (g) => g.enabled !== false,
);
