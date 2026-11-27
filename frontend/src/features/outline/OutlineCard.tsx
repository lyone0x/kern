import { List } from 'lucide-react'
import { useAppStore } from '../../app/store'
import type { Heading } from '../../editor/contract'

export function OutlineCard({ headings, activeHeading, onSelect }: { headings: Heading[]; activeHeading: string | null; onSelect(heading: Heading): void }) {
  const open = useAppStore(s => s.rightOpen)
  return <aside className={`inset-card outline-card ${open ? '' : 'pane-hidden'}`} aria-label="文档大纲">
    <div className="panel-header"><strong>大纲</strong><span className="count-badge">{headings.length}</span></div>
    <nav className="outline-list" aria-label="章节导航">
      {headings.length ? headings.map(heading => <button key={heading.id} className={activeHeading === heading.id ? 'selected' : ''} style={{ paddingLeft: 10 + (heading.level - 1) * 13 }} onClick={() => onSelect(heading)} title={heading.text}><span>{heading.text || '未命名标题'}</span></button>)
        : <div className="pane-empty"><List size={23} /><p>暂无标题</p><span>写下标题后，<br />章节会出现在这里。</span></div>}
    </nav>
    <div className="outline-footer"><span>H1 – H4</span><span>章节导航</span></div>
  </aside>
}
