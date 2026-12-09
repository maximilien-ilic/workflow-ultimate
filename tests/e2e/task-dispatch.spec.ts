import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { _electron, expect, test, type Locator, type Page } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wu-e2e-dispatch-'))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function launchTaskProject(setupRepo?: (repo: string) => void, env: NodeJS.ProcessEnv = {}) {
  const repo = join(dir, 'projet')
  const config = join(dir, 'config', 'workflow-ultimate')
  const workspaces = join(dir, 'worktrees')
  const promptFile = join(dir, 'prompt')
  const agent = resolve('tests/fixtures/fake-agent')
  execFileSync('git', ['init', '-qb', 'main', repo])
  execFileSync('git', [
    '-C',
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '--allow-empty',
    '-qm',
    'Initial',
  ])
  setupRepo?.(repo)
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ orcaImport: { seen: true, workspaces } }))
  const app = await _electron.launch(electronOptions(dir, {
    WU_CODEX_BIN: agent,
    WU_FAKE_AGENT_PROMPT: promptFile,
    WU_FAKE_AGENT_SCENARIO: 'question',
    ...env,
  }))
  const page = await app.firstWindow()
  const project = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  return { app, page, projectId: project.id, promptFile, workspaces }
}

async function openBoard(page: Page) {
  await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
  await page.keyboard.press('Control+Shift+K')
  return page.getByRole('region', { name: 'Tableau de tâches' })
}

async function sendToCodex(card: Locator) {
  await card.getByRole('button', { name: 'Envoyer à un agent' }).click()
  await card.getByRole('combobox', { name: 'Agent' }).selectOption('codex')
  await card.getByRole('button', { name: 'Envoyer', exact: true }).click()
}

async function sendToClaude(card: Locator) {
  await card.getByRole('button', { name: 'Envoyer à un agent' }).click()
  await card.getByRole('combobox', { name: 'Agent' }).selectOption('claude-code')
  await card.getByRole('button', { name: 'Envoyer', exact: true }).click()
}

test('envoie une tâche à Codex avec son contexte et conserve le lien vers la session', async () => {
  const { app, page, projectId, promptFile, workspaces } = await launchTaskProject()
  try {
    const [task] = await page.evaluate(
      (id) =>
        window.wu.invoke('tasks:create', {
          projectId: id,
          title: 'Tester l’envoi',
          body: '- [ ] Conserver le lien',
        }),
      projectId,
    )
    if (!task) throw new Error('Tâche de test introuvable')
    const board = await openBoard(page)
    await sendToCodex(board)
    const branch = `feat/task-${task.id}-tester-l-envoi`
    const card = board.getByRole('region', { name: 'En cours' }).getByRole('listitem').filter({ hasText: task.title })
    await expect(card.getByText(branch, { exact: true })).toBeVisible()
    await expect(card.getByText('Codex', { exact: true })).toBeVisible()
    await expect(card.getByText('attend une réponse', { exact: true })).toBeVisible()
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: /Atelier/ }).click()
    await expect(page.getByRole('tab', { name: `Codex · ${branch}` })).toBeVisible()
    await expect.poll(() => readFileSync(promptFile, 'utf8')).toContain('AGENTS.md')
    const prompt = readFileSync(promptFile, 'utf8')
    expect(prompt).toContain(task.title)
    expect(prompt).toContain(task.body)
    expect(prompt).toContain('docs/SPEC.md')
    const folder = `specs/001-${branch.replace(/^[^/]+\//, '')}`
    expect(prompt).toContain(`${folder}/progress.md`)
    // Le processus démarre sans le prompt (multiligne) en argument : il n'a reçu que ses options.
    const args = readFileSync(`${promptFile}.args`, 'utf8')
    expect(args).toContain('notify=')
    for (const line of prompt.split('\n').filter(Boolean)) expect(args).not.toContain(line)
    const worktree = join(workspaces, 'projet', branch.replace('/', '-'))
    expect(readFileSync(join(worktree, folder, 'spec.md'), 'utf8')).toContain(task.title)
    using db = new DatabaseSync(join(dir, 'data', 'workflow-ultimate', 'app.db'), { readOnly: true })
    expect(
      db
        .prepare(
          'SELECT agent_session_id, agent_branch, cwd FROM tasks JOIN agent_sessions ON agent_sessions.id = agent_session_id WHERE tasks.id = ?',
        )
        .get(task.id),
    ).toEqual({
      agent_session_id: expect.any(String),
      agent_branch: branch,
      cwd: join(workspaces, 'projet', branch.replace('/', '-')),
    })
  } finally {
    await app.close()
  }
})

