/**
 * Pure signal math shared by the admin API and admin UI.
 * No framework imports so it can be unit-tested directly.
 */

export type SignalDirection = 'long' | 'short';
export type SignalResult = 'win' | 'loss' | 'breakeven';
export type SignalStatus = 'active' | 'closed' | 'cancelled';

export const SIGNAL_TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'] as const;
export type SignalTimeframe = (typeof SIGNAL_TIMEFRAMES)[number];

export type SignalLevels = {
  direction: SignalDirection;
  entry: number;
  stopLoss: number;
  takeProfit: number;
};

/**
 * Returns an error message when levels are on the wrong side of entry,
 * otherwise null. Long: SL < entry < TP. Short: TP < entry < SL.
 */
export function validateLevels({ direction, entry, stopLoss, takeProfit }: SignalLevels): string | null {
  if (![entry, stopLoss, takeProfit].every((n) => Number.isFinite(n) && n > 0)) {
    return 'Entry, stop loss and take profit must be positive numbers';
  }
  if (direction === 'long') {
    if (stopLoss >= entry) return 'For a long, stop loss must be below entry';
    if (takeProfit <= entry) return 'For a long, take profit must be above entry';
  } else {
    if (stopLoss <= entry) return 'For a short, stop loss must be above entry';
    if (takeProfit >= entry) return 'For a short, take profit must be below entry';
  }
  return null;
}

/** Planned risk:reward (reward ÷ risk), rounded to 2dp. Null when levels are invalid. */
export function computeRiskReward(levels: SignalLevels): number | null {
  if (validateLevels(levels)) return null;
  const risk = Math.abs(levels.entry - levels.stopLoss);
  const reward = Math.abs(levels.takeProfit - levels.entry);
  return Math.round((reward / risk) * 100) / 100;
}

/**
 * R multiple realised at a given exit price (positive = profit), rounded to 2dp.
 * Null when inputs are invalid.
 */
export function computeResultR(
  levels: Pick<SignalLevels, 'direction' | 'entry' | 'stopLoss'>,
  exitPrice: number
): number | null {
  const risk = Math.abs(levels.entry - levels.stopLoss);
  if (!Number.isFinite(exitPrice) || exitPrice <= 0 || risk === 0) return null;
  const move = levels.direction === 'long' ? exitPrice - levels.entry : levels.entry - exitPrice;
  return Math.round((move / risk) * 100) / 100;
}

/** Default R for a result when no exit price is given: TP hit, SL hit, or flat. */
export function defaultResultR(result: SignalResult, plannedRR: number): number {
  if (result === 'win') return plannedRR;
  if (result === 'loss') return -1;
  return 0;
}

/** Result implied by an R multiple (used to sanity-check admin input). */
export function resultFromR(r: number): SignalResult {
  if (r > 0) return 'win';
  if (r < 0) return 'loss';
  return 'breakeven';
}
