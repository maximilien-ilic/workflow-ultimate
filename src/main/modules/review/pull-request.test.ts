import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPullRequest, gh, GH_MAX_OUTPUT_BYTES, mergePullRequest, readBranchPullRequest, readMergeState, readPullRequest, readWorktreePrState } from './pull-request'

let repo: string
let publishedSha: string
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'wu-pr-'))
  git('init', '-qb', 'feat/42-contexte')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty',
    '-qm', 'feat: état de la CI', '-m', 'Détail du changement.')
  publishedSha = git('rev-parse', 'HEAD').toString().trim()
  git('remote', 'add', 'origin', 'https://github.com/example/projet.git')
  git('update-ref', 'refs/remotes/origin/feat/42-contexte', 'HEAD')
  git('branch', '--set-upstream-to=origin/feat/42-contexte')
  vi.stubEnv('PATH', repo + ':' + process.env.PATH)
  vi.stubEnv('GH_REPO', 'autre/depot')
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(repo, { recursive: true, force: true })
})

function fakeGh(script: string) {
  writeFileSync(join(repo, 'gh'), `#!/bin/sh
case "$1 $2" in
  'repo view') echo '{"url":"https://github.com/example/projet"}'; exit 0 ;;
esac
` + script, { mode: 0o700 })
}

it('préremplit le titre, le corps et la fermeture du ticket à partir du worktree', async () => {
  fakeGh('echo "[]"')
  await expect(readPullRequest(repo)).resolves.toEqual({
    kind: 'draft', branch: 'feat/42-contexte', title: 'feat: état de la CI',
    body: 'Détail du changement.\n\nCloses #42',
  })
})

it('ne déduit pas d’issue d’une branche héritée appartenant à une tâche locale', async () => {
  fakeGh('echo "[]"')
  const belongsToLocalTask = (branch: string) => branch === 'feat/42-contexte'
  await expect(readPullRequest(repo, (branch) => !belongsToLocalTask(branch))).resolves.toMatchObject({
    kind: 'draft', branch: 'feat/42-contexte', body: 'Détail du changement.',
  })
})

it.each([19_995, 20_001])('préserve la fermeture du ticket quand le texte contient %i caractères avant la directive', async (length) => {
  const details = 'a'.repeat(length)
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty',
    '-qm', 'feat: préparer la revue', '-m', `${details}\n\nCloses #42`)
  fakeGh('echo "[]"')

  await expect(readPullRequest(repo)).resolves.toMatchObject({
    kind: 'draft', body: `${details.slice(0, 19_988)}\n\nCloses #42`,
  })
})

it('conserve une directive de fermeture déjà présente à la limite du brouillon', async () => {
  const body = `${'a'.repeat(19_988)}\n\ncloses #42`
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty',
    '-qm', 'feat: préparer la revue', '-m', `${body}\n\nSuite du message`)
  fakeGh('echo "[]"')

  await expect(readPullRequest(repo)).resolves.toMatchObject({ kind: 'draft', body })
})

it.each([['pending', 8], ['fail', 1]])('conserve les checks %s même si gh sort avec le code %i', async (bucket, code) => {
  fakeGh(`
    case "$2" in
      list) echo '[{"number":9,"title":"Contexte","url":"https://github.com/example/projet/pull/9","state":"OPEN","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"example/projet"}}]' ;;
      checks) echo '[{"name":"CI","bucket":"${bucket}"}]'; exit ${code} ;;
    esac
  `)
  await expect(readPullRequest(repo)).resolves.toMatchObject({
    kind: 'existing', number: 9, checks: [{ name: 'CI', bucket }],
  })
})

