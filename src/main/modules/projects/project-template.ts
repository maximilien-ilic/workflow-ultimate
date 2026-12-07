import { basename, join } from 'node:path'
import agents from './templates/AGENTS.md?raw'
import claude from './templates/CLAUDE.md?raw'
import settings from './templates/settings.json?raw'
import spec from './templates/SPEC.md?raw'
import type { ProjectBranch, TemplatePreview } from '../../../shared/ipc'
import { exists, writeOnBranch, type TemplateFile } from './project-branch'
import { entryMode, refReader, resolveBaseRevision, type Reader } from './project-read'

// Un AGENTS.md d'entrée route vers le reste : au-delà, les agents le survolent.
export const AGENTS_MAX_LINES = 60
export const TEMPLATE_BRANCH = 'chore/structure-projet'
const TEMPLATE_COMMIT_MESSAGE = 'chore: ajouter le gabarit de structure du projet'
const ENTRY_FILES = ['AGENTS.md', 'CLAUDE.md']
const NPM_PLACEHOLDER_TEST = /no test specified/i
const MAKE_TEST_TARGET = /^test:/m
const TO_COMPLETE = 'à compléter'

async function npmTest(read: Reader): Promise<string | null> {
  try {
    const script = JSON.parse((await read('package.json')) ?? '').scripts?.test
    return typeof script === 'string' && !NPM_PLACEHOLDER_TEST.test(script) ? 'npm test' : null
  } catch {
    return null
  }
}

// Seule une commande connue est lancée par le hook : jamais du texte tiré du dépôt.
export async function detectTestCommand(read: Reader): Promise<string | null> {
  const npm = await npmTest(read)
  if (npm) return npm
  if ((await read('Cargo.toml')) !== null) return 'cargo test'
  if ((await read('go.mod')) !== null) return 'go test ./...'
  const makefile = await read('Makefile')
  return makefile && MAKE_TEST_TARGET.test(makefile) ? 'make test' : null
}

export function render(content: string, values: Record<string, string>): string {
  return content.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? '')
}

export function templateFiles(name: string, testCommand: string | null): TemplateFile[] {
  const values = { name, test: testCommand ? `\`${testCommand}\`` : TO_COMPLETE }
  const files: TemplateFile[] = [
    { path: 'AGENTS.md', content: render(agents, values) },
    { path: 'CLAUDE.md', content: claude },
    { path: 'docs/SPEC.md', content: render(spec, values) },
  ]
  if (testCommand) files.push({ path: '.claude/settings.json', content: render(settings, { test: testCommand }) })
  return files
}

// Le hook va sur la branche de base : la commande de test se lit dans cette révision, pas dans le checkout.
async function planWithTest(root: string): Promise<{ files: TemplateFile[]; testCommand: string | null; baseRevision: string }> {
  const baseRevision = await resolveBaseRevision(root)
  const testCommand = await detectTestCommand(refReader(root, baseRevision))
  const files = templateFiles(basename(root), testCommand)
  const missing: TemplateFile[] = []
  for (const file of files) {
    if (!(await exists(join(root, file.path))) && (await entryMode(root, baseRevision, file.path)) === null)
      missing.push(file)
  }
  return { files: missing, testCommand, baseRevision }
}

function verifiedPlan(root: string) {
  return planWithTest(root).catch((cause: unknown) => {
    throw new Error('La vérification sur la branche de base n’a pas abouti : création du gabarit impossible.', { cause })
  })
}

// Les gabarits qui manquent : un fichier présent dans le dépôt ou sur la base n'est jamais proposé.
export async function planTemplate(root: string): Promise<TemplateFile[]> {
  return (await verifiedPlan(root)).files
}

export async function previewTemplate(root: string): Promise<TemplatePreview> {
  const plan = await verifiedPlan(root)
  const files = plan.files.map((file) => file.path)
  return { entryMissing: ENTRY_FILES.every((file) => files.includes(file)), files, testCommand: plan.testCommand }
}

export async function applyTemplate(root: string, workspaces: string): Promise<ProjectBranch> {
  const { files, baseRevision } = await verifiedPlan(root)
  if (!files.length) throw new Error('Rien à ajouter : tous les fichiers du gabarit existent déjà.')
  return writeOnBranch(root, workspaces, { baseRevision, branch: TEMPLATE_BRANCH, message: TEMPLATE_COMMIT_MESSAGE, files })
}
