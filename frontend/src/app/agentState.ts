import { create } from 'zustand'
import type { AgentState } from '../platform/agentContract'
export const pathKey = (p: string | null) => p?.replaceAll('\\', '/').toLowerCase()
export const useAgent = create<{ session: AgentState; error: string; reviewing: boolean }>(() => ({session: { id:'', paused:false, activities:[] }, error:'', reviewing:false}))
export const awaitingReview = (p: string | null) => useAgent.getState().session.activities.some(a => a.status === 'staged' && pathKey(a.path) === pathKey(p))