it('cherche et publie dans le même dépôt avec le nom de branche distant', async () => {
  git('remote', 'set-url', 'origin', 'https://github.com/autre/projet.git')
  git('remote', 'add', 'publication', 'git@github.com:example/projet.git')
  git('update-ref', 'refs/remotes/publication/revue/42', 'HEAD')
  git('branch', '--set-upstream-to=publication/revue/42')
  fakeGh(`
    [ "$GH_PROMPT_DISABLED" = 1 ] && [ -z "$GH_REPO" ] || exit 2
    case "$1 $2" in
      'pr list')
        [ "$3" = '--repo=github.com/example/projet' ] && [ "$4" = '--head=revue/42' ] || exit 3
        echo '[]' ;;
      'api --hostname')
        [ "$3" = github.com ] && [ "$4" = repos/example/projet/git/ref/heads/revue/42 ] || exit 4
        echo '{"object":{"sha":"${publishedSha}"}}' ;;
      'pr create')
        [ "$3" = '--repo=github.com/example/projet' ] && [ "$4" = '--head=revue/42' ] || exit 5
        [ "$5" = '--title=--titre' ] && [ "$6" = '--body=Un corps' ] || exit 6
        echo 'https://github.com/example/projet/pull/9' ;;
    esac
  `)
  await expect(readPullRequest(repo)).resolves.toMatchObject({ kind: 'draft', branch: 'feat/42-contexte' })
  await expect(createPullRequest(repo, 'feat/42-contexte', '--titre', 'Un corps')).resolves.toEqual({
    url: 'https://github.com/example/projet/pull/9',
  })
  await expect(createPullRequest(repo, 'ancienne-branche', 'Titre', '')).rejects.toThrow(/branche a changé/)
})

it('ignore une PR issue d’une branche homonyme sur un fork', async () => {
  fakeGh(`
    [ "$2" = list ] || exit 8
    echo '[{"number":9,"title":"Autre dépôt","url":"https://github.com/example/projet/pull/9","state":"OPEN","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"autre/projet"}}]'
  `)
  await expect(readPullRequest(repo)).resolves.toMatchObject({ kind: 'draft' })
})

it('refuse un push vers un fork avant toute création', async () => {
  git('remote', 'set-url', '--push', 'origin', 'git@github.com:exemple-fork/projet.git')
  fakeGh('echo "gh inattendu" >&2; exit 8')
  await expect(createPullRequest(repo, 'feat/42-contexte', 'Titre', '')).rejects.toThrow(/fork/)
})

it('demande de pousser quand un commit local suit la révision publiée', async () => {
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-qm', 'Plus récent')
  fakeGh(`
    [ "$1" = api ] || exit 8
    echo '{"object":{"sha":"${publishedSha}"}}'
  `)
  await expect(createPullRequest(repo, 'feat/42-contexte', 'Titre', '')).rejects.toThrow(/Poussez/)
})

it('refuse une PR dont la tête distante ne correspond plus au SHA validé par la recette', async () => {
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-qm', 'Non testé')
  const later = git('rev-parse', 'HEAD').toString().trim()
  fakeGh(`
    case "$1 $2" in
      'api --hostname') echo '{"object":{"sha":"${later}"}}' ;;
      'pr list') echo '[]' ;;
      'pr create') echo 'https://github.com/example/projet/pull/9' ;;
      *) exit 8 ;;
    esac
  `)
  await expect(readPullRequest(repo, undefined, 'feat/42-contexte', publishedSha)).rejects.toThrow(/Poussez/)
  await expect(createPullRequest(repo, 'feat/42-contexte', 'Titre', '', publishedSha)).rejects.toThrow(/Poussez/)
})

it('demande de pousser quand la branche est absente sur GitHub', async () => {
  fakeGh(`
    [ "$1" = api ] || exit 8
    echo 'gh: Not Found (HTTP 404)' >&2
    exit 1
  `)
  await expect(createPullRequest(repo, 'feat/42-contexte', 'Titre', '')).rejects.toThrow(/Poussez/)
})

it('affiche les erreurs d’authentification', async () => {
  fakeGh('echo "Run gh auth login" >&2; exit 4')
  await expect(readPullRequest(repo)).rejects.toThrow('Run gh auth login')
})

