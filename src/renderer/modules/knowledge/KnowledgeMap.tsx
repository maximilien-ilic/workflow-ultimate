import { useEffect, useId, useRef, useState } from 'react'
import { registerCommand } from '../palette/commands'

type Notice = { kind: 'status' | 'alert'; text: string }
const NO_PROJECT: Notice = { kind: 'alert', text: 'Sélectionnez d’abord un projet.' }
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

// Les deux commandes de la palette agissent sur le projet sélectionné ; le dialogue donne leur résultat.
export function KnowledgeMap({ projectId }: { projectId: string | undefined }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let request = 0
    async function run(start: string, done: string, action: (projectId: string) => Promise<unknown>) {
      const element = dialog.current
      if (!element) return
      const current = ++request
      if (!element.open) element.showModal()
      if (!projectId) return setNotice(NO_PROJECT)
      setNotice({ kind: 'status', text: start })
      setBusy(true)
      try {
        await action(projectId)
        if (current === request) setNotice({ kind: 'status', text: done })
      } catch (error) {
        // Le message d'Electron préfixe l'erreur du main ; seule la fin est utile à l'utilisateur.
        if (current === request) setNotice({ kind: 'alert', text: message(error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
      } finally {
        if (current === request) setBusy(false)
      }
    }
    const removeBuild = registerCommand({
      id: 'knowledge.build',
      title: 'Construire la carte du projet',
      run: () => void run('Construction de la carte en cours…', 'Carte construite.',
        (id) => window.wu.invoke('knowledge:build', { projectId: id })),
    })
    const removeOpen = registerCommand({
      id: 'knowledge.open',
      title: 'Ouvrir la carte du projet',
      run: () => void run('Ouverture de la carte…', 'Carte ouverte dans le navigateur.',
        (id) => window.wu.invoke('knowledge:open', { projectId: id })),
    })
    return () => {
      request++
      removeBuild()
      removeOpen()
    }
  }, [projectId])

  return (
    <dialog ref={dialog} aria-labelledby={title} onClose={() => setNotice(null)}>
      <h2 id={title}>Carte du projet</h2>
      {notice?.kind === 'status' && <p role="status">{notice.text}</p>}
      {notice?.kind === 'alert' && <p role="alert">{notice.text}</p>}
      <button type="button" onClick={() => dialog.current?.close()} disabled={busy}>
        Fermer
      </button>
    </dialog>
  )
}
