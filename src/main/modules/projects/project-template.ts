import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import agents from './templates/AGENTS.md?raw'
import claude from './templates/CLAUDE.md?raw'
import settings from './templates/settings.json?raw'
import spec from './templates/SPEC.md?raw'
import type { ProjectBranch, TemplatePreview } from '../../../shared/ipc'
import { exists, writeOnBranch, type TemplateFile } from './project-branch'

// Un AGENTS.md d'entrée route vers le reste : au-delà, les agents le survolent.
export const AGENTS_MAX_LINES = 60
export const TEMPLATE_BRANCH = 'chore/structure-projet'
const TEMPLATE_COMMIT_MESSAGE = 'chore: ajouter le gabarit de structure du projet'
const ENTRY_FILES = ['AGENTS.md', 'CLAUDE.md']
const NPM_PLACEHOLDER_TEST = /no test specified/i
const MAKE_TEST_TARGET = /^test:/m
const TO_COMPLETE = 'à compléter'

const read = (path: string) => readFile(path, 'utf8').catch(() => null)

async function npmTest(root: string): Promise<string | null> {
  try {
    const script = JSON.parse((await read(join(root, 'package.json'))) ?? '').scripts?.test
    return typeof script === 'string' && !NPM_PLACEHOLDER_TEST.test(script) ? 'npm test' : null
  } catch {
    return null
  }
}

// Seule une commande connue est lancée par le hook : jamais du texte tiré du dépôt.
export async function detectTestCommand(root: string): Promise<string | null> {
  const npm = await npmTest(root)
  if (npm) return npm
  if (await exists(join(root, 'Cargo.toml'))) return 'cargo test'
  if (await exists(join(root, 'go.mod'))) return 'go test ./...'
  const makefile = await read(join(root, 'Makefile'))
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

// Les gabarits qui manquent dans le dépôt : un fichier présent n'est jamais proposé.
export async function planTemplate(root: string): Promise<TemplateFile[]> {
  const files = templateFiles(basename(root), await detectTestCommand(root))
  const present = await Promise.all(files.map((file) => exists(join(root, file.path))))
  return files.filter((_, index) => !present[index])
}

export async function previewTemplate(root: string): Promise<TemplatePreview> {
  const entries = await Promise.all(ENTRY_FILES.map((file) => exists(join(root, file))))
  return {
    entryMissing: !entries.some(Boolean),
    files: (await planTemplate(root)).map((file) => file.path),
    testCommand: await detectTestCommand(root),
  }
}

export async function applyTemplate(root: string, workspaces: string): Promise<ProjectBranch> {
  const files = await planTemplate(root)
  if (!files.length) throw new Error('Rien à ajouter : tous les fichiers du gabarit existent déjà.')
  return writeOnBranch(root, workspaces, { branch: TEMPLATE_BRANCH, message: TEMPLATE_COMMIT_MESSAGE, files })
}
