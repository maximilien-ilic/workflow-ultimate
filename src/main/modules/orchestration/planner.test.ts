import { mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { MAX_PLANNED_TASKS } from '../../../shared/ipc'
import { parsePlan, planTasks, plannerArgs } from './planner'

const plan = [
  { title: 'Écrire le schéma', body: 'Zod.', size: 'small' },
  { title: 'Brancher l’agent', body: '', size: 'large' },
]
const fenced = (value: unknown) => `Voici le plan :\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\`\nBonne chance.`

describe('parsePlan', () => {
  it.each([
    ['du JSON nu', JSON.stringify(plan)],
    ['un bloc de code entouré de texte', fenced(plan)],
    ['un objet { tasks }', JSON.stringify({ tasks: plan })],
    ['un bloc Markdown après une ligne entre crochets', `[Plan proposé]\n\`\`\`json\n${JSON.stringify(plan)}\n\`\`\``],
    ['des crochets et accolades avant et après le bloc', `Voir [1] et {note}.\n${JSON.stringify(plan)}\nSource : [2] {fin}`],
    ['un objet { tasks } entouré de crochets', `[Plan]\n${JSON.stringify({ tasks: plan })}\n[fin]`],
    ['un plan à l’intérieur de crochets de prose', `[Plan : ${JSON.stringify(plan)} ]`],
    ['un plan après un guillemet orphelin dans la prose', `[Plan "partiel
${JSON.stringify(plan)}`],
    ['un bloc après un crochet non fermé', `[Plan proposé\n${fenced(plan)}`],
    ['des descriptions', JSON.stringify(plan.map(({ body: description, ...task }) => ({ ...task, description })))],
  ])('accepte %s', (_, output) => expect(parsePlan(output)).toEqual(plan))

  it('ignore les délimiteurs et les guillemets échappés dans les chaînes JSON', () => {
    const tasks = [{ ...plan[0], body: 'Exemple : "a[b]{c}"\\fin\nSuite.' }]
    expect(parsePlan(fenced(tasks))).toEqual(tasks)
  })

  it('retire les espaces autour des titres', () => {
    expect(parsePlan(JSON.stringify([{ title: '  Titre  ', body: '', size: 'small' }]))[0]?.title).toBe('Titre')
  })

  it.each([
    ['du texte sans JSON', 'Je ne peux pas.'],
    ['du JSON cassé', '[{"title": '],
    ['une liste vide', '[]'],
    ['un tableau qui imbrique la liste de tâches', JSON.stringify([plan])],
    ['un titre vide', JSON.stringify([{ title: ' ', body: '', size: 'small' }])],
    ['une taille inconnue', JSON.stringify([{ title: 'A', body: '', size: 'enorme' }])],
    ['un champ manquant', JSON.stringify([{ title: 'A', size: 'small' }])],
    ['du texte entouré de crochets sans plan', '[Plan proposé] puis {rien}'],
    ['trop de tâches', JSON.stringify(Array.from({ length: MAX_PLANNED_TASKS + 1 }, () => plan[0]))],
  ])('refuse %s avec un message clair', (_, output) => {
    expect(() => parsePlan(output)).toThrow(/^Plan invalide/)
  })

  it('retrouve rapidement le plan sous une longue série de blocs invalides imbriqués', () => {
    const started = performance.now()
    const output = '[1,'.repeat(40_000) + 'Plan : ' + JSON.stringify(plan) + ']'.repeat(40_000)
    expect(parsePlan(output)).toEqual(plan)
    expect(performance.now() - started).toBeLessThan(2_000)
  })

  it('refuse rapidement une longue série de crochets non fermés', () => {
    const started = performance.now()
    expect(() => parsePlan('['.repeat(40_000))).toThrow(/^Plan invalide/)
    expect(performance.now() - started).toBeLessThan(2_000)
  })
})

describe('plannerArgs', () => {
  const choice = { model: 'sonnet', effort: 'high', size: 'medium' } as const

  it('lance Claude Code en lecture seule avec le modèle choisi', () => {
    const args = plannerArgs('claude-code', choice)
    expect(args).toEqual(['--print', '--permission-mode', 'plan', '--model', 'sonnet', '--effort', 'high'])
  })

  it('lance Codex en lecture seule avec le modèle choisi', () => {
    const args = plannerArgs('codex', choice)
    expect(args.slice(0, 6)).toEqual([
      'exec', '--sandbox', 'read-only', '-m', 'sonnet', '-c',
    ])
    expect(args).toContain('model_reasoning_effort="high"')
    expect(args.slice(-2)).toEqual(['--', '-'])
  })

  it('laisse le CLI choisir son modèle sans choix', () => {
    expect(plannerArgs('claude-code', undefined)).not.toContain('--model')
  })
})

describe('planTasks', () => {
  const request = { agent: 'claude-code', goal: 'Un objectif', model: 'opus', effort: 'high', size: 'large' } as const
  const bins = { 'claude-code': 'claude-simule', codex: 'codex-simule' }

  it('lance l’agent simulé dans le dossier du projet et rend le plan validé', async () => {
    const run = vi.fn().mockResolvedValue(fenced(plan))
    await expect(planTasks(request, '/projet', bins, run)).resolves.toEqual(plan)
    expect(run).toHaveBeenCalledWith('claude-code', 'claude-simule', expect.arrayContaining(['--model', 'opus']), '/projet', expect.stringContaining('Un objectif'))
  })

  it.each(['claude-code', 'codex'] as const)('%s : l’objectif multiligne passe par l’entrée standard, jamais par les arguments', async (agent) => {
    const goal = 'Incident privé\nligne 2 confidentielle'
    const run = vi.fn().mockResolvedValue(fenced(plan))
    await planTasks({ ...request, agent, goal }, '/projet', bins, run)
    const [, , args, , input] = run.mock.calls[0] as [string, string, string[], string, string]
    expect(JSON.stringify(args)).not.toContain('Incident')
    expect(JSON.stringify(args)).not.toContain('ligne 2')
    expect(input).toContain(goal)
  })

  it('refuse une sortie invalide sans rien rendre', async () => {
    const run = vi.fn().mockResolvedValue('{"tasks": "non"}')
    await expect(planTasks(request, '/projet', bins, run)).rejects.toThrow(/^Plan invalide/)
  })

  it('propage l’échec de l’agent', async () => {
    const run = vi.fn().mockRejectedValue(new Error('agent absent'))
    await expect(planTasks(request, '/projet', bins, run)).rejects.toThrow('agent absent')
  })

  it.each([
    ['claude-code', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME'],
    ['codex', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR'],
  ] as const)('filtre l’environnement du processus %s', async (agent, own, other) => {
    using dir = mkdtempDisposableSync(join(tmpdir(), 'wu-planner-env-'))
    const bin = join(dir.path, 'agent')
    writeFileSync(bin, `#!${process.execPath}
if (process.env.DEPLOY_SECRET !== undefined || process.env[${JSON.stringify(other)}] !== undefined) process.exit(1)
if (process.env[${JSON.stringify(own)}] !== 'config-factice') process.exit(2)
console.log(${JSON.stringify(JSON.stringify(plan))})
`, { mode: 0o700 })
    vi.stubEnv('DEPLOY_SECRET', 'factice')
    vi.stubEnv('CLAUDE_CONFIG_DIR', 'config-factice')
    vi.stubEnv('CODEX_HOME', 'config-factice')
    try {
      await expect(planTasks({ ...request, agent }, dir.path, { 'claude-code': bin, codex: bin })).resolves.toEqual(plan)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
