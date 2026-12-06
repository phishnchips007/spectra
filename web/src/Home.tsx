import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { SplitText } from 'gsap/SplitText'
import { ArrowRight } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Health } from './api'
import { OwnerControls } from './Controls'
import { type SpectraEvent, toView } from './events'
import { type ReplayEntry, listReplays, loadReplay, usePlayback } from './replay'
import { Spectrum } from './Spectrum'
import { ACTIONS, formatCost } from './ui'

gsap.registerPlugin(ScrollTrigger, SplitText)

const HERO_REPLAY = 'f4-connection-leak.json'

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const PHASE: Record<SpectraEvent['kind'], string> = {
  started: 'Starting the investigation',
  tool_call: 'Collecting evidence',
  findings: 'Analyzers reading the evidence',
  model_call: 'Weighing hypotheses',
  hypotheses: 'Checking the support rule',
  completed: 'Root cause found',
  escalated: 'Escalated to a human',
  failed: 'Investigation failed',
}

/** The hero visual: a real recorded investigation playing on the instrument plate. */
function Instrument() {
  const [events, setEvents] = useState<SpectraEvent[]>([])
  useEffect(() => {
    loadReplay(HERO_REPLAY).then(setEvents, () => setEvents([]))
  }, [])
  const { visible } = usePlayback(events)
  const view = useMemo(() => toView('', visible), [visible])
  const supported = view.hypotheses.find((h) => h.status === 'supported')
  const done = view.status === 'completed' && supported
  const last = visible[visible.length - 1]
  return (
    <div className="surface p-5 sm:p-6">
      <div className="mb-5 flex items-baseline justify-between gap-4 text-[13px]">
        <span className="text-fg">{view.app || 'payments-api'}</span>
        <span className="text-fg-3">Recorded investigation</span>
      </div>
      <Spectrum evidence={view.evidence} cited={done ? supported.supporting_ids : []} decided={view.status !== 'running'} height={200} />
      <div className="mt-6 min-h-[132px]">
        <p className="text-[13px] text-fg-3">{last ? PHASE[last.kind] : 'Loading the recording'}</p>
        {done ? (
          <>
            <p className="mt-2 line-clamp-3 text-[17px] leading-[26px] text-fg">{supported.statement}</p>
            <p className="mt-3 text-[15px]">
              <span className="text-fg-3">Recommended </span>
              <span className="text-sodium">{ACTIONS[view.recommendation]}</span>
            </p>
          </>
        ) : (
          <p className="figure mt-2 text-[15px] text-fg-2">
            {view.evidence.length} evidence lines, {view.usage.model_calls} model calls, {formatCost(view.usage.estimated_cost_usd)}
          </p>
        )}
      </div>
    </div>
  )
}

function Hero() {
  const headline = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    if (!headline.current || reducedMotion()) return
    const ctx = gsap.context(() => {
      const split = SplitText.create(headline.current, { type: 'words', mask: 'words' })
      gsap.from(split.words, { yPercent: 100, duration: 0.9, ease: 'expo.out', stagger: 0.06 })
    })
    return () => ctx.revert()
  }, [])
  return (
    <section className="grid min-h-[calc(100svh-168px)] items-center gap-12 py-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16">
      <div className="max-w-xl">
        <h1 ref={headline} className="text-[44px] leading-[1.04] tracking-[-0.03em] sm:text-[64px]">
          Find out why the service broke
        </h1>
        <p className="mt-6 max-w-[36rem] text-[18px] leading-[28px] text-fg-2">
          Spectra digs through your Kubernetes cluster to figure out what went wrong, shows you the proof behind every claim, and tells you
          straight when it isn't sure.
        </p>
        <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-4">
          <a
            href={`#/replay/${HERO_REPLAY}`}
            className="inline-flex h-12 items-center gap-2 rounded-[10px] bg-fg px-5 font-medium text-ink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] transition-[background-color,transform] duration-150 hover:opacity-90 active:scale-[0.98]"
          >
            Watch an investigation
            <ArrowRight className="size-[18px]" strokeWidth={1.5} aria-hidden />
          </a>
          <a href="https://github.com/phishnchips007/spectra" className="text-fg-2 underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:text-fg hover:decoration-fg">
            Read the source
          </a>
        </div>
      </div>
      <Instrument />
    </section>
  )
}

const STEPS = [
  {
    title: 'Collect',
    body: 'Seven read-only tools pull in pods, logs, events, rollout history, memory, app metrics and database connections. Passwords and keys get scrubbed before anything leaves the cluster.',
  },
  {
    title: 'Analyze',
    body: 'Plain code handles the obvious stuff first. Exit code 137 means the container ran out of memory. Dozens of database connections stuck mid-transaction means something is leaking them. No AI needed for either.',
  },
  {
    title: 'Reason',
    body: 'GPT-5 mini weighs the possible explanations and asks for more evidence when it needs it, all inside a fixed budget of rounds, tokens and dollars that it can’t raise on its own.',
  },
  {
    title: 'Prove',
    body: 'Spectra only names a cause when two different tools back it up and every piece of evidence it cites is real. If it recommends a rollback, it has to point to the change. Otherwise it hands the case to a person, along with what’s missing.',
  },
]

