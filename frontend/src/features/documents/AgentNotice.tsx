import { pathKey, useAgent } from '../../app/agentState'
import { retryAgentRecovery, reviewPatch, undoActivity } from '../../app/agentSync'
import type { DocumentSession } from '../../app/store'

export function AgentNotice({doc}:{doc:DocumentSession}) {
  const {session,error,reviewing}=useAgent()
  if(!doc.path)return null
  const records=session.activities.filter(a=>pathKey(a.path)===pathKey(doc.path))
  const pending=records.filter(a=>a.status==='staged'), staged=pending.at(-1)
  const task=session.tasks?.find(t=>t.id===staged?.taskId)
  const summary=`${task?.name ?? 'Agent'} ${staged?.recovered ? '建议已恢复，请重新审阅。' : '提交了修改，当前草稿未变。'}${pending.length>1?` 另有 ${pending.length-1} 项待审阅。`:''}`
  if(staged)return <div className="editor-banner warning" data-agent-review={staged.id} role="status"><span title={summary}>{staged.recoveryError || error || summary}</span>{staged.recoveryError && <button disabled={reviewing} onClick={() => void retryAgentRecovery()}>重试恢复</button>}<button disabled={reviewing||!!doc.agentGuard||!!staged.recoveryError} onClick={()=>void reviewPatch(staged,true)}>接受</button><button disabled={reviewing} onClick={()=>void reviewPatch(staged,false)}>保留当前</button></div>
  const applied=records.find(a=>a.status==='applied'&&a.version===doc.version&&a.canRollback)
  return applied?<div className="editor-banner" role="status"><span>Agent 已更新这份文档。</span><button onClick={()=>void undoActivity(applied.id)}>撤回</button></div>:null
}
