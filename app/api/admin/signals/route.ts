import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '../auth'
import { signalLevelsSchema, ADMIN_SIGNAL_COLUMNS } from '@/lib/signals/schemas'
import { computeRiskReward, validateLevels } from '@/lib/signals/signal-math'

export const dynamic = 'force-dynamic'

const STATUSES = ['active', 'closed', 'cancelled'] as const

/** List signals for the admin console (newest first). ?status=active|closed|cancelled */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin()
  if (auth.error) return auth.error
  const { supabase } = auth.ctx!

  const status = req.nextUrl.searchParams.get('status')
  let query = supabase
    .from('signals')
    .select(ADMIN_SIGNAL_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(200)

  if (status && (STATUSES as readonly string[]).includes(status)) {
    query = query.eq('status', status)
  }

  const { data, error } = await query
  if (error) {
    console.error('[admin/signals] list failed', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ signals: data ?? [] })
}

/** Publish a new signal. Risk:reward is computed server-side from the levels. */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin()
  if (auth.error) return auth.error
  const { supabase, user } = auth.ctx!

  const body = await req.json().catch(() => null)
  const parsed = signalLevelsSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid signal', issues: parsed.error.flatten().fieldErrors },
      { status: 400 }
    )
  }
  const input = parsed.data
  const levels = {
    direction: input.direction,
    entry: input.entry_price,
    stopLoss: input.stop_loss,
    takeProfit: input.take_profit,
  }
  const levelError = validateLevels(levels)
  if (levelError) {
    return NextResponse.json({ error: levelError }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('signals')
    .insert({
      trading_pair: input.trading_pair,
      direction: input.direction,
      timeframe: input.timeframe,
      entry_price: input.entry_price,
      stop_loss: input.stop_loss,
      take_profit: input.take_profit,
      risk_reward_ratio: computeRiskReward(levels),
      notes: input.notes || null,
      status: 'active',
      created_by: user.id,
    })
    .select(ADMIN_SIGNAL_COLUMNS)
    .single()

  if (error) {
    console.error('[admin/signals] create failed', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  console.info('[admin/signals] created', { id: data.id, by: user.id, pair: input.trading_pair })
  return NextResponse.json({ signal: data }, { status: 201 })
}
