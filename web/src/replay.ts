import { useEffect, useMemo, useState } from 'react'
import type { SpectraEvent } from './events'

export interface ReplayEntry {
  file: string
  title: string
  description: string
  source: 'fixture' | 'live'
}

export async function listReplays(): Promise<ReplayEntry[]> {
  const response = await fetch(`${import.meta.env.BASE_URL}replays/index.json`)
  return response.ok ? response.json() : []
}

export async function loadReplay(file: string): Promise<SpectraEvent[]> {
  const response = await fetch(`${import.meta.env.BASE_URL}replays/${encodeURIComponent(file)}`)
  if (!response.ok) throw new Error(`replay ${file} not found`)
  return response.json()
}

const MIN_STEP_MS = 250
const MAX_STEP_MS = 1200

/** Reveals recorded events at their real pace, compressed so long model calls stay watchable. */
export function usePlayback(events: SpectraEvent[]) {
  const [shown, setShown] = useState(0)
  useEffect(() => setShown(events.length ? 1 : 0), [events])
  useEffect(() => {
    if (shown === 0 || shown >= events.length) return
    const gap = Date.parse(events[shown].at) - Date.parse(events[shown - 1].at)
    const timer = setTimeout(() => setShown((n) => n + 1), Math.min(Math.max(gap, MIN_STEP_MS), MAX_STEP_MS))
    return () => clearTimeout(timer)
  }, [events, shown])
  const visible = useMemo(() => events.slice(0, shown), [events, shown])
  return {
    visible,
    playing: shown < events.length,
    skip: () => setShown(events.length),
    restart: () => setShown(events.length ? 1 : 0),
  }
}
