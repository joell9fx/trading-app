'use client'

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  SIGNAL_TIMEFRAMES,
  computeRiskReward,
  validateLevels,
  type SignalDirection,
} from '@/lib/signals/signal-math'
import type { AdminSignalRow } from '@/lib/signals/schemas'

export type SignalFormValues = {
  trading_pair: string
  direction: SignalDirection
  timeframe: (typeof SIGNAL_TIMEFRAMES)[number]
  entry_price: string
  stop_loss: string
  take_profit: string
  notes: string
}

const EMPTY: SignalFormValues = {
  trading_pair: '',
  direction: 'long',
  timeframe: 'H1',
  entry_price: '',
  stop_loss: '',
  take_profit: '',
  notes: '',
}

function fromRow(row: AdminSignalRow): SignalFormValues {
  return {
    trading_pair: row.trading_pair,
    direction: row.direction,
    timeframe: (SIGNAL_TIMEFRAMES as readonly string[]).includes(row.timeframe ?? '')
      ? (row.timeframe as SignalFormValues['timeframe'])
      : 'H1',
    entry_price: String(row.entry_price),
    stop_loss: String(row.stop_loss),
    take_profit: String(row.take_profit),
    notes: row.notes ?? '',
  }
}

const selectClass =
  'h-10 w-full rounded-md border border-gray-700 bg-black px-3 text-sm text-white focus:outline-none focus:ring-2 focus:ring-gold-500/50'

interface SignalFormProps {
  editing: AdminSignalRow | null
  submitting: boolean
  onSubmit: (values: SignalFormValues) => Promise<boolean>
  onCancelEdit: () => void
}

export function SignalForm({ editing, submitting, onSubmit, onCancelEdit }: SignalFormProps) {
  const [values, setValues] = useState<SignalFormValues>(EMPTY)
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    setValues(editing ? fromRow(editing) : EMPTY)
    setTouched(false)
  }, [editing])

  const set = <K extends keyof SignalFormValues>(key: K, value: SignalFormValues[K]) =>
    setValues((v) => ({ ...v, [key]: value }))

  const levels = useMemo(
    () => ({
      direction: values.direction,
      entry: Number(values.entry_price),
      stopLoss: Number(values.stop_loss),
      takeProfit: Number(values.take_profit),
    }),
    [values.direction, values.entry_price, values.stop_loss, values.take_profit]
  )
  const allPricesFilled = values.entry_price !== '' && values.stop_loss !== '' && values.take_profit !== ''
  const levelError = allPricesFilled ? validateLevels(levels) : null
  const rr = allPricesFilled ? computeRiskReward(levels) : null
  const pairError = values.trading_pair.trim().length < 2 ? 'Enter a pair, e.g. XAUUSD' : null
  const canSubmit = !submitting && !pairError && allPricesFilled && !levelError

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (!canSubmit) return
    const ok = await onSubmit(values)
    if (ok && !editing) {
      setValues((v) => ({ ...EMPTY, timeframe: v.timeframe }))
      setTouched(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="sig-pair" className="text-gray-300">Pair</Label>
          <Input
            id="sig-pair"
            value={values.trading_pair}
            onChange={(e) => set('trading_pair', e.target.value.toUpperCase())}
            placeholder="XAUUSD"
            maxLength={20}
            autoComplete="off"
            className="bg-black border-gray-700 text-white uppercase"
          />
          {touched && pairError && <p className="text-xs text-rose-400">{pairError}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sig-direction" className="text-gray-300">Direction</Label>
          <div id="sig-direction" className="grid grid-cols-2 gap-2" role="radiogroup">
            {(['long', 'short'] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={values.direction === d}
                onClick={() => set('direction', d)}
                className={`h-10 rounded-md border text-sm font-semibold transition-colors ${
                  values.direction === d
                    ? d === 'long'
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                      : 'border-rose-500 bg-rose-500/15 text-rose-300'
                    : 'border-gray-700 text-gray-400 hover:text-white'
                }`}
              >
                {d === 'long' ? 'Long / Buy' : 'Short / Sell'}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sig-tf" className="text-gray-300">Timeframe</Label>
          <select
            id="sig-tf"
            value={values.timeframe}
            onChange={(e) => set('timeframe', e.target.value as SignalFormValues['timeframe'])}
            className={selectClass}
          >
            {SIGNAL_TIMEFRAMES.map((tf) => (
              <option key={tf} value={tf}>{tf}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {(
          [
            ['entry_price', 'Entry', 'text-white'],
            ['stop_loss', 'Stop loss', 'text-rose-300'],
            ['take_profit', 'Take profit', 'text-emerald-300'],
          ] as const
        ).map(([key, label, tone]) => (
          <div key={key} className="space-y-1.5">
            <Label htmlFor={`sig-${key}`} className="text-gray-300">{label}</Label>
            <Input
              id={`sig-${key}`}
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              value={values[key]}
              onChange={(e) => set(key, e.target.value)}
              className={`bg-black border-gray-700 font-mono ${tone}`}
            />
          </div>
        ))}
      </div>

      <div
        className={`flex items-center justify-between rounded-md border px-3 py-2 text-sm ${
          levelError ? 'border-rose-500/40 bg-rose-500/10' : 'border-gray-800 bg-black/40'
        }`}
        aria-live="polite"
      >
        <span className={levelError ? 'text-rose-300' : 'text-gray-400'}>
          {levelError ?? (allPricesFilled ? 'Planned risk : reward' : 'Enter levels to calculate risk : reward')}
        </span>
        <span className="font-mono font-semibold text-gold-300">{rr !== null ? `1 : ${rr.toFixed(2)}` : '—'}</span>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="sig-notes" className="text-gray-300">Rationale (shown to members)</Label>
        <Textarea
          id="sig-notes"
          value={values.notes}
          onChange={(e) => set('notes', e.target.value)}
          rows={3}
          maxLength={2000}
          placeholder="Why this setup? Key levels, confluence, invalidation…"
          className="bg-black border-gray-700 text-white"
        />
      </div>

      <div className="flex flex-wrap gap-2 justify-end">
        {editing && (
          <Button type="button" variant="outline" className="border-gray-700 text-gray-200" onClick={onCancelEdit}>
            Discard changes
          </Button>
        )}
        <Button type="submit" disabled={!canSubmit} className="bg-gold-500 text-black hover:bg-gold-400">
          {submitting ? 'Saving…' : editing ? 'Save changes' : 'Publish signal'}
        </Button>
      </div>
    </form>
  )
}
