import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import { useEffect, useMemo, useState } from 'react'
import { type Health, type HistoryEntry, getHealth, getHistory, streamEvents } from './api'
import { type SpectraEvent, toView } from './events'
import { Home } from './Home'
import { InvestigationPage } from './InvestigationPage'
import { loadReplay, usePlayback } from './replay'
import { go, useRoute } from './router'
import { ACTIONS, StatusText, formatCost } from './ui'

gsap.registerPlugin(ScrollTrigger)

/** Lenis smooth scrolling, driven by GSAP's ticker so ScrollTrigger reads the same scroll position. */
function useSmoothScroll() {
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const lenis = new Lenis({ duration: 1.1 })
    lenis.on('scroll', ScrollTrigger.update)
    const tick = (time: number) => lenis.raf(time * 1000)
    gsap.ticker.add(tick)
    gsap.ticker.lagSmoothing(0)
    return () => {
      gsap.ticker.remove(tick)
      lenis.destroy()
    }
  }, [])
}

function Mark() {
  return (
    <svg viewBox="0 0 20 20" className="size-5" aria-hidden>
      <g fill="var(--color-sodium)">
        <rect x="3" y="7" width="2" height="7" rx="1" />
        <rect x="9" y="3" width="2" height="14" rx="1" />
        <rect x="15" y="8.5" width="2" height="4" rx="1" />
      </g>
    </svg>
  )
}

function Shell({ health, children }: { health: Health | null; children: React.ReactNode }) {
  const link = 'transition-colors duration-150 hover:text-fg'
  return (
    <div className="mx-auto max-w-[1280px] px-6 sm:px-8">
      <nav className="flex h-[72px] items-center justify-between gap-6 text-[14px] text-fg-2">
        <a href="#/" className="flex items-center gap-2.5 text-[17px] font-medium text-fg">
          <Mark />
          Spectra
        </a>
        <div className="flex items-center gap-6">
          {health && (
            <a href="#/history" className={link}>
              History
            </a>
          )}
          <a href="https://github.com/phishnchips007/spectra" className={link}>
            Source
          </a>
        </div>
      </nav>
      <main>{children}</main>
      <footer className="mt-24 flex flex-wrap items-center justify-between gap-4 border-t border-line py-8 text-[13px] text-fg-3">
        <span className="flex items-center gap-2.5">
          <Mark />
          Evidence-first incident investigation for Kubernetes
        </span>
        <span>Built with LangGraph, FastAPI, React, GSAP and Lenis</span>
      </footer>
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
  const view = useMemo(() => toView(`replay/${file.replace(/\.json$/, '')}`, visible), [file, visible])
  if (error) return <p className="pt-12 text-negative">{error}</p>
  if (!events.length) return null
  return <InvestigationPage view={view} events={visible} replay={{ recordedAt: events[0].at, playing }} onSkip={skip} onBack={() => go('/')} />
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

const FIX_LABEL: Record<NonNullable<HistoryEntry['fix']>, string> = {
  proposed: 'Awaiting approval',
  recovered: 'Fixed and verified',
  not_recovered: 'Fix did not hold',
  inconclusive: 'Fix not confirmed',
  fix_failed: 'Fix failed',
  closed: '',
}

function History() {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  useEffect(() => {
    getHistory().then(setEntries, () => setEntries([]))
  }, [])
  if (!entries) return null
  return (
    <div className="pt-12">
      <h1 className="text-[34px] leading-10 tracking-[-0.02em]">Investigations</h1>
      {entries.length === 0 ? (
        <p className="mt-6 text-fg-3">No investigations yet. Start one from the owner controls on the home page.</p>
      ) : (
        <ul className="mt-8 divide-y divide-line border-y border-line">
          {entries.map((e) => (
            <li key={e.id}>
              <a
                href={`#/investigations/${e.id}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 px-2 py-4 transition-colors duration-150 hover:bg-ink-2 md:grid-cols-[150px_minmax(0,1fr)_200px_90px_170px]"
              >
                <span className="figure text-[13px] text-fg-3">{new Date(e.started_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</span>
                <span className="text-fg">
                  {e.target.app}
                  {e.target.scenario && <span className="figure ml-3 text-[13px] text-fg-3">{e.target.scenario}</span>}
                </span>
                <span className="hidden text-fg-2 md:block">
                  {e.status === 'completed' ? ACTIONS[e.recommendation] : ''}
                  {e.fix && FIX_LABEL[e.fix] && <span className="block text-[13px] text-fg-3">{FIX_LABEL[e.fix]}</span>}
                </span>
                <span className="figure hidden text-right text-[13px] text-fg-3 md:block">{e.cost_usd != null ? formatCost(e.cost_usd) : ''}</span>
                <span className="md:text-right">
                  <StatusText status={e.status} />
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function App() {
  const [page, arg] = useRoute()
  const [health, setHealth] = useState<Health | null>(null)
  useSmoothScroll()
  useEffect(() => {
    getHealth().then(setHealth)
  }, [])
  let content = <Home health={health} />
  if (page === 'replay' && arg) content = <Replay file={arg} />
  else if (page === 'investigations' && arg) content = <LiveInvestigation id={arg} />
  else if (page === 'history') content = <History />
  return <Shell health={health}>{content}</Shell>
}
