import {
  ArrowLeft,
  Brain,
  CircleAlert,
  CircleCheck,
  CircleX,
  FileSearch,
  Flag,
  Lightbulb,
  ListTree,
  Microscope,
  Play,
  ScanSearch,
  SkipForward,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Evidence, InvestigationView, SpectraEvent } from './events'
import { ACTIONS, Badge, EvidenceChip, FINDING_KINDS, Section, StatusPill, TOOLS, clock, formatTokens } from './ui'

function Meter({ label, value, limit, display }: { label: string; value: number; limit: number; display: string }) {
  const share = limit ? Math.min(value / limit, 1) : 0
  const bar = share > 0.85 ? 'bg-amber-400' : 'bg-gradient-to-r from-cyan-400 to-violet-400'
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-slate-500">{label}</span>
        <span className="font-mono text-slate-200 tabular-nums">{display}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/5" role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={limit}>
        <div className={`h-full rounded-full transition-[width] duration-700 ${bar}`} style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  )
}

function BudgetMeter({ view }: { view: InvestigationView }) {
  const b = view.budget
  if (!b) return null
  const u = view.usage
  const tokens = u.input_tokens + u.output_tokens
  return (
    <div className="panel grid grid-cols-2 gap-x-6 gap-y-4 p-5 sm:grid-cols-5">
      <Meter label="Rounds" value={view.round} limit={b.rounds} display={`${view.round} / ${b.rounds}`} />
      <Meter label="Model calls" value={u.model_calls} limit={b.model_calls} display={`${u.model_calls} / ${b.model_calls}`} />
      <Meter label="Tool calls" value={u.tool_calls} limit={b.tool_calls} display={`${u.tool_calls} / ${b.tool_calls}`} />
      <Meter label="Tokens" value={tokens} limit={b.total_tokens} display={`${formatTokens(tokens)} / ${formatTokens(b.total_tokens)}`} />
      <Meter label="Est. cost" value={u.estimated_cost_usd} limit={b.cost_usd} display={`$${u.estimated_cost_usd.toFixed(4)}`} />
    </div>
  )
}

function timelineEntry(e: SpectraEvent) {
  switch (e.kind) {
    case 'started':
      return { icon: Play, tone: 'text-cyan-300', title: 'Investigation started', detail: `${e.target.namespace}/${e.target.app} · ${e.model}` }
    case 'tool_call': {
      const tool = TOOLS[e.request.tool]
      return e.evidence
        ? { icon: tool.icon, tone: 'text-sky-300', title: tool.label, detail: e.evidence.subject, evidenceId: e.evidence.id }
        : { icon: tool.icon, tone: 'text-slate-500', title: `${tool.label}: no data`, detail: e.error_message ?? e.status }
    }
    case 'findings':
      return { icon: Microscope, tone: 'text-violet-300', title: 'Analyzers ran', detail: `${e.findings.length} findings from code, no AI` }
    case 'model_call':
      return e.error
        ? { icon: CircleX, tone: 'text-rose-300', title: 'Model call failed', detail: e.error }
        : { icon: Brain, tone: 'text-fuchsia-300', title: `${e.model} reasoned`, detail: `${formatTokens(e.usage.input_tokens + e.usage.output_tokens)} tokens · $${e.usage.estimated_cost_usd.toFixed(4)}` }
    case 'hypotheses': {
      const asked = e.requested.map((r) => TOOLS[r.tool].label).join(', ')
      const downgraded = e.downgraded.length ? ` · ${e.downgraded.length} downgraded by the support rule` : ''
      return { icon: Lightbulb, tone: 'text-amber-200', title: `${e.hypotheses.length} hypotheses`, detail: (asked ? `asked for: ${asked}` : 'no more evidence needed') + downgraded }
    }
    case 'completed':
      return { icon: CircleCheck, tone: 'text-emerald-300', title: 'Root cause supported', detail: ACTIONS[e.recommendation] }
    case 'escalated':
      return { icon: CircleAlert, tone: 'text-amber-300', title: 'Escalated to a human', detail: e.reason }
    case 'failed':
      return { icon: CircleX, tone: 'text-rose-300', title: 'Investigation failed', detail: e.error }
  }
}

