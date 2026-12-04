import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { registerCommand } from '../palette/commands'
import { Button, Input } from './design-primitives'

export function NtfySettings() {
  const dialog = useRef<HTMLDialogElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const urlInput = useRef<HTMLInputElement>(null)
  const title = useId()
  const [busy, setBusy] = useState(false)
  const [hasToken, setHasToken] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => registerCommand({
    id: 'shell.ntfy',
    title: 'Notifications ntfy',
    async run() {
      const element = dialog.current
      if (!element || element.open) return
      form.current?.reset()
      setHasToken(false)
      setError('')
      setBusy(true)
      element.showModal()
      try {
        const saved = await window.wu.invoke('settings:getNtfy', {})
        if (urlInput.current) urlInput.current.value = saved?.url ?? ''
        setHasToken(saved?.hasToken ?? false)
      } catch {
        setError('Impossible de lire les réglages ntfy.')
      } finally {
        setBusy(false)
        if (element.open) urlInput.current?.focus()
      }
    },
  }), [])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = event.currentTarget.elements
    const url = (fields.namedItem('url') as HTMLInputElement).value.trim()
    const tokenInput = fields.namedItem('token') as HTMLInputElement
    const token = tokenInput.value.trim()
    tokenInput.value = ''
    const clearToken = (fields.namedItem('clearToken') as HTMLInputElement | null)?.checked
    setError('')
    setBusy(true)
    try {
      await window.wu.invoke('settings:setNtfy', url ? { url, token: token || undefined, clearToken } : null)
      dialog.current?.close()
    } catch {
      setError('Enregistrement impossible. Vérifiez l’URL du sujet (HTTPS ou boucle locale) et le jeton.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby={title}
      onCancel={(event) => { if (busy) event.preventDefault() }}
      onClose={() => form.current?.reset()}>
      <h2 id={title}>Notifications ntfy</h2>
      <form ref={form} onSubmit={(event) => void save(event)}>
        <fieldset disabled={busy} className="grid gap-2">
          <label className="grid gap-1">
            URL du sujet ntfy
            <Input ref={urlInput} name="url" type="url" maxLength={2048} />
          </label>
          <p>Pour désactiver les notifications ntfy, laissez l’URL vide.</p>
          <label className="grid gap-1">
            Jeton ntfy (facultatif)
            <Input name="token" type="password" autoComplete="new-password" maxLength={512} />
          </label>
          {hasToken && <label><input name="clearToken" type="checkbox" /> Supprimer le jeton enregistré</label>}
          <div className="flex gap-2">
            <Button type="submit" className="primary-action">Enregistrer</Button>
            <Button onClick={() => dialog.current?.close()}>Fermer</Button>
          </div>
        </fieldset>
        {error && <p role="alert">{error}</p>}
      </form>
    </dialog>
  )
}
