import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '../../auth'
import { signalUpdateSchema, ADMIN_SIGNAL_COLUMNS } from '@/lib/signals/schemas'
import {
  computeResultR,
  computeRiskReward,
  defaultResultR,
  resultFromR,
  validateLevels,
  type SignalDirection,
} from '@/lib/signals/signal-math'

export const dynamic = 'force-dynamic'

type Params = { params: { id: string } }

/**
 * Update a signal.
 *   edit   — change levels/notes (active signals only; RR is recomputed)
 *   close  — record the outcome (win/loss/breakeven + R)
 *   cancel — withdraw an active signal (excluded from stats)
 *   reopen — undo a close/cancel (clears the outcome)
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin()
  if (auth.error) return auth.error
  const { supabase, user } = auth.ctx!

  const body = await req.json().catch(() => null)
  const parsed = signalUpdateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid update', issues: parsed.error.flatten().fieldErrors },
      { status: 400 }
    )
  }
  const input = parsed.data

  const { data: current, error: loadError } = await supabase
    .from('signals')
    .select('id, direction, entry_price, stop_loss, take_profit, risk_reward_ratio, status')
    .eq('id', params.id)
    .maybeSingle()

  if (loadError) {
    return NextResponse.json({ error: loadError.message }, { status: 500 })
  }
  if (!current) {
    return NextResponse.json({ error: 'Signal not found' }, { status: 404 })
  }

  let patch: Record<string, unknown>

  switch (input.action) {
    case 'edit': {
      if (current.status !== 'active') {
        return NextResponse.json({ error: 'Only active signals can be edited' }, { status: 409 })
      }
      const levels = {
        direction: input.direction,
        entry: input.entry_price,
        stopLoss: input.stop_loss,
        takeProfit: input.take_profit,
      }
      const levelError = validateLevels(levels)
      if (levelError) return NextResponse.json({ error: levelError }, { status: 400 })
      patch = {
        trading_pair: input.trading_pair,
        direction: input.direction,
        timeframe: input.timeframe,
        entry_price: input.entry_price,
        stop_loss: input.stop_loss,
        take_profit: input.take_profit,
        risk_reward_ratio: computeRiskReward(levels),
        notes: input.notes || null,
      }
      break
    }
    case 'close': {
      if (current.status !== 'active') {
        return NextResponse.json({ error: 'Only active signals can be closed' }, { status: 409 })
      }
      const levels = {
        direction: current.direction as SignalDirection,
        entry: Number(current.entry_price),
        stopLoss: Number(current.stop_loss),
      }
      const plannedRR = Number(current.risk_reward_ratio) || 0

      // Precedence: explicit R > R from exit price > default for the result.
      let resultR = input.result_r
      if (resultR === undefined && input.exit_price !== undefined) {
        resultR = computeResultR(levels, input.exit_price) ?? undefined
      }
      if (resultR === undefined) resultR = defaultResultR(input.result, plannedRR)
      resultR = Math.round(resultR * 100) / 100

      if (resultFromR(resultR) !== input.result && !(input.result === 'breakeven' && Math.abs(resultR) <= 0.1)) {
        return NextResponse.json(
          { error: `Result "${input.result}" doesn't match ${resultR >= 0 ? '+' : ''}${resultR}R` },
          { status: 400 }
        )
      }

      patch = {
        status: 'closed',
        result: input.result,
        result_r: resultR,
        exit_price: input.exit_price ?? null,
        closed_at: new Date().toISOString(),
      }
      break
    }
    case 'cancel': {
      if (current.status !== 'active') {
        return NextResponse.json({ error: 'Only active signals can be cancelled' }, { status: 409 })
      }
      patch = { status: 'cancelled', closed_at: new Date().toISOString() }
      break
    }
    case 'reopen': {
      if (current.status === 'active') {
        return NextResponse.json({ error: 'Signal is already active' }, { status: 409 })
      }
      patch = { status: 'active', result: null, result_r: null, exit_price: null, closed_at: null }
      break
    }
  }

  const { data, error } = await supabase
    .from('signals')
    .update(patch)
    .eq('id', params.id)
    .select(ADMIN_SIGNAL_COLUMNS)
    .single()

  if (error) {
    console.error('[admin/signals] update failed', { id: params.id, action: input.action, error })
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  console.info('[admin/signals] updated', { id: params.id, action: input.action, by: user.id })
  return NextResponse.json({ signal: data })
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const auth = await requireAdmin()
  if (auth.error) return auth.error
  const { supabase, user } = auth.ctx!

  const { error, count } = await supabase
    .from('signals')
    .delete({ count: 'exact' })
    .eq('id', params.id)

  if (error) {
    console.error('[admin/signals] delete failed', { id: params.id, error })
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!count) {
    return NextResponse.json({ error: 'Signal not found' }, { status: 404 })
  }

  console.info('[admin/signals] deleted', { id: params.id, by: user.id })
  return NextResponse.json({ success: true })
}