test('n’envoie pas le prompt sur l’écran de confiance du dossier, puis l’envoie une fois l’écran passé', async () => {
  // Le faux CLI active le collage encadré, affiche l'écran de confiance et attend une réponse avant d'être prêt.
  const { app, page, projectId, promptFile } = await launchTaskProject(undefined, { WU_FAKE_AGENT_TRUST: '1' })
  try {
    const [task] = await page.evaluate(
      (id) => window.wu.invoke('tasks:create', { projectId: id, title: 'Dossier à approuver', body: 'Ligne 1\nLigne 2' }),
      projectId,
    )
    if (!task) throw new Error('Tâche de test introuvable')
    const board = await openBoard(page)
    await sendToCodex(board)
    const card = board.getByRole('region', { name: 'En cours' }).getByRole('listitem').filter({ hasText: task.title })
    await expect(card.getByText('attend une réponse', { exact: true })).toBeVisible()
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: /Atelier/ }).click()
    await expect(page.getByRole('tab', { name: /^Codex · / })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Agent Codex' }).getByRole('status')).toHaveText('attend une réponse')
    expect(existsSync(promptFile)).toBe(false)

    await page.getByRole('textbox', { name: 'Terminal input' }).focus()
    await page.keyboard.type('1\n')
    await expect.poll(() => (existsSync(promptFile) ? readFileSync(promptFile, 'utf8') : '')).toContain('Ligne 1\nLigne 2')
  } finally {
    await app.close()
  }
})

