import {
  Activity,
  Boxes,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleX,
  Database,
  FileText,
  GitCommitVertical,
  Gauge,
  type LucideIcon,
  MemoryStick,
  ScrollText,
} from 'lucide-react'
import type { ReactNode } from 'react'
import type { Action, Finding, Hypothesis, Status, ToolName } from './events'

export const TOOLS: Record<ToolName, { label: string; icon: LucideIcon }> = {
  get_pods: { label: 'Pods', icon: Boxes },
  get_pod_logs: { label: 'Pod logs', icon: ScrollText },
  get_events: { label: 'Kubernetes events', icon: Activity },
  get_rollout_history: { label: 'Rollout history', icon: GitCommitVertical },
  get_resource_usage: { label: 'Memory usage', icon: MemoryStick },
  get_app_metrics: { label: 'App metrics', icon: Gauge },
  get_db_connections: { label: 'DB connections', icon: Database },
}

export const ACTIONS: Record<Action, string> = {
  rollback: 'Roll back the release',
  restart: 'Restart the pods',
  capacity_review: 'Review capacity',
  manual_change: 'Change a setting',
  none: 'No action',
}

export const FINDING_KINDS: Record<Finding['kind'], { label: string; tone: string }> = {
  symptom: { label: 'Symptoms', tone: 'text-rose-300' },
  observation: { label: 'Observations', tone: 'text-sky-300' },
  mechanism: { label: 'Failure mechanism', tone: 'text-violet-300' },
  contributing_factor: { label: 'What changed', tone: 'text-amber-300' },
}

const HYPOTHESIS_STYLE: Record<Hypothesis['status'], string> = {
  supported: 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30',
  proposed: 'bg-amber-400/10 text-amber-300 ring-amber-400/30',
  refuted: 'bg-rose-400/10 text-rose-300 ring-rose-400/30',
  inconclusive: 'bg-slate-400/10 text-slate-300 ring-slate-400/30',
}

export function Badge({ status }: { status: Hypothesis['status'] }) {
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ring-1 ring-inset ${HYPOTHESIS_STYLE[status]}`}>
      {status}
    </span>
  )
}

const STATUS_STYLE: Record<Status, { label: string; className: string; icon: LucideIcon }> = {
  running: { label: 'Investigating', className: 'bg-cyan-400/10 text-cyan-300 ring-cyan-400/30', icon: CircleDashed },
  completed: { label: 'Root cause found', className: 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30', icon: CircleCheck },
  escalated: { label: 'Escalated to a human', className: 'bg-amber-400/10 text-amber-300 ring-amber-400/30', icon: CircleAlert },
  failed: { label: 'Failed', className: 'bg-rose-400/10 text-rose-300 ring-rose-400/30', icon: CircleX },
}

export function StatusPill({ status }: { status: Status }) {
  const { label, className, icon: Icon } = STATUS_STYLE[status]
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium ring-1 ring-inset ${className}`}>
      <Icon className={`size-4 ${status === 'running' ? 'animate-spin [animation-duration:2.5s]' : ''}`} aria-hidden />
      {label}
    </span>
  )
}

export function EvidenceChip({ id, tone = 'cyan', onSelect }: { id: string; tone?: 'cyan' | 'rose'; onSelect: (id: string) => void }) {
  const colors =
    tone === 'cyan'
      ? 'bg-cyan-400/10 text-cyan-300 ring-cyan-400/25 hover:bg-cyan-400/20'
      : 'bg-rose-400/10 text-rose-300 ring-rose-400/25 hover:bg-rose-400/20'
  return (
    <button
      type="button"
      onClick={() => onSelect(id)}
      className={`rounded-md px-1.5 py-0.5 font-mono text-xs ring-1 ring-inset transition-colors ${colors}`}
      aria-label={`Show evidence ${id}`}
    >
      {id}
    </button>
  )
}

export function Section({ title, icon: Icon = FileText, aside, children }: { title: string; icon?: LucideIcon; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel p-5">
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold tracking-wide text-slate-200">
          <Icon className="size-4 text-slate-500" aria-hidden />
          {title}
        </h2>
        {aside}
      </header>
      {children}
    </section>
  )
}

export function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
