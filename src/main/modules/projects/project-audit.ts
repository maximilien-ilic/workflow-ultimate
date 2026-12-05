import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { type ProjectAuditItem, type ProjectBranch, type StructureCheckId } from '../../../shared/ipc'
import { exists, writeOnBranch, type TemplateFile } from './project-branch'
import { NO_FSMONITOR, runGit } from './git-env'
import { AGENTS_MAX_LINES, detectTestCommand, render, templateFiles } from './project-template'
import adr from './templates/ADR.md?raw'
import folderAgents from './templates/FOLDER_AGENTS.md?raw'
import specsReadme from './templates/SPECS_README.md?raw'

// Un dossier de plus de ce nombre de fichiers suivis mérite son propre AGENTS.md, près du code.
export const BIG_FOLDER_FILES = 50
const BIG_FOLDER_DEPTH = 2
const IGNORED_FOLDERS = new Set(['docs', 'specs'])
const LIST_FILES_TIMEOUT_MS = 30_000
const ADR_FOLDERS = ['docs/adr', 'docs/adrs', 'docs/decisions', 'adr']
const SPEC_FILES = ['docs/SPEC.md', 'SPEC.md']
const ADR_FILE = 'docs/adr/0001-record-architecture-decisions.md'
const SPECS_FILE = 'specs/README.md'
const CLAUDE_POINTER = '@AGENTS.md'

type Check = ProjectAuditItem & { templates: TemplateFile[] }

const read = (path: string) => readFile(path, 'utf8').catch(() => null)
const lineCount = (text: string) => text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
const anyExists = async (root: string, paths: string[]) =>
  (await Promise.all(paths.map((path) => exists(join(root, path))))).some(Boolean)

function check(id: StructureCheckId, label: string, detail: string, templates: TemplateFile[] = [], ok = false): Check {
  return { id, label, ok, detail, files: templates.map((file) => file.path), templates }
}

const fine = (id: StructureCheckId, label: string, detail: string) => check(id, label, detail, [], true)

async function checkAgents(root: string, name: string, test: string | null): Promise<Check> {
  const label = `AGENTS.md présent et de moins de ${AGENTS_MAX_LINES + 1} lignes`
  const text = await read(join(root, 'AGENTS.md'))
  if (text === null) return check('agents', label, 'AGENTS.md est absent.', templateFiles(name, test).slice(0, 1))
  const lines = lineCount(text)
  if (lines > AGENTS_MAX_LINES)
    return check('agents', label, `AGENTS.md fait ${lines} lignes (maximum ${AGENTS_MAX_LINES}) : à raccourcir à la main.`)
  return fine('agents', label, `AGENTS.md fait ${lines} lignes.`)
}

async function checkClaude(root: string, name: string, test: string | null): Promise<Check> {
  const label = 'CLAUDE.md pointe vers AGENTS.md'
  const text = await read(join(root, 'CLAUDE.md'))
  if (text === null) return check('claude', label, 'CLAUDE.md est absent.', templateFiles(name, test).slice(1, 2))
  if (!text.includes(CLAUDE_POINTER)) return check('claude', label, `CLAUDE.md ne contient pas ${CLAUDE_POINTER} : à corriger à la main.`)
  return fine('claude', label, `CLAUDE.md contient ${CLAUDE_POINTER}.`)
}

// Dossiers (jusqu'à BIG_FOLDER_DEPTH niveaux) qui dépassent le seuil, sans gros sous-dossier plus précis.
async function bigFolders(root: string): Promise<string[]> {
  const listed = await runGit(root, [...NO_FSMONITOR, 'ls-files', '-z'], LIST_FILES_TIMEOUT_MS)
  const counts = new Map<string, number>()
  for (const file of listed.split('\0').filter(Boolean)) {
    const folders = file.split('/').slice(0, -1).slice(0, BIG_FOLDER_DEPTH)
    if (folders[0]?.startsWith('.') || IGNORED_FOLDERS.has(folders[0] ?? '')) continue
    folders.forEach((_, index) => {
      const folder = folders.slice(0, index + 1).join('/')
      counts.set(folder, (counts.get(folder) ?? 0) + 1)
    })
  }
  const big = [...counts].filter(([, count]) => count >= BIG_FOLDER_FILES).map(([folder]) => folder)
  return big.filter((folder) => !big.some((other) => other.startsWith(`${folder}/`))).sort()
}