test('rejoue le prompt non envoyé si le terminal est ouvert après l’échec du faux CLI', async () => {
  const { app, page, projectId } = await launchTaskProject(undefined, { WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent') })
  try {
    mkdirSync(join(dir, 'home/.claude'), { recursive: true })
    writeFileSync(join(dir, 'home/.claude/settings.json'), JSON.stringify({ disableAllHooks: true }))
    const [task] = await page.evaluate(
      (id) => window.wu.invoke('tasks:create', { projectId: id, title: 'Prompt à récupérer', body: 'Texte multiligne\nà copier' }),
      projectId,
    )
    if (!task) throw new Error('Tâche de test introuvable')
    const board = await openBoard(page)
    await sendToClaude(board)
    await expect.poll(async () => {
      using db = new DatabaseSync(join(dir, 'data/workflow-ultimate/app.db'), { readOnly: true })
      return db.prepare('SELECT state FROM agent_sessions ORDER BY created_at DESC LIMIT 1').get()?.state
    }).toBe('error')

    const [session] = await page.evaluate(() => window.wu.invoke('agents:list', {}))
    if (!session?.terminalId) throw new Error('Terminal de la session en échec introuvable')
    const replay = await page.evaluate((id) => window.wu.invoke('terminal:attach', { id }), session.terminalId)
    expect(replay.data).toContain('Prompt initial non envoyé')
    expect(replay.data).toContain('Texte multiligne')
    expect(replay.data).toContain('à copier')

    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: /Atelier/ }).click()
    await expect(page.getByRole('tab', { name: /^Claude Code · / })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('transmet la vision et l’anti-vision du projet à l’agent lancé', async () => {
  const { app, page, projectId, promptFile } = await launchTaskProject((repo) => {
    mkdirSync(join(repo, 'docs'))
    writeFileSync(join(repo, 'docs', 'MISSION.md'), '## Vision\nUn atelier clair.\n\n## Anti-vision\nUne usine à gaz lente.\n')
    execFileSync('git', ['-C', repo, 'add', 'docs'])
    execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'Mission'])
  })
  try {
    await page.evaluate((id) => window.wu.invoke('tasks:create', { projectId: id, title: 'Tester la vision', body: '' }), projectId)
    const board = await openBoard(page)
    await sendToCodex(board)
    await expect(board.getByRole('region', { name: 'En cours' }).getByText('Tester la vision')).toBeVisible()
    await expect.poll(() => existsSync(promptFile)).toBe(true)
    const prompt = readFileSync(promptFile, 'utf8')
    expect(prompt).toContain('Un atelier clair.')
    expect(prompt).toContain('Une usine à gaz lente.')
    expect(prompt.indexOf('Une usine à gaz lente.')).toBeLessThan(prompt.indexOf('Tester la vision'))
  } finally {
    await app.close()
  }
})

test('évalue la tâche, laisse modifier l’effort et enregistre le choix avec la session', async () => {
  const { app, page, projectId } = await launchTaskProject()
  try {
    const [task] = await page.evaluate(
      (id) => window.wu.invoke('tasks:create', {
        projectId: id, title: 'Refonte de l’architecture', body: 'Sans perte de données',
      }),
      projectId,
    )
    if (!task) throw new Error('Tâche de test introuvable')
    const board = await openBoard(page)
    const card = board.getByRole('listitem').filter({ hasText: task.title })
    await card.getByRole('button', { name: 'Envoyer à un agent' }).click()
    await card.getByRole('combobox', { name: 'Agent' }).selectOption('codex')
    await expect(card.getByText('Tâche grande', { exact: true })).toBeVisible()
    await expect(card.getByText('Pourquoi : conception, risque élevé.', { exact: true })).toBeVisible()
    await card.getByRole('combobox', { name: 'Effort' }).selectOption('max')
    await card.getByRole('button', { name: 'Mémoriser pour grande' }).click()
    await expect.poll(() => page.evaluate(() => window.wu.invoke('prompts:routing', {}))).toMatchObject({
      routes: { codex: { large: { effort: 'max' } } },
    })
    // Un autre panneau enregistre un effort pendant que celui-ci reste ouvert avec son ancienne copie.
    await page.evaluate(() => window.wu.invoke('prompts:patchRouting', {
      routes: { 'claude-code': { small: { model: null, effort: 'low' } } }, credits: {},
    }))
    await card.getByRole('combobox', { name: 'Crédits Codex' }).selectOption('low')
    await expect.poll(() => page.evaluate(() => window.wu.invoke('prompts:routing', {}))).toMatchObject({
      routes: { codex: { large: { effort: 'max' } }, 'claude-code': { small: { effort: 'low' } } },
      credits: { codex: 'low' },
    })
    await card.getByRole('button', { name: 'Envoyer', exact: true }).click()
    await expect(board.getByRole('region', { name: 'En cours' }).getByText(task.title)).toBeVisible()
    using db = new DatabaseSync(join(dir, 'data', 'workflow-ultimate', 'app.db'), { readOnly: true })
    expect(db.prepare('SELECT model, effort, size, retries FROM agent_sessions').get())
      .toEqual({ model: null, effort: 'max', size: 'large', retries: 0 })
  } finally {
    await app.close()
  }
})

test('mémoriser l’effort préserve le modèle enregistré pour la même taille ailleurs', async () => {
  const { app, page, projectId } = await launchTaskProject()
  try {
    const [task] = await page.evaluate(id => window.wu.invoke('tasks:create', {
      projectId: id, title: 'Refonte de l’architecture', body: 'Sans perte de données',
    }), projectId)
    const board = await openBoard(page)
    const card = board.getByRole('listitem').filter({ hasText: task.title })
    await card.getByRole('button', { name: 'Envoyer à un agent' }).click()
    await card.getByRole('combobox', { name: 'Agent' }).selectOption('claude-code')
    await expect(card.getByRole('combobox', { name: 'Modèle', exact: true })).toHaveValue('opus')

    await page.evaluate(() => window.wu.invoke('prompts:patchRouting', {
      routes: { 'claude-code': { large: { model: 'sonnet', effort: 'high' } } }, credits: {},
    }))
    await card.getByRole('combobox', { name: 'Effort' }).selectOption('max')
    await card.getByRole('button', { name: 'Mémoriser pour grande' }).click()
    await expect.poll(() => page.evaluate(() => window.wu.invoke('prompts:routing', {}))).toMatchObject({
      routes: { 'claude-code': { large: { model: 'sonnet', effort: 'max' } } },
    })
    const model = card.getByRole('combobox', { name: 'Modèle', exact: true })
    await expect(model).toHaveValue('sonnet')

    await page.evaluate(() => window.wu.invoke('prompts:patchRouting', {
      routes: { 'claude-code': { large: { model: 'sonnet', effort: 'xhigh' } } }, credits: {},
    }))
    await model.selectOption('')
    await card.getByRole('button', { name: 'Mémoriser pour grande' }).click()
    await expect.poll(() => page.evaluate(() => window.wu.invoke('prompts:routing', {}))).toMatchObject({
      routes: { 'claude-code': { large: { model: null, effort: 'xhigh' } } },
    })
  } finally {
    await app.close()
  }
})

test('tient compte du label size: de l’issue importée pour proposer la taille', async () => {
  const { app, page, projectId } = await launchTaskProject()
  try {
    const [task] = await page.evaluate(
      (id) => window.wu.invoke('tasks:create', { projectId: id, title: 'Bonjour', body: '' }),
      projectId,
    )
    if (!task) throw new Error('Tâche de test introuvable')
    {
      using db = new DatabaseSync(join(dir, 'data', 'workflow-ultimate', 'app.db'))
      db.prepare('UPDATE tasks SET github_labels = ? WHERE id = ?').run(JSON.stringify(['bug', 'size:L']), task.id)
    }
    const board = await openBoard(page)
    const card = board.getByRole('listitem').filter({ hasText: task.title })
    await card.getByRole('button', { name: 'Envoyer à un agent' }).click()
    await expect(card.getByText('Tâche moyenne', { exact: true })).toBeVisible()
    await expect(card.getByText('Pourquoi : ticket size:L.', { exact: true })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('la carte affiche la PR et la CI déjà lues par la vérification de la tâche', async () => {
  const bin = join(dir, 'bin')
  const log = join(dir, 'gh.log')
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
printf '%s\n' "$*" >> "$GH_TEST_LOG"
case "$1 $2" in
  'repo view') echo '{"url":"https://github.com/example/projet"}' ;;
  'pr list')
    case "$*" in
      *--state=all*statusCheckRollup*)
        echo '[{"number":24,"title":"PR de test","url":"https://github.com/example/projet/pull/24","state":"OPEN","headRefName":"feat/task-1-verifier-la-pr","headRepository":{"nameWithOwner":"example/projet"},"statusCheckRollup":[{"status":"COMPLETED","conclusion":"SUCCESS"}]}]'
        ;;
      *) echo '[]' ;;
    esac ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 })
  const { app, page, projectId } = await launchTaskProject(
    (repo) => execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/example/projet.git']),
    { PATH: `${bin}:${process.env.PATH}`, GH_TEST_LOG: log },
  )
  try {
    await page.evaluate((projectId) => window.wu.invoke('tasks:create', {
      projectId, title: 'Vérifier la PR', body: '',
    }), projectId)
    const board = await openBoard(page)
    await sendToCodex(board)
    await expect.poll(async () => {
      const [session] = await page.evaluate(() => window.wu.invoke('agents:list', {}))
      return session?.state
    }).toBe('waiting')
    await page.evaluate(async () => {
      const [session] = await window.wu.invoke('agents:list', {})
      await window.wu.invoke('terminal:write', { id: session!.terminalId!, data: 'oui\r' })
    })
    const review = board.getByRole('region', { name: 'En revue' })
    await expect(review.getByText('PR #24', { exact: true })).toBeVisible()
    await expect(review.getByText('CI réussie', { exact: true })).toBeVisible()
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: /Atelier/ }).click()
    await openBoard(page)
    await expect(review.getByText('CI réussie', { exact: true })).toBeVisible()
    const transitionReads = readFileSync(log, 'utf8').split('\n').filter((line) => line.includes('--state=all'))
    expect(transitionReads).toHaveLength(1)
    expect(readFileSync(log, 'utf8')).not.toContain('pr checks')
  } finally {
    await app.close()
  }
})

