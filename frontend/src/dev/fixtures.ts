import type { DocumentPayload, MountedDir } from '../platform/contract'

export const mountedDirs: MountedDir[] = [
  { id: 'notes', name: '个人笔记', path: 'D:\\Notes', collapsed: false },
  { id: 'work', name: '项目文档', path: 'D:\\Work\\kern', collapsed: false },
]

const architecture = `# Kern 轻量双引擎架构设计

Kern 基于 \`Wails v3\` 与 \`Go\` 构建，融合 **Typora** 的所见即所得写作体验与 **轻工作区** 的文件组织。常用目录留在左侧，临时打开的文档也有自己的标签。

## 双引擎混动分工

日常写作由 \`ProseMirror\` 支撑。代码块、按下 \`Ctrl+/\` 切换的源码视图，以及较大的文档，交给 \`CodeMirror 6\`。Markdown 文件始终留在你选择的位置。

| 编辑场景 | 承接引擎 | 关键能力 |
| :--- | :--- | :--- |
| 日常写作 | Milkdown / ProseMirror | 原位编辑、任务列表、GFM 表格 |
| 正文代码块 | CodeMirror 6 | 语法高亮、语言切换、复制 |
| 源码与大文件 | CodeMirror 6 | 行号、查找替换、虚拟滚动 |

## 写作与文件各司其职

> 笔记属于普通文件夹。移除一个挂载目录，只解除固定关系，不删除文件。

在桌面版本中，文件读写、目录监听和图片落盘由 Go 处理。编辑器负责写作，工作区负责把文档组织在一起。

### 文档读取接口

\`\`\`go
package document

// 文档通过标准 Markdown 在磁盘与编辑器之间流转。
type DocumentPayload struct {
    Path      string
    Content   string
    SizeBytes int64
    ForceCM6  bool
}
\`\`\`

## 下一次写作，从这里继续

- [x] 保留浅色与深色两套实心主题
- [x] 同屏查看多个常用目录
- [ ] 接入桌面文件保存与会话恢复
- [ ] 接入图片粘贴与外部文件监听

### 记下一个想法

你可以直接修改这篇示例，试试标题、表格和任务清单。浏览器预览中的修改仅保留在当前页面内存中。

#### 一个更小的标题

大纲显示到第四级，点击即可回到相应章节。
`

const release = `# 发布前的最后一遍检查

先把每天都要使用的界面做顺手，再接入真实文件与系统能力。

## 界面与交互

- [x] 三栏卡片与两套主题
- [x] 文件标签与快速打开
- [ ] Windows 高 DPI 下的窗口控制
- [ ] 全部编辑扩展的内容往返验证

## 文件可靠性

| 场景 | 预期行为 |
| --- | --- |
| 未保存时关闭标签 | 可以保存、不保存或取消 |
| 文件在外部修改 | 保留本地编辑并提示选择 |
| 磁盘写入失败 | 继续保留未保存内容 |

> 这是一份预览文档，勾选状态只用于界面演示。
`

const detached = `# 一份临时打开的说明

这份文件位于 \`C:\\Downloads\\README.md\`，没有归属到左侧已挂载的目录。

## 自由打开，随时固定

可以只读完这一份文档，也可以通过上方的「固定所在目录」把 Downloads 加入轻工作区。

### 文档仍在原处

固定目录不搬移文件，移除目录也不删除文件。
`

export function createFixtures(): DocumentPayload[] {
  const make = (id: string, name: string, path: string, content: string, forceCM6 = false): DocumentPayload => ({
    id, name, path, content, forceCM6, sizeBytes: new TextEncoder().encode(content).length, modTime: 0,
  })
  const log = '# system-log.md\n\n## 启动记录\n\n' + Array.from({ length: 5200 }, (_, i) =>
    `[${String(i + 1).padStart(5, '0')}] INFO document=notes.md operation=read status=ok`,
  ).join('\n')
  return [
    make('arch', '架构设计.md', 'D:\\Notes\\架构设计.md', architecture),
    make('release', '发布清单.md', 'D:\\Work\\kern\\发布清单.md', release),
    make('detached', 'README.md', 'C:\\Downloads\\README.md', detached),
    make('log', 'system-log.md', 'D:\\Work\\kern\\system-log.md', log, true),
  ]
}
