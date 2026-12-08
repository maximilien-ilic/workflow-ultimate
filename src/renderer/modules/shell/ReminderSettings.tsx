import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { MAX_REMINDER_MINUTES, MIN_REMINDER_MINUTES, type RemindersSettings } from '../../../shared/reminders'
import { registerCommand } from '../palette/commands'
import { Button, Input } from './design-primitives'

export function ReminderSettings() {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [values, setValues] = useState<RemindersSettings | null>(null)

  useEffect(() => registerCommand({
    id: 'shell.reminders',
    title: 'Rappels intelligents',
    async run() {
      const element = dialog.current
      if (!element || element.open) return
      setError('')
      setValues(null)
      setBusy(true)
      element.showModal()
      try {
        setValues(await window.wu.invoke('settings:getReminders', {}))
      } catch {
        setError('Impossible de lire les réglages des rappels.')
      } finally {
        setBusy(false)
      }
    },
  }), [])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!values) return
    setError('')
    setBusy(true)
    try {
      await window.wu.invoke('settings:setReminders', values)
      dialog.current?.close()
    } catch {
      setError(`Enregistrement impossible : les délais vont de ${MIN_REMINDER_MINUTES} à ${MAX_REMINDER_MINUTES} minutes.`)
    } finally {
      setBusy(false)
    }
  }

  const delay = (label: string, key: 'stallMinutes' | 'waitingMinutes') => (
    <label className="grid gap-1">
      {label}
      <Input type="number" min={MIN_REMINDER_MINUTES} max={MAX_REMINDER_MINUTES} step={1} required
        value={values?.[key] ?? ''} onChange={(event) => setValues((previous) => previous && { ...previous, [key]: Number(event.target.value) })} />
    </label>
  )

  return (
    <dialog ref={dialog} aria-labelledby={title} onCancel={(event) => { if (busy) event.preventDefault() }}>
      <h2 id={title}>Rappels intelligents</h2>
      <form onSubmit={(event) => void save(event)}>
        <fieldset disabled={busy || !values} className="grid gap-2">
          <p>Une notification seulement quand un agent attend une réponse depuis trop longtemps, ou quand rien n’avance sur les quêtes en cours.</p>
          <label>
            <input type="checkbox" checked={values?.enabled ?? false}
              onChange={(event) => setValues((previous) => previous && { ...previous, enabled: event.target.checked })} /> Activer les rappels
          </label>
          {delay('Agent en attente d’une réponse (minutes)', 'waitingMinutes')}
          {delay('Aucune avancée sur les quêtes (minutes)', 'stallMinutes')}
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
