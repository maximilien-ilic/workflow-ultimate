import { useEffect, useState } from 'react'
import type { Mission as MissionData, MissionBoss, Task } from '../../../shared/ipc'
import './mission.css'

const TEMPLATE = '## Vision\n…\n\n## Anti-vision\n…\n\n## Mission\n…\n\n## Boss\nTitre du jalon GitHub'

// `boss` vaut undefined tant que la recherche du jalon sur GitHub n'a pas répondu.
function Boss({ bossTitle, boss }: { bossTitle: string; boss: MissionBoss | null | undefined }) {
  if (!bossTitle) return <p>Aucun boss : ajoutez une section « Boss » avec le titre d’un jalon GitHub.</p>
  if (boss === undefined) return <p role="status">Recherche du jalon « {bossTitle} »…</p>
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
// Le jalon du boss se cherche à part : une réponse lente de GitHub ne masque pas les autres cartes.
export function Mission({ projectId }: { projectId?: string }) {
  const [mission, setMission] = useState<MissionData | null>()
  const [boss, setBoss] = useState<MissionBoss | null>()
  const [quests, setQuests] = useState<Task[]>([])
  const [error, setError] = useState('')
  // Au changement de projet, rien du projet précédent ne reste affiché pendant les nouvelles lectures.
  const [shownProject, setShownProject] = useState(projectId)
  if (shownProject !== projectId) {
    setShownProject(projectId)
    setMission(undefined)
    setBoss(undefined)
    setQuests([])
    setError('')
  }

  useEffect(() => {
    if (!projectId) return
    let current = true
    const fail = (reason: unknown) => { if (current) setError(String(reason)) }
    const loadQuests = () => void window.wu.invoke('tasks:list', { projectId })
      .then((tasks) => { if (current) setQuests(tasks.filter(({ status }) => status === 'doing')) }, fail)
    // Le boss se cherche après la lecture du texte : le processus principal reprend le titre de ce même texte.
    // Une réponse arrivée après un changement de projet est ignorée : `current` est déjà faux.
    const loadBoss = () => void window.wu.invoke('mission:boss', { projectId })
      .then((data) => { if (current) setBoss(data) }, () => { if (current) setBoss(null) })
    void window.wu.invoke('mission:read', { projectId }).then((data) => {
      if (!current) return
      setMission(data)
      if (data) loadBoss()
    }, fail)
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
        <div><h3>Boss du mois</h3><Boss bossTitle={mission.bossTitle} boss={boss} /></div>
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
