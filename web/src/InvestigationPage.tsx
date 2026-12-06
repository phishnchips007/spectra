import gsap from 'gsap'
import { ScrambleTextPlugin } from 'gsap/ScrambleTextPlugin'
import { ArrowLeft, Brain, CircleAlert, CircleCheck, CircleX, Lightbulb, Microscope, Play } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Evidence, InvestigationView, SpectraEvent, ToolName } from './events'
import { Spectrum } from './Spectrum'
import {
  ACTIONS,
  EvidenceTick,
  FINDING_KINDS,
  HypothesisStatus,
  SYSTEM_LABEL,
  SYSTEM_OF,
  Section,
  StatusText,
  TOOLS,
  clock,
  colorOf,
  formatCost,
  formatTokens,
} from './ui'

gsap.registerPlugin(ScrambleTextPlugin)

type Select = (id: string) => void
type ToolOf = (id: string) => ToolName | undefined

function Readout({ label, value, limit, text }: { label: string; value: number; limit: number; text: string }) {
  const share = limit ? Math.min(value / limit, 1) : 0
  return (
    <div className="min-w-0">
      <p className="text-[13px] text-fg-3">{label}</p>
      <p className="figure mt-1 text-[15px] text-fg">{text}</p>
      <div className="mt-2 h-0.5 rounded-full bg-line" role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={limit}>
        <div
          className={`h-full origin-left rounded-full transition-transform duration-500 ease-(--ease-instrument) ${share > 0.85 ? 'bg-sodium' : 'bg-fg-3'}`}
          style={{ transform: `scaleX(${share})` }}
        />
      </div>
    </div>
  )
}

function Budget({ view }: { view: InvestigationView }) {
  const b = view.budget
  if (!b) return null
  const u = view.usage
  const tokens = u.input_tokens + u.output_tokens
  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-5 border-y border-line py-5 sm:grid-cols-5">
      <Readout label="Rounds" value={view.round} limit={b.rounds} text={`${view.round} of ${b.rounds}`} />
      <Readout label="Model calls" value={u.model_calls} limit={b.model_calls} text={`${u.model_calls} of ${b.model_calls}`} />
      <Readout label="Tool calls" value={u.tool_calls} limit={b.tool_calls} text={`${u.tool_calls} of ${b.tool_calls}`} />
      <Readout label="Tokens" value={tokens} limit={b.total_tokens} text={`${formatTokens(tokens)} of ${formatTokens(b.total_tokens)}`} />
      <Readout label="Estimated cost" value={u.estimated_cost_usd} limit={b.cost_usd} text={`${formatCost(u.estimated_cost_usd)} of $${b.cost_usd.toFixed(2)}`} />
    </div>
  )
}

function entryFor(e: SpectraEvent) {
  switch (e.kind) {
    case 'started':
      return { icon: Play, title: 'Investigation started', detail: `${e.target.namespace}/${e.target.app} with ${e.model}` }
    case 'tool_call': {
      const tool = TOOLS[e.request.tool]
      return e.evidence
        ? { icon: tool.icon, title: tool.label, detail: e.evidence.subject, evidence: e.evidence }
        : { icon: tool.icon, title: `${tool.label} returned nothing`, detail: e.error_message ?? e.status }
    }
    case 'findings':
      return { icon: Microscope, title: 'Analyzers read the evidence', detail: `${e.findings.length} findings from code, no model` }
    case 'model_call':
      return e.error
        ? { icon: CircleX, title: 'Model call failed', detail: e.error, tone: 'text-negative' }
        : { icon: Brain, title: `${e.model} reasoned`, detail: `${formatTokens(e.usage.input_tokens + e.usage.output_tokens)} tokens for ${formatCost(e.usage.estimated_cost_usd)}` }
    case 'hypotheses': {
      const asked = e.requested.map((r) => TOOLS[r.tool].label.toLowerCase()).join(', ')
      const downgraded = e.downgraded.length ? `, ${e.downgraded.length} downgraded by the support rule` : ''
      return { icon: Lightbulb, title: `${e.hypotheses.length} hypotheses`, detail: (asked ? `Asked for ${asked}` : 'No more evidence needed') + downgraded }
    }
    case 'completed':
      return { icon: CircleCheck, title: 'Root cause supported', detail: ACTIONS[e.recommendation], tone: 'text-positive' }
    case 'escalated':
      return { icon: CircleAlert, title: 'Escalated to a human', detail: e.reason }
    case 'failed':
      return { icon: CircleX, title: 'Investigation failed', detail: e.error, tone: 'text-negative' }
  }
}