test('limite quatre agents, réordonne les envois au clavier et reprend la file', async () => {
  const { app, page, projectId } = await launchTaskProject()
  try {
    const titles = ['Premier', 'Deuxième', 'Troisième', 'Quatrième']
    await page.evaluate(
      async ({ projectId, titles }) => {
        for (const title of titles) await window.wu.invoke('tasks:create', { projectId, title, body: '' })
      },
      { projectId, titles },
    )
    const board = await openBoard(page)
    const disclosure = board.locator('summary').filter({ hasText: 'File d’attente' })
    await disclosure.press('Enter')
    const queue = board.getByRole('region', { name: 'File d’attente' })
    const limit = queue.getByRole('spinbutton', { name: 'Agents simultanés' })
    const doing = board.getByRole('region', { name: 'En cours' })
    await expect(limit).toHaveValue('3')
    await limit.fill('2')
    await limit.press('Enter')
    for (const title of titles) {
      await sendToCodex(board.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) }))
    }
    await expect(doing.getByRole('listitem')).toHaveCount(2)
    await expect(queue.getByRole('listitem')).toHaveText([/Troisième/, /Quatrième/])
    const advance = queue.getByRole('button', { name: 'Avancer « Quatrième »' })
    await advance.press('Enter')
    await expect(queue.getByRole('listitem')).toHaveText([/Quatrième/, /Troisième/])
    await expect(advance).toBeFocused()

    const sessions = () => page.evaluate(() => window.wu.invoke('agents:list', {}))
    await expect
      .poll(async () => (await sessions()).filter(({ state }) => state === 'waiting'))
      .toHaveLength(2)
    const first = (await sessions()).find(({ cwd }) => cwd.endsWith('-premier'))
    await page.evaluate((id) => window.wu.invoke('terminal:write', { id, data: 'oui\r' }), first!.terminalId!)
    await expect(doing).toContainText('Quatrième')
    await expect(queue.getByRole('listitem')).toHaveText([/Troisième/])

    await limit.fill('3')
    await limit.press('Enter')
    await expect(doing).toContainText('Troisième')
    await expect(queue.getByRole('listitem')).toHaveCount(0)
    expect(await sessions()).toHaveLength(4)
    expect(
      JSON.parse(readFileSync(join(dir, 'config', 'workflow-ultimate', 'settings.json'), 'utf8')),
    ).toMatchObject({ maxConcurrentAgents: 3 })
  } finally {
    await app.close()
  }
})


