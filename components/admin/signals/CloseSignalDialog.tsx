'use client'

import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  computeResultR,
  defaultResultR,
  type SignalResult,
} from '@/lib/signals/signal-math'
import type { AdminSignalRow } from '@/lib/signals/schemas'

export type CloseSignalPayload = {
  result: SignalResult
  exit_price?: number
  result_r: number
}

interface CloseSignalDialogProps {
  signal: AdminSignalRow | null
  submitting: boolean
  onClose: () => void
  onConfirm: (payload: CloseSignalPayload) => void
}

const RESULTS: { key: SignalResult; label: string; tone: string }[] = [
  { key: 'win', label: 'Take profit hit', tone: 'border-emerald-500 bg-emerald-500/15 text-emerald-300' },
  { key: 'loss', label: 'Stop loss hit', tone: 'border-rose-500 bg-rose-500/15 text-rose-300' },
  { key: 'breakeven', label: 'Breakeven', tone: 'border-gray-400 bg-white/10 text-gray-200' },
]

export function CloseSignalDialog({ signal, submitting, onClose, onConfirm }: CloseSignalDialogProps) {
  const [result, setResult] = useState<SignalResult>('win')
  const [exitPrice, setExitPrice] = useState('')
  const [manualR, setManualR] = useState('')

  useEffect(() => {
    setResult('win')
    setExitPrice('')
    setManualR('')
  }, [signal?.id])

  const suggestedR = useMemo(() => {
    if (!signal) return 0
    const levels = {
      direction: signal.direction,
      entry: Number(signal.entry_price),
      stopLoss: Number(signal.stop_loss),
    }
    if (exitPrice !== '') {
      const r = computeResultR(levels, Number(exitPrice))
      if (r !== null) return r
    }
    return defaultResultR(result, Number(signal.risk_reward_ratio) || 0)
  }, [signal, result, exitPrice])

  if (!signal) return null

  const finalR = manualR !== '' && Number.isFinite(Number(manualR)) ? Number(manualR) : suggestedR
  const mismatch =
    (result === 'win' && finalR <= 0) ||
    (result === 'loss' && finalR >= 0) ||
    (result === 'breakeven' && Math.abs(finalR) > 0.1)

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="space-y-4" aria-labelledby="close-signal-title">
        <div>
          <h2 id="close-signal-title" className="text-lg font-semibold text-white">
            Close {signal.trading_pair} {signal.direction === 'long' ? 'long' : 'short'}
          </h2>
          <p className="text-sm text-gray-400">
            Entry {signal.entry_price} · SL {signal.stop_loss} · TP {signal.take_profit} · planned 1:
            {Number(signal.risk_reward_ratio).toFixed(2)}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Outcome">
          {RESULTS.map((r) => (
            <button
              key={r.key}
              type="button"
              role="radio"
              aria-checked={result === r.key}
              onClick={() => {
                setResult(r.key)
                setManualR('')
              }}
              className={`rounded-md border px-2 py-2 text-sm font-medium ${
                result === r.key ? r.tone : 'border-gray-700 text-gray-400 hover:text-white'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="close-exit" className="text-gray-300">Exit price (optional)</Label>
            <Input
              id="close-exit"
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              value={exitPrice}
              onChange={(e) => {
                setExitPrice(e.target.value)
                setManualR('')
              }}
              placeholder={result === 'win' ? String(signal.take_profit) : result === 'loss' ? String(signal.stop_loss) : String(signal.entry_price)}
              className="bg-black border-gray-700 text-white font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="close-r" className="text-gray-300">Result (R)</Label>
            <Input
              id="close-r"
              type="number"
              inputMode="decimal"
              step="0.1"
              value={manualR}
              onChange={(e) => setManualR(e.target.value)}
              placeholder={suggestedR.toFixed(2)}
              className="bg-black border-gray-700 text-white font-mono"
            />
          </div>
        </div>

        <p className={`text-sm ${mismatch ? 'text-rose-300' : 'text-gray-300'}`} aria-live="polite">
          {mismatch
            ? `${finalR >= 0 ? '+' : ''}${finalR.toFixed(2)}R doesn't match "${result}". Adjust the result or R.`
            : `Members will see this signal closed at ${finalR >= 0 ? '+' : ''}${finalR.toFixed(2)}R.`}
        </p>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" className="border-gray-700 text-gray-200" onClick={onClose}>
            Keep open
          </Button>
          <Button
            type="button"
            disabled={submitting || mismatch}
            className="bg-gold-500 text-black hover:bg-gold-400"
            onClick={() =>
              onConfirm({
                result,
                exit_price: exitPrice !== '' ? Number(exitPrice) : undefined,
                result_r: Math.round(finalR * 100) / 100,
              })
            }
          >
            {submitting ? 'Closing…' : 'Close signal'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
