import { useEffect, useState } from 'react'
import type { Mission as MissionData, Task } from '../../../shared/ipc'
import './mission.css'

const TEMPLATE = '## Vision\n…\n\n## Anti-vision\n…\n\n## Mission\n…\n\n## Boss\nTitre du jalon GitHub'

function Boss({ mission }: { mission: MissionData }) {
  const { boss, bossTitle } = mission
  if (!bossTitle) return <p>Aucun boss : ajoutez une section « Boss » avec le titre d’un jalon GitHub.</p>
  if (!boss) return <p>Jalon « {bossTitle} » introuvable sur GitHub, ou GitHub est injoignable.</p>
  const total = boss.open + boss.closed
  return (
    <>
      <p>{boss.title}</p>
      <progress className="mission-life" value={boss.open} max={Math.max(total, 1)} aria-label="Points de vie du boss" />
      <p>{total > 0 && boss.open === 0 ? 'Boss vaincu' : `${boss.open} ticket${boss.open > 1 ? 's' : ''} ouvert${boss.open > 1 ? 's' : ''} sur ${total}`}</p>
    </>
  )
}

// Vision, anti-vision, mission et boss viennent de docs/MISSION.md ; les quêtes sont les tâches « En cours ».
export function Mission({ projectId }: { projectId?: string }) {
  const [mission, setMission] = useState<MissionData | null>()
  const [quests, setQuests] = useState<Task[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    if (!projectId) return
    let current = true
    const fail = (reason: unknown) => { if (current) setError(String(reason)) }
    const loadQuests = () => void window.wu.invoke('tasks:list', { projectId })
      .then((tasks) => { if (current) setQuests(tasks.filter(({ status }) => status === 'doing')) }, fail)
    void window.wu.invoke('mission:read', { projectId }).then((data) => { if (current) setMission(data) }, fail)
    loadQuests()
    const unsubscribe = window.wu.onTasksChanged((change) => { if (change.projectId === projectId) loadQuests() })
    return () => { current = false; unsubscribe() }
  }, [projectId])

  const body = () => {
    if (!projectId) return <p>Aucun projet sélectionné.</p>
    if (error) return <p role="alert">{error}</p>
    if (mission === undefined) return <p role="status">Chargement…</p>
    if (mission === null) return (
      <div>
        <h3>Aucune mission</h3>
        <p>Créez <code>docs/MISSION.md</code> avec ces sections :</p>
        <pre>{TEMPLATE}</pre>
      </div>
    )
    return (
      <>
        <div><h3>Vision</h3><p>{mission.vision || '—'}</p></div>
        <div><h3>Anti-vision</h3><p>{mission.antiVision || '—'}</p></div>
        <div><h3>Mission</h3><p>{mission.mission || '—'}</p></div>
        <div><h3>Boss du mois</h3><Boss mission={mission} /></div>
        <div>
          <h3>Quêtes du jour</h3>
          {quests.length === 0 ? <p>Aucune tâche en cours.</p> : (
            <ul>{quests.map(({ id, title, issueNumber }) => <li key={id}>{title}{issueNumber ? ` (#${issueNumber})` : ''}</li>)}</ul>
          )}
        </div>
      </>
    )
  }

  return (
    <section className="mission-page" aria-label="Mission du projet">
      <h2 tabIndex={-1}>Mission</h2>
      {body()}
    </section>
  )
}
