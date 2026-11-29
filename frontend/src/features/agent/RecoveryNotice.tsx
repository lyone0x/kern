import { useState } from 'react'
import { useAgent } from '../../app/agentState'
import { retryAgentRecovery } from '../../app/agentSync'

export function RecoveryNotice() {
  const error = useAgent(s => s.recoveryError), [busy, setBusy] = useState(false)
  if (!error) return null
  return <div className="editor-banner error" role="alert" data-agent-recovery><span>{error}</span><button disabled={busy} onClick={() => {
    setBusy(true); void retryAgentRecovery().finally(() => setBusy(false))
  }}>重试恢复</button></div>
}
