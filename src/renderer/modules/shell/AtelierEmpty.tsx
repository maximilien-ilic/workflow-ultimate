import type { Keybindings } from '../../../shared/keybindings'
import { commandRegistry } from '../palette/commands'
import { Shortcut } from '../palette/Shortcut'
import { projectPickActions, type useProjectPicker } from '../projects/use-project-picker'
import { newTerminalShortcut } from '../terminals/TerminalArea'

export function AtelierEmpty({ picker, hasSelection, keybindings }: {
  picker: ReturnType<typeof useProjectPicker>
  hasSelection: boolean
  keybindings: Keybindings
}) {
  return (
    <section className="atelier-empty" aria-labelledby="atelier-empty-title">
      <h2 id="atelier-empty-title">Aucun terminal ouvert.</h2>
      <div className="atelier-empty-actions">
        {projectPickActions.map((action) => (
          <button key={action.id} type="button" disabled={picker.pending}
            onClick={() => void picker.pick(action.mode, 'atelier')}>
            {action.title} <Shortcut binding={keybindings[action.id] ?? action.keybinding} />
          </button>
        ))}
        <button type="button" disabled={!hasSelection}
          onClick={() => commandRegistry.getCommands().find(({ id }) => id === 'terminals.new')?.run()}>
          Nouveau terminal <Shortcut binding={keybindings['terminals.new'] ?? newTerminalShortcut} />
        </button>
      </div>
    </section>
  )
}
