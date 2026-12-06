// Mirrors the Python event log (spectra/graph.py). The UI is a pure function of these events,
// so a live run and a recorded replay render the same way.

export type ToolName =
  | 'get_pods'
  | 'get_pod_logs'
  | 'get_events'
  | 'get_rollout_history'
  | 'get_resource_usage'
  | 'get_app_metrics'
  | 'get_db_connections'

export type Action = 'rollback' | 'restart' | 'capacity_review' | 'manual_change' | 'none'

export interface Usage {
  model_calls: number
  tool_calls: number
  input_tokens: number
  cached_input_tokens: number
  output_tokens: number
  estimated_cost_usd: number
}

export interface Budget {
  rounds: number
  model_calls: number
  tool_calls: number
  input_tokens_per_call: number
  total_tokens: number
  seconds: number
  cost_usd: number
}

export interface ToolRequest {
  tool: ToolName
  pod: string | null
  previous: boolean | null
  window_minutes: number | null
}

export interface Evidence {
  id: string
  tool: ToolName
  source: 'fixture' | 'kubernetes' | 'prometheus' | 'postgres'
  subject: string
  observed_at: string
  collected_at: string
  data: Record<string, unknown>
  excerpt: string
}

export interface Finding {
  kind: 'symptom' | 'observation' | 'mechanism' | 'contributing_factor'
  statement: string
  evidence_ids: string[]
}

export interface Hypothesis {
  statement: string
  status: 'proposed' | 'supported' | 'refuted' | 'inconclusive'
  supporting_ids: string[]
  contradicting_ids: string[]
  missing_evidence: string[]
  rationale: string
  recommended_action: Action
}

interface Base {
  at: string
  node: string
  seq?: number
}

export type SpectraEvent = Base &
  (
    | { kind: 'started'; target: { namespace: string; app: string; scenario: string | null }; model: string; budget: Budget }
    | { kind: 'tool_call'; request: ToolRequest; status: 'ok' | 'not_found' | 'error'; evidence_id: string | null; error_message: string | null; evidence: Evidence | null }
    | { kind: 'findings'; findings: Finding[] }
    | { kind: 'model_call'; model: string; prompt_sha256: string; prompt_chars: number; usage: Usage; error: string | null }
    | { kind: 'hypotheses'; hypotheses: Hypothesis[]; downgraded: string[]; requested: ToolRequest[]; summary: string }
    | { kind: 'completed'; recommendation: Action; rounds: number; usage: Usage }
    | { kind: 'escalated'; reason: string; missing_evidence: string[]; rounds: number; usage: Usage }
    | { kind: 'failed'; error: string }
    | ({ kind: 'proposed' } & Proposal)
    | { kind: 'approval'; decision: 'approve' | 'reject'; by: string }
    | { kind: 'executed'; from_revision?: number; to_revision?: number; from_image?: string; to_image?: string; restarted_at?: string }
    | { kind: 'verification'; status: RecoveryStatus; checks: Check[] }
    | { kind: 'verified'; status: RecoveryStatus; checks: Check[]; reason?: string }
    | { kind: 'closed'; reason: string }
    | { kind: 'fix_failed'; error: string }
  )

export type Status = 'running' | 'completed' | 'escalated' | 'failed'

export interface Proposal {
  action: 'rollback' | 'restart'
  namespace: string
  deployment: string
  hypothesis: string
  evidence_ids: string[]
  why: string
}

export type RecoveryStatus = 'recovered' | 'not_recovered' | 'inconclusive'

export interface Check {
  name: string
  passed: boolean | null
  measured: string
  threshold: string
}

/** Where the fix stands after the diagnosis. */
export type FixStage = 'none' | 'proposed' | 'rejected' | 'executing' | 'verifying' | 'done' | 'closed' | 'failed'

export interface FixView {
  stage: FixStage
  proposal: Proposal | null
  executed: Extract<SpectraEvent, { kind: 'executed' }> | null
  checks: Check[]
  samples: number
  result: RecoveryStatus | null
  note: string | null
}

