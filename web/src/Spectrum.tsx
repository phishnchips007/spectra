import gsap from 'gsap'
import { useLayoutEffect, useRef } from 'react'
import type { Evidence } from './events'
import { SYSTEM_COLOR, SYSTEM_LABEL, SYSTEM_OF, colorOf } from "./ui"

const MIN_SLOTS = 8
const RULER_STEPS = 40

/**
 * The incident's spectrum: one line of light per piece of evidence, colored by where it came from.
 * Before a verdict every line stands at half height; after it, cited lines rise and the rest dim,
 * the way a spectrometer separates the lines that identify a substance from the background.
 */
export function Spectrum({
  evidence,
  cited,
  contradicting = [],
  decided,
  height = 160,
  onSelect,
}: {
  evidence: Evidence[]
  cited: string[]
  contradicting?: string[]
  decided: boolean
  height?: number
  onSelect?: (id: string) => void
}) {
  const plate = useRef<HTMLDivElement>(null)
  const ctx = useRef<gsap.Context | null>(null)
  const drawn = useRef(new Set<string>())
  const slots = Math.max(MIN_SLOTS, evidence.length)

  useLayoutEffect(() => {
    ctx.current = gsap.context(() => {}, plate)
    return () => ctx.current?.revert()
  }, [])

  useLayoutEffect(() => {
    const fresh = evidence.filter((e) => !drawn.current.has(e.id))
    fresh.forEach((e) => drawn.current.add(e.id))
    if (!fresh.length) return
    ctx.current?.add(() => {
      gsap.from(
        fresh.map((e) => `[data-line="${e.id}"]`),
        { scaleY: 0, duration: 0.6, ease: 'expo.out', stagger: 0.05 },
      )
    })
  }, [evidence])

  const systems = [...new Set(evidence.map((e) => SYSTEM_OF[e.tool]))]
  return (
    <figure className="min-w-0">
      <div ref={plate} className="relative overflow-hidden rounded-xl border border-line bg-ink-0" style={{ height }}>
        <div className="absolute inset-x-0 bottom-6 h-px bg-line-strong" aria-hidden />
        <div className="absolute inset-x-0 bottom-6 flex h-2 justify-between px-px" aria-hidden>
          {Array.from({ length: RULER_STEPS + 1 }, (_, i) => (
            <span key={i} className={`w-px bg-line-strong ${i % 5 === 0 ? 'h-2' : 'h-1'}`} />
          ))}
        </div>
        {evidence.map((e, i) => {
          const isCited = cited.includes(e.id)
          const isAgainst = contradicting.includes(e.id)
          const lift = !decided ? 0.55 : isCited ? 1 : 0.32
          const opacity = !decided || isCited ? 1 : isAgainst ? 0.7 : 0.28
          return (
            <button
              key={e.id}
              type="button"
              disabled={!onSelect}
              onClick={() => onSelect?.(e.id)}
              className="group absolute top-3 bottom-0 flex w-8 -translate-x-1/2 flex-col items-center justify-end disabled:cursor-default"
              style={{ left: `${((i + 0.5) / slots) * 100}%` }}
              aria-label={`${e.id}, ${SYSTEM_LABEL[SYSTEM_OF[e.tool]]}${isCited ? ', cited by the verdict' : ''}`}
            >
              <span className="flex w-full flex-1 items-end justify-center pb-7">
                <span
                  className="block h-full w-[3px] origin-bottom transition-[transform,opacity] duration-700 ease-(--ease-instrument)"
                  style={{ transform: `scaleY(${lift})`, opacity }}
                >
                  <span
                    data-line={e.id}
                    className="block h-full w-full origin-bottom rounded-full"
                    style={{ background: isAgainst && decided ? 'var(--color-negative)' : colorOf(e) }}
                  />
                </span>
              </span>
              <span
                className={`absolute bottom-1 font-mono text-[11px] transition-colors duration-300 ${decided && isCited ? 'text-fg' : 'text-fg-3'} group-enabled:group-hover:text-fg`}
              >
                {e.id}
              </span>
            </button>
          )
        })}
      </div>
      {systems.length > 0 && (
        <figcaption className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-fg-3">
          {systems.map((s) => (
            <span key={s} className="inline-flex items-center gap-2">
              <span className="h-3 w-0.5 rounded-full" style={{ background: SYSTEM_COLOR[s] }} aria-hidden />
              {SYSTEM_LABEL[s]}
            </span>
          ))}
          {decided && cited.length > 0 && <span className="text-fg-2">Raised lines are the evidence the verdict cites</span>}
        </figcaption>
      )}
    </figure>
  )
}