async function checkNested(root: string): Promise<Check> {
  const label = `AGENTS.md dans chaque dossier de ${BIG_FOLDER_FILES} fichiers ou plus`
  const folders = await bigFolders(root).catch(() => [])
  const present = await Promise.all(folders.map((folder) => exists(join(root, folder, 'AGENTS.md'))))
  const missing = folders.filter((_, index) => !present[index])
  if (!missing.length) return fine('nested-agents', label, 'Aucun gros dossier sans AGENTS.md.')
  const templates = missing.map((folder) => ({ path: `${folder}/AGENTS.md`, content: render(folderAgents, { dir: folder }) }))
  return check('nested-agents', label, `Sans AGENTS.md : ${missing.join(', ')}.`, templates)
}

async function checkHardRules(root: string, name: string, test: string | null): Promise<Check> {
  const label = 'Règles dures appliquées par un hook ou des permissions'
  const text = await read(join(root, '.claude/settings.json'))
  if (text === null) {
    const hook = templateFiles(name, test).filter((file) => file.path === '.claude/settings.json')
    const detail = hook.length ? '.claude/settings.json est absent.' : 'Aucune commande de test détectée : pas de hook proposé.'
    return check('hard-rules', label, detail, hook)
  }
  try {
    const settings = JSON.parse(text) as { hooks?: unknown; permissions?: unknown }
    if (settings.hooks || settings.permissions) return fine('hard-rules', label, '.claude/settings.json définit des hooks ou des permissions.')
  } catch {
    return check('hard-rules', label, '.claude/settings.json n’est pas du JSON valide : à corriger à la main.')
  }
  return check('hard-rules', label, '.claude/settings.json n’a ni hook ni permission : à compléter à la main.')
}

async function checkSpec(root: string, name: string, test: string | null): Promise<Check> {
  const label = 'docs/SPEC.md présent'
  if (await anyExists(root, SPEC_FILES)) return fine('spec', label, 'La spec existe.')
  return check('spec', label, 'docs/SPEC.md est absent.', templateFiles(name, test).slice(2, 3))
}

async function checkTaskSpecs(root: string): Promise<Check> {
  const label = 'Un dossier specs/ pour les specs par tâche'
  if (await exists(join(root, 'specs'))) return fine('task-specs', label, 'specs/ existe.')
  return check('task-specs', label, 'specs/ est absent.', [{ path: SPECS_FILE, content: specsReadme }])
}

async function checkAdr(root: string): Promise<Check> {
  const label = 'Des ADR pour les décisions d’architecture'
  if (await anyExists(root, ADR_FOLDERS)) return fine('adr', label, 'Un dossier d’ADR existe.')
  return check('adr', label, 'Aucun dossier d’ADR (docs/adr).', [{ path: ADR_FILE, content: adr }])
}

async function checkProject(root: string): Promise<Check[]> {
  const name = basename(root)
  const test = await detectTestCommand(root)
  return Promise.all([
    checkAgents(root, name, test), checkClaude(root, name, test), checkNested(root),
    checkHardRules(root, name, test), checkSpec(root, name, test), checkTaskSpecs(root), checkAdr(root),
  ])
}

// Lecture seule : rien n'est créé ni modifié.
export async function auditProject(root: string): Promise<ProjectAuditItem[]> {
  return (await checkProject(root)).map(({ id, label, ok, detail, files }) => ({ id, label, ok, detail, files }))
}

// Le renderer ne donne qu'un identifiant : les fichiers viennent d'un nouvel examen du dépôt.
export async function applyAuditFix(root: string, workspaces: string, id: StructureCheckId): Promise<ProjectBranch> {
  const item = (await checkProject(root)).find((candidate) => candidate.id === id)
  if (!item?.templates.length) throw new Error('Aucune correction automatique pour ce point.')
  return writeOnBranch(root, workspaces, {
    branch: `chore/structure-${id}`,
    message: `chore: ajouter ${item.files.join(', ')}`,
    files: item.templates,
  })
}
