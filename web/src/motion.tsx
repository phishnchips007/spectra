import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { SplitText } from 'gsap/SplitText'
import { type ElementType, useLayoutEffect, useRef, useState } from 'react'

gsap.registerPlugin(ScrollTrigger, SplitText)

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Text whose words rise into place from behind a mask, once, on mount or when scrolled into view.
 * Every word is real text from the start, so a paused or skipped animation never shows anything but the words.
 */
export function RevealWords({
  text,
  as: Tag = 'p',
  className,
  onScroll = false,
  delay = 0,
}: {
  text: string
  as?: ElementType
  className?: string
  onScroll?: boolean
  delay?: number
}) {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (!ref.current || reducedMotion()) return
    const ctx = gsap.context(() => {
      const split = SplitText.create(ref.current, { type: 'words', mask: 'words' })
      gsap.from(split.words, {
        yPercent: 110,
        duration: 0.8,
        delay,
        ease: 'expo.out',
        stagger: 0.025,
        scrollTrigger: onScroll ? { trigger: ref.current, start: 'top 85%', once: true } : undefined,
      })
    })
    return () => ctx.revert()
  }, [text, onScroll, delay])
  return (
    <Tag ref={ref} className={className}>
      {text}
    </Tag>
  )
}

/** A number that glides to each new value instead of jumping. */
export function useTweenedNumber(value: number, duration = 0.6): number {
  const [shown, setShown] = useState(value)
  const state = useRef({ v: value })
  useLayoutEffect(() => {
    if (reducedMotion()) {
      setShown(value)
      return
    }
    const tween = gsap.to(state.current, {
      v: value,
      duration,
      ease: 'power3.out',
      onUpdate: () => setShown(state.current.v),
    })
    return () => {
      tween.kill()
    }
  }, [value, duration])
  return shown
}

/** Fade and rise each matching child the first time it scrolls into view. */
export function useScrollReveal<T extends HTMLElement>(ready: unknown, selector = '[data-reveal]') {
  const root = useRef<T>(null)
  useLayoutEffect(() => {
    if (!root.current || reducedMotion()) return
    const ctx = gsap.context(() => {
      gsap.set(selector, { opacity: 0, y: 24 })
      ScrollTrigger.batch(selector, {
        start: 'top 92%',
        once: true,
        onEnter: (batch) => gsap.to(batch, { opacity: 1, y: 0, duration: 0.8, ease: 'expo.out', stagger: 0.08, overwrite: true }),
      })
    }, root)
    return () => ctx.revert()
  }, [ready, selector])
  return root
}

/** True while the media query matches, so hidden layouts are not rendered at all. */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => matchMedia(query).matches)
  useLayoutEffect(() => {
    const list = matchMedia(query)
    const update = () => setMatches(list.matches)
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [query])
  return matches
}
