import { commandsCtx } from '@milkdown/kit/core'
import type { Ctx } from '@milkdown/kit/ctx'
import type { Command, EditorState } from '@milkdown/kit/prose/state'
import { toggleStrongCommand, toggleEmphasisCommand, toggleInlineCodeCommand, wrapInHeadingCommand, turnIntoTextCommand, wrapInBlockquoteCommand, wrapInBulletListCommand, wrapInOrderedListCommand } from '@milkdown/kit/preset/commonmark'
import { toggleStrikethroughCommand } from '@milkdown/kit/preset/gfm'
import type { FormatCommand } from '../context'

export function richCommand(ctx: Ctx, command: FormatCommand): Command {
  const commands = ctx.get(commandsCtx)
  switch (command) {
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
