import { ArrowRight, Code2, History as HistoryIcon, Radar } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { type Health, type HistoryEntry, getHealth, getHistory, streamEvents } from './api'
import { OwnerControls } from './Controls'
import { type SpectraEvent, toView } from './events'
import { InvestigationPage } from './InvestigationPage'
import { type ReplayEntry, listReplays, loadReplay, usePlayback } from './replay'
import { go, useRoute } from './router'
import { ACTIONS, StatusPill } from './ui'

function Shell({ health, children }: { health: Health | null; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-7xl px-5 pb-20 sm:px-8">
      <nav className="flex items-center justify-between py-6">
        <a href="#/" className="flex items-center gap-2.5 text-white">
          <span className="grid size-8 place-items-center rounded-lg bg-cyan-400/10 ring-1 ring-cyan-400/30">
            <Radar className="size-4.5 text-cyan-300" aria-hidden />
          </span>
          <span className="text-lg font-semibold tracking-tight">Spectra</span>
        </a>
        <div className="flex items-center gap-5 text-sm text-slate-400">
          {health && (
            <a href="#/history" className="inline-flex items-center gap-2 hover:text-white">
              <HistoryIcon className="size-4" aria-hidden /> History
            </a>
          )}
          <a href="https://github.com/phishnchips007/spectra" className="inline-flex items-center gap-2 hover:text-white">
            <Code2 className="size-4" aria-hidden /> Source
          </a>
        </div>
      </nav>
      <main>{children}</main>
    </div>
  )
}

function Home({ health }: { health: Health | null }) {
  const [replays, setReplays] = useState<ReplayEntry[]>([])
  useEffect(() => {
    listReplays().then(setReplays)
  }, [])
  return (
    <div className="space-y-14">
      <section className="max-w-3xl pt-10">
        <p className="text-sm font-medium tracking-wide text-cyan-300">AI incident investigation for Kubernetes</p>
        <h1 className="mt-4 text-5xl leading-[1.05] font-semibold tracking-tight text-balance text-white sm:text-6xl">
          Evidence, not guesses.
        </h1>
        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-slate-400">
          Spectra collects evidence with plain code, lets a model reason only where reasoning is needed, and refuses to name a
          root cause unless two independent sources back it up. When the evidence runs out, it says so.
        </p>
      </section>
      <section>
        <h2 className="mb-4 text-sm font-semibold tracking-wide text-slate-300">Watch a recorded investigation</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {replays.map((r) => (
            <a
              key={r.file}
              href={`#/replay/${r.file}`}
              className="group panel block p-6 transition-colors hover:border-cyan-400/30 hover:bg-panel"
            >
              <span className="rounded-md bg-violet-400/10 px-2 py-0.5 text-xs text-violet-300 ring-1 ring-violet-400/20 ring-inset">
                {r.source === 'live' ? 'Recorded on EKS' : 'Synthetic scenario'}
              </span>
              <h3 className="mt-4 text-lg font-medium text-white">{r.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">{r.description}</p>
              <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-cyan-300">
                Play replay <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
              </span>
            </a>
          ))}
        </div>
      </section>
      {health && <OwnerControls health={health} />}
    </div>
  )
}

function LiveInvestigation({ id }: { id: string }) {
  const [events, setEvents] = useState<SpectraEvent[]>([])
  useEffect(() => {
    setEvents([])
    return streamEvents(id, (event) => setEvents((previous) => [...previous, event]))
  }, [id])
  const view = useMemo(() => toView(id, events), [id, events])
  return <InvestigationPage view={view} events={events} replay={null} onBack={() => go('/history')} />
}

function History() {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  useEffect(() => {
    getHistory().then(setEntries, () => setEntries([]))
  }, [])
  if (!entries) return null
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight text-white">Investigations</h1>
      {entries.length === 0 ? (
        <p className="text-slate-500">No investigations yet. Start one from the owner controls.</p>
      ) : (
        <ul className="panel divide-y divide-white/5">
          {entries.map((e) => (
            <li key={e.id}>
              <a href={`#/investigations/${e.id}`} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4 transition-colors hover:bg-white/[0.02]">
                <span className="w-40 font-mono text-xs text-slate-500">
                  {new Date(e.started_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                </span>
                <span className="min-w-40 flex-1 text-slate-200">
                  {e.target.app}
                  {e.target.scenario && <span className="ml-2 font-mono text-xs text-cyan-300">{e.target.scenario}</span>}
                </span>
                <span className="w-44 text-sm text-slate-400">{e.status === 'completed' ? ACTIONS[e.recommendation] : ''}</span>
                <span className="w-20 text-right font-mono text-xs text-slate-500">{e.cost_usd != null ? `$${e.cost_usd.toFixed(4)}` : ''}</span>
                <StatusPill status={e.status} />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Replay({ file }: { file: string }) {
  const [events, setEvents] = useState<SpectraEvent[]>([])
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    loadReplay(file).then(setEvents, (e: Error) => setError(e.message))
  }, [file])
  const { visible, playing, skip } = usePlayback(events)
  const view = useMemo(() => toView(`replay · ${file.replace(/\.json$/, '')}`, visible), [file, visible])
  if (error) return <p className="text-rose-300">{error}</p>
  if (!events.length) return null
  return (
    <InvestigationPage
      view={view}
      events={visible}
      replay={{ recordedAt: events[0].at, playing }}
      onSkip={skip}
      onBack={() => go('/')}
    />
  )
}

export function App() {
  const [page, arg] = useRoute()
  const [health, setHealth] = useState<Health | null>(null)
  useEffect(() => {
    getHealth().then(setHealth)
  }, [])
  let content = <Home health={health} />
  if (page === 'replay' && arg) content = <Replay file={arg} />
  else if (page === 'investigations' && arg) content = <LiveInvestigation id={arg} />
  else if (page === 'history') content = <History />
  return <Shell health={health}>{content}</Shell>
}
