import { Check } from 'lucide-react'
import { platform } from '../../platform'
import { updateAction, updateLabel, useUpdate } from '../../app/updateState'
import { useAppStore } from '../../app/store'

export function UpdateControls() {
  const state = useUpdate(s => s.state)
  const preparing = useAppStore(s => s.preparingUpdate)
  if (!platform.updates || !state) return null
  const busy = state.status === 'checking' || state.status === 'downloading'
  return <div className="update-controls">
    <div className="popover-separator" role="separator" />
    <div className={`popover-row update-message ${state.status === 'error' ? 'error-text' : ''}`} title={updateLabel(state)} data-update-state={state.status} data-update-revision={state.revision}>{updateLabel(state)}</div>
    {state.status === 'downloading' && <progress className="update-progress" aria-label="更新下载进度" max={state.candidate?.size || 1} value={state.received} />}
    {busy ? <button className="popover-item" onClick={() => void updateAction('cancel')}>取消{state.status === 'checking' ? '检查' : '下载'}</button> : <>
      <button className="popover-item" onClick={() => void updateAction('check')}>检查更新</button>
      {state.candidate && state.status !== 'ready' && <button className="popover-item" onClick={() => void updateAction('download')}>下载{state.kind === 'installed' ? '安装包' : '便携 ZIP'}</button>}
      {state.status === 'ready' && <>
        {state.kind === 'installed' && <button className="popover-item" disabled={preparing} onClick={() => void useAppStore.getState().requestUpdate()}>{preparing ? '正在准备更新…' : '重启并更新'}</button>}
        <button className="popover-item" onClick={() => void updateAction('reveal')}>打开下载位置</button>
        {state.kind !== 'installed' && <div className="popover-row update-message" title="手动解压替换程序，保留 data 目录。">手动解压替换，保留 data 目录</div>}
      </>}
    </>}
    <button className="popover-item" aria-pressed={state.automatic} onClick={() => void updateAction('automatic')}>自动检查更新{state.automatic && <Check size={14} aria-label="已开启" />}</button>
  </div>
}
export function UpdateStatus() {
  const state = useUpdate(s => s.state)
  if (!state || !['available', 'downloading', 'ready', 'error'].includes(state.status)) return null
  const label = state.status === 'downloading' ? updateLabel(state) : state.status === 'ready' ? '更新包已就绪' : state.status === 'error' ? '更新未完成' : `新版 ${state.candidate?.version}`
  return <button className="status-update" title={updateLabel(state)} aria-label="查看应用更新" onClick={() => useAppStore.getState().openOverlay('about')}>{label}</button>
}
