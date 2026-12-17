import fs from 'node:fs';
import { configFile } from './paths';
import type { DepositBonusRule } from '../lib/bonus-math';

/**
 * Bonus terms written down from the sites' T&C, stored in config/bonus-rules.json
 * (edited from the web UI). These are the reference the checks compare against.
 * EXAMPLE_ rules are placeholders that show the format, not real terms.
 */
export const BONUS_RULES_FILE = configFile('bonus-rules.json');

export const BONUS_RULES: DepositBonusRule[] = JSON.parse(fs.readFileSync(BONUS_RULES_FILE, 'utf8'));