it.each(['CLOSED', 'MERGED'])('permet une nouvelle PR après une PR %s', async (state) => {
  fakeGh(`
    case "$1 $2" in
      'pr list')
        if [ "$5" = '--state=open' ]; then echo '[]'; exit 0; fi
        echo '[{"number":9,"title":"Ancienne PR","url":"https://github.com/example/projet/pull/9","state":"${state}","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"example/projet"}}]' ;;
      'pr checks') echo '[]' ;;
      'api --hostname') echo '{"object":{"sha":"${publishedSha}"}}' ;;
      'pr create') echo 'https://github.com/example/projet/pull/10' ;;
    esac
  `)
  await expect(readPullRequest(repo)).resolves.toMatchObject({ kind: 'draft', branch: 'feat/42-contexte' })
  await expect(createPullRequest(repo, 'feat/42-contexte', 'Nouvelle PR', '')).resolves.toEqual({
    url: 'https://github.com/example/projet/pull/10',
  })
})

it('signale clairement une sortie de gh au-delà de la limite', async () => {
  writeFileSync(join(repo, 'gh'), `#!/bin/sh\nhead -c ${GH_MAX_OUTPUT_BYTES + 1} /dev/zero\n`, { mode: 0o700 })
  await expect(gh(repo, ['issue', 'list'])).resolves.toMatchObject({
    error: `La sortie de gh dépasse la limite de ${GH_MAX_OUTPUT_BYTES} octets.`,
  })
})


it('lit une PR ouverte sur la branche mémorisée même depuis un autre worktree', async () => {
  git('branch', 'feat/123-tableau')
  fakeGh(`
    [ "$1 $2 $3 $4 $5" = "pr list --repo=github.com/example/projet --head=feat/123-tableau --state=all" ] || exit 9
    echo '[{"number":11,"title":"Tableau","url":"https://github.com/example/projet/pull/11","state":"OPEN","headRefName":"feat/123-tableau","headRepository":{"nameWithOwner":"example/projet"},"mergedAt":null,"statusCheckRollup":[{"status":"IN_PROGRESS","conclusion":null},{"status":"COMPLETED","conclusion":"FAILURE"},{"state":"SUCCESS"}]}]'
  `)
  await expect(readBranchPullRequest(repo, 'feat/123-tableau', Date.now())).resolves.toEqual({
    number: 11, state: 'OPEN', ci: 'fail',
  })
})

it('écarte les forks et les anciennes fusions lors d’une réutilisation de branche', async () => {
  fakeGh(`
    echo '[
      {"number":12,"title":"Fork","url":"https://github.com/example/projet/pull/12","state":"MERGED","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"autre/projet"},"mergedAt":"2026-11-26T12:00:00Z"},
      {"number":11,"title":"Ancienne","url":"https://github.com/example/projet/pull/11","state":"MERGED","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"example/projet"},"mergedAt":"2026-11-25T12:00:00Z"}
    ]'
  `)
  const branch = 'feat/42-contexte'
  await expect(readBranchPullRequest(repo, branch, Date.parse('2026-11-26T08:00:00Z'))).resolves.toBeUndefined()
  await expect(readBranchPullRequest(repo, branch, Date.parse('2026-11-25T08:00:00Z'))).resolves.toEqual({ number: 11, state: 'MERGED', ci: null })
})

it('cherche la PR d’une branche supprimée sans adopter l’upstream d’une branche descendante', async () => {
  const deletedBranch = 'archive'
  git('branch', deletedBranch)
  git('branch', '-d', deletedBranch)
  git('branch', 'archive/suite')
  git('update-ref', 'refs/remotes/origin/autre', 'HEAD')
  git('branch', '--set-upstream-to=origin/autre', 'archive/suite')
  fakeGh(`
    [ "$1 $2 $3 $4" = "pr list --repo=github.com/example/projet --head=archive" ] || exit 9
    echo '[{"number":11,"title":"Archive","url":"https://github.com/example/projet/pull/11","state":"OPEN","headRefName":"archive","headRepository":{"nameWithOwner":"example/projet"},"mergedAt":null}]'
  `)

  await expect(readBranchPullRequest(repo, deletedBranch, Date.now())).resolves.toEqual({ number: 11, state: 'OPEN', ci: null })
})

