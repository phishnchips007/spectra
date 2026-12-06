import { Check as CheckIcon, Circle, LoaderCircle, Minus, X } from 'lucide-react'
import { decideFix } from './api'
import { useOwnerAction } from './Controls'
import type { Check, FixView, ToolName } from './events'
import { EvidenceTick, Section } from './ui'

const RESULT = {
  recovered: { title: 'Recovered', tone: 'text-positive', line: 'Every check held for the whole window. The fix is confirmed by measurement, not assumed.' },
  not_recovered: { title: 'Not recovered', tone: 'text-negative', line: 'At least one check failed. The incident is still open and needs an engineer.' },
  inconclusive: { title: 'Inconclusive', tone: 'text-fg', line: 'Some measurements were missing, so recovery could not be confirmed either way.' },
}

const VERB = { rollback: 'Roll back', restart: 'Restart' }

function CheckRow({ check, pending }: { check: Check; pending: boolean }) {
  const Icon = check.passed === true ? CheckIcon : check.passed === false ? X : pending ? Circle : Minus
  const tone = check.passed === true ? 'text-positive' : check.passed === false ? 'text-negative' : 'text-fg-3'
  return (
    <li className="animate-rise grid grid-cols-[18px_minmax(0,1fr)_auto] items-baseline gap-x-3 py-3">
      <Icon className={`size-[18px] translate-y-1 ${tone}`} strokeWidth={1.5} aria-label={check.passed === true ? 'passing' : check.passed === false ? 'failing' : 'no data yet'} />
      <span className="min-w-0">
        <span className="text-fg">{check.name}</span>
        <span className="block text-[13px] text-fg-3">Needs {check.threshold}</span>
      </span>
      <span className={`figure text-right text-[13px] ${check.passed === false ? 'text-negative' : 'text-fg-2'}`}>{check.measured}</span>
    </li>
  )
}

export function FixPanel({
  fix,
  investigationId,
  toolOf,
  onSelect,
}: {
  fix: FixView
  investigationId: string | null
  toolOf: (id: string) => ToolName | undefined
  onSelect: (id: string) => void
}) {
  const { run, busy, error, dialog } = useOwnerAction()
  const { proposal } = fix
  if (fix.stage === 'none') return null
  if (!proposal) {
    return fix.note ? (
      <Section title="The fix" className="animate-rise">
        <p className="text-fg-2">{fix.note}</p>
      </Section>
    ) : null
  }
  const decide = (decision: 'approve' | 'reject') => investigationId && run(decision, async () => void (await decideFix(investigationId, decision)))
  const result = fix.result ? RESULT[fix.result] : null
  return (
    <section className="surface animate-rise p-6" aria-live="polite">
      <header className="flex flex-wrap items-baseline justify-between gap-4">
        <h2 className="text-[15px]">The fix</h2>
        <span className="text-[13px] text-fg-3">Runs as spectra-remediator, which can only patch deployments in {proposal.namespace}</span>
      </header>

      <p className="mt-5 text-[19px] leading-[28px] text-fg">
        {VERB[proposal.action]} {proposal.deployment}
        {fix.executed?.to_image && (
          <span className="figure ml-3 text-[15px] text-fg-3">
            {fix.executed.from_image} to {fix.executed.to_image}
          </span>
        )}
      </p>
      <p className="mt-3 max-w-2xl text-fg-2">{proposal.why}</p>
      <div className="mt-3 flex flex-wrap items-center gap-1 text-[13px]">
        <span className="mr-1 text-fg-3">Targets the supported cause, backed by</span>
        {proposal.evidence_ids.map((id) => (
          <EvidenceTick key={id} id={id} tool={toolOf(id)} onSelect={onSelect} />
        ))}
      </div>

      {fix.stage === 'proposed' && investigationId && (
        <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-line pt-6">
          <button
            type="button"
            disabled={!!busy}
            onClick={() => decide('approve')}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-sodium px-5 text-[14px] font-medium text-sodium-ink transition-[filter,transform] duration-150 hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
          >
            {busy === 'approve' && <LoaderCircle className="size-4 animate-spin" strokeWidth={1.5} aria-hidden />}
            Approve the {proposal.action}
          </button>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => decide('reject')}
            className="inline-flex h-10 items-center rounded-lg border border-line bg-ink-2 px-5 text-[14px] text-fg transition-[background-color,border-color,transform] duration-150 hover:border-line-strong hover:bg-ink-3 active:scale-[0.98] disabled:opacity-50"
          >
            Reject
          </button>
          <span className="text-[13px] text-fg-3">Nothing changes in the cluster until you approve.</span>
        </div>
      )}
      {fix.stage === 'proposed' && !investigationId && <p className="mt-6 border-t border-line pt-6 text-[13px] text-fg-3">In a live run, an engineer approves or rejects this here.</p>}

      {fix.stage === 'rejected' && <p className="mt-6 border-t border-line pt-6 text-fg-2">{fix.note ?? 'Rejected. Nothing in the cluster was changed.'}</p>}

      {(fix.stage === 'executing' || fix.stage === 'verifying' || fix.stage === 'done') && (
        <div className="mt-6 border-t border-line pt-6">
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            {result ? (
              <p className={`text-[19px] leading-[28px] ${result.tone}`}>{result.title}</p>
            ) : (
              <p className="inline-flex items-center gap-2 text-fg">
                <LoaderCircle className="size-4 animate-spin text-sodium" strokeWidth={1.5} aria-hidden />
                {fix.stage === 'executing' ? `Running the ${proposal.action}` : 'Watching the system recover'}
              </p>
            )}
            <span className="figure text-[13px] text-fg-3">{fix.samples ? `${fix.samples} readings` : 'waiting for the rollout'}</span>
          </div>
          {result && <p className="mt-2 text-fg-2">{fix.note ?? result.line}</p>}
          {fix.checks.length > 0 && (
            <ul className="mt-4 divide-y divide-line border-t border-line">
              {fix.checks.map((c) => (
                <CheckRow key={c.name} check={c} pending={!result} />
              ))}
            </ul>
          )}
        </div>
      )}

      {fix.stage === 'failed' && <p className="mt-6 border-t border-line pt-6 text-negative">The fix could not run: {fix.note}</p>}
      {error && (
        <p className="mt-4 text-[14px] text-negative" role="status">
          {error}
        </p>
      )}
      {dialog}
    </section>
  )
}
