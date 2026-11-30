import { z } from 'zod';
import { SIGNAL_TIMEFRAMES } from './signal-math';

const price = z.coerce.number().finite().positive();

/** Body for POST /api/admin/signals and level edits via PATCH. */
export const signalLevelsSchema = z.object({
  trading_pair: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .transform((s) => s.toUpperCase()),
  direction: z.enum(['long', 'short']),
  timeframe: z.enum(SIGNAL_TIMEFRAMES),
  entry_price: price,
  stop_loss: price,
  take_profit: price,
  notes: z.string().trim().max(2000).optional().default(''),
});

export type SignalLevelsInput = z.infer<typeof signalLevelsSchema>;

/** Body for PATCH /api/admin/signals/[id]. */
export const signalUpdateSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('edit') }).merge(signalLevelsSchema),
  z.object({
    action: z.literal('close'),
    result: z.enum(['win', 'loss', 'breakeven']),
    exit_price: price.optional(),
    result_r: z.coerce.number().finite().min(-20).max(50).optional(),
  }),
  z.object({ action: z.literal('cancel') }),
  z.object({ action: z.literal('reopen') }),
]);

export type SignalUpdateInput = z.infer<typeof signalUpdateSchema>;

/** Row shape returned by the admin signals API. */
export type AdminSignalRow = {
  id: string;
  trading_pair: string;
  direction: 'long' | 'short';
  timeframe: string | null;
  entry_price: number;
  stop_loss: number;
  take_profit: number;
  risk_reward_ratio: number;
  status: 'active' | 'closed' | 'cancelled';
  result: 'win' | 'loss' | 'breakeven' | null;
  result_r: number | null;
  exit_price: number | null;
  notes: string | null;
  created_at: string;
  closed_at: string | null;
  updated_at: string | null;
};

export const ADMIN_SIGNAL_COLUMNS =
  'id, trading_pair, direction, timeframe, entry_price, stop_loss, take_profit, risk_reward_ratio, status, result, result_r, exit_price, notes, created_at, closed_at, updated_at';