it.each([
  ['OPEN', 'open'],
  ['MERGED', 'merged'],
  ['CLOSED', 'closed'],
] as const)('lit l’état %s du worktree en une seule requête gh', async (state, expected) => {
  writeFileSync(join(repo, 'gh'), `#!/bin/sh
[ "$1 $2" = 'pr list' ] && [ "$3" = '--repo=github.com/example/projet' ] &&
  [ "$4" = '--head=feat/42-contexte' ] &&
  [ "$8" = 'state,headRepository,headRefOid,headRefName' ] || exit 2
echo '[{"state":"${state}","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"example/projet"},"headRefOid":"${publishedSha}"}]'
`, { mode: 0o700 })
  await expect(readWorktreePrState(repo, 'feat/42-contexte', publishedSha)).resolves.toBe(expected)
})

it('écarte les PR d’un fork', async () => {
  fakeGh(`echo '[
    {"state":"OPEN","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"autre/projet"},"headRefOid":"${publishedSha}"},
    {"state":"MERGED","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"autre/projet"},"headRefOid":"${publishedSha}"}
  ]'`)
  await expect(readWorktreePrState(repo, 'feat/42-contexte', publishedSha)).resolves.toBe('none')
})

it('écarte une fusion d’un autre commit quand le nom de la branche est réutilisé', async () => {
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-qm', 'Autre travail')
  const mergeDate = new Date(Date.now() + 60_000).toISOString()
  fakeGh(`echo '[{"state":"MERGED","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"example/projet"},"headRefOid":"${publishedSha}","closedAt":"${mergeDate}"}]'`)
  const currentSha = git('rev-parse', 'HEAD').toString().trim()
  await expect(readWorktreePrState(repo, 'feat/42-contexte', currentSha)).resolves.toBe('none')
})

it('donne la priorité à la PR ouverte pour la branche même si le HEAD local est différent', async () => {
  fakeGh(`echo '[
    {"state":"MERGED","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"example/projet"},"headRefOid":"${publishedSha}"},
    {"state":"OPEN","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"example/projet"},"headRefOid":"autre-commit"}
  ]'`)
  await expect(readWorktreePrState(repo, 'feat/42-contexte', publishedSha)).resolves.toBe('open')
})

const openPr = (head: string) => `{"number":9,"title":"PR de ${head}","url":"https://github.com/example/projet/pull/9","state":"OPEN","headRefName":"${head}","headRepository":{"nameWithOwner":"example/projet"},"mergedAt":null}`

it('ne reprend jamais la PR d’une autre branche renvoyée par la recherche de gh', async () => {
  fakeGh(`
    case "$2" in
      list) echo '[${openPr('feat/42-contexte-bis')}, ${openPr('feat/42')}]' ;;
      *) echo '[]' ;;
    esac
  `)
  await expect(readPullRequest(repo)).resolves.toMatchObject({ kind: 'draft', branch: 'feat/42-contexte' })
  await expect(readBranchPullRequest(repo, 'feat/42-contexte', 0)).resolves.toBeUndefined()
  await expect(readWorktreePrState(repo, 'feat/42-contexte', publishedSha)).resolves.toBe('none')
})

it('demande aussi headRefName à gh et retient la PR de la branche exacte', async () => {
  fakeGh(`
    case "$*" in *headRefName*) ;; *) exit 11 ;; esac
    echo '[${openPr('feat/42-contexte-bis')}, ${openPr('feat/42-contexte')}]'
  `)
  await expect(readBranchPullRequest(repo, 'feat/42-contexte', 0)).resolves.toMatchObject({ number: 9, state: 'OPEN' })
})

it('avec une branche attendue, ne lit aucun contexte si HEAD est ailleurs', async () => {
  fakeGh('echo "[]"')
  git('switch', '-qc', 'autre-branche')
  await expect(readPullRequest(repo, () => true, 'feat/42-contexte')).resolves.toEqual({
    kind: 'unavailable', message: 'La branche du worktree a changé.',
  })
  await expect(readPullRequest(repo, () => true, 'autre-branche')).resolves.toMatchObject({ kind: 'draft', branch: 'autre-branche' })
})

