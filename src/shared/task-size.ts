// Évaluation locale de la taille d'une tâche : aucun appel à un modèle, uniquement des signaux bornés.
export const taskSizes = ['small', 'medium', 'large', 'critical'] as const
export type TaskSize = (typeof taskSizes)[number]
export const taskSizeLabel: Record<TaskSize, string> = {
  small: 'Petite',
  medium: 'Moyenne',
  large: 'Grande',
  critical: 'Critique',
}

export type TaskEvaluation = { size: TaskSize; reasons: string[] }
type Signal = { points: number; reason: string }

// Au-delà, le texte n'est plus lu : le coût reste constant et la taille est déjà au maximum du signal « longue ».
export const MAX_EVALUATED_LENGTH = 20_000
const LONG_TEXT_LENGTH = 420
const CRITERIA_THRESHOLD = 2
const CONTEXT_THRESHOLD = 2
const DESIGN_WORDS = /architecture|refonte|migration|concevoir|module|plusieurs écrans/
const RISK_WORDS = /sécurité|auth|secret|paiement|donnée|perte|concurrence|course/
const FEATURE_WORDS = /ajoute|fonction|implémente/
const SIMPLE_WORDS = /faute|renomme|libellé|doc|formate|explique|commentaire/
// Seuil maximal de points pour chaque taille ; au-delà de la dernière, la tâche est critique.
const SIZE_CEILINGS: readonly number[] = [0, 2, 4]
const LABEL_POINTS: Record<string, Signal> = {
  'size:S': { points: -1, reason: 'ticket size:S' },
  'size:M': { points: 1, reason: 'ticket size:M' },
  'size:L': { points: 2, reason: 'ticket size:L' },
}
// Labels qui influencent la taille : à garder en priorité quand une liste est tronquée.
export const SIZE_LABELS = Object.keys(LABEL_POINTS)

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0

function textSignals(text: string): Signal[] {
  const lower = text.toLowerCase()
  const criteria = count(lower, /^\s*-\s/gm)
  const contexts = count(text, /@[\w./-]+/g)
  const candidates: [boolean, Signal][] = [
    [lower.length > LONG_TEXT_LENGTH, { points: 1, reason: 'demande longue' }],
    [criteria > CRITERIA_THRESHOLD, { points: 1, reason: `${criteria} critères` }],
    [contexts > CONTEXT_THRESHOLD, { points: 1, reason: `${contexts} contextes` }],
    [DESIGN_WORDS.test(lower), { points: 2, reason: 'conception' }],
    [RISK_WORDS.test(lower), { points: 2, reason: 'risque élevé' }],
    [FEATURE_WORDS.test(lower), { points: 1, reason: 'nouvelle fonction' }],
    [SIMPLE_WORDS.test(lower), { points: -1, reason: 'changement simple' }],
  ]
  return candidates.filter(([found]) => found).map(([, signal]) => signal)
}

function sizeFor(points: number): TaskSize {
  const index = SIZE_CEILINGS.findIndex((ceiling) => points <= ceiling)
  return taskSizes[index === -1 ? taskSizes.length - 1 : index]!
}

export function evaluateTask({ text, labels = [] }: { text: string; labels?: readonly string[] }): TaskEvaluation {
  const labelSignals = labels.flatMap((label) => LABEL_POINTS[label] ?? [])
  const signals = [...textSignals(text.slice(0, MAX_EVALUATED_LENGTH)), ...labelSignals]
  const points = signals.reduce((total, signal) => total + signal.points, 0)
  return { size: sizeFor(points), reasons: signals.map((signal) => signal.reason) }
}
