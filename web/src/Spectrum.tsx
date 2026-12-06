import gsap from 'gsap'
import { type PointerEvent, useLayoutEffect, useRef, useState } from 'react'
import type { Evidence } from './events'
import { reducedMotion } from './motion'
import { SYSTEM_COLOR, SYSTEM_LABEL, SYSTEM_OF, TOOLS, colorOf } from './ui'

const MIN_SLOTS = 8
const RULER_STEPS = 40
const REACH_PX = 70

/**
 * The incident's spectrum: one line of light per piece of evidence, colored by the system it came from.
 * Before a verdict every line stands at half height; after it, cited lines rise and the rest dim, the
 * way a spectrometer separates the lines that identify a substance from the background. The plate
 * answers the pointer: nearby lines lift, and a reading line names the evidence under it.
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
  const [reading, setReading] = useState<Evidence | null>(null)
  const slots = Math.max(MIN_SLOTS, evidence.length)

  useLayoutEffect(() => {
    ctx.current = gsap.context(() => {}, plate)
    return () => ctx.current?.revert()
  }, [])

  useLayoutEffect(() => {
    const fresh = evidence.filter((e) => !drawn.current.has(e.id))
    fresh.forEach((e) => drawn.current.add(e.id))
    if (!fresh.length || reducedMotion()) return
    ctx.current?.add(() => {
      gsap.from(
        fresh.map((e) => `[data-line="${e.id}"]`),
        { scaleY: 0, duration: 0.7, ease: 'expo.out', stagger: 0.06 },
      )
    })
  }, [evidence])

  // Rise and dim on the same GSAP clock as every other motion, so nothing lags or desyncs.
  const verdictKey = `${decided}|${cited.join()}|${contradicting.join()}`
  useLayoutEffect(() => {
    const q = gsap.utils.selector(plate)
    q('[data-lift]').forEach((el: HTMLElement) => {
      const state = { scaleY: Number(el.dataset.scale), opacity: Number(el.dataset.opacity) }
      if (!el.dataset.placed || reducedMotion()) {
        gsap.set(el, state) // a new line starts where it belongs; only changes animate
        el.dataset.placed = 'true'
        return
      }
      gsap.to(el, { ...state, duration: 0.8, ease: 'expo.out', overwrite: true })
    })
  }, [evidence, verdictKey])

  const point =(event: PointerEvent<HTMLDivElement>) => {
    if (!plate.current || reducedMotion()) return
    const q = gsap.utils.selector(plate)
    const box = plate.current.getBoundingClientRect()
    const x = event.clientX - box.left
    gsap.to(q('[data-crosshair]'), { x, opacity: 1, duration: 0.25, ease: 'power3.out', overwrite: true })
    let nearest: Evidence | null = null
    let best = Infinity
    evidence.forEach((e, i) => {
      const lineX = ((i + 0.5) / slots) * box.width
      const distance = Math.abs(lineX - x)
      if (distance < best) {
        best = distance
        nearest = e
      }
      const pull = Math.exp(-((distance / REACH_PX) ** 2))
      gsap.to(q(`[data-boost="${e.id}"]`), { scaleY: 1 + pull * 0.22, opacity: 0.55 + pull * 0.45, duration: 0.35, ease: 'power3.out', overwrite: true })
    })
    setReading(best < box.width / slots ? nearest : null)
  }

  const leave = () => {
    const q = gsap.utils.selector(plate)
    gsap.to(q('[data-crosshair]'), { opacity: 0, duration: 0.3, overwrite: true })
    gsap.to(q('[data-boost]'), { scaleY: 1, opacity: 1, duration: 0.8, ease: 'elastic.out(1, 0.5)', overwrite: true })
    setReading(null)
  }

  const systems = [...new Set(evidence.map((e) => SYSTEM_OF[e.tool]))]
  const citedCount = evidence.filter((e) => cited.includes(e.id)).length
  return (
    <figure className="min-w-0">
      <div className="mb-3 flex items-baseline justify-between gap-4 text-[13px]">
        <span className="text-fg-3">Evidence spectrum</span>
        <span className="figure text-fg-3">
          {reading ? (
            <span className="text-fg">
              {reading.id} {TOOLS[reading.tool].label}
            </span>
          ) : decided && citedCount ? (
            `${citedCount} of ${evidence.length} lines cited`
          ) : (
            `${evidence.length} lines`
          )}
        </span>
      </div>
      <div
        ref={plate}
        onPointerMove={point}
        onPointerLeave={leave}
        className="relative overflow-hidden rounded-xl border border-line bg-ink-0"
        style={{ height }}
      >
        <div className="absolute inset-x-0 top-[25%] h-px bg-line" aria-hidden />
        <div className="absolute inset-x-0 top-[50%] h-px bg-line" aria-hidden />
        <div className="absolute inset-x-0 bottom-6 h-px bg-line-strong" aria-hidden />
        <div className="absolute inset-x-0 bottom-6 flex h-2 justify-between px-px" aria-hidden>
          {Array.from({ length: RULER_STEPS + 1 }, (_, i) => (
            <span key={i} className={`w-px bg-line-strong ${i % 5 === 0 ? 'h-2' : 'h-1'}`} />
          ))}
        </div>
        <div
          className="absolute inset-x-0 bottom-0 h-0.5 opacity-50"
          style={{ background: 'linear-gradient(90deg, #7b4dff, #4f7dff, #2fc7d6, #4cd27a, #f5d13d, #f5913d, #ff4f4f)' }}
          aria-hidden
        />
        <div data-crosshair className="pointer-events-none absolute top-0 bottom-6 left-0 w-px bg-fg/25 opacity-0" aria-hidden />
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
                <span data-lift={e.id} data-scale={lift} data-opacity={opacity} className="block h-full w-[3px] origin-bottom">
                  <span data-boost={e.id} className="block h-full w-full origin-bottom">
                    <span
                      data-line={e.id}
                      className="block h-full w-full origin-bottom rounded-full"
                      style={{ background: isAgainst && decided ? 'var(--color-negative)' : colorOf(e) }}
                    />
                  </span>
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
          {decided && citedCount > 0 && <span className="text-fg-2">Raised lines are the evidence the verdict cites</span>}
        </figcaption>
      )}
    </figure>
  )
}