const mergeSha = 'a'.repeat(40)
const mergeUrl = 'https://github.com/example/projet/pull/7'

function fakeMergeGh({
  mergeable = 'MERGEABLE', head = mergeSha, headCheck = 'SUCCESS', detailsUrl = 'https://github.com/check/1',
  mergeStateStatus = 'CLEAN', isDraft = false, listedUrl = mergeUrl, base = 'main',
} = {}) {
  const view = JSON.stringify({
    headRefOid: head, baseRefName: base, number: 7, url: mergeUrl, state: 'OPEN', isDraft, mergeable, mergeStateStatus,
    statusCheckRollup: [{
      __typename: 'CheckRun', name: 'CI', status: headCheck === 'PENDING' ? 'IN_PROGRESS' : 'COMPLETED',
      conclusion: headCheck, detailsUrl,
    }],
  })
  fakeGh(`
    case "$1 $2" in
      'pr list') echo '[{"number":7,"title":"Fusion","url":"${listedUrl}","state":"OPEN","headRefName":"feat/42-contexte","headRepository":{"nameWithOwner":"example/projet"}}]' ;;
      'pr checks') echo '[{"name":"CI","bucket":"pass"}]' ;;
      'pr view') echo '${view}' ;;
      'pr merge')
        [ "$3 $4 $5 $6" = "${mergeUrl} --merge --match-head-commit ${mergeSha}" ] || exit 4
        echo merged ;;
      *) exit 5 ;;
    esac
  `)
}

it.each([
  [{}, true],
  [{ headCheck: 'PENDING' }, false],
  [{ headCheck: 'FAILURE' }, false],
  [{ headCheck: 'SKIPPED' }, false],
  [{ mergeable: 'CONFLICTING' }, false],
  [{ mergeable: 'UNKNOWN' }, false],
  [{ mergeStateStatus: 'BLOCKED' }, false],
  [{ isDraft: true }, false],
])('indique la tête et si la PR est prête à fusionner (%j)', async (options, ready) => {
  fakeMergeGh(options)
  await expect(readMergeState(repo)).resolves.toMatchObject({ sha: mergeSha, ready })
})

it('fusionne avec --merge et la tête affichée', async () => {
  fakeMergeGh()
  await expect(mergePullRequest(repo, await readMergeState(repo))).resolves.toBeUndefined()
})

it('refuse de fusionner quand la CI n’est pas verte', async () => {
  fakeMergeGh({ headCheck: 'PENDING' })
  await expect(mergePullRequest(repo, await readMergeState(repo))).rejects.toThrow(/pas prête/)
})

it.each([
  ['tête', { head: 'b'.repeat(40) }],
  ['CI devenue rouge', { headCheck: 'FAILURE' }],
  ['CI verte réexécutée', { detailsUrl: 'https://github.com/check/2' }],
  ['branche de destination', { base: 'release' }],
])('refuse la fusion si l’état confirmé a changé (%s)', async (_, changed) => {
  fakeMergeGh()
  const confirmation = await readMergeState(repo)
  fakeMergeGh(changed)
  await expect(mergePullRequest(repo, confirmation)).rejects.toThrow(/a changé/)
})

it('indique la branche de destination lue avec la tête', async () => {
  fakeMergeGh({ base: 'release' })
  await expect(readMergeState(repo)).resolves.toMatchObject({ base: 'release' })
})

it('décide avec les checks de la tête fournie par GitHub', async () => {
  fakeMergeGh({ head: 'b'.repeat(40), headCheck: 'PENDING' })
  await expect(readMergeState(repo)).resolves.toMatchObject({ sha: 'b'.repeat(40), ready: false })
})

it('écarte une URL de PR qui ne vise pas le dépôt du worktree', async () => {
  fakeMergeGh({ listedUrl: 'https://github.com/example/autre/pull/7' })
  await expect(readMergeState(repo)).rejects.toThrow(/Aucune pull request ouverte/)
})