function HowItDecides() {
  const list = useRef<HTMLOListElement>(null)
  useLayoutEffect(() => {
    if (!list.current || reducedMotion()) return
    const ctx = gsap.context(() => {
      gsap.utils.toArray<HTMLElement>('[data-step]').forEach((step) => {
        ScrollTrigger.create({ trigger: step, start: 'top 55%', end: 'bottom 55%', toggleClass: 'is-current' })
      })
    }, list)
    return () => ctx.revert()
  }, [])
  return (
    <section id="how" className="grid gap-12 border-t border-line py-24 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)]">
      <div className="lg:sticky lg:top-24 lg:self-start">
        <h2 className="text-[34px] leading-10 tracking-[-0.02em]">How it decides</h2>
        <p className="mt-4 max-w-sm text-fg-2">
          Plain code handles the facts, and the AI only steps in for real judgment calls. Then Spectra double-checks the AI’s work before
          trusting it.
        </p>
      </div>
      <ol ref={list} className="divide-y divide-line border-y border-line">
        {STEPS.map((s, i) => (
          <li key={s.title} data-step className="group grid grid-cols-[48px_minmax(0,1fr)] gap-4 py-8">
            <span className="figure pt-1 text-[13px] text-fg-3 transition-colors duration-300 group-[.is-current]:text-sodium">0{i + 1}</span>
            <div>
              <h3 className="text-[22px] leading-[30px] text-fg-2 transition-colors duration-300 group-[.is-current]:text-fg">{s.title}</h3>
              <p className="mt-2 max-w-xl text-fg-3 transition-colors duration-300 group-[.is-current]:text-fg-2">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

// From evals/results/20261206T020205Z.md (Spectra) and 20261206T015119Z.md (baseline): gpt-5-mini, 7 scenarios x 3 runs.
const RESULTS = [
  { system: 'Spectra', correct: 20, unsupported: 0, cost: 0.0059, seconds: 20 },
  { system: 'One prompt with all the evidence', correct: 10, unsupported: 2, cost: 0.0024, seconds: 9 },
]
const RUNS = 21

function Results() {
  const bars = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!bars.current || reducedMotion()) return
    const ctx = gsap.context(() => {
      gsap.from('[data-bar]', {
        scaleX: 0,
        duration: 1.1,
        ease: 'expo.out',
        stagger: 0.15,
        scrollTrigger: { trigger: bars.current, start: 'top 80%', once: true },
      })
    }, bars)
    return () => ctx.revert()
  }, [])
  return (
    <section id="results" className="border-t border-line py-24">
      <div className="grid gap-12 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)]">
        <div>
          <h2 className="text-[34px] leading-10 tracking-[-0.02em]">Right 20 times out of 21</h2>
          <p className="mt-4 max-w-sm text-fg-2">
            Same seven practice incidents, same AI model, three tries each. Spectra costs a little more and takes a bit longer, but it got
            twice as many right and never blamed something it couldn’t prove.
          </p>
        </div>
        <div ref={bars} className="space-y-10">
          {RESULTS.map((r, i) => (
            <div key={r.system}>
              <div className="flex items-baseline justify-between gap-4">
                <span className={i === 0 ? 'text-fg' : 'text-fg-2'}>{r.system}</span>
                <span className="figure text-[28px] leading-8 text-fg">
                  {r.correct}
                  <span className="text-[15px] text-fg-3"> of {RUNS} correct</span>
                </span>
              </div>
              <div className="mt-3 h-1.5 rounded-full bg-line">
                <div data-bar className={`h-full origin-left rounded-full ${i === 0 ? 'bg-sodium' : 'bg-fg-3'}`} style={{ width: `${(r.correct / RUNS) * 100}%` }} />
              </div>
              <p className="figure mt-3 flex flex-wrap gap-x-6 text-[13px] text-fg-3">
                <span>{r.unsupported} unsupported claims</span>
                <span>{formatCost(r.cost)} per run</span>
                <span>{r.seconds}s per run</span>
              </p>
            </div>
          ))}
          <p className="text-[13px] text-fg-3">
            It also caught both real breakages on a live AWS cluster: a release that leaked database connections, and one that needed more
            memory than it was allowed.
          </p>
        </div>
      </div>
    </section>
  )
}

function Replays() {
  const [replays, setReplays] = useState<ReplayEntry[]>([])
  useEffect(() => {
    listReplays().then(setReplays)
  }, [])
  if (!replays.length) return null
  return (
    <section className="border-t border-line py-24">
      <h2 className="text-[34px] leading-10 tracking-[-0.02em]">Recorded investigations</h2>
      <ul className="mt-8 divide-y divide-line border-y border-line">
        {replays.map((r) => (
          <li key={r.file}>
            <a href={`#/replay/${r.file}`} className="group grid gap-2 py-6 transition-colors duration-150 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-8">
              <span>
                <span className="text-[17px] text-fg">{r.title}</span>
                <span className="mt-1 block max-w-2xl text-fg-3">{r.description}</span>
              </span>
              <span className="inline-flex items-center gap-2 text-[13px] text-fg-3 transition-colors duration-150 group-hover:text-fg">
                {r.source === 'live' ? 'Recorded on EKS' : 'Synthetic scenario'}
                <ArrowRight className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" strokeWidth={1.5} aria-hidden />
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function Home({ health }: { health: Health | null }) {
  return (
    <>
      <Hero />
      <HowItDecides />
      <Results />
      <Replays />
      {health && (
        <div className="border-t border-line py-24">
          <OwnerControls health={health} />
        </div>
      )}
    </>
  )
}
