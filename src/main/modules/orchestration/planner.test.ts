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
    ['des descriptions', JSON.stringify(plan.map(({ body: description, ...task }) => ({ ...task, description })))],
  ])('accepte %s', (_, output) => expect(parsePlan(output)).toEqual(plan))

  it('retire les espaces autour des titres', () => {
    expect(parsePlan(JSON.stringify([{ title: '  Titre  ', body: '', size: 'small' }]))[0]?.title).toBe('Titre')
  })

  it.each([
    ['du texte sans JSON', 'Je ne peux pas.'],
    ['du JSON cassé', '[{"title": '],
    ['une liste vide', '[]'],
    ['un titre vide', JSON.stringify([{ title: ' ', body: '', size: 'small' }])],
    ['une taille inconnue', JSON.stringify([{ title: 'A', body: '', size: 'enorme' }])],
    ['un champ manquant', JSON.stringify([{ title: 'A', size: 'small' }])],
    ['trop de tâches', JSON.stringify(Array.from({ length: MAX_PLANNED_TASKS + 1 }, () => plan[0]))],
  ])('refuse %s avec un message clair', (_, output) => {
    expect(() => parsePlan(output)).toThrow(/^Plan invalide/)
  })
})

describe('plannerArgs', () => {
  const choice = { model: 'sonnet', effort: 'high', size: 'medium' } as const

  it('lance Claude Code en lecture seule avec le modèle choisi', () => {
    const args = plannerArgs('claude-code', 'Un objectif', choice)
    expect(args.slice(0, 7)).toEqual(['--print', '--permission-mode', 'plan', '--model', 'sonnet', '--effort', 'high'])
    expect(args.at(-2)).toBe('--')
    expect(args.at(-1)).toContain('Un objectif')
  })

  it('lance Codex en lecture seule avec le modèle choisi', () => {
    const args = plannerArgs('codex', 'Un objectif', choice)
    expect(args.slice(0, 6)).toEqual([
      'exec', '--sandbox', 'read-only', '-m', 'sonnet', '-c',
    ])
    expect(args).toContain('model_reasoning_effort="high"')
    expect(args.at(-1)).toContain('Un objectif')
  })

  it('laisse le CLI choisir son modèle sans choix', () => {
    expect(plannerArgs('claude-code', 'x', undefined)).not.toContain('--model')
  })
})

describe('planTasks', () => {
  const request = { agent: 'claude-code', goal: 'Un objectif', model: 'opus', effort: 'high', size: 'large' } as const
  const bins = { 'claude-code': 'claude-simule', codex: 'codex-simule' }

  it('lance l’agent simulé dans le dossier du projet et rend le plan validé', async () => {
    const run = vi.fn().mockResolvedValue(fenced(plan))
    await expect(planTasks(request, '/projet', bins, run)).resolves.toEqual(plan)
    expect(run).toHaveBeenCalledWith('claude-simule', expect.arrayContaining(['--model', 'opus']), '/projet')
  })

  it('refuse une sortie invalide sans rien rendre', async () => {
    const run = vi.fn().mockResolvedValue('{"tasks": "non"}')
    await expect(planTasks(request, '/projet', bins, run)).rejects.toThrow(/^Plan invalide/)
  })

  it('propage l’échec de l’agent', async () => {
    const run = vi.fn().mockRejectedValue(new Error('agent absent'))
    await expect(planTasks(request, '/projet', bins, run)).rejects.toThrow('agent absent')
  })
})
