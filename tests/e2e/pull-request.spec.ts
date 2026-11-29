import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test } from '@playwright/test'

test('le panneau de contexte publie le brouillon puis rafraîchit les checks', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-pr-')))
  const repo = join(dir, 'repo')
  const linked = join(dir, 'lié')
  const otherRepo = join(dir, 'autre-projet')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'feat/42-contexte')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-qm', 'feat: contexte')
  git('remote', 'add', 'origin', 'https://github.com/example/projet.git')
  git('update-ref', 'refs/remotes/origin/feat/42-contexte', 'HEAD')
  git('branch', '--set-upstream-to=origin/feat/42-contexte')
  git('worktree', 'add', '-qb', 'feat/lié', linked)
  git('clone', '-q', repo, otherRepo)
  execFileSync('git', ['-C', otherRepo, 'remote', 'set-url', 'origin', 'https://github.com/example/projet.git'])
  writeFileSync(join(dir, 'gh'), `#!/bin/sh
case "$1 $2" in
  'repo view')
    echo '{"url":"https://github.com/example/projet"}' ;;
  'api --hostname')
    if [ ! -f .git/fake-pushed ]; then echo 'gh: Not Found (HTTP 404)' >&2; exit 1; fi
    echo '{"object":{"sha":"${git('rev-parse', 'HEAD').toString().trim()}"}}' ;;
  'pr create')
    [ "$5" = '--title=Contexte révisé' ] || exit 2
    if [ -f .git/fake-closed ]; then
      [ "$6" = '--body=Closes #42' ] || exit 2
      rm .git/fake-closed
      echo 10 > .git/fake-pr
    else
      [ "$6" = '--body=Brouillon pour la branche de contexte' ] || exit 2
      echo 9 > .git/fake-pr
    fi
    printf 'https://github.com/example/projet/pull/%s\n' "$(cat .git/fake-pr)" ;;
  'pr list')
    if [ ! -f .git/fake-pr ]; then echo '[]'; exit 0; fi
    state=OPEN
    if [ -f .git/fake-closed ]; then
      if [ "$5" = '--state=open' ]; then echo '[]'; exit 0; fi
      state=CLOSED
    fi
    number=$(cat .git/fake-pr)
    printf '[{"number":%s,"title":"Contexte révisé","url":"https://github.com/example/projet/pull/%s","state":"%s","headRepository":{"nameWithOwner":"example/projet"}}]\n' "$number" "$number" "$state" ;;
  'pr checks')
    if [ -f .git/fake-green ]; then echo '[{"name":"CI","bucket":"pass"}]'
    else echo '[{"name":"CI","bucket":"pending"}]'; exit 8; fi ;;
esac
`, { mode: 0o700 })

  const app = await _electron.launch({
    args: ['out/main/index.js'],
    env: { ...process.env, PATH: dir + ':' + process.env.PATH,
      XDG_DATA_HOME: join(dir, 'data'), XDG_CONFIG_HOME: join(dir, 'config') },
  })
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), otherRepo)
    await page.reload()
    const tree = page.getByRole('tree', { name: 'Projets et worktrees' })
    const branch = tree.getByRole('treeitem', { name: 'feat/42-contexte', exact: true })
    const home = branch.and(page.getByTitle(repo, { exact: true }))
    const otherProject = branch.and(page.getByTitle(otherRepo, { exact: true }))
    const worktree = tree.getByRole('treeitem', { name: 'feat/lié', exact: true })
    await home.click()
    const panel = page.getByRole('complementary', { name: 'Contexte' })
    const title = panel.getByRole('textbox', { name: 'Titre de la PR' })
    await expect(title).toHaveValue('feat: contexte')
    const body = panel.getByRole('textbox', { name: 'Description de la PR' })
    await expect(body).toHaveValue('Closes #42')
    await title.fill('Contexte révisé')
    await body.fill('Brouillon pour la branche de contexte')
    const toggle = page.getByRole('button', { name: 'Contexte', exact: true })
    await toggle.click()
    await expect(panel).toBeHidden()
    await toggle.click()
    await expect(title).toHaveValue('Contexte révisé')
    await expect(body).toHaveValue('Brouillon pour la branche de contexte')
    await worktree.click()
    await expect(title).toHaveValue('feat: contexte')
    await title.fill('Brouillon du worktree lié')
    await body.fill('Description du worktree lié')
    await home.click()
    await expect(title).toHaveValue('Contexte révisé')
    await expect(body).toHaveValue('Brouillon pour la branche de contexte')
    await worktree.click()
    await expect(title).toHaveValue('Brouillon du worktree lié')
    await expect(body).toHaveValue('Description du worktree lié')
    await home.click()
    await expect(title).toHaveValue('Contexte révisé')
    git('switch', '-qc', 'feat/autre')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-qm', 'feat: autre contexte')
    await expect(title).toHaveValue('feat: autre contexte')
    await expect(body).toHaveValue('')
    await title.fill('Autre brouillon')
    await body.fill('Description indépendante')
    git('switch', '-q', 'feat/42-contexte')
    await expect(title).toHaveValue('Contexte révisé')
    await expect(body).toHaveValue('Brouillon pour la branche de contexte')
    await otherProject.click()
    await expect(title).toHaveValue('feat: contexte')
    await expect(body).toHaveValue('Closes #42')
    await title.fill('Brouillon de l’autre projet')
    await body.fill('Description de l’autre projet')
    await home.click()
    await expect(title).toHaveValue('Contexte révisé')
    await panel.getByRole('button', { name: 'Créer la PR' }).click()
    await expect(panel.getByRole('status')).toContainText('Poussez le commit courant')

    await page.reload()
    await otherProject.click()
    await expect(title).toHaveValue('Brouillon de l’autre projet')
    await expect(body).toHaveValue('Description de l’autre projet')
    await worktree.click()
    await expect(title).toHaveValue('Brouillon du worktree lié')
    await expect(body).toHaveValue('Description du worktree lié')
    await home.click()
    await expect(title).toHaveValue('Contexte révisé')
    git('switch', '-q', 'feat/autre')
    await expect(title).toHaveValue('Autre brouillon')
    await expect(body).toHaveValue('Description indépendante')
    git('switch', '-q', 'feat/42-contexte')
    await expect(title).toHaveValue('Contexte révisé')
    await expect(body).toHaveValue('Brouillon pour la branche de contexte')

    writeFileSync(join(repo, '.git', 'fake-pushed'), '')
    await panel.getByRole('button', { name: 'Créer la PR' }).click()
    const prLink = panel.getByRole('link', { name: 'PR #9 · Contexte révisé' })
    await expect(prLink).toHaveAttribute(
      'href', 'https://github.com/example/projet/pull/9',
    )
    const opened = await app.evaluateHandle(({ BrowserWindow }) => {
      const urls: string[] = []
      BrowserWindow.getAllWindows()[0]!.webContents.ipc.handle('shell:openUrl', (_event, { url }) => {
        urls.push(url)
      })
      return urls
    })
    await prLink.click()
    await expect.poll(() => opened.jsonValue()).toEqual(['https://github.com/example/projet/pull/9'])
    await expect(panel.getByText('CI · En cours')).toBeVisible()
    writeFileSync(join(repo, '.git', 'fake-green'), '')
    await panel.getByRole('button', { name: 'Rafraîchir la PR' }).click()
    await expect(panel.getByText('CI · Réussi')).toBeVisible()

    await page.reload()
    await expect(prLink).toBeVisible()
    writeFileSync(join(repo, '.git', 'fake-closed'), '')
    await panel.getByRole('button', { name: 'Rafraîchir la PR' }).click()
    await expect(title).toHaveValue('feat: contexte')
    await expect(body).toHaveValue('Closes #42')
    await title.fill('Contexte révisé')
    await panel.getByRole('button', { name: 'Créer la PR' }).click()
    await expect(panel.getByRole('link', { name: 'PR #10 · Contexte révisé' })).toBeVisible()
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
