import {
  Activity,
  Boxes,
  Database,
  GitCommitVertical,
  Gauge,
  type LucideIcon,
  MemoryStick,
  ScrollText,
} from 'lucide-react'
import type { ReactNode } from 'react'
import type { Action, Evidence, Finding, Hypothesis, Status, ToolName } from './events'

export const TOOLS: Record<ToolName, { label: string; icon: LucideIcon }> = {
  get_pods: { label: 'Pods', icon: Boxes },
  get_pod_logs: { label: 'Pod logs', icon: ScrollText },
  get_events: { label: 'Kubernetes events', icon: Activity },
  get_rollout_history: { label: 'Rollout history', icon: GitCommitVertical },
  get_resource_usage: { label: 'Memory usage', icon: MemoryStick },
  get_app_metrics: { label: 'App metrics', icon: Gauge },
  get_db_connections: { label: 'Database connections', icon: Database },
}

export const ACTIONS: Record<Action, string> = {
  rollback: 'Roll back the release',
  restart: 'Restart the pods',
  capacity_review: 'Review capacity',
  manual_change: 'Change a setting',
  none: 'No action',
}

export const FINDING_KINDS: Record<Finding['kind'], string> = {
  symptom: 'Symptoms',
  mechanism: 'Failure mechanism',
  observation: 'Observations',
  contributing_factor: 'What changed',
}

export type System = 'kubernetes' | 'prometheus' | 'postgres'

/** Which system a tool reads, whether the evidence was live or recorded. */
export const SYSTEM_OF: Record<ToolName, System> = {
  get_pods: 'kubernetes',
  get_pod_logs: 'kubernetes',
  get_events: 'kubernetes',
  get_rollout_history: 'kubernetes',
  get_resource_usage: 'prometheus',
  get_app_metrics: 'prometheus',
  get_db_connections: 'postgres',
}

/** System colors are the only hues in the interface; they appear in the spectrum and evidence ticks. */
export const SYSTEM_COLOR: Record<System, string> = {
  kubernetes: 'var(--color-src-kubernetes)',
  prometheus: 'var(--color-src-prometheus)',
  postgres: 'var(--color-src-postgres)',
}

export const SYSTEM_LABEL: Record<System, string> = {
  kubernetes: 'Kubernetes API',
  prometheus: 'Prometheus',
  postgres: 'Postgres',
}

export const colorOf = (e: Pick<Evidence, 'tool'>) => SYSTEM_COLOR[SYSTEM_OF[e.tool]]

const HYPOTHESIS_TONE: Record<Hypothesis['status'], string> = {
  supported: 'text-positive',
  proposed: 'text-fg-2',
  refuted: 'text-negative',
  inconclusive: 'text-fg-3',
}

export function HypothesisStatus({ status }: { status: Hypothesis['status'] }) {
  return <span className={`shrink-0 text-[13px] capitalize ${HYPOTHESIS_TONE[status]}`}>{status}</span>
}

const STATUS: Record<Status, { label: string; tone: string }> = {
  running: { label: 'Investigating', tone: 'text-sodium' },
  completed: { label: 'Root cause found', tone: 'text-positive' },
  escalated: { label: 'Handed to an engineer', tone: 'text-fg' },
  failed: { label: 'Failed', tone: 'text-negative' },
}

export function StatusText({ status }: { status: Status }) {
  const { label, tone } = STATUS[status]
  return (
    <span className={`inline-flex items-center gap-2 text-[13px] ${tone}`}>
      {status === 'running' && (
        <span className="relative flex size-2" aria-hidden>
          <span className="absolute inset-0 animate-ping rounded-full bg-sodium/60" />
          <span className="relative size-2 rounded-full bg-sodium" />
        </span>
      )}
      {label}
    </span>
  )
}

/** The signature: an evidence ID led by a spectral tick in its source color. */
export function EvidenceTick({ id, tool, contradicts = false, onSelect }: {
  id: string
  tool?: ToolName
  contradicts?: boolean
  onSelect: (id: string) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(id)}
      className={`inline-flex h-6 items-center gap-1.5 rounded-md px-1.5 font-mono text-xs transition-colors duration-150 hover:bg-ink-3 ${contradicts ? 'text-negative' : 'text-fg'}`}
      aria-label={`${contradicts ? 'Contradicting' : 'Show'} evidence ${id}`}
    >
      <span
        className={`h-3 w-0.5 rounded-full ${contradicts ? 'opacity-60' : ''}`}
        style={{ background: tool ? colorOf({ tool }) : 'var(--color-fg-3)' }}
        aria-hidden
      />
      {id}
    </button>
  )
}

export function Section({ title, aside, children, className = '' }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`surface p-6 ${className}`}>
      <header className="mb-4 flex items-baseline justify-between gap-4">
        <h2 className="text-[15px]">{title}</h2>
        {aside && <span className="text-[13px] text-fg-3">{aside}</span>}
      </header>
      {children}
    </section>
  )
}

export function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

export function formatCost(usd: number): string {
  return `$${usd.toFixed(4)}`
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

const ISO_TIME = /\b\d{4}-\d{2}-\d{2}T(\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:\+00:00|Z)?/g

/** Shows machine timestamps in recorded text as a time of day: 2026-12-06T06:24:09+00:00 becomes 06:24:09. */
export function readable(text: string): string {
  return text.replace(ISO_TIME, '$1')
}
