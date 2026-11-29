import { followActivity } from './agentSpace'
import { platform } from '../platform'
import { appError } from '../platform/contract'
import type { Activity, Probe } from '../platform/agentContract'
import { isDirty, useAppStore } from './store'
import { pathKey, useAgent, receiveActivity } from './agentState'
const current = () => useAppStore.getState()
const lookup = (p: string) => current().tabs.map(id => current().documents[id]).find(d => pathKey(d.path) === pathKey(p))
export const reportAgent = (err: unknown) => { const msg = appError(err).message; useAgent.setState({error: msg}); current().notify(msg) }
let revision = 0
export async function loadAgent() {
  if (!platform.agent) return
  const req = ++revision
  try {
    const session = await platform.agent.state()
    if (req === revision) useAgent.setState({ session, recoveryError: '' })
  } catch (error) { if (req === revision) useAgent.setState({ recoveryError: appError(error).message }); throw error }
}
export async function retryAgentRecovery() {
  try { await platform.agent?.retryRecovery(); await loadAgent(); useAgent.setState({ error: '' }) } catch (error) { reportAgent(error) }
}
export async function archiveTask(id: string, archived: boolean) {
  try { await platform.agent?.archive(id, archived); await loadAgent(); return true } catch (error) { reportAgent(error); return false }
}
export function startAgentSync() {
  const api = platform.agent; if (!api) return () => {}
  let closed = false, off: (() => void) | undefined
  const probe = (p: Probe) => {
    if (closed) return
    const s = current(), d = lookup(p.path)
    const busy = s.startup !== 'ready' || s.closingWindow || s.fileOperation || s.closeRequest || (d && (d.saveState === 'saving' || d.assetPending || d.externalChecking || d.externalDeleted || d.externalError || d.externalContent !== undefined || (s.composing && s.activeId === d.id)))
    const kind = busy ? 'busy' : !d ? 'unopened' : isDirty(d) ? 'dirty' : s.activeId === d.id ? 'active' : 'background'
    if (d && !busy) useAppStore.setState(s => ({documents:{...s.documents,[d.id]:{...s.documents[d.id],agentGuard:p.id}}}))
    void api.answer(p.id,kind,d?.version ?? '').catch(reportAgent)
  }
  const release = async (p: Probe) => {
    if (closed) return
    try { await loadAgent() } catch(e) { reportAgent(e) }
    const d = lookup(p.path)
    if (d?.agentGuard === p.id) useAppStore.setState(s => ({documents:{...s.documents,[d.id]:{...s.documents[d.id],agentGuard:undefined}}}))
  }
  void api.listen({probe,release,activity(a){ if(closed)return
    receiveActivity(a)
    followActivity(a)
    if (a.status === 'applied') { const d = lookup(a.path); if(d) void current().refreshDocument(d.id) }
    void loadAgent().catch(reportAgent)
  }}).then(stop => { if(closed)stop();else {off=stop;void loadAgent().catch(reportAgent)} }).catch(reportAgent)
  return () => {closed=true;off?.()}
}
export async function reviewPatch(a: Activity, accept: boolean) {
  const api=platform.agent, d=lookup(a.path);if(!api || useAgent.getState().reviewing || (accept && !d))return
  useAgent.setState({reviewing:true,error:''})
  try {
    if(accept && d) {
      if(!d.version || d.agentGuard || d.externalChecking || d.externalContent!==undefined || d.externalError || d.externalDeleted || d.saveState==='saving' || d.assetPending || current().composing)throw Error('请先等待编辑或处理外部修改。')
      const text=await api.merge(a.id,d.version,d.content)
      const live=lookup(a.path)
      if(!live || current().documents[d.id]!==d || live.id!==d.id || current().composing || current().closingWindow || current().fileOperation)throw Error('草稿已变化，请重新审阅；未覆盖新输入。')
      current().applyReviewedDraft(d.id,text)
    }
    await api.finish(a.id,accept)
    useAgent.setState({ reviewing: false })
    await loadAgent()
  } catch(e){reportAgent(e)} finally{useAgent.setState({reviewing:false})}
}
export async function pauseAgent(taskId?: string) {
  const api = platform.agent; if (!api) return
  try {
    const session = useAgent.getState().session
    if (taskId) await api.pauseTask(taskId, !session.tasks?.find(task => task.id === taskId)?.paused)
    else await api.pause(!session.paused)
    await loadAgent()
  } catch (error) { reportAgent(error) }
}
export async function undoActivity(id:string){try{useAgent.setState({error:''});await platform.agent?.undo(id);await loadAgent()}catch(e){reportAgent(e)}}
