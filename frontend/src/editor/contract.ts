export interface Heading { id: string; level: number; text: string; position: number }
export interface EditorViewport { anchor: number; head: number; scrollRatio: number; scrollTop?: number }
export interface EditorHandle {
  context(target: HTMLElement, point?: { x: number; y: number }): import('./context').EditorContext | null
  getMarkdown(): string
  insertImage(src: string): void
  setDropPoint?(x: number, y: number): void
  resolveImage(token: string, src: string | null): boolean
  focus(): void
  captureView(): EditorViewport
  restoreView(viewport: EditorViewport): void
  scrollToLine?(line: number): void
  scrollToHeading(position: number): void
  firstVisiblePosition?(): number
  find(query: string, caseSensitive: boolean, backwards?: boolean): number
  replace(query: string, replacement: string, caseSensitive: boolean, all: boolean): void
}
