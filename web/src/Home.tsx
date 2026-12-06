import { Cabinet, Query, Settle, Terminal } from '@lucasmarkes/hairline/react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { ArrowRight, RotateCcw } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Health } from './api'
import { OwnerControls } from './Controls'
import { type SpectraEvent, toView } from './events'
import { RevealWords, reducedMotion, useMedia, useScrollReveal } from "./motion"
import { type ReplayEntry, listReplays, loadReplay, usePlayback } from './replay'
import { Spectrum } from './Spectrum'
import { ACTIONS, formatCost } from './ui'

gsap.registerPlugin(ScrollTrigger)

const HERO_REPLAY = 'f4-connection-leak.json'

const PHASE: Record<SpectraEvent['kind'], string> = {
  started: 'Starting the investigation',
  tool_call: 'Collecting evidence',
  findings: 'Reading the evidence',
  model_call: 'Weighing explanations',
  hypotheses: 'Checking the proof',
  completed: 'Root cause found',
  escalated: 'Handed to an engineer',
  failed: 'Investigation failed',
}

/** The hero visual: a real recorded investigation playing on the instrument plate. */
function Instrument() {
  const [events, setEvents] = useState<SpectraEvent[]>([])
  useEffect(() => {
    loadReplay(HERO_REPLAY).then(setEvents, () => setEvents([]))
  }, [])
  const { visible, playing, restart } = usePlayback(events)
  const view = useMemo(() => toView('', visible), [visible])
  const supported = view.hypotheses.find((h) => h.status === 'supported')
  const done = view.status === 'completed' && supported
  const last = visible[visible.length - 1]
  return (
    <div data-hero-visual className="surface p-5 sm:p-6">
      <div className="mb-5 flex items-baseline justify-between gap-4 text-[13px]">
        <span className="text-fg">{view.app || 'payments-api'}</span>
        {!playing && events.length > 0 ? (
          <button type="button" onClick={restart} className="inline-flex items-center gap-1.5 text-fg-3 transition-colors duration-150 hover:text-fg">
            <RotateCcw className="size-3.5" strokeWidth={1.5} aria-hidden /> Play again
          </button>
        ) : (
          <span className="text-fg-3">Recorded investigation</span>
        )}
      </div>
      <Spectrum evidence={view.evidence} cited={done ? supported.supporting_ids : []} decided={view.status !== 'running'} height={200} />
      <div className="mt-6 min-h-[136px]">
        <p className="text-[13px] text-fg-3">{last ? PHASE[last.kind] : 'Loading the recording'}</p>
        {done ? (
          <>
            <RevealWords text={supported.statement} className="mt-2 line-clamp-3 text-[17px] leading-[26px] text-fg" />
            <p className="mt-3">
              <span className="text-fg-3">Recommended </span>
              <span className="text-sodium">{ACTIONS[view.recommendation]}</span>
            </p>
          </>
        ) : (
          <p className="figure mt-2 text-fg-2">
            {view.evidence.length} evidence lines, {view.usage.model_calls} AI calls, {formatCost(view.usage.estimated_cost_usd)}
          </p>
        )}
      </div>
    </div>
  )
}

