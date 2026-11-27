import { EditorView } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'

export const codeTheme = [
  EditorView.theme({
    '&': { backgroundColor: 'var(--card)', color: 'var(--text)', height: '100%' },
    '.cm-content': { fontFamily: "'JetBrains Mono', 'Cascadia Code', monospace", caretColor: 'var(--accent)' },
    '.cm-scroller': { fontFamily: "'JetBrains Mono', 'Cascadia Code', monospace", lineHeight: '24px', overflow: 'auto' },
    '.cm-gutters': { backgroundColor: 'var(--code-bg)', color: 'var(--gutter-idle)', borderRight: '1px solid var(--border-subtle)' },
    '.cm-activeLineGutter': { backgroundColor: 'var(--hover)', color: 'var(--gutter-active)' },
    '.cm-activeLine': { backgroundColor: 'var(--hover)' },
    '&.cm-focused': { outline: 'none' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--selection)' },
    '.cm-cursor': { borderLeftColor: 'var(--accent)' },
    '.cm-searchMatch': { backgroundColor: 'var(--find-hl)', outline: '1px solid var(--warning-border)' },
    '.cm-searchMatch-selected': { backgroundColor: 'var(--selection)' },
    '.cm-panels': { color: 'var(--text)', backgroundColor: 'var(--popup)' },
    '.cm-panel.cm-search input': { background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '4px' },
  }),
  syntaxHighlighting(HighlightStyle.define([
    { tag: tags.keyword, color: 'var(--syn-keyword)' },
    { tag: [tags.typeName, tags.className], color: 'var(--syn-type)' },
    { tag: [tags.string, tags.special(tags.string)], color: 'var(--syn-string)' },
    { tag: [tags.number, tags.bool, tags.null], color: 'var(--syn-number)' },
    { tag: tags.comment, color: 'var(--syn-comment)' },
    { tag: [tags.function(tags.variableName), tags.heading], color: 'var(--syn-func)' },
    { tag: [tags.meta, tags.tagName], color: 'var(--syn-decorator)' },
    { tag: [tags.propertyName, tags.attributeName], color: 'var(--syn-prop)' },
    { tag: tags.strong, fontWeight: '700' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.link, color: 'var(--accent)', textDecoration: 'underline' },
  ])),
]
