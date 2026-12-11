import { ArrowUpRight, FolderGit2, FolderOpen, FolderPlus, Map as MapIcon, Moon, Plus, Users, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { iconSize } from './icon-size'
import { agentLabel } from '../../../shared/agent-label'
import type { AgentSession } from '../../../shared/ipc'
import type { Keybindings } from '../../../shared/keybindings'
import { agentStore, startAgent } from '../agents/agent-store'
import { AgentPortrait } from '../agents/AgentPortrait'
import { AgentStateIcon } from '../agents/AgentStateIcon'
import { EveningReviewCard, MorningBriefingCard } from '../agents/BriefingCard'
import { CreditsPanel } from '../agents/CreditsPanel'
import { ScheduledPrompts } from '../agents/ScheduledPrompts'
import { useAutomation } from '../agents/use-automation'
import { useBriefing } from '../agents/use-briefing'
import '../agents/automation.css'
import { overviewShortcut, overviewTitle } from '../agents/AgentOverview'
import { sortForOverview } from '../agents/overview'
import { DecisionGates, useGates } from '../orchestration/DecisionGates'
import { commandRegistry } from '../palette/commands'
import { Shortcut } from '../palette/Shortcut'
import { projectPickActions, type useProjectPicker } from '../projects/use-project-picker'
import { selectionLabel, workspaceChoices, type Workspace } from '../projects/workspace'
import { newTerminalShortcut } from '../terminals/TerminalArea'
import { terminalStore } from '../terminals/terminal-store'
import './home.css'
import { resumedTitle } from '../agents/resumed-title'

const homeListLimit = 3
const previewActions = [
  { id: 'terminals.new', title: 'Nouveau terminal', keybinding: newTerminalShortcut },
  { id: 'agents.overview', title: overviewTitle, keybinding: overviewShortcut },
]
const actionIcons: Record<string, LucideIcon> = {
  'projects.add': FolderPlus,
  'projects.scan': FolderOpen,
  'terminals.new': Plus,
  'agents.overview': Users,
}

function ActionIcon({ id }: { id: string }) {
  const Icon = actionIcons[id]
  return Icon ? <Icon size={iconSize.small} aria-hidden="true" /> : null
}

const runCommand = (id: string) => commandRegistry.getCommands().find((command) => command.id === id)?.run()

export function Home({ picker, workspace, keybindings, explicit, onAtelier }: {
  picker: ReturnType<typeof useProjectPicker>
  workspace: Workspace
  keybindings: Keybindings
  explicit: boolean
  onAtelier: () => void
}) {
  const version = useSyncExternalStore(agentStore.subscribe, agentStore.version)
  const { tabs } = useSyncExternalStore(terminalStore.subscribe, terminalStore.get)
  const [sessions, setSessions] = useState<AgentSession[] | null>(null)
  const [readError, setReadError] = useState(false)
  const [resumeError, setResumeError] = useState('')
  const [resuming, setResuming] = useState(false)
  const automation = useAutomation()
  const briefing = useBriefing(workspace.selected?.project.id)
  const gates = useGates()
  const resumePending = useRef(false)
  const title = useRef<HTMLHeadingElement>(null)
  const eveningButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (explicit) title.current?.focus()
  }, [explicit])

  useEffect(() => {
    let current = true
    void window.wu.invoke('agents:resumable', {}).then(
      (result) => {
        if (!current) return
        setSessions(result)
        setReadError(false)
      },
      () => { if (current) setReadError(true) },
    )
    return () => { current = false }
  }, [version])

  const waiting = sortForOverview(agentStore.openPanes()).filter(([, info]) =>
    info.state === 'waiting' && !info.exited)
  const targets = new Map(workspace.targets.map((target) => [target.worktree.path, target]))
  const resumable = (sessions ?? [])
    .filter(({ cwd }) => targets.has(cwd))
    .slice(0, homeListLimit)

  const choices = workspaceChoices(workspace.groups)
  const byKey = new Map(choices.map((choice) => [choice.key, choice]))
  const recentProjects = new Map<string, (typeof choices)[number]>()
  for (const key of workspace.recent) {
    const choice = byKey.get(key)
    if (choice && !recentProjects.has(choice.projectId)) recentProjects.set(choice.projectId, choice)
  }
  const recent = [...recentProjects.values()].slice(0, homeListLimit)
  const portrait = waiting[0]?.[1] ?? (resumable[0] && { ...resumable[0], sessionId: resumable[0].id })

  async function resume(session: AgentSession, label: string) {
    if (resumePending.current) return
    resumePending.current = true
    setResuming(true)
    setResumeError('')
    try {
      const terminalId = await startAgent(session.cwd, label, { agent: session.agent, resumeOf: session.id })
      terminalStore.openAttachedTab(session.cwd, resumedTitle(label), terminalId, true)
    } catch (cause) {
      setResumeError(`Reprise impossible : ${String(cause)}`)
    } finally {
      resumePending.current = false
      setResuming(false)
    }
  }

  return (
    <section className="home-workspace" aria-labelledby="home-title">
      <header className="home-hero shell-tile">
        {portrait && <AgentPortrait {...portrait} size={82} />}
        <div>
          <h2 id="home-title" ref={title} tabIndex={-1}>Accueil</h2>
          <p>{tabs.length > 0
            ? `${tabs.length} ${tabs.length === 1 ? 'onglet de terminal ouvert' : 'onglets de terminal ouverts'}.`
            : 'Aucun terminal ouvert.'}</p>
        </div>
        <div className="home-hero-actions">
          {tabs.length > 0 && <button type="button" className="primary-action" onClick={onAtelier}>Ouvrir l’Atelier</button>}
          <button type="button" onClick={() => runCommand('city.open')}><MapIcon aria-hidden="true" size={iconSize.small} /> Voir la ville</button>
          {workspace.selected && <button type="button" ref={eveningButton} onClick={() => void briefing.review()}><Moon aria-hidden="true" size={iconSize.small} /> Bilan du soir</button>}
        </div>
      </header>
      {briefing.error && <p role="alert">{briefing.error}</p>}
      {briefing.morning && <MorningBriefingCard briefing={briefing.morning} onAcknowledge={() => void briefing.acknowledge().then(() => title.current?.focus())} />}
      {briefing.evening && <EveningReviewCard review={briefing.evening} onWrite={() => void briefing.writeEvening()}
        onClose={() => { briefing.closeEvening(); eveningButton.current?.focus() }} />}
      {(gates.gates.length > 0 || gates.error) && <div className="home-tile shell-tile">
        <DecisionGates {...gates} showProject />
      </div>}
      <div className="home-tile shell-tile">
        <section aria-labelledby="home-waiting">
          <h3 id="home-waiting">Agents en attente</h3>
          {waiting.length > 0 ? (
            <ul>
              {waiting.map(([terminalId, info]) => (
                <li key={terminalId}>
                  <button type="button" className="home-row" aria-label={`Répondre à ${info.title}`}
                    onClick={() => terminalStore.showPane(terminalId)}>
                    <AgentPortrait {...info} size={32} />
                    <strong>{info.title}</strong>
                    <span className="home-reply"><AgentStateIcon state="waiting" /> Répondre</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="home-empty">Aucun agent n’attend de réponse.</p>}
        </section>
        <section aria-labelledby="home-resume">
          <h3 id="home-resume">Reprendre une session</h3>
          {resumable.length > 0 ? (
            <ul>
              {resumable.map((session) => {
                const target = targets.get(session.cwd)!
                const label = `${agentLabel[session.agent]} · ${selectionLabel(target)}`
                return (
                  <li key={session.id}>
                    <button type="button" className="home-row" disabled={resuming}
                      aria-label={`Reprendre ${label}`} onClick={() => void resume(session, label)}>
                      <AgentPortrait sessionId={session.id} agent={session.agent} size={32} />
                      <strong>{label}</strong>
                      <ArrowUpRight aria-hidden="true" size={iconSize.small} />
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : <p className="home-empty">{sessions || readError ? 'Aucune session à reprendre.' : 'Recherche des sessions…'}</p>}
          {readError && <p role="alert">Impossible de charger les sessions.</p>}
          {resumeError && <p role="alert">{resumeError}</p>}
        </section>
      </div>
      <div className="home-tile shell-tile">
        <section aria-labelledby="home-projects">
          <h3 id="home-projects">Projets récents</h3>
          {recent.length > 0 ? (
            <ul>
              {recent.map(({ key, projectId, path, title }) => (
                <li key={projectId}>
                  <button type="button" className="home-row" onClick={() => {
                    workspace.expand(projectId, true)
                    workspace.select(path, key)
                    onAtelier()
                  }}>
                    <FolderGit2 aria-hidden="true" size={iconSize.medium} />
                    <strong>{title}</strong>
                    <ArrowUpRight aria-hidden="true" size={iconSize.small} />
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="home-empty">Les projets que vous sélectionnez apparaîtront ici.</p>}
        </section>
        <section aria-labelledby="home-start">
          <h3 id="home-start">Démarrer</h3>
          <ul>
            {projectPickActions.map((action) => (
              <li key={action.id}>
                <button type="button" className="home-row" disabled={picker.pending}
                  onClick={() => void picker.pick(action.mode, 'atelier')}>
                  <ActionIcon id={action.id} />{action.title} <Shortcut binding={keybindings[action.id] ?? action.keybinding} />
                </button>
              </li>
            ))}
            {previewActions.map((action) => (
              <li key={action.id}>
                <button type="button" className="home-row"
                  disabled={action.id === 'terminals.new' && !workspace.selected && tabs.length === 0}
                  onClick={() => runCommand(action.id)}>
                  <ActionIcon id={action.id} />{action.title} <Shortcut binding={keybindings[action.id] ?? action.keybinding} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div className="home-tile shell-tile">
        <CreditsPanel credits={automation.credits} scheduled={automation.scheduled}
          sessions={agentStore.openPanes()} onRefresh={() => void automation.refreshCredits()}
          onArm={(sessionId) => void automation.armResume(sessionId)} onCancel={(id) => void automation.cancel(id)} />
        {automation.error && <p role="alert">{automation.error}</p>}
      </div>
      <div className="home-tile shell-tile">
        <ScheduledPrompts scheduled={automation.scheduled} sessions={agentStore.openPanes()}
          onAdd={automation.add}
          onCancel={(id) => void automation.cancel(id)}
          onInterrupt={(id) => void automation.interrupt(id)} />
      </div>
    </section>
  )
}
