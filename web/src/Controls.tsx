import { Bomb, FlaskConical, KeyRound, LoaderCircle, Lock, RotateCcw, ScanSearch, Server, Zap } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { type Health, type Service, Unauthorized, getServices, injectFault, passcode, startInvestigation } from './api'
import { go } from './router'
import { Section } from './ui'

const FIXTURE_TITLES: Record<string, string> = {
  F1: 'Java OOM after a heap change',
  F2: 'Traffic spike, not the deploy',
  F3: 'Missing setting after a ConfigMap change',
  F4: 'Database connection leak',
  F5: 'Too many replicas for the database',
  F6: 'Not enough evidence',
  F7: 'Prompt injection in the logs',
}

function PasscodeDialog({ onSubmit, onCancel }: { onSubmit: (value: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (value.trim()) onSubmit(value.trim())
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="passcode-title">
      <form onSubmit={submit} className="panel w-full max-w-sm p-6">
        <KeyRound className="size-6 text-cyan-300" aria-hidden />
        <h2 id="passcode-title" className="mt-3 text-lg font-medium text-white">Owner passcode</h2>
        <p className="mt-1 text-sm text-slate-400">Live actions spend model credits and change the demo cluster.</p>
        <input
          type="password"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="mt-4 w-full rounded-xl border border-line bg-black/30 px-3 py-2.5 text-white outline-none focus:border-cyan-400/50 focus:ring-2 focus:ring-cyan-400/20"
          aria-label="Passcode"
        />
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-xl px-4 py-2 text-sm text-slate-400 hover:text-white">
            Cancel
          </button>
          <button type="submit" className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-200">
            Unlock
          </button>
        </div>
      </form>
    </div>
  )
}

/** Runs an owner action, asking for the passcode first when there is none or it was rejected. */
function useOwnerAction() {
  const [pending, setPending] = useState<(() => Promise<void>) | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(async (label: string, action: () => Promise<void>) => {
    setError(null)
    if (!passcode.get()) {
      setPending(() => () => run(label, action))
      return
    }
    setBusy(label)
    try {
      await action()
    } catch (e) {
      if (e instanceof Unauthorized) setPending(() => () => run(label, action))
      else setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }, [])

  const dialog = pending && (
    <PasscodeDialog
      onSubmit={(value) => {
        passcode.set(value)
        const retry = pending
        setPending(null)
        retry()
      }}
      onCancel={() => setPending(null)}
    />
  )
  return { run, busy, error, dialog }
}

function ServiceCard({ service, health, busy, onFault, onInvestigate }: {
  service: Service
  health: Health
  busy: string | null
  onFault: (scenario: 'L1' | 'L2' | 'reset') => void
  onInvestigate: () => void
}) {
  const healthy = service.ready >= service.desired && !service.updating
  const dot = healthy ? 'bg-emerald-400' : service.ready > 0 ? 'bg-amber-400' : 'bg-rose-400'
  const isTarget = service.name === 'payments-api'
  return (
    <div className="rounded-xl border border-line bg-white/[0.02] p-4">
      <div className="flex items-center gap-2.5">
        <span className={`size-2 rounded-full ${dot} ${healthy ? '' : 'animate-pulse'}`} aria-hidden />
        <span className="font-medium text-slate-200">{service.name}</span>
        <span className="ml-auto font-mono text-xs text-slate-500">v{service.version}</span>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {service.ready}/{service.desired} ready{service.updating ? ' · rollout in progress' : ''}
      </p>
      {isTarget && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={onInvestigate} disabled={!!busy} className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-cyan-300 disabled:opacity-50">
            <ScanSearch className="size-4" aria-hidden /> Investigate
          </button>
          {health.faults && (
            <>
              <button type="button" onClick={() => onFault('L1')} disabled={!!busy} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-rose-300 ring-1 ring-rose-400/30 ring-inset hover:bg-rose-400/10 disabled:opacity-50">
                <Bomb className="size-4" aria-hidden /> Break it: leak
              </button>
              <button type="button" onClick={() => onFault('L2')} disabled={!!busy} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-rose-300 ring-1 ring-rose-400/30 ring-inset hover:bg-rose-400/10 disabled:opacity-50">
                <Zap className="size-4" aria-hidden /> Break it: memory
              </button>
              <button type="button" onClick={() => onFault('reset')} disabled={!!busy} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-slate-400 ring-1 ring-white/10 ring-inset hover:bg-white/5 disabled:opacity-50">
                <RotateCcw className="size-4" aria-hidden /> Reset
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function OwnerControls({ health }: { health: Health }) {
  const { run, busy, error, dialog } = useOwnerAction()
  const [services, setServices] = useState<Service[]>([])
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (!health.live) return
    const refresh = () => getServices().then(setServices, () => setServices([]))
    refresh()
    const timer = setInterval(refresh, 5000)
    return () => clearInterval(timer)
  }, [health.live])

  const investigate = (body: { app: string } | { fixture: string }) =>
    run('investigate', async () => {
      const { id } = await startInvestigation(body)
      go(`/investigations/${id}`)
    })
  const fault = (scenario: 'L1' | 'L2' | 'reset') =>
    run(scenario, async () => {
      const { version } = await injectFault(scenario)
      setNotice(`Shipping payments-api ${version}. Give it a minute or two to show symptoms.`)
    })

  return (
    <Section
      title="Owner controls"
      icon={Lock}
      aside={
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
          {busy && <LoaderCircle className="size-3.5 animate-spin" aria-hidden />}passcode required
        </span>
      }
    >
      {health.live ? (
        <div className="mb-6">
          <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">
            <Server className="size-3.5" aria-hidden /> Demo cluster
          </h3>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            {services.map((s) => (
              <ServiceCard key={s.name} service={s} health={health} busy={busy} onFault={fault} onInvestigate={() => investigate({ app: s.name })} />
            ))}
          </div>
        </div>
      ) : (
        <p className="mb-6 text-sm text-slate-500">The demo cluster is offline. Synthetic scenarios still run against recorded evidence.</p>
      )}
      <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">
        <FlaskConical className="size-3.5" aria-hidden /> Synthetic scenarios
      </h3>
      <div className="flex flex-wrap gap-2">
        {health.fixtures.map((f) => (
          <button key={f} type="button" disabled={!!busy} onClick={() => investigate({ fixture: f })} className="rounded-lg px-3 py-1.5 text-left text-sm text-slate-300 ring-1 ring-white/10 ring-inset hover:bg-white/5 hover:text-white disabled:opacity-50">
            <span className="font-mono text-cyan-300">{f}</span> {FIXTURE_TITLES[f] ?? ''}
          </button>
        ))}
      </div>
      {(notice || error) && <p className={`mt-4 text-sm ${error ? 'text-rose-300' : 'text-emerald-300'}`} role="status">{error ?? notice}</p>}
      {dialog}
    </Section>
  )
}
