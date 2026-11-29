import type { Activity, AgentPort, AgentState, Probe } from './agentContract'
const api = () => import('../../bindings/github.com/lyone0x/kern/internal/service/agentservice')
export const desktopAgent: AgentPort = {
  retryRecovery: async () => (await api()).RetryRecovery(),
  archive: async (id, archived) => (await api()).ArchiveTask(id, archived),
  state: async (): Promise<AgentState> => (await api()).GetSessionState(),
  inspect: async id => (await api()).InspectActivity(id),
  authorizeTakeover: async id => (await api()).TakeOverToHuman(id),
  pauseTask: async (id, v) => (await api()).SetTaskPaused(id, v),
  pause: async v => (await api()).SetPaused(v), undo: async id => (await api()).RollbackActivity(id),
  merge: async (id, version, draft) => (await api()).MergePatch(id, version, draft),
  finish: async (id, accepted) => (await api()).FinishPatch(id, accepted),
  answer: async (id, kind, version) => (await api()).AnswerProbe(id, {kind,version}),
  async listen(h) { const { Events } = await import('@wailsio/runtime'); const off = [
    Events.On('agent:probe', e => h.probe(e.data as Probe)), Events.On('agent:release', e => h.release(e.data as Probe)),
    Events.On('agent:activity', e => h.activity(e.data as Activity)),
  ]; return () => off.forEach(stop => stop()) },
}
