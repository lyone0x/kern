import { create } from 'zustand'
import type { Activity, AgentState } from '../platform/agentContract'
export const pathKey = (p: string | null) => p?.replaceAll('\\', '/').toLowerCase()
export const useAgent = create<{ session: AgentState; error: string; recoveryError: string; reviewing: boolean; lastActivity: { record: Activity; received: number } | null }>(() => ({session: { id:'', paused:false, activities:[], tasks:[], calls:[] }, error:'', recoveryError:'', reviewing:false, lastActivity:null}))
export function receiveActivity(record: Activity) {
  if (!record.id) return
  useAgent.setState(s => ({ lastActivity: { record, received: Date.now() }, session: {
    ...s.session, calls: record.status === 'running'
      ? [...(s.session.calls ?? []).filter(c => c.id !== record.id), record]
      : (s.session.calls ?? []).filter(c => c.id !== (record.callId || record.id)),
  } }))
}
export const awaitingReview = (p: string | null) => useAgent.getState().session.activities.some(a => a.status === 'staged' && pathKey(a.path) === pathKey(p))