function Timeline({ events, onSelect }: { events: SpectraEvent[]; onSelect: (id: string) => void }) {
  const start = events.length ? Date.parse(events[0].at) : 0
  return (
    <ol className="relative space-y-1 before:absolute before:top-2 before:bottom-2 before:left-[15px] before:w-px before:bg-white/10">
      {events.map((e, i) => {
        const entry = timelineEntry(e)
        const Icon = entry.icon
        const body = (
          <>
            <span className={`relative z-10 mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-panel ring-1 ring-white/10 ${entry.tone}`}>
              <Icon className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-sm font-medium text-slate-200">{entry.title}</span>
                <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">+{((Date.parse(e.at) - start) / 1000).toFixed(1)}s</span>
              </span>
              <span className="block truncate text-xs text-slate-500">{entry.detail}</span>
            </span>
            {'evidenceId' in entry && entry.evidenceId && <span className="mt-1 font-mono text-xs text-cyan-300">{entry.evidenceId}</span>}
          </>
        )
        return (
          <li key={`${e.at}-${i}`} className="animate-rise">
            {'evidenceId' in entry && entry.evidenceId ? (
              <button type="button" onClick={() => onSelect(entry.evidenceId!)} className="flex w-full items-start gap-3 rounded-xl p-1.5 text-left transition-colors hover:bg-white/[0.03]">
                {body}
              </button>
            ) : (
              <div className="flex items-start gap-3 p-1.5">{body}</div>
            )}
          </li>
        )
      })}
    </ol>
  )
}

