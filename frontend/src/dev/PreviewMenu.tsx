import { isDirty, useAppStore } from '../app/store'
import type { PreviewScene } from '../app/store'
import { platform } from '../platform/browser'
import { Popover } from '../ui/Popover'

const scenes: { id: PreviewScene; title: string }[] = [
  { id: 'normal', title: '常规工作区' },
  { id: 'empty', title: '空白工作区' },
  { id: 'detached', title: '游离文件' },
  { id: 'large', title: '大文件源码' },
  { id: 'conflict', title: '外部修改冲突' },
  { id: 'save-error', title: '保存失败' },
]

export default function PreviewMenu() {
  const s = useAppStore()
  return <Popover open={s.overlay === 'preview'} onClose={() => s.openOverlay(null)} label="开发场景"
    anchor='[data-popover-anchor="mode"]' align="end" role="menu">
    {scenes.map(scene => <button type="button" className="popover-item" role="menuitem" key={scene.id} onClick={() => {
      if (s.tabs.some(id => isDirty(s.documents[id]) || s.documents[id].saveState === 'saving')) {
        s.notify('请先保存或关闭有修改的标签，再切换开发场景。')
        return
      }
      s.loadScene(scene.id)
    }}>{scene.title}</button>)}
    <div className="popover-separator" role="separator" />
    <button type="button" className="popover-item" role="menuitem" onClick={() => {
      platform.simulateSaveFailure()
      s.openOverlay(null)
      s.notify('下一次预览保存将失败，用于检查未保存保护。')
    }}>使下一次保存失败</button>
  </Popover>
}
