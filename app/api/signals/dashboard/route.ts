import { NextResponse } from 'next/server';
import { requireServiceAccess } from '@/lib/api/require-service-access';
import {
  userTradesToHistoryData,
  userTradesToPerformanceData,
  computeEquityCurve,
  computePerformanceAnalytics,
  type UserTradeRow,
} from '@/lib/dashboard/signals-adapter';

export const dynamic = 'force-dynamic';

/** Active signals younger than this are labelled "new" in the feed. */
const NEW_SIGNAL_WINDOW_MS = 24 * 60 * 60 * 1000;
/** How many recently closed signals to show in the live feed. */
const FEED_CLOSED_LIMIT = 20;

type SignalRow = {
  id: string;
  trading_pair: string | null;
  direction: string | null;
  timeframe: string | null;
  entry_price: number | null;
  stop_loss: number | null;
  take_profit: number | null;
  risk_reward_ratio: number | null;
  status: 'active' | 'closed' | 'cancelled';
  result: 'win' | 'loss' | 'breakeven' | null;
  result_r: number | null;
  notes: string | null;
  created_at: string | null;
  closed_at: string | null;
};

export async function GET() {
  const access = await requireServiceAccess('signals');
  if (access.error) return access.error;
  const { supabase } = access.ctx;

  try {
    const { data, error } = await supabase
      .from('signals')
      .select(
        'id, trading_pair, direction, timeframe, entry_price, stop_loss, take_profit, risk_reward_ratio, status, result, result_r, notes, created_at, closed_at'
      )
      .in('status', ['active', 'closed'])
      .order('created_at', { ascending: false })
      .limit(1000);

    if (error) {
      console.error('[signals/dashboard] signals error:', error);
      return NextResponse.json({ error: error.message || 'Failed to load signals' }, { status: 500 });
    }

    const rows = (data ?? []) as SignalRow[];
    const now = Date.now();

    // Stats come from how published signals actually played out, not from a
    // member's own trade journal. Closed signals without a recorded outcome
    // (legacy rows) are excluded rather than counted as breakeven.
    const outcomes: UserTradeRow[] = rows
      .filter((s) => s.status === 'closed' && s.result && s.result_r !== null)
      .map((s) => ({
        id: s.id,
        user_id: '',
        pair: s.trading_pair,
        direction: s.direction,
        entry_price: s.entry_price,
        stop_loss: s.stop_loss,
        take_profit: s.take_profit,
        risk_reward: s.risk_reward_ratio,
        result: s.result,
        result_r: s.result_r === null ? null : Number(s.result_r),
        timeframe: s.timeframe,
        created_at: s.closed_at ?? s.created_at,
      }));

    const history = userTradesToHistoryData(
      [...outcomes].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    );
    const performance = userTradesToPerformanceData(outcomes, null);
    const equityCurve = computeEquityCurve(outcomes);
    const analytics = computePerformanceAnalytics(outcomes, performance.monthly);

    const active = rows.filter((s) => s.status === 'active');
    const recentClosed = rows
      .filter((s) => s.status === 'closed')
      .sort((a, b) => String(b.closed_at ?? b.created_at).localeCompare(String(a.closed_at ?? a.created_at)))
      .slice(0, FEED_CLOSED_LIMIT);

    const signals = [...active, ...recentClosed].map((s) => {
      const createdMs = s.created_at ? new Date(s.created_at).getTime() : 0;
      const status =
        s.status === 'closed' ? 'closed' : now - createdMs < NEW_SIGNAL_WINDOW_MS ? 'new' : 'active';
      return {
        id: String(s.id),
        asset: String(s.trading_pair ?? ''),
        timeframe: s.timeframe || '—',
        bias: s.direction === 'short' ? 'short' : 'long',
        entry: String(s.entry_price ?? ''),
        stop: String(s.stop_loss ?? ''),
        takeProfit: String(s.take_profit ?? ''),
        rr: Number(s.risk_reward_ratio) || 0,
        status,
        result: s.status === 'closed' ? s.result : null,
        resultR: s.status === 'closed' && s.result_r !== null ? Number(s.result_r) : null,
        rationale: String(s.notes ?? ''),
        timestamp: String(s.created_at ?? ''),
        closedAt: s.closed_at,
      };
    });

    return NextResponse.json({
      history,
      performance,
      signals,
      equityCurve,
      analytics,
    });
  } catch (err) {
    console.error('[signals/dashboard]', err);
    return NextResponse.json({ error: 'Failed to load signals data' }, { status: 500 });
  }
}