function Verdict({ view, onSelect }: { view: InvestigationView; onSelect: (id: string) => void }) {
  const supported = view.hypotheses.find((h) => h.status === 'supported')
  if (view.status === 'running') {
    return (
      <div className="panel flex items-center gap-4 p-6">
        <ScanSearch className="size-8 animate-pulse text-cyan-300" aria-hidden />
        <div>
          <p className="font-medium text-slate-200">Collecting evidence and testing hypotheses</p>
          <p className="text-sm text-slate-500">Every claim must cite evidence from at least two different tools.</p>
        </div>
      </div>
    )
  }
  const escalated = view.status !== 'completed'
  return (
    <div className={`panel relative overflow-hidden p-6 ${escalated ? 'ring-1 ring-amber-400/20' : 'ring-1 ring-emerald-400/20'}`}>
      <div className={`pointer-events-none absolute -top-24 -right-24 size-64 rounded-full blur-3xl ${escalated ? 'bg-amber-400/10' : 'bg-emerald-400/10'}`} />
      <p className={`text-xs font-semibold tracking-[0.2em] uppercase ${escalated ? 'text-amber-300' : 'text-emerald-300'}`}>
        {escalated ? 'Escalated: not enough evidence for a root cause' : 'Root cause'}
      </p>
      {supported && !escalated ? (
        <>
          <p className="mt-3 text-xl leading-snug font-medium text-white text-balance">{supported.statement}</p>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-500">Cited evidence</span>
            {supported.supporting_ids.map((id) => (
              <EvidenceChip key={id} id={id} onSelect={onSelect} />
            ))}
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-900">
              <Flag className="size-4" aria-hidden />
              Recommended: {ACTIONS[view.recommendation]}
            </span>
            <span className="text-xs text-slate-500">Read-only so far. Nothing runs without a human approval.</span>
          </div>
        </>
      ) : (
        <>
          <p className="mt-3 text-lg font-medium text-white">{view.escalationReason}</p>
          {view.missingEvidence.length > 0 && (
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-400">
              {view.missingEvidence.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {view.summary && <p className="mt-5 border-t border-line pt-4 text-sm leading-relaxed text-slate-400">{view.summary}</p>}
    </div>
  )
}

function Hypotheses({ view, onSelect }: { view: InvestigationView; onSelect: (id: string) => void }) {
  if (!view.hypotheses.length) return null
  return (
    <Section title="Competing hypotheses" icon={Lightbulb} aside={<span className="text-xs text-slate-500">only one may be supported</span>}>
      <ul className="space-y-3">
        {view.hypotheses.map((h) => (
          <li key={h.statement} className="animate-rise rounded-xl border border-line bg-white/[0.02] p-4">
            <div className="flex items-start justify-between gap-3">
              <p className="text-sm leading-relaxed text-slate-200">{h.statement}</p>
              <Badge status={h.status} />
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">{h.rationale}</p>
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
              {h.supporting_ids.length > 0 && <span className="mr-1 text-slate-500">supports</span>}
              {h.supporting_ids.map((id) => (
                <EvidenceChip key={id} id={id} onSelect={onSelect} />
              ))}
              {h.contradicting_ids.length > 0 && <span className="mr-1 ml-3 text-slate-500">contradicts</span>}
              {h.contradicting_ids.map((id) => (
                <EvidenceChip key={id} id={id} tone="rose" onSelect={onSelect} />
              ))}
              <span className="ml-auto text-slate-500">{ACTIONS[h.recommended_action]}</span>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function Findings({ view, onSelect }: { view: InvestigationView; onSelect: (id: string) => void }) {
  if (!view.findings.length) return null
  const order = ['symptom', 'mechanism', 'observation', 'contributing_factor'] as const
  return (
    <Section title="Findings from code" icon={ListTree} aside={<span className="text-xs text-slate-500">deterministic analyzers</span>}>
      <div className="grid gap-5 md:grid-cols-2">
        {order.map((kind) => {
          const items = view.findings.filter((f) => f.kind === kind)
          if (!items.length) return null
          return (
            <div key={kind}>
              <h3 className={`mb-2 text-xs font-semibold tracking-wider uppercase ${FINDING_KINDS[kind].tone}`}>{FINDING_KINDS[kind].label}</h3>
              <ul className="space-y-2">
                {items.map((f) => (
                  <li key={f.statement} className="flex items-start gap-2 text-sm leading-snug text-slate-300">
                    <span className="flex shrink-0 gap-1 pt-0.5">
                      {f.evidence_ids.map((id) => (
                        <EvidenceChip key={id} id={id} onSelect={onSelect} />
                      ))}
                    </span>
                    <span className="break-words">{f.statement}</span>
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

function EvidenceItem({ item, selected }: { item: Evidence; selected: boolean }) {
  const ref = useRef<HTMLLIElement>(null)
  const tool = TOOLS[item.tool]
  const Icon = tool.icon
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [selected])
  return (
    <li ref={ref} id={`evidence-${item.id}`} className={`rounded-xl border bg-white/[0.02] ${selected ? 'animate-flash border-cyan-400/50' : 'border-line'}`}>
      <details open={selected} className="group">
        <summary className="flex cursor-pointer list-none items-center gap-3 p-3">
          <span className="font-mono text-sm text-cyan-300">{item.id}</span>
          <Icon className="size-4 text-slate-500" aria-hidden />
          <span className="text-sm text-slate-200">{tool.label}</span>
          <span className="truncate text-xs text-slate-500">{item.subject}</span>
          <span className="ml-auto shrink-0 rounded-md bg-white/5 px-2 py-0.5 text-[11px] text-slate-400">{item.source}</span>
        </summary>
        <pre className="max-h-80 overflow-auto border-t border-line p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-slate-400">{item.excerpt}</pre>
        <p className="border-t border-line px-3 py-2 text-[11px] text-slate-500">observed {clock(item.observed_at)} · collected {clock(item.collected_at)}</p>
      </details>
    </li>
  )
}

function EvidenceExplorer({ view, selected }: { view: InvestigationView; selected: string | null }) {
  return (
    <Section title="Evidence" icon={FileSearch} aside={<span className="text-xs text-slate-500">secrets redacted before anything leaves the cluster</span>}>
      <ul className="space-y-2">
        {view.evidence.map((item) => (
          <EvidenceItem key={item.id} item={item} selected={item.id === selected} />
        ))}
        {view.failedCalls.map((c) => (
          <li key={c.at} className="rounded-xl border border-dashed border-line p-3 text-sm text-slate-500">
            {TOOLS[c.request.tool].label}: {c.status === 'not_found' ? 'no data' : 'error'} ({c.error_message})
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
  const select = (id: string) => {
    setSelected(null)
    requestAnimationFrame(() => setSelected(id))
  }
  return (
    <div className="space-y-6">
      {replay && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-400/20 bg-violet-400/[0.06] px-4 py-2.5 text-sm text-violet-200">
          <span>
            Replay of a recorded run on {new Date(replay.recordedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}. No model or cluster calls are made.
          </span>
          {replay.playing && onSkip && (
            <button type="button" onClick={onSkip} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-violet-100 hover:bg-violet-400/10">
              <SkipForward className="size-4" aria-hidden /> Skip to result
            </button>
          )}
        </div>
      )}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-300">
            <ArrowLeft className="size-4" aria-hidden /> All investigations
          </button>
          <h1 className="text-3xl font-semibold tracking-tight text-white">{view.app || 'Investigation'}</h1>
          <p className="mt-1 font-mono text-xs text-slate-500">
            {view.id} · {view.namespace} · {view.model} · {view.elapsedSeconds.toFixed(0)}s
          </p>
        </div>
        <StatusPill status={view.status} />
      </header>
      <BudgetMeter view={view} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <aside className="lg:sticky lg:top-6 lg:self-start">
          <Section title="Timeline" icon={Play}>
            <Timeline events={events} onSelect={select} />
          </Section>
        </aside>
        <div className="min-w-0 space-y-6">
          <Verdict view={view} onSelect={select} />
          <Hypotheses view={view} onSelect={select} />
          <Findings view={view} onSelect={select} />
          <EvidenceExplorer view={view} selected={selected} />
        </div>
      </div>
    </div>
  )
}
