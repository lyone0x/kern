import { Check, Download, RotateCw, X } from 'lucide-react'
import { platform } from '../../platform'
import { downloadPercent, updateAction, updateLabel, useUpdate } from '../../app/updateState'
import { useAppStore } from '../../app/store'

function RestartUpdateButton({ compact = false }: { compact?: boolean }) {
  const busy = useAppStore(s => s.preparingUpdate || s.updating)
  const requestUpdate = useAppStore(s => s.requestUpdate)
  return <button type="button" className={compact ? 'status-update' : 'popover-item'}
    aria-label="重启并更新" title={busy ? '正在准备更新…' : '重启 Kern 并应用已校验的更新'}
    aria-busy={busy} disabled={busy} onClick={() => void requestUpdate()}>
    {compact && <RotateCw size={14} aria-hidden="true" />}
    {compact ? '重启' : busy ? '正在准备更新…' : '重启并更新'}
  </button>
}

export function UpdateControls() {
  const state = useUpdate(s => s.state)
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
        {state.kind === 'installed' && <RestartUpdateButton />}
        <button className="popover-item" onClick={() => void updateAction('reveal')}>打开下载位置</button>
        {state.kind !== 'installed' && <div className="popover-row update-message" title="手动解压替换程序，保留 data 目录。">手动解压替换，保留 data 目录</div>}
      </>}
    </>}
    <button className="popover-item" aria-pressed={state.automatic} onClick={() => void updateAction('automatic')}>自动检查更新{state.automatic && <Check size={14} aria-label="已开启" />}</button>
  </div>
}
export function UpdateStatus() {
  const state = useUpdate(s => s.state)
  if (!state) return null
  if (state.status === 'downloading') {
    const percent = downloadPercent(state)
    return <span className="status-download" title={updateLabel(state)}>
      <span className="status-download-meter">
        <svg width="15" height="15" viewBox="0 0 20 20" role="progressbar" aria-label="更新下载进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="2" opacity=".28" />
          <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="2" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - percent} transform="rotate(-90 10 10)" />
        </svg>
        <button type="button" className="status-download-cancel" aria-label="取消下载" title="取消下载" onClick={() => void updateAction('cancel')}><X size={13} aria-hidden="true" /></button>
      </span>
      <span className="status-download-value">{percent}%</span>
    </span>
  }
  if (state.candidate && ['available','cancelled','error'].includes(state.status)) {
    const retry = state.status === 'error'
    return <button className="status-update" aria-label={retry ? '重试下载新版本' : '下载新版本'} title={`${updateLabel(state)} · 点击下载 ${state.candidate.version}`} onClick={() => void updateAction('download')}>
      <Download size={13} aria-hidden="true" />{retry ? '重试下载' : '更新'}
    </button>
  }
  if (state.status === 'ready' && state.kind === 'installed') return <RestartUpdateButton compact />
  if (state.status !== 'ready' && state.status !== 'error') return null
  return <button className={state.status === 'ready' ? 'status-update' : undefined} title={updateLabel(state)} onClick={() => useAppStore.getState().openOverlay('about')}>
    {state.status === 'ready' ? '更新包已就绪' : '更新未完成'}
  </button>
}
