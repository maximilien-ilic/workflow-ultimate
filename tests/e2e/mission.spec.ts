import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

const MISSION = `# Mission

## Vision
Un poste de pilotage rapide.

## Anti-vision
Une usine à gaz lente.

## Mission
La v1 utilisée tous les jours.

## Boss
Jalon décembre
`
const OTHER_MILESTONES = JSON.stringify(Array.from({ length: 100 }, (_, index) => ({ title: `Autre ${index}`, open_issues: 0, closed_issues: 1 })))
// La page 2 des jalons attend le fichier de libération : le test observe le panneau pendant la recherche du boss.
const fakeGh = (dir: string) => `#!/bin/sh
case "$1 $2" in
  'repo view') echo '{"nameWithOwner":"example/projet","url":"https://github.com/example/projet"}' ;;
  'api --hostname')
    case "$4" in
      *page=1) cat '${join(dir, 'page-1.json')}' ;;
      *) while [ ! -f '${join(dir, 'release')}' ]; do sleep 0.1; done
         echo '[{"title":"Jalon décembre","open_issues":3,"closed_issues":1}]' ;;
    esac ;;
  *) exit 2 ;;
esac
`

test('le panneau Mission affiche le fichier, la vie du boss et les quêtes en cours', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'init'])
  const bin = join(profileDir, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'page-1.json'), OTHER_MILESTONES)
  writeFileSync(join(bin, 'gh'), fakeGh(bin), { mode: 0o700 })
  const app = await _electron.launch(electronOptions(profileDir, { PATH: `${bin}:${process.env.PATH}` }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    const [project] = await page.evaluate(() => window.wu.invoke('projects:list', {}))
    const [task] = await page.evaluate((projectId) => window.wu.invoke('tasks:create', { projectId, title: 'Écrire le panneau', body: '' }), project!.id)
    await page.evaluate(({ projectId, id }) => window.wu.invoke('tasks:move', { projectId, id, status: 'doing' }), { projectId: project!.id, id: task!.id })
    await page.reload()
    await page.getByRole('treeitem').first().click()
    const spaces = page.getByRole('navigation', { name: 'Espaces de travail' })
    await spaces.getByRole('button', { name: /Mission/ }).click()
    const panel = page.getByRole('region', { name: 'Mission du projet' })

    await expect(panel.getByRole('heading', { name: 'Aucune mission' })).toBeVisible()
    mkdirSync(join(repo, 'docs'))
    writeFileSync(join(repo, 'docs', 'MISSION.md'), MISSION)
    // Le panneau relit le fichier à chaque ouverture : on le quitte puis on le rouvre par la palette.
    await spaces.getByRole('button', { name: /Atelier/ }).click()
    await page.keyboard.press('Control+Shift+P')
    await page.getByRole('combobox', { name: 'Rechercher une commande' }).fill('Ouvrir la mission')
    await page.keyboard.press('Enter')

    await expect(panel.getByText('Un poste de pilotage rapide.')).toBeVisible()
    await expect(panel.getByText('Une usine à gaz lente.')).toBeVisible()
    await expect(panel.getByText('La v1 utilisée tous les jours.')).toBeVisible()
    await expect(panel.getByRole('list').getByText('Écrire le panneau')).toBeVisible()
    await expect(panel.getByRole('status')).toHaveText('Recherche du jalon « Jalon décembre »…')

    writeFileSync(join(bin, 'release'), '')
    await expect(panel.getByRole('progressbar', { name: 'Points de vie du boss' })).toHaveAttribute('value', '3')
    await expect(panel.getByText('3 tickets ouverts sur 4')).toBeVisible()
    await expect(panel.getByRole('list').getByText('Écrire le panneau')).toBeVisible()
  } finally {
    await app.close()
  }
})

const missionWithBoss = (vision: string, boss: string) => `## Vision\n${vision}\n\n## Boss\n${boss}\n`
// Le jalon du projet bêta attend le fichier de libération ; celui d'alpha répond tout de suite.
const twoProjectsGh = (dir: string) => `#!/bin/sh
case "$1 $2" in
  'repo view') echo "{\\"nameWithOwner\\":\\"example/$(basename "$PWD")\\",\\"url\\":\\"https://github.com/example/projet\\"}" ;;
  'api --hostname')
    case "$4" in
      *beta*) while [ ! -f '${join(dir, 'release')}' ]; do sleep 0.1; done
              echo '[{"title":"Jalon B","open_issues":5,"closed_issues":5}]' ;;
      *) echo '[{"title":"Jalon A","open_issues":1,"closed_issues":1}]' ;;
    esac ;;
  *) exit 2 ;;
esac
`

test('au changement de projet, la carte du boss attend le jalon du nouveau projet', async ({ profileDir }) => {
  const bin = join(profileDir, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), twoProjectsGh(bin), { mode: 0o700 })
  const repos = { alpha: missionWithBoss('Vision alpha.', 'Jalon A'), beta: missionWithBoss('Vision bêta.', 'Jalon B') }
  for (const [name, text] of Object.entries(repos)) {
    const repo = join(profileDir, name)
    execFileSync('git', ['init', '-q', '-b', 'main', repo])
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'init'])
    mkdirSync(join(repo, 'docs'))
    writeFileSync(join(repo, 'docs', 'MISSION.md'), text)
  }
  const app = await _electron.launch(electronOptions(profileDir, { PATH: `${bin}:${process.env.PATH}` }))
  try {
    const page = await app.firstWindow()
    for (const name of Object.keys(repos)) await page.evaluate((path) => window.wu.invoke('projects:add', { path }), join(profileDir, name))
    await page.reload()
    await page.getByRole('treeitem', { name: 'alpha', exact: true }).click()
    await page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: /Mission/ }).click()
    const panel = page.getByRole('region', { name: 'Mission du projet' })
    await expect(panel.getByText('1 ticket ouvert sur 2')).toBeVisible()

    // Le sélecteur rapide change de projet sans quitter la page Mission.
    await page.keyboard.press('Control+Shift+o')
    await page.getByRole('dialog', { name: 'Projets et worktrees' }).getByRole('combobox').fill('beta')
    await page.keyboard.press('Enter')
    await expect(panel.getByText('Vision bêta.')).toBeVisible()
    await expect(panel.getByRole('status')).toHaveText('Recherche du jalon « Jalon B »…')
    await expect(panel.getByRole('progressbar')).toHaveCount(0)

    writeFileSync(join(bin, 'release'), '')
    await expect(panel.getByText('5 tickets ouverts sur 10')).toBeVisible()
  } finally {
    writeFileSync(join(bin, 'release'), '')
    await app.close()
  }
})
