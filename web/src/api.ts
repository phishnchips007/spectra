import type { Action, SpectraEvent } from './events'

export interface Health {
  live: boolean
  faults: boolean
  fixtures: string[]
}

export interface Service {
  name: string
  version: string
  desired: number
  ready: number
  updating: boolean
}

export interface HistoryEntry {
  id: string
  started_at: string
  target: { namespace: string; app: string; scenario: string | null }
  model: string
  status: 'running' | 'completed' | 'escalated' | 'failed'
  recommendation: Action
  cost_usd: number | null
  fix: 'proposed' | 'closed' | 'fix_failed' | 'recovered' | 'not_recovered' | 'inconclusive' | null
}

export class Unauthorized extends Error {}

const PASSCODE_KEY = 'spectra-passcode'
export const passcode = {
  get: () => sessionStorage.getItem(PASSCODE_KEY),
  set: (value: string) => sessionStorage.setItem(PASSCODE_KEY, value),
  clear: () => sessionStorage.removeItem(PASSCODE_KEY),
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Spectra-Passcode': passcode.get() ?? '', ...init.headers },
  })
  if (response.status === 401) {
    passcode.clear()
    throw new Unauthorized('passcode required')
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(typeof body.detail === 'string' ? body.detail : `request failed (${response.status})`)
  }
  return response.json()
}

/** Null when no API is reachable: the site is the static replay build. */
export async function getHealth(): Promise<Health | null> {
  try {
    const response = await fetch('/api/health')
    const type = response.headers.get('content-type') ?? ''
    return response.ok && type.includes('application/json') ? response.json() : null
  } catch {
    return null
  }
}

export const getServices = () => request<Service[]>('/services')
export const getHistory = () => request<HistoryEntry[]>('/investigations')
export const startInvestigation = (body: { app: string } | { fixture: string }) =>
  request<{ id: string }>('/investigations', { method: 'POST', body: JSON.stringify(body) })
export const decideFix = (id: string, decision: 'approve' | 'reject') =>
  request<{ decision: string }>(`/investigations/${id}/approval`, { method: 'POST', body: JSON.stringify({ decision }) })
export const injectFault = (scenario: 'L1' | 'L2' | 'reset') =>
  request<{ version: string }>(`/faults/${scenario}`, { method: 'POST' })

// Mirrors TERMINAL_KINDS in spectra/store.py: a live run is over once one of these arrives.
const TERMINAL = new Set<SpectraEvent['kind']>(['escalated', 'failed', 'closed', 'verified', 'fix_failed'])

export function streamEvents(id: string, onEvent: (event: SpectraEvent) => void): () => void {
  const source = new EventSource(`/api/investigations/${id}/events`)
  let lastSeq = 0 // EventSource reconnects on its own and the server replays from the start
  source.onmessage = (message) => {
    const event = JSON.parse(message.data) as SpectraEvent
    if ((event.seq ?? 0) <= lastSeq) return
    lastSeq = event.seq ?? lastSeq
    onEvent(event)
    if (TERMINAL.has(event.kind)) source.close()
  }
  return () => source.close()
}
