import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'

test('le panneau fusionne la PR après confirmation, seulement avec la CI verte', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-merge-')))
  const repo = join(dir, 'repo')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'feat/42-contexte')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-qm', 'feat: contexte')
  git('remote', 'add', 'origin', 'https://github.com/example/projet.git')
  git('update-ref', 'refs/remotes/origin/feat/42-contexte', 'HEAD')
  git('branch', '--set-upstream-to=origin/feat/42-contexte')
  const sha = git('rev-parse', 'HEAD').toString().trim()
  const newSha = 'b'.repeat(40)
  const merged = join(repo, '.git', 'fake-merged')
  const url = 'https://github.com/example/projet/pull/9'
  writeFileSync(join(dir, 'gh'), `#!/bin/sh
case "$1 $2" in
  'repo view') echo '{"url":"https://github.com/example/projet"}' ;;
  'pr list')
    printf '[{"number":9,"title":"Contexte","url":"${url}","state":"OPEN","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"example/projet"}}]\\n' ;;
  'pr checks')
    if [ -f .git/fake-green ]; then echo '[{"name":"CI","bucket":"pass"}]'
    else echo '[{"name":"CI","bucket":"pending"}]'; exit 8; fi ;;
  'pr view')
    [ -f .git/fake-view-error ] && { echo 'HTTP 502 transitoire' >&2; exit 1; }
    head=${sha}
    [ -f .git/fake-new-head ] && head=${newSha}
    status=SUCCESS
    [ -f .git/fake-green ] || status=PENDING
    printf '{"headRefOid":"%s","baseRefName":"main","number":9,"url":"${url}","state":"OPEN","isDraft":false,"mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","statusCheckRollup":[{"__typename":"StatusContext","context":"CI","state":"%s"}]}\n' "$head" "$status" ;;
  'pr merge') echo "$*" > .git/fake-merged ;;
esac
`, { mode: 0o700 })

  const app = await _electron.launch(electronOptions(dir, { PATH: dir + ':' + process.env.PATH }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('tree', { name: 'Projets et worktrees' }).getByRole('treeitem', { name: 'feat/42-contexte', exact: true }).click()
    const panel = page.getByRole('complementary', { name: 'Contexte' })
    const merge = panel.getByRole('button', { name: 'Fusionner', exact: true })
    await expect(merge).toBeDisabled()

    writeFileSync(join(repo, '.git', 'fake-green'), '')
    await panel.getByRole('button', { name: 'Rafraîchir la PR' }).click()
    await expect(merge).toBeEnabled()
    await merge.click()
    await expect(panel.getByText(`vers main (tête ${sha.slice(0, 7)})`)).toBeVisible()
    expect(existsSync(merged)).toBe(false)
    await panel.getByRole('button', { name: 'Annuler' }).click()
    await expect(merge).toBeVisible()
    await merge.click()
    writeFileSync(join(repo, '.git', 'fake-view-error'), '')
    await panel.getByRole('button', { name: 'Rafraîchir la PR' }).click()
    await expect(panel.getByRole('alert')).toContainText('État de fusion indisponible')
    await expect(panel.getByRole('alert')).toContainText('HTTP 502 transitoire')
    await expect(panel.getByRole('link', { name: /PR #9/ })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Confirmer la fusion' })).toHaveCount(0)
    await expect(merge).toHaveCount(0)
    rmSync(join(repo, '.git', 'fake-view-error'))
    await panel.getByRole('button', { name: 'Rafraîchir la PR' }).click()
    await expect(panel.getByRole('alert')).toHaveCount(0)
    await expect(merge).toBeEnabled()
    await merge.click()
    writeFileSync(join(repo, '.git', 'fake-new-head'), '')
    await panel.getByRole('button', { name: 'Rafraîchir la PR' }).click()
    await expect(panel.getByRole('button', { name: 'Confirmer la fusion' })).toHaveCount(0)
    expect(existsSync(merged)).toBe(false)
    await merge.click()
    await expect(panel.getByText(`tête ${newSha.slice(0, 7)}`)).toBeVisible()
    rmSync(join(repo, '.git', 'fake-green'))
    const confirm = panel.getByRole('button', { name: 'Confirmer la fusion' })
    await confirm.click()
    await expect(panel.getByRole('alert')).toContainText('sa CI a changé')
    expect(existsSync(merged)).toBe(false)
    writeFileSync(join(repo, '.git', 'fake-green'), '')
    // La cause de la lecture courante prime sur le refus de fusion précédent.
    writeFileSync(join(repo, '.git', 'fake-view-error'), '')
    await panel.getByRole('button', { name: 'Rafraîchir la PR' }).click()
    await expect(panel.getByRole('alert')).toContainText('HTTP 502 transitoire')
    await expect(panel.getByRole('alert')).not.toContainText('sa CI a changé')
    rmSync(join(repo, '.git', 'fake-view-error'))
    await panel.getByRole('button', { name: 'Rafraîchir la PR' }).click()
    await merge.click()
    await confirm.click()
    await expect.poll(() => existsSync(merged) ? readFileSync(merged, 'utf8').trim() : '')
      .toBe(`pr merge ${url} --merge --match-head-commit ${newSha}`)
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
