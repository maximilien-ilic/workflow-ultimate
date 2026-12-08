import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, expect, type Page } from '@playwright/test'
import axe from 'axe-core'
import { electronOptions, test } from './electron-profile'

const MILESTONE = '{"title":"Après la v1","url":"https://github.com/example/projet/milestone/2","closed":3,"open":5}'
const ISSUE_PAGE = '{"count":1,"issues":[{"number":12,"title":"Ajouter le tableau","body":"","state":"open","url":"https://github.com/example/projet/issues/12","labels":[]}]}'

// Faux gh : le dépôt, une issue importée et un jalon ouvert. Le filtre jq de l'appli est déjà « appliqué ».
function fakeGh(dir: string, milestone = MILESTONE) {
  writeFileSync(join(dir, 'gh'), `#!/bin/sh
case "$1 $2" in
  'repo view') echo '{"nameWithOwner":"example/projet","url":"https://github.com/example/projet"}' ;;
  'api --hostname')
    case "$4" in
      repos/example/projet/issues*) echo '${ISSUE_PAGE}' ;;
      repos/example/projet/milestones*) echo '${milestone}' ;;
      *) exit 2 ;;
    esac ;;
  *) exit 2 ;;
esac
`, { mode: 0o700 })
}

// Violations sérieuses ou critiques d'axe dans le panneau ; le contraste est aussi un critère AA.
async function violationsIn(page: Page, selector: string) {
  await page.evaluate((source) => (0, eval)(source), axe.source)
  return page.evaluate(async (context) => {
    const { violations } = await (window as Window & { axe: typeof axe }).axe.run(document.querySelector(context)!)
    return violations
      .filter(({ impact, id }) => impact === 'serious' || impact === 'critical' || id === 'color-contrast')
      .map(({ id }) => id)
  }, selector)
}

// Le panneau ne crée aucune barre de défilement : seul l'accueil, qui l'entoure, peut défiler.
const scrollbarsIn = (page: Page, selector: string) =>
  page.evaluate((context) => [...document.querySelectorAll(`${context}, ${context} *`)]
    .filter((el) => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth)
    .map((el) => el.tagName), selector)

async function openProject(page: Page, repo: string, titles: string[]) {
  const projectId = await page.evaluate(async (path) => (await window.wu.invoke('projects:add', { path })).id, repo)
  await page.evaluate((id) => window.wu.invoke('tasks:importIssues', { projectId: id }), projectId)
  for (const title of titles)
    await page.evaluate(({ id, title }) => window.wu.invoke('tasks:create', { projectId: id, title, body: '' }), { id: projectId, title })
  await page.reload()
  await page.getByRole('button', { name: 'Ouvrir l’accueil' }).click()
  return projectId
}

function repoIn(dir: string) {
  const repo = join(dir, 'projet')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', repo])
  return repo
}

test('le briefing du matin montre le boss et trois quêtes, puis ne revient pas aujourd’hui', async ({ profileDir }) => {
  fakeGh(profileDir)
  const app = await _electron.launch(electronOptions(profileDir, { PATH: `${profileDir}:${process.env.PATH}` }))
  try {
    const page = await app.firstWindow()
    await openProject(page, repoIn(profileDir), ['Deux', 'Trois', 'Quatre'])
    const briefing = page.getByRole('region', { name: 'Briefing du matin' })
    await expect(briefing.getByText('Après la v1 : 3 sur 8 tickets fermés')).toBeVisible()
    await expect(briefing.getByRole('heading', { name: 'Quêtes proposées' })).toBeVisible()
    await expect(briefing.getByRole('listitem')).toHaveText(['Ajouter le tableau', 'Deux', 'Trois'])
    expect(await violationsIn(page, '.briefing')).toEqual([])
    expect(await scrollbarsIn(page, '.briefing')).toEqual([])
    await briefing.getByRole('button', { name: 'Briefing lu' }).click()
    await expect(briefing).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Accueil' })).toBeFocused()
    await page.reload()
    await page.getByRole('button', { name: 'Ouvrir l’accueil' }).click()
    await expect(page.getByRole('button', { name: 'Bilan du soir' })).toBeVisible()
    await expect(briefing).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('le bilan du soir s’écrit dans la note du jour du coffre configuré, une seule fois', async ({ profileDir }) => {
  fakeGh(profileDir, 'null')
  const vault = join(profileDir, 'coffre')
  const app = await _electron.launch(electronOptions(profileDir, {
    PATH: `${profileDir}:${process.env.PATH}`,
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'question',
  }))
  try {
    const page = await app.firstWindow()
    await openProject(page, repoIn(profileDir), [])
    await page.evaluate((path) => window.wu.invoke('memory:configure', { vault: path, enabled: true, budget: 1200 }), vault)
    await page.getByRole('button', { name: 'Claude Code dans projet' }).click()
    await expect(page.getByRole('tab', { name: /Claude Code · projet/ })).toContainText('attend une réponse')
    await page.getByRole('button', { name: 'Ouvrir l’accueil' }).click()

    await page.getByRole('button', { name: 'Bilan du soir' }).click()
    const review = page.getByRole('region', { name: 'Bilan du soir' })
    await expect(review.getByRole('heading', { name: 'Bilan du soir' })).toBeFocused()
    expect(await violationsIn(page, '.briefing')).toEqual([])
    expect(await scrollbarsIn(page, '.briefing')).toEqual([])
    await expect(review.getByText('projet : attend une réponse')).toBeVisible()
    await expect(review.getByText('Ajouter le tableau')).toBeVisible()
    // Aperçu : rien n'est écrit tant que l'utilisateur ne valide pas.
    await expect(review.getByText(/^Sera ajouté à /)).toBeVisible()
    expect(existsSync(join(vault, 'Projets'))).toBe(false)
    await review.getByRole('button', { name: 'Écrire dans la note du jour' }).click()
    const status = await review.getByRole('status').innerText()
    const note = status.replace('Écrit dans ', '')
    expect(note).toMatch(/Journal\/\d{4}-\d{2}-\d{2}\.md$/)
    expect(readFileSync(note, 'utf8')).toContain('### Levier de demain\n- Ajouter le tableau')

    await review.getByRole('button', { name: 'Fermer' }).click()
    await expect(page.getByRole('button', { name: 'Bilan du soir' })).toBeFocused()
    await page.getByRole('button', { name: 'Bilan du soir' }).click()
    await review.getByRole('button', { name: 'Écrire dans la note du jour' }).click()
    await expect(review.getByRole('alert')).toContainText('déjà dans la note du jour')
  } finally {
    await app.close()
  }
})

test('sans coffre configuré, le bilan du soir est seulement affiché', async ({ profileDir }) => {
  fakeGh(profileDir, 'null')
  const app = await _electron.launch(electronOptions(profileDir, { PATH: `${profileDir}:${process.env.PATH}` }))
  try {
    const page = await app.firstWindow()
    await openProject(page, repoIn(profileDir), [])
    await page.getByRole('button', { name: 'Bilan du soir' }).click()
    const review = page.getByRole('region', { name: 'Bilan du soir' })
    await expect(review.getByRole('status')).toHaveText('Mémoire non configurée : bilan affiché seulement.')
    expect(existsSync(join(profileDir, 'home', 'Documents', 'Obsidian'))).toBe(false)
  } finally {
    await app.close()
  }
})