for (const remoteDefault of [false, true]) {
  test(`choisit le commit de référence pour une nouvelle tâche (${remoteDefault ? 'branche distante trunk' : 'main locale'})`, async () => {
    let reference: string
    let unrelated: string
    const existing = join(dir, 'existant')
    const { app, page, projectId } = await launchTaskProject((repo) => {
      const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
      reference = git('rev-parse', 'main')
      git('switch', '-qc', 'sans-rapport')
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-qm', 'Sans rapport')
      unrelated = git('rev-parse', 'HEAD')
      if (remoteDefault) {
        git('update-ref', 'refs/remotes/origin/trunk', reference)
        git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')
        git('branch', '-f', 'main', unrelated)
      }
      git('worktree', 'add', '-qb', 'branche-existante', existing)
    })
    try {
      const newTask = () => page.evaluate(async (projectId) =>
        (await window.wu.invoke('tasks:create', { projectId, title: 'Tâche', body: '' })).at(-1)!.id,
      projectId)
      const fresh = await newTask()
      const previous = await newTask()
      using db = new DatabaseSync(join(dir, 'data', 'workflow-ultimate', 'app.db'))
      db.prepare('UPDATE tasks SET agent_branch = ? WHERE id = ?').run('branche-existante', previous)
      const dispatch = (id: number) => page.evaluate(({ id, projectId }) =>
        window.wu.invoke('tasks:dispatch', { id, projectId, agent: 'codex' }), { id, projectId })
      await dispatch(fresh)
      await dispatch(previous)

      const cwd = db.prepare('SELECT cwd FROM tasks JOIN agent_sessions ON agent_sessions.id = agent_session_id WHERE tasks.id = ?')
      const commit = (id: number) => {
        const row = cwd.get(id) as { cwd: string } | undefined
        return row && execFileSync('git', ['-C', row.cwd, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
      }
      await expect.poll(() => commit(previous)).toBe(unrelated!)
      expect(cwd.get(previous)).toEqual({ cwd: existing })
      await expect.poll(() => commit(fresh)).toBe(reference!)
    } finally {
      await app.close()
    }
  })
}

test('recette : chaque étape est visible, un échec de tests arrête la recette et elle se reprend', async () => {
  const { app, page, projectId } = await launchTaskProject(undefined, { WU_FAKE_AGENT_SCENARIO: 'success' })
  try {
    await page.evaluate(
      (id) => window.wu.invoke('tasks:create', { projectId: id, title: 'Recette de test', body: '' }),
      projectId,
    )
    const board = await openBoard(page)
    const card = board.getByRole('listitem').filter({ hasText: 'Recette de test' })
    await card.getByRole('button', { name: 'Lancer la recette' }).click()
    await card.getByRole('combobox', { name: 'Agent' }).selectOption('codex')
    await card.getByRole('button', { name: 'Lancer', exact: true }).click()

    const recipe = board.getByRole('region', { name: 'Recettes' })
    const steps = recipe.getByRole('list', { name: 'Étapes de la recette' })
    // Le dossier du worktree n'a pas de package.json : `npm test` échoue à l'étape des tests.
    await expect(recipe).toContainText('en échec')
    await expect(steps).toContainText('Worktree : ✓ faite')
    await expect(steps).toContainText('Agent : ✓ faite')
    await expect(steps).toContainText('Tests : ✕ en échec')
    await expect(steps).toContainText('Pull request : ○ à venir')
    await expect(recipe.getByRole('button', { name: 'Reprendre la recette' })).toBeVisible()
    await expect(recipe.getByRole('button', { name: /fusion/i })).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('recette : récupère un premier tour Codex perdu dans le même worktree après confirmation', async () => {
  const first = await launchTaskProject(undefined, { WU_FAKE_AGENT_SCENARIO: 'working' })
  const { projectId } = first
  const getAgents = (page: Page) => page.evaluate(() => window.wu.invoke('agents:list', {}))
  let previous: Awaited<ReturnType<typeof getAgents>>[number]
  try {
    await first.page.evaluate(async (id) => {
      const tasks = await window.wu.invoke('tasks:create', { projectId: id, title: 'Récupération Codex', body: '' })
      await window.wu.invoke('recipes:start', { projectId: id, taskId: tasks[0]!.id, agent: 'codex' })
    }, projectId)
    await expect.poll(async () => (await getAgents(first.page))[0]?.state).toBe('working')
    previous = (await getAgents(first.page))[0]!
    await expect.poll(async () => {
      using db = new DatabaseSync(join(dir, 'data/workflow-ultimate/app.db'), { readOnly: true })
      return db.prepare('SELECT agent_session_id FROM tasks WHERE project_id = ?').get(projectId)?.agent_session_id
    }).toBe(previous.id)
    writeFileSync(join(previous.cwd, 'travail-local.txt'), 'à conserver')
  } finally {
    await first.app.close()
  }

  // Reproduit les dernières lignes durables d’un arrêt brutal, sans lancer un deuxième agent.
  {
    using db = new DatabaseSync(join(dir, 'data/workflow-ultimate/app.db'))
    db.prepare("UPDATE agent_sessions SET state = 'working', external_id = NULL WHERE id = ?").run(previous.id)
    db.prepare("UPDATE recipe_runs SET status = 'running', step = 'agent' WHERE project_id = ?").run(projectId)
  }

  const app = await _electron.launch(electronOptions(dir, {
    WU_CODEX_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'working',
  }))
  try {
    const page = await app.firstWindow()
    const board = await openBoard(page)
    const recipe = board.getByRole('region', { name: 'Recettes' })
    const resume = recipe.getByRole('button', { name: 'Reprendre la recette' })
    await resume.click()
    await expect(recipe).toContainText('nouvelle session dans le même worktree')
    expect((await getAgents(page)).map(({ id }) => id)).toEqual([previous.id])

    await resume.click()
    await expect.poll(async () => (await getAgents(page)).length).toBe(2)
    const replacement = (await getAgents(page)).find(({ id }) => id !== previous.id)!
    expect(replacement.cwd).toBe(previous.cwd)
    expect(readFileSync(join(replacement.cwd, 'travail-local.txt'), 'utf8')).toBe('à conserver')
    await expect.poll(async () => {
      using db = new DatabaseSync(join(dir, 'data/workflow-ultimate/app.db'), { readOnly: true })
      return db.prepare('SELECT agent_session_id FROM tasks WHERE project_id = ?').get(projectId)?.agent_session_id
    }).toBe(replacement.id)
  } finally {
    await app.close()
  }
})
