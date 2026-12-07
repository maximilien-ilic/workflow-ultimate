import { basename, join } from 'node:path'
import agents from './templates/AGENTS.md?raw'
import claude from './templates/CLAUDE.md?raw'
import settings from './templates/settings.json?raw'
import spec from './templates/SPEC.md?raw'
import type { ProjectBranch, TemplatePreview } from '../../../shared/ipc'
import { exists, writeOnBranch, type TemplateFile } from './project-branch'
import { existsAtRef, refReader, resolveBaseRevision, type Reader } from './project-read'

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
  const present = await Promise.all(files.map(async (file) =>
    (await exists(join(root, file.path))) || (await existsAtRef(root, baseRevision, file.path))))
  return { files: files.filter((_, index) => !present[index]), testCommand, baseRevision }
}

// Les gabarits qui manquent : un fichier présent dans le dépôt ou sur la base n'est jamais proposé.
export async function planTemplate(root: string): Promise<TemplateFile[]> {
  return (await planWithTest(root)).files
}

export async function previewTemplate(root: string): Promise<TemplatePreview> {
  const { files, testCommand, baseRevision } = await planWithTest(root)
  const entries = await Promise.all(ENTRY_FILES.map(async (file) =>
    (await exists(join(root, file))) || (await existsAtRef(root, baseRevision, file))))
  return { entryMissing: !entries.some(Boolean), files: files.map((file) => file.path), testCommand }
}

export async function applyTemplate(root: string, workspaces: string): Promise<ProjectBranch> {
  const { files, baseRevision } = await planWithTest(root)
  if (!files.length) throw new Error('Rien à ajouter : tous les fichiers du gabarit existent déjà.')
  return writeOnBranch(root, workspaces, { baseRevision, branch: TEMPLATE_BRANCH, message: TEMPLATE_COMMIT_MESSAGE, files })
}