function Hero() {
  const section = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (!section.current || reducedMotion()) return
    const ctx = gsap.context(() => {
      const scrub = { trigger: section.current, start: 'top top', end: 'bottom top', scrub: true }
      gsap.to('[data-hero-copy]', { yPercent: -18, opacity: 0.15, ease: 'none', scrollTrigger: scrub })
      gsap.to('[data-hero-visual]', { y: -40, scale: 0.96, ease: 'none', scrollTrigger: scrub })
      gsap.from('[data-hero-fade]', { opacity: 0, y: 16, duration: 0.9, ease: 'expo.out', delay: 0.35, stagger: 0.1 })
      gsap.from('[data-hero-visual]', { opacity: 0, y: 32, duration: 1.1, ease: 'expo.out', delay: 0.2 })
    }, section)
    return () => ctx.revert()
  }, [])
  return (
    <section ref={section} className="grid min-h-[calc(100svh-168px)] items-center gap-12 py-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16">
      <div data-hero-copy className="max-w-xl">
        <RevealWords as="h1" text="Your cluster’s first responder" className="text-[48px] leading-[1.02] tracking-[-0.035em] sm:text-[76px]" />
        <p data-hero-fade className="mt-7 max-w-[36rem] text-[18px] leading-[28px] text-fg-2">
          Spectra digs through your Kubernetes cluster to figure out what broke, shows you the proof behind every claim, and lets you know
          when further investigation is needed.
        </p>
        <div data-hero-fade className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-4">
          <a
            href={`#/replay/${HERO_REPLAY}`}
            className="group inline-flex h-12 items-center gap-2 rounded-[10px] bg-fg px-5 font-medium text-ink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-[0.98]"
          >
            Watch an investigation
            <ArrowRight className="size-[18px] transition-transform duration-150 group-hover:translate-x-0.5" strokeWidth={1.5} aria-hidden />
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
    Figure: Cabinet,
    label: 'A server rack whose blades slide out toward the pointer',
  },
  {
    title: 'Analyze',
    body: 'Plain code handles the obvious stuff first. Exit code 137 means the container ran out of memory. Dozens of database connections stuck mid-transaction means something is leaking them. No AI needed for either.',
    Figure: Terminal,
    label: 'A terminal whose log lines lift as the pointer scrolls through them',
  },
  {
    title: 'Reason',
    body: 'The AI weighs the possible explanations and asks for more evidence when it needs it, all inside a fixed budget of rounds, tokens and dollars that it can’t raise on its own.',
    Figure: Query,
    label: 'A question mark that turns to follow the pointer',
  },
  {
    title: 'Prove',
    body: 'Spectra only names a cause when two different tools back it up and every piece of evidence it cites is real. If it recommends a rollback, it has to point to the change. Otherwise it hands the case to an engineer, along with what’s missing.',
    Figure: Settle,
    label: 'Scattered tiles that snap into a connected tree as the pointer comes near',
  },
]

const HAIRLINE_THEME = {
  '--hairline-plate': 'var(--color-ink-2)',
  '--hairline-hi': 'var(--color-sodium)',
  '--hairline-edge': 'var(--color-fg-2)',
  '--hairline-mid': 'var(--color-fg-3)',
  '--hairline-lo': 'var(--color-ink-3)',
} as React.CSSProperties

