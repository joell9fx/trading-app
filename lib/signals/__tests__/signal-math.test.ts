import { describe, expect, it } from '@jest/globals'
import {
  computeResultR,
  computeRiskReward,
  defaultResultR,
  resultFromR,
  validateLevels,
} from '../signal-math'
import { signalLevelsSchema, signalUpdateSchema } from '../schemas'
import {
  computePerformanceAnalytics,
  userTradesToPerformanceData,
  type UserTradeRow,
} from '@/lib/dashboard/signals-adapter'

describe('validateLevels', () => {
  it('accepts a correctly ordered long and short', () => {
    expect(validateLevels({ direction: 'long', entry: 2000, stopLoss: 1990, takeProfit: 2030 })).toBeNull()
    expect(validateLevels({ direction: 'short', entry: 1.085, stopLoss: 1.09, takeProfit: 1.075 })).toBeNull()
  })

  it('rejects levels on the wrong side of entry', () => {
    expect(validateLevels({ direction: 'long', entry: 2000, stopLoss: 2010, takeProfit: 2030 })).toMatch(/stop loss must be below/)
    expect(validateLevels({ direction: 'long', entry: 2000, stopLoss: 1990, takeProfit: 1995 })).toMatch(/take profit must be above/)
    expect(validateLevels({ direction: 'short', entry: 2000, stopLoss: 1990, takeProfit: 1950 })).toMatch(/stop loss must be above/)
  })

  it('rejects non-positive or non-numeric prices', () => {
    expect(validateLevels({ direction: 'long', entry: 0, stopLoss: -1, takeProfit: 1 })).toMatch(/positive/)
    expect(validateLevels({ direction: 'long', entry: NaN, stopLoss: 1, takeProfit: 2 })).toMatch(/positive/)
  })
})

describe('computeRiskReward', () => {
  it('is reward ÷ risk to 2dp', () => {
    expect(computeRiskReward({ direction: 'long', entry: 2000, stopLoss: 1990, takeProfit: 2030 })).toBe(3)
    expect(computeRiskReward({ direction: 'short', entry: 1.085, stopLoss: 1.09, takeProfit: 1.0775 })).toBe(1.5)
  })

  it('is null for invalid levels', () => {
    expect(computeRiskReward({ direction: 'long', entry: 2000, stopLoss: 2010, takeProfit: 2030 })).toBeNull()
  })
})

describe('computeResultR', () => {
  const long = { direction: 'long' as const, entry: 2000, stopLoss: 1990 }
  const short = { direction: 'short' as const, entry: 2000, stopLoss: 2010 }

  it('measures the move in units of risk', () => {
    expect(computeResultR(long, 2030)).toBe(3)
    expect(computeResultR(long, 1990)).toBe(-1)
    expect(computeResultR(short, 1985)).toBe(1.5)
    expect(computeResultR(short, 2010)).toBe(-1)
  })

  it('returns null for bad input', () => {
    expect(computeResultR(long, 0)).toBeNull()
    expect(computeResultR({ direction: 'long', entry: 2000, stopLoss: 2000 }, 2010)).toBeNull()
  })
})

describe('defaultResultR / resultFromR', () => {
  it('maps results to R and back', () => {
    expect(defaultResultR('win', 2.5)).toBe(2.5)
    expect(defaultResultR('loss', 2.5)).toBe(-1)
    expect(defaultResultR('breakeven', 2.5)).toBe(0)
    expect(resultFromR(1.2)).toBe('win')
    expect(resultFromR(-0.5)).toBe('loss')
    expect(resultFromR(0)).toBe('breakeven')
  })
})

describe('schemas', () => {
  it('normalises the pair and coerces prices', () => {
    const parsed = signalLevelsSchema.parse({
      trading_pair: ' xauusd ',
      direction: 'long',
      timeframe: 'H1',
      entry_price: '2000',
      stop_loss: '1990',
      take_profit: '2030',
    })
    expect(parsed.trading_pair).toBe('XAUUSD')
    expect(parsed.entry_price).toBe(2000)
    expect(parsed.notes).toBe('')
  })

  it('rejects unknown actions and timeframes', () => {
    expect(signalUpdateSchema.safeParse({ action: 'delete' }).success).toBe(false)
    expect(
      signalLevelsSchema.safeParse({
        trading_pair: 'XAUUSD',
        direction: 'long',
        timeframe: 'H2',
        entry_price: 1,
        stop_loss: 0.5,
        take_profit: 2,
      }).success
    ).toBe(false)
  })
})

describe('signal outcome stats', () => {
  const row = (id: string, result: string, result_r: number, day: number): UserTradeRow => ({
    id,
    user_id: '',
    pair: 'XAUUSD',
    direction: 'long',
    entry_price: 2000,
    risk_reward: 3,
    result,
    result_r,
    created_at: `2026-11-${String(day).padStart(2, '0')}T12:00:00Z`,
  })

  it('uses recorded result_r instead of planned RR', () => {
    const rows = [row('a', 'win', 1.5, 1), row('b', 'loss', -1, 2), row('c', 'win', 2, 3), row('d', 'breakeven', 0, 4)]
    const perf = userTradesToPerformanceData(rows, null)
    expect(perf.stats.totalSignals).toBe(4)
    expect(perf.stats.winRatePct).toBe(50)
    expect(perf.stats.totalRR).toBeCloseTo(2.5)
    const analytics = computePerformanceAnalytics(rows, perf.monthly)
    expect(analytics.avgWinR).toBe(1.8) // (1.5 + 2) / 2 = 1.75 → 1dp
    expect(analytics.avgLossR).toBe(-1)
  })
})
