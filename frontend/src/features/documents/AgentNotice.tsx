import { pathKey, useAgent } from '../../app/agentState'
import { reviewPatch, undoActivity } from '../../app/agentSync'
import type { DocumentSession } from '../../app/store'

export function AgentNotice({doc}:{doc:DocumentSession}) {
  const {session,error,reviewing}=useAgent()
  if(!doc.path)return null
  const records=session.activities.filter(a=>pathKey(a.path)===pathKey(doc.path))
  const staged=records.filter(a=>a.status==='staged').at(-1)
  if(staged)return <div className="editor-banner warning" data-agent-review={staged.id} role="status"><span>{error || 'Agent 提交了修改，当前草稿未变。'}</span><button disabled={reviewing||!!doc.agentGuard} onClick={()=>void reviewPatch(staged,true)}>接受</button><button disabled={reviewing} onClick={()=>void reviewPatch(staged,false)}>保留当前</button></div>
  const applied=records.find(a=>a.status==='applied'&&a.version===doc.version&&a.canRollback)
  return applied?<div className="editor-banner" role="status"><span>Agent 已更新这份文档。</span><button onClick={()=>void undoActivity(applied.id)}>撤回</button></div>:null
}
