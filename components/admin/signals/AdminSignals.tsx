'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { Loader2, RefreshCw, Target } from 'lucide-react'
import type { AdminSignalRow } from '@/lib/signals/schemas'
import { SignalForm, type SignalFormValues } from './SignalForm'
import { CloseSignalDialog, type CloseSignalPayload } from './CloseSignalDialog'

type StatusFilter = 'all' | 'active' | 'closed' | 'cancelled'

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    cache: 'no-store',
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`)
  return body as T
}

function formatR(r: number | null) {
  if (r === null || r === undefined) return '—'
  const n = Number(r)
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}R`
}

function formatDate(iso: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

const statusTone: Record<AdminSignalRow['status'], string> = {
  active: 'bg-blue-500/15 text-blue-200 border-blue-400/30',
  closed: 'bg-gray-500/15 text-gray-200 border-gray-400/30',
  cancelled: 'bg-gray-700/30 text-gray-400 border-gray-600/40',
}

const resultTone: Record<NonNullable<AdminSignalRow['result']>, string> = {
  win: 'text-emerald-300',
  loss: 'text-rose-300',
  breakeven: 'text-gray-300',
}

export function AdminSignals() {
  const { toast } = useToast()
  const [signals, setSignals] = useState<AdminSignalRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [filter, setFilter] = useState<StatusFilter>('active')
  const [editing, setEditing] = useState<AdminSignalRow | null>(null)
  const [closing, setClosing] = useState<AdminSignalRow | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const { signals } = await api<{ signals: AdminSignalRow[] }>('/api/admin/signals')
      setSignals(signals)
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load signals')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const replaceRow = (row: AdminSignalRow) =>
    setSignals((list) => list.map((s) => (s.id === row.id ? row : s)))

  const fail = (title: string, e: unknown) =>
    toast({ title, description: e instanceof Error ? e.message : String(e), variant: 'destructive' })

  const handleSubmit = async (values: SignalFormValues): Promise<boolean> => {
    setSaving(true)
    try {
      if (editing) {
        const { signal } = await api<{ signal: AdminSignalRow }>(`/api/admin/signals/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ action: 'edit', ...values }),
        })
        replaceRow(signal)
        setEditing(null)
        toast({ title: 'Signal updated', description: `${signal.trading_pair} levels saved.` })
      } else {
        const { signal } = await api<{ signal: AdminSignalRow }>('/api/admin/signals', {
          method: 'POST',
          body: JSON.stringify(values),
        })
        setSignals((list) => [signal, ...list])
        setFilter((f) => (f === 'all' || f === 'active' ? f : 'active'))
        toast({ title: 'Signal published', description: `${signal.trading_pair} is now live for members.` })
      }
      return true
    } catch (e) {
      fail(editing ? 'Could not save changes' : 'Could not publish signal', e)
      return false
    } finally {
      setSaving(false)
    }
  }

  const patch = async (row: AdminSignalRow, body: Record<string, unknown>, success: string) => {
    setBusyId(row.id)
    try {
      const { signal } = await api<{ signal: AdminSignalRow }>(`/api/admin/signals/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      })
      replaceRow(signal)
      toast({ title: success })
      return true
    } catch (e) {
      fail('Update failed', e)
      return false
    } finally {
      setBusyId(null)
    }
  }

  const handleClose = async (payload: CloseSignalPayload) => {
    if (!closing) return
    const ok = await patch(closing, { action: 'close', ...payload }, `${closing.trading_pair} closed`)
    if (ok) setClosing(null)
  }

  const handleCancel = (row: AdminSignalRow) => {
    if (!window.confirm(`Cancel ${row.trading_pair}? It will be hidden from members and excluded from stats.`)) return
    patch(row, { action: 'cancel' }, `${row.trading_pair} cancelled`)
  }

  const handleReopen = (row: AdminSignalRow) => {
    if (!window.confirm(`Reopen ${row.trading_pair}? Its recorded outcome will be cleared.`)) return
    patch(row, { action: 'reopen' }, `${row.trading_pair} reopened`)
  }

  const handleDelete = async (row: AdminSignalRow) => {
    if (!window.confirm(`Permanently delete ${row.trading_pair}? This cannot be undone.`)) return
    setBusyId(row.id)
    try {
      await api(`/api/admin/signals/${row.id}`, { method: 'DELETE' })
      setSignals((list) => list.filter((s) => s.id !== row.id))
      if (editing?.id === row.id) setEditing(null)
      toast({ title: 'Signal deleted' })
    } catch (e) {
      fail('Delete failed', e)
    } finally {
      setBusyId(null)
    }
  }

  const counts = useMemo(() => {
    const c = { all: signals.length, active: 0, closed: 0, cancelled: 0 }
    for (const s of signals) c[s.status]++
    return c
  }, [signals])

  const stats = useMemo(() => {
    const closed = signals.filter((s) => s.status === 'closed' && s.result_r !== null)
    const wins = closed.filter((s) => s.result === 'win').length
    const totalR = closed.reduce((sum, s) => sum + Number(s.result_r), 0)
    return {
      closed: closed.length,
      winRate: closed.length ? Math.round((wins / closed.length) * 100) : null,
      totalR: Math.round(totalR * 100) / 100,
      avgR: closed.length ? Math.round((totalR / closed.length) * 100) / 100 : null,
    }
  }, [signals])

  const visible = filter === 'all' ? signals : signals.filter((s) => s.status === filter)

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Target className="h-6 w-6 text-gold-500" />
            Signal Management
          </h1>
          <p className="text-sm text-gray-600">
            Publish signals to members, then close them with the real outcome. Win rate and R stats on the member
            dashboard come from these results.
          </p>
        </div>
        <Button variant="outline" onClick={load} disabled={loading} className="self-start sm:self-auto">
          <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Active signals', value: counts.active },
          { label: 'Closed (recorded)', value: stats.closed },
          { label: 'Win rate', value: stats.winRate === null ? '—' : `${stats.winRate}%` },
          { label: 'Total / avg R', value: stats.avgR === null ? '—' : `${formatR(stats.totalR)} / ${formatR(stats.avgR)}` },
        ].map((s) => (
          <Card key={s.label} className="bg-gray-900 border border-gray-800">
            <CardContent className="p-4">
              <p className="text-xs uppercase tracking-wide text-gray-400">{s.label}</p>
              <p className="mt-1 text-xl font-semibold text-white tabular-nums">{s.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="bg-gray-900 border border-gray-800">
        <CardHeader>
          <CardTitle className="text-white text-lg">
            {editing ? `Edit ${editing.trading_pair} signal` : 'New signal'}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <SignalForm
            editing={editing}
            submitting={saving}
            onSubmit={handleSubmit}
            onCancelEdit={() => setEditing(null)}
          />
        </CardContent>
      </Card>

      <Card className="bg-gray-900 border border-gray-800">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between space-y-0">
          <CardTitle className="text-white text-lg">Signals</CardTitle>
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Filter by status">
            {(['active', 'closed', 'cancelled', 'all'] as const).map((f) => (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={filter === f}
                onClick={() => setFilter(f)}
                className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                  filter === f ? 'bg-gold-500 text-black' : 'text-gray-300 hover:bg-white/10'
                }`}
              >
                {f[0].toUpperCase() + f.slice(1)} <span className="opacity-70">({counts[f]})</span>
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center gap-3 py-8 text-gray-300">
              <Loader2 className="h-5 w-5 animate-spin text-gold-400" />
              Loading signals…
            </div>
          ) : loadError ? (
            <div className="py-8 text-center space-y-3">
              <p className="text-rose-300">{loadError}</p>
              <Button variant="outline" onClick={load}>Try again</Button>
            </div>
          ) : visible.length === 0 ? (
            <p className="py-8 text-center text-gray-400">
              {filter === 'active' ? 'No active signals. Publish one above.' : `No ${filter === 'all' ? '' : filter + ' '}signals yet.`}
            </p>
          ) : (
            <div className="overflow-x-auto -mx-2">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-gray-400 border-b border-gray-800">
                    <th className="px-2 py-2 font-medium">Signal</th>
                    <th className="px-2 py-2 font-medium text-right">Entry</th>
                    <th className="px-2 py-2 font-medium text-right">SL</th>
                    <th className="px-2 py-2 font-medium text-right">TP</th>
                    <th className="px-2 py-2 font-medium text-right">RR</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-2 py-2 font-medium text-right">Result</th>
                    <th className="px-2 py-2 font-medium">Posted</th>
                    <th className="px-2 py-2 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((s) => {
                    const busy = busyId === s.id
                    return (
                      <tr key={s.id} className="border-b border-gray-800/70 last:border-0 align-top">
                        <td className="px-2 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-white">{s.trading_pair}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                                s.direction === 'long' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                              }`}
                            >
                              {s.direction === 'long' ? 'LONG' : 'SHORT'}
                            </span>
                            <span className="text-xs text-gray-400">{s.timeframe ?? '—'}</span>
                          </div>
                          {s.notes && <p className="mt-1 max-w-xs truncate text-xs text-gray-400" title={s.notes}>{s.notes}</p>}
                        </td>
                        <td className="px-2 py-3 text-right font-mono text-gray-200">{s.entry_price}</td>
                        <td className="px-2 py-3 text-right font-mono text-rose-300">{s.stop_loss}</td>
                        <td className="px-2 py-3 text-right font-mono text-emerald-300">{s.take_profit}</td>
                        <td className="px-2 py-3 text-right font-mono text-gold-300">{Number(s.risk_reward_ratio).toFixed(2)}</td>
                        <td className="px-2 py-3">
                          <span className={`rounded-full border px-2 py-0.5 text-xs ${statusTone[s.status]}`}>{s.status}</span>
                        </td>
                        <td className={`px-2 py-3 text-right font-mono font-semibold ${s.result ? resultTone[s.result] : 'text-gray-500'}`}>
                          {s.status === 'closed' ? formatR(s.result_r) : '—'}
                        </td>
                        <td className="px-2 py-3 text-gray-400 whitespace-nowrap">{formatDate(s.created_at)}</td>
                        <td className="px-2 py-3">
                          <div className="flex justify-end gap-1.5 flex-wrap">
                            {s.status === 'active' ? (
                              <>
                                <Button size="sm" disabled={busy} className="bg-gold-500 text-black hover:bg-gold-400" onClick={() => setClosing(s)}>
                                  Close
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy}
                                  className="border-gray-700 text-gray-200"
                                  onClick={() => {
                                    setEditing(s)
                                    window.scrollTo({ top: 0, behavior: 'smooth' })
                                  }}
                                >
                                  Edit
                                </Button>
                                <Button size="sm" variant="outline" disabled={busy} className="border-gray-700 text-gray-200" onClick={() => handleCancel(s)}>
                                  Cancel
                                </Button>
                              </>
                            ) : (
                              <Button size="sm" variant="outline" disabled={busy} className="border-gray-700 text-gray-200" onClick={() => handleReopen(s)}>
                                Reopen
                              </Button>
                            )}
                            <Button size="sm" variant="outline" disabled={busy} className="border-rose-500/40 text-rose-300 hover:bg-rose-500/10" onClick={() => handleDelete(s)}>
                              Delete
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <CloseSignalDialog
        signal={closing}
        submitting={busyId === closing?.id}
        onClose={() => setClosing(null)}
        onConfirm={handleClose}
      />
    </div>
  )
}
