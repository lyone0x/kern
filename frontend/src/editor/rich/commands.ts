import { commandsCtx } from '@milkdown/kit/core'
import type { Ctx } from '@milkdown/kit/ctx'
import type { Command, EditorState } from '@milkdown/kit/prose/state'
import { toggleStrongCommand, toggleEmphasisCommand, toggleInlineCodeCommand, wrapInHeadingCommand, turnIntoTextCommand, wrapInBlockquoteCommand, wrapInBulletListCommand, wrapInOrderedListCommand } from '@milkdown/kit/preset/commonmark'
import { toggleStrikethroughCommand } from '@milkdown/kit/preset/gfm'
import type { FormatCommand } from '../context'

// Two ideographic spaces survive Markdown parsing as text, not a code block.
const firstLinePrefix = '\u3000\u3000'
function firstLineIndent(add: boolean): Command {
  return (state, dispatch) => {
    const starts: number[] = []
    state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos, parent) => {
      if (parent !== state.doc || node.type.name !== 'paragraph') return false
      // Inspect actual document positions: textContent skips inline images and hard breaks.
      const prefix = node.textBetween(0, Math.min(node.content.size, firstLinePrefix.length), '', '￼')
      if (add ? prefix !== firstLinePrefix : prefix === firstLinePrefix) starts.push(pos + 1)
      return false
    })
    if (!starts.length) return false
    if (dispatch) {
      const tr = state.tr
      for (const start of starts.reverse()) {
        if (add) tr.insert(start, state.schema.text(firstLinePrefix))
        else tr.delete(start, start + firstLinePrefix.length)
      }
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}

export function richCommand(ctx: Ctx, command: FormatCommand): Command {
  const commands = ctx.get(commandsCtx)
  switch (command) {
    case 'indentFirstLine': return firstLineIndent(true)
    case 'outdentFirstLine': return firstLineIndent(false)
    case 'bold': return commands.get(toggleStrongCommand.key)()
    case 'italic': return commands.get(toggleEmphasisCommand.key)()
    case 'strike': return commands.get(toggleStrikethroughCommand.key)()
    case 'inlineCode': return commands.get(toggleInlineCodeCommand.key)()
    case 'paragraph': return commands.get(turnIntoTextCommand.key)()
    case 'quote': return commands.get(wrapInBlockquoteCommand.key)()
    case 'bulletList': return commands.get(wrapInBulletListCommand.key)()
    case 'orderedList': return commands.get(wrapInOrderedListCommand.key)()
    default: return commands.get(wrapInHeadingCommand.key)(Number(command.slice(-1)))
  }
}

export function canFormat(state: EditorState) {
  let allowed = !state.selection.$from.parent.type.spec.code && !state.selection.$to.parent.type.spec.code
  state.doc.nodesBetween(state.selection.from, state.selection.to, node => {
    if (node.type.spec.code || node.type.name === 'image') allowed = false
  })
  return allowed
}