export interface InvestigationView {
  id: string
  app: string
  namespace: string
  scenario: string | null
  model: string
  budget: Budget | null
  startedAt: string | null
  elapsedSeconds: number
  status: Status
  round: number
  usage: Usage
  evidence: Evidence[]
  failedCalls: Extract<SpectraEvent, { kind: 'tool_call' }>[]
  findings: Finding[]
  hypotheses: Hypothesis[]
  downgraded: string[]
  summary: string
  recommendation: Action
  escalationReason: string | null
  missingEvidence: string[]
  fix: FixView
}

const emptyUsage: Usage = {
  model_calls: 0,
  tool_calls: 0,
  input_tokens: 0,
  cached_input_tokens: 0,
  output_tokens: 0,
  estimated_cost_usd: 0,
}

export function toView(id: string, events: SpectraEvent[]): InvestigationView {
  const view: InvestigationView = {
    id,
    app: '',
    namespace: '',
    scenario: null,
    model: '',
    budget: null,
    startedAt: null,
    elapsedSeconds: 0,
    status: 'running',
    round: 0,
    usage: { ...emptyUsage },
    evidence: [],
    failedCalls: [],
    findings: [],
    hypotheses: [],
    downgraded: [],
    summary: '',
    recommendation: 'none',
    escalationReason: null,
    missingEvidence: [],
    fix: { stage: 'none', proposal: null, executed: null, checks: [], samples: 0, result: null, note: null },
  }
  for (const e of events) {
    switch (e.kind) {
      case 'started':
        Object.assign(view, { app: e.target.app, namespace: e.target.namespace, scenario: e.target.scenario, model: e.model, budget: e.budget, startedAt: e.at })
        break
      case 'tool_call':
        view.usage.tool_calls += 1
        if (e.evidence) view.evidence.push(e.evidence)
        else view.failedCalls.push(e)
        break
      case 'findings':
        view.round += 1
        view.findings = e.findings
        break
      case 'model_call':
        for (const key of Object.keys(emptyUsage) as (keyof Usage)[]) {
          if (key !== 'tool_calls') view.usage[key] += e.usage[key]
        }
        break
      case 'hypotheses':
        Object.assign(view, { hypotheses: e.hypotheses, downgraded: e.downgraded, summary: e.summary })
        break
      case 'completed':
        Object.assign(view, { status: 'completed', recommendation: e.recommendation, usage: e.usage, round: e.rounds })
        break
      case 'escalated':
        Object.assign(view, { status: 'escalated', escalationReason: e.reason, missingEvidence: e.missing_evidence, usage: e.usage, round: e.rounds })
        break
      case 'failed':
        Object.assign(view, { status: 'failed', escalationReason: e.error })
        break
      case 'proposed': {
        const { at: _at, node: _node, seq: _seq, kind: _kind, ...proposal } = e
        Object.assign(view.fix, { stage: 'proposed', proposal })
        break
      }
      case 'approval':
        view.fix.stage = e.decision === 'approve' ? 'executing' : 'rejected'
        break
      case 'executed':
        Object.assign(view.fix, { stage: 'verifying', executed: e })
        break
      case 'verification':
        view.fix.checks = e.checks
        view.fix.samples += 1
        break
      case 'verified':
        Object.assign(view.fix, { stage: 'done', checks: e.checks.length ? e.checks : view.fix.checks, result: e.status, note: e.reason ?? null })
        break
      case 'closed':
        if (view.fix.stage !== 'rejected') view.fix.stage = 'closed'
        view.fix.note = e.reason
        break
      case 'fix_failed':
        Object.assign(view.fix, { stage: 'failed', note: e.error })
        break
    }
  }
  if (view.startedAt && events.length) {
    view.elapsedSeconds = (Date.parse(events[events.length - 1].at) - Date.parse(view.startedAt)) / 1000
  }
  return view
}
