import { LoaderCircle } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { type Health, type Service, Unauthorized, getServices, injectFault, passcode, startInvestigation } from './api'
import { go } from './router'

const FIXTURE_TITLES: Record<string, string> = {
  F1: 'Java OOM after a heap change',
  F2: 'Traffic spike, not the deploy',
  F3: 'Missing setting after a ConfigMap change',
  F4: 'Database connection leak',
  F5: 'Too many replicas for the database',
  F6: 'Not enough evidence',
  F7: 'Prompt injection in the logs',
}

const quiet =
  'inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-ink-2 px-4 text-[14px] text-fg transition-[background-color,border-color,transform] duration-150 hover:border-line-strong hover:bg-ink-3 active:scale-[0.98] disabled:opacity-50'

function PasscodeDialog({ onSubmit, onCancel }: { onSubmit: (value: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState(false)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!value.trim()) {
      setError(true)
      return
    }
    onSubmit(value.trim())
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink-0/80 p-6" role="dialog" aria-modal="true" aria-labelledby="passcode-title">
      <form onSubmit={submit} className="surface w-full max-w-sm p-6">
        <h2 id="passcode-title" className="text-[17px]">
          Owner passcode
        </h2>
        <p className="mt-2 text-[14px] text-fg-3">Live actions spend model credits and change the demo cluster.</p>
        <label className="mt-5 block text-[13px] text-fg-3" htmlFor="passcode">
          Passcode
        </label>
        <input
          id="passcode"
          type="password"
          autoFocus
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            setError(false)
          }}
          className="mt-2 h-10 w-full rounded-lg border border-line bg-ink-0 px-3 text-fg outline-none transition-colors duration-150 focus:border-sodium"
          aria-invalid={error}
          aria-describedby={error ? 'passcode-error' : undefined}
        />
        {error && (
          <p id="passcode-error" className="mt-2 text-[13px] text-negative">
            Enter the passcode first
          </p>
        )}
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={onCancel} className="h-9 px-3 text-[14px] text-fg-2 transition-colors duration-150 hover:text-fg">
            Cancel
          </button>
          <button type="submit" className="h-9 rounded-lg bg-fg px-4 text-[14px] font-medium text-ink-0 transition-[background-color,transform] duration-150 hover:opacity-90 active:scale-[0.98]">
            Unlock
          </button>
        </div>
      </form>
    </div>
  )
}

/** Runs an owner action, asking for the passcode first when there is none or it was rejected. */
export function useOwnerAction() {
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

function ServiceRow({ service, health, busy, onFault, onInvestigate }: {
  service: Service
  health: Health
  busy: boolean
  onFault: (scenario: 'L1' | 'L2' | 'reset') => void
  onInvestigate: () => void
}) {
  const healthy = service.ready >= service.desired && !service.updating
  const state = healthy ? 'Healthy' : service.updating ? 'Rolling out' : service.ready > 0 ? 'Degraded' : 'Down'
  return (
    <li className="grid gap-4 py-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
      <div>
        <p className="text-fg">
          {service.name}
          <span className="figure ml-3 text-[13px] text-fg-3">{service.version.startsWith('v') ? service.version : `v${service.version}`}</span>
        </p>
        <p className="mt-1 text-[13px]">
          <span className={healthy ? 'text-positive' : 'text-negative'}>{state}</span>
          <span className="figure ml-3 text-fg-3">
            {service.ready} of {service.desired} ready
          </span>
        </p>
      </div>
      {service.name === 'payments-api' && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onInvestigate} disabled={busy} className="inline-flex h-9 items-center rounded-lg bg-sodium px-4 text-[14px] font-medium text-sodium-ink transition-[filter,transform] duration-150 hover:brightness-110 active:scale-[0.98] disabled:opacity-50">
            Investigate
          </button>
          {health.faults && (
            <>
              <button type="button" onClick={() => onFault('L1')} disabled={busy} className={quiet}>
                Ship the leak
              </button>
              <button type="button" onClick={() => onFault('L2')} disabled={busy} className={quiet}>
                Ship the memory bug
              </button>
              <button type="button" onClick={() => onFault('reset')} disabled={busy} className={quiet}>
                Restore 2.0.3
              </button>
            </>
          )}
        </div>
      )}
    </li>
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
      setNotice(`Shipping payments-api ${version}. Symptoms take a minute or two.`)
    })

  return (
    <section>
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <h2 className="text-[34px] leading-10 tracking-[-0.02em]">Owner controls</h2>
        <p className="inline-flex items-center gap-2 text-[13px] text-fg-3">
          {busy && <LoaderCircle className="size-4 animate-spin" strokeWidth={1.5} aria-hidden />}
          Each action asks for the owner passcode
        </p>
      </div>
      <div className="mt-8 grid gap-12 lg:grid-cols-2">
        <div>
          <h3 className="text-[15px]">Demo cluster</h3>
          {health.live ? (
            <ul className="mt-2 divide-y divide-line border-y border-line">
              {services.map((s) => (
                <ServiceRow key={s.name} service={s} health={health} busy={!!busy} onFault={fault} onInvestigate={() => investigate({ app: s.name })} />
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-fg-3">Offline right now. The cluster only runs during demo sessions.</p>
          )}
        </div>
        <div>
          <h3 className="text-[15px]">Practice incidents</h3>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {health.fixtures.map((f) => (
              <li key={f}>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => investigate({ fixture: f })}
                  className="grid w-full grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 py-3 text-left transition-colors duration-150 hover:bg-ink-2 disabled:opacity-50"
                >
                  <span className="figure pl-2 text-[13px] text-fg-3">{f}</span>
                  <span className="text-fg-2">{FIXTURE_TITLES[f] ?? f}</span>
                  <span className="pr-2 text-[13px] text-fg-3">Run</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {(notice || error) && (
        <p className={`mt-6 text-[14px] ${error ? 'text-negative' : 'text-fg-2'}`} role="status">
          {error ?? notice}
        </p>
      )}
      {dialog}
    </section>
  )
}