function Timeline({ events, onSelect }: { events: SpectraEvent[]; onSelect: Select }) {
  const start = events.length ? Date.parse(events[0].at) : 0
  return (
    <ol className="space-y-1">
      {events.map((e, i) => {
        const entry = entryFor(e)
        const Icon = entry.icon
        const evidence = 'evidence' in entry ? entry.evidence : undefined
        return (
          <li key={`${e.at}-${i}`} className="grid grid-cols-[18px_minmax(0,1fr)_auto] items-start gap-x-3 rounded-lg px-2 py-2">
            <Icon className={`mt-0.5 size-[18px] ${'tone' in entry ? entry.tone : 'text-fg-3'}`} strokeWidth={1.5} aria-hidden />
            <span className="min-w-0">
              <span className="block truncate text-fg">{entry.title}</span>
              <span className="block truncate text-[13px] text-fg-3">{entry.detail}</span>
            </span>
            <span className="flex flex-col items-end gap-1">
              <span className="figure text-xs text-fg-3">+{((Date.parse(e.at) - start) / 1000).toFixed(1)}s</span>
              {evidence && <EvidenceTick id={evidence.id} tool={evidence.tool} onSelect={onSelect} />}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

function Reading({ text, settled }: { text: string; settled: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const played = useRef(false)
  useLayoutEffect(() => {
    if (!settled || played.current || !ref.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    played.current = true
    const tween = gsap.to(ref.current, {
      duration: 1.4,
      ease: 'none',
      scrambleText: { text, chars: 'lowerCase', speed: 0.6, revealDelay: 0.2 },
    })
    return () => {
      tween.kill()
    }
  }, [settled, text])
  return (
    <p ref={ref} className="text-[26px] leading-[34px] tracking-[-0.01em] text-balance [overflow-wrap:anywhere] text-fg">
      {text}
    </p>
  )
}

function Verdict({ view, onSelect, toolOf }: { view: InvestigationView; onSelect: Select; toolOf: ToolOf }) {
  const supported = view.hypotheses.find((h) => h.status === 'supported')
  const decided = view.status !== 'running'
  const cited = view.status === 'completed' && supported ? supported.supporting_ids : []
  const against = view.status === 'completed' && supported ? supported.contradicting_ids : []
  return (
    <section className="surface p-6" aria-live="polite">
      <Spectrum evidence={view.evidence} cited={cited} contradicting={against} decided={decided} height={176} onSelect={onSelect} />
      <div className="mt-8">
        {view.status === 'running' && (
          <>
            <p className="text-[13px] text-fg-3">Reading</p>
            <p className="mt-2 text-[22px] leading-[30px] text-fg-2">Collecting evidence and testing hypotheses</p>
          </>
        )}
        {view.status === 'completed' && supported && (
          <>
            <p className="text-[13px] text-fg-3">Root cause</p>
            <div className="mt-2">
              <Reading text={supported.statement} settled />
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
              <p className="text-fg">
                <span className="text-fg-3">Recommended </span>
                <span className="text-sodium">{ACTIONS[view.recommendation]}</span>
              </p>
              <span className="flex flex-wrap items-center gap-1">
                {supported.supporting_ids.map((id) => (
                  <EvidenceTick key={id} id={id} tool={toolOf(id)} onSelect={onSelect} />
                ))}
              </span>
            </div>
            <p className="mt-2 text-[13px] text-fg-3">Nothing runs until a person approves it.</p>
          </>
        )}
        {view.status !== 'running' && view.status !== 'completed' && (
          <>
            <p className="text-[13px] text-fg-3">{view.status === 'failed' ? 'Failed' : 'Escalated: the evidence does not support a root cause'}</p>
            <p className="mt-2 text-[22px] leading-[30px] text-fg">{view.escalationReason}</p>
            {view.missingEvidence.length > 0 && (
              <ul className="mt-4 space-y-1 text-fg-2">
                {view.missingEvidence.map((m) => (
                  <li key={m} className="flex gap-3">
                    <span className="mt-3 h-px w-3 shrink-0 bg-fg-3" aria-hidden />
                    {m}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {decided && view.summary && <p className="mt-6 border-t border-line pt-5 text-fg-2">{view.summary}</p>}
      </div>
    </section>
  )
}

function Hypotheses({ view, onSelect, toolOf }: { view: InvestigationView; onSelect: Select; toolOf: ToolOf }) {
  if (!view.hypotheses.length) return null
  return (
    <Section title="Competing hypotheses" aside="At most one can be supported">
      <ul className="divide-y divide-line">
        {view.hypotheses.map((h) => (
          <li key={h.statement} className="py-5 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-6">
              <p className="text-fg">{h.statement}</p>
              <HypothesisStatus status={h.status} />
            </div>
            <p className="mt-2 text-[13px] leading-5 text-fg-3">{h.rationale}</p>
            <div className="mt-3 flex flex-wrap items-center gap-1 text-[13px]">
              {h.supporting_ids.length > 0 && <span className="mr-1 text-fg-3">Supports</span>}
              {h.supporting_ids.map((id) => (
                <EvidenceTick key={id} id={id} tool={toolOf(id)} onSelect={onSelect} />
              ))}
              {h.contradicting_ids.length > 0 && <span className="mr-1 ml-4 text-fg-3">Contradicts</span>}
              {h.contradicting_ids.map((id) => (
                <EvidenceTick key={id} id={id} tool={toolOf(id)} contradicts onSelect={onSelect} />
              ))}
              <span className="ml-auto text-fg-3">{ACTIONS[h.recommended_action]}</span>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function Findings({ view, onSelect, toolOf }: { view: InvestigationView; onSelect: Select; toolOf: ToolOf }) {
  if (!view.findings.length) return null
  const order = ['symptom', 'mechanism', 'contributing_factor', 'observation'] as const
  return (
    <Section title="Findings from code" aside="Deterministic analyzers, no model">
      <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
        {order.map((kind) => {
          const items = view.findings.filter((f) => f.kind === kind)
          if (!items.length) return null
          return (
            <div key={kind}>
              <h3 className="mb-2 text-[13px] font-normal text-fg-3">{FINDING_KINDS[kind]}</h3>
              <ul className="space-y-2">
                {items.map((f) => (
                  <li key={f.statement} className="flex items-start gap-2">
                    <span className="flex shrink-0">
                      {f.evidence_ids.map((id) => (
                        <EvidenceTick key={id} id={id} tool={toolOf(id)} onSelect={onSelect} />
                      ))}
                    </span>
                    <span className="pt-0.5 break-words text-fg-2">{f.statement}</span>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
    </Section>
  )
}

function EvidenceRow({ item, selected }: { item: Evidence; selected: boolean }) {
  const ref = useRef<HTMLLIElement>(null)
  const Icon = TOOLS[item.tool].icon
  useLayoutEffect(() => {
    if (!selected || !ref.current) return
    ref.current.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const tween = gsap.fromTo(ref.current, { backgroundColor: 'rgb(245 184 61 / 0.10)' }, { backgroundColor: 'rgb(245 184 61 / 0)', duration: 1.6, ease: 'power2.out' })
    return () => {
      tween.kill()
    }
  }, [selected])
  return (
    <li ref={ref} id={`evidence-${item.id}`} className="rounded-lg">
      <details open={selected}>
        <summary className="grid cursor-pointer list-none grid-cols-[48px_18px_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2.5 transition-colors duration-150 hover:bg-ink-3">
          <span className="flex items-center gap-1.5 font-mono text-xs text-fg">
            <span className="h-3 w-0.5 rounded-full" style={{ background: colorOf(item) }} aria-hidden />
            {item.id}
          </span>
          <Icon className="size-[18px] text-fg-3" strokeWidth={1.5} aria-hidden />
          <span className="truncate">
            <span className="text-fg">{TOOLS[item.tool].label}</span>
            <span className="ml-3 text-[13px] text-fg-3">{item.subject}</span>
          </span>
          <span className="text-[13px] text-fg-3">{SYSTEM_LABEL[SYSTEM_OF[item.tool]]}{item.source === "fixture" ? ", recorded" : ""}</span>
        </summary>
        <pre className="mx-2 mb-3 max-h-80 overflow-auto rounded-lg border border-line bg-ink-0 p-4 font-mono text-xs leading-5 whitespace-pre-wrap text-fg-2">{item.excerpt}</pre>
        <p className="mx-2 mb-3 text-xs text-fg-3">
          Observed {clock(item.observed_at)}, collected {clock(item.collected_at)}
        </p>
      </details>
    </li>
  )
}

function EvidenceList({ view, selected }: { view: InvestigationView; selected: string | null }) {
  return (
    <Section title="Evidence" aside="Secrets are redacted before anything leaves the cluster">
      <ul className="-mx-2 space-y-0.5">
        {view.evidence.map((item) => (
          <EvidenceRow key={item.id} item={item} selected={item.id === selected} />
        ))}
        {view.failedCalls.map((c) => (
          <li key={c.at} className="px-2 py-2.5 text-[13px] text-fg-3">
            {TOOLS[c.request.tool].label} returned {c.status === 'not_found' ? 'no data' : 'an error'}: {c.error_message}
          </li>
        ))}
      </ul>
    </Section>
  )
}

export function InvestigationPage({
  view,
  events,
  replay,
  onSkip,
  onBack,
}: {
  view: InvestigationView
  events: SpectraEvent[]
  replay: { recordedAt: string; playing: boolean } | null
  onSkip?: () => void
  onBack: () => void
}) {
  const [selected, setSelected] = useState<string | null>(null)
  const select: Select = (id) => {
    setSelected(null)
    requestAnimationFrame(() => setSelected(id))
  }
  const tools = useMemo(() => new Map(view.evidence.map((e) => [e.id, e.tool])), [view.evidence])
  const toolOf: ToolOf = (id) => tools.get(id)
  return (
    <div className="space-y-8">
      <header className="pt-4">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-2 text-[13px] text-fg-3 transition-colors duration-150 hover:text-fg">
          <ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden /> All investigations
        </button>
        <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[34px] leading-10 tracking-[-0.02em]">{view.app || 'Investigation'}</h1>
            <p className="mt-2 flex flex-wrap gap-x-5 text-[13px] text-fg-3">
              <span>Namespace {view.namespace}</span>
              <span>{view.model}</span>
              <span className="figure">{view.elapsedSeconds.toFixed(0)}s</span>
              <span className="figure">{view.id}</span>
            </p>
          </div>
          <StatusText status={view.status} />
        </div>
        {replay && (
          <p className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-fg-3">
            Replay of a recorded run from {new Date(replay.recordedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}. No model or cluster calls are made.
            {replay.playing && onSkip && (
              <button type="button" onClick={onSkip} className="text-fg underline decoration-line-strong underline-offset-4 hover:decoration-fg">
                Skip to the result
              </button>
            )}
          </p>
        )}
      </header>
      <Budget view={view} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <aside className="lg:sticky lg:top-6 lg:self-start">
          <Section title="Timeline">
            <div className="-mx-2">
              <Timeline events={events} onSelect={select} />
            </div>
          </Section>
        </aside>
        <div className="min-w-0 space-y-6">
          <Verdict view={view} onSelect={select} toolOf={toolOf} />
          <Hypotheses view={view} onSelect={select} toolOf={toolOf} />
          <Findings view={view} onSelect={select} toolOf={toolOf} />
          <EvidenceList view={view} selected={selected} />
        </div>
      </div>
    </div>
  )
}