function HowItDecides() {
  const list = useRef<HTMLOListElement>(null)
  const wide = useMedia("(min-width: 1024px)")
  const [active, setActive] = useState(0)
  useLayoutEffect(() => {
    if (!list.current) return
    const ctx = gsap.context(() => {
      gsap.utils.toArray<HTMLElement>('[data-step]').forEach((step, i) => {
        ScrollTrigger.create({
          trigger: step,
          start: 'top 55%',
          end: 'bottom 55%',
          toggleClass: 'is-current',
          onToggle: (self) => self.isActive && setActive(i),
        })
      })
    }, list)
    return () => ctx.revert()
  }, [])
  return (
    <section id="how" className="grid gap-12 border-t border-line py-28 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16">
      <div className="lg:sticky lg:top-24 lg:self-start">
        <RevealWords as="h2" text="How it decides" onScroll className="text-[40px] leading-[44px] tracking-[-0.025em]" />
        <p className="mt-4 max-w-md text-fg-2">
          Plain code handles the facts, and the AI only steps in for real judgment calls. Then Spectra double-checks the AI’s work before
          trusting it.
        </p>
        {wide && (
        <div className="relative mt-10 aspect-[5/4] max-w-md" style={HAIRLINE_THEME}>
          {STEPS.map(({ Figure, label, title }, i) => (
            <div
              key={title}
              className={`absolute inset-0 transition-[opacity,transform] duration-500 ease-(--ease-instrument) ${i === active ? 'opacity-100' : 'pointer-events-none translate-y-3 opacity-0'}`}
              aria-hidden={i !== active}
            >
              <Figure play intensity={0.6} theme="dark" aria-label={label} />
            </div>
          ))}
          <p className="figure absolute -bottom-8 left-0 text-[13px] text-fg-3">Move your cursor over the figure</p>
        </div>
        )}
      </div>
      <ol ref={list} className="divide-y divide-line border-y border-line">
        {STEPS.map((s, i) => (
          <li key={s.title} data-step className="group grid grid-cols-[48px_minmax(0,1fr)] gap-4 py-10 lg:min-h-[42vh]">
            <span className="figure pt-2 text-[13px] text-fg-3 transition-colors duration-300 group-[.is-current]:text-sodium">0{i + 1}</span>
            <div>
              <h3 className="text-[28px] leading-9 tracking-[-0.015em] text-fg-3 transition-colors duration-300 group-[.is-current]:text-fg">{s.title}</h3>
              <p className="mt-3 max-w-xl text-fg-3 transition-colors duration-300 group-[.is-current]:text-fg-2">{s.body}</p>
              {!wide && (
                <div className="mt-6 aspect-[5/4] max-w-sm" style={HAIRLINE_THEME}>
                  <s.Figure play intensity={0.6} theme="dark" aria-label={s.label} />
                </div>
              )}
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
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!box.current || reducedMotion()) return
    const ctx = gsap.context(() => {
      const trigger = { trigger: box.current, start: 'top 75%', once: true }
      gsap.from('[data-bar]', { scaleX: 0, duration: 1.4, ease: 'expo.out', stagger: 0.15, scrollTrigger: trigger })
      gsap.from('[data-count]', { textContent: 0, duration: 1.4, ease: 'expo.out', snap: { textContent: 1 }, stagger: 0.15, scrollTrigger: trigger })
    }, box)
    return () => ctx.revert()
  }, [])
  return (
    <section id="results" className="border-t border-line py-28">
      <div className="grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16">
        <div>
          <RevealWords as="h2" text="Right 20 times out of 21" onScroll className="text-[40px] leading-[44px] tracking-[-0.025em]" />
          <p className="mt-4 max-w-md text-fg-2">
            Same seven practice incidents, same AI model, three tries each. Spectra costs a little more and takes a bit longer, but it got
            twice as many right and never blamed something it couldn’t prove.
          </p>
        </div>
        <div ref={box} className="space-y-12">
          {RESULTS.map((r, i) => (
            <div key={r.system}>
              <div className="flex items-baseline justify-between gap-4">
                <span className={i === 0 ? 'text-fg' : 'text-fg-2'}>{r.system}</span>
                <span className="figure text-[44px] leading-none tracking-[-0.02em] text-fg">
                  <span data-count>{r.correct}</span>
                  <span className="text-[15px] tracking-normal text-fg-3"> of {RUNS} correct</span>
                </span>
              </div>
              <div className="mt-4 h-1.5 rounded-full bg-line">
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
  const root = useScrollReveal<HTMLUListElement>(replays.length)
  useEffect(() => {
    listReplays().then(setReplays)
  }, [])
  return (
    <section className="border-t border-line py-28">
      <RevealWords as="h2" text="Watch it work" onScroll className="text-[40px] leading-[44px] tracking-[-0.025em]" />
      <p className="mt-4 max-w-md text-fg-2">Real recorded runs, played back step by step. Nothing here calls the AI or touches a cluster.</p>
      <ul ref={root} className="mt-10 divide-y divide-line border-y border-line">
        {replays.map((r, i) => (
          <li key={r.file} data-reveal>
            <a href={`#/replay/${r.file}`} className="group grid gap-2 py-7 transition-colors duration-150 sm:grid-cols-[56px_minmax(0,1fr)_auto] sm:items-center sm:gap-6">
              <span className="figure text-[13px] text-fg-3 transition-colors duration-150 group-hover:text-sodium">0{i + 1}</span>
              <span>
                <span className="text-[19px] text-fg">{r.title}</span>
                <span className="mt-1 block max-w-2xl text-fg-3">{r.description}</span>
              </span>
              <span className="inline-flex items-center gap-2 text-[13px] text-fg-3 transition-colors duration-150 group-hover:text-fg">
                Play
                <ArrowRight className="size-4 transition-transform duration-150 group-hover:translate-x-1" strokeWidth={1.5} aria-hidden />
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
        <div className="border-t border-line py-28">
          <OwnerControls health={health} />
        </div>
      )}
    </>
  )
}
