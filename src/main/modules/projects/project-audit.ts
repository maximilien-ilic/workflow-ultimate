import { lstat, readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { MAX_AUDIT_FILES, structureCheckIds, type ProjectAuditItem, type ProjectBranch, type StructureCheckId } from '../../../shared/ipc'
import { exists, writeOnBranch, type TemplateFile } from './project-branch'
import { NO_FSMONITOR, runGit } from './git-env'
import { entryMode, MAX_READ_BYTES, readRegular, refReader, resolveBaseRevision } from './project-read'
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
const ADR_FOLDER = 'docs/adr'
const SPEC_FILES = ['docs/SPEC.md', 'SPEC.md']
const ADR_FILE = `${ADR_FOLDER}/0001-record-architecture-decisions.md`
const SPECS_FILE = 'specs/README.md'
const CLAUDE_POINTER = '@AGENTS.md'
const UNREADABLE = `n’est pas un fichier ordinaire lisible (lien, tube nommé ou plus de ${MAX_READ_BYTES / 1024 / 1024} Mio) : à corriger à la main.`

type Check = ProjectAuditItem & { templates: TemplateFile[] }
type Context = { root: string; name: string; test: string | null }

const lineCount = (text: string) => text.split('\n').length - (text.endsWith('\n') ? 1 : 0)

// Un lien ou un fichier sur le chemin ne peut pas servir de dossier parent.
async function kind(root: string, path: string): Promise<'absent' | 'file' | 'dir' | 'other'> {
  const parent = dirname(path)
  if (parent !== '.') {
    const parentKind = await kind(root, parent)
    if (parentKind !== 'dir') return parentKind === 'absent' ? 'absent' : 'other'
  }
  try {
    const info = await lstat(join(root, path))
    return info.isFile() ? 'file' : info.isDirectory() ? 'dir' : 'other'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : 'other'
  }
}

function check(id: StructureCheckId, label: string, detail: string, templates: TemplateFile[] = [], ok = false): Check {
  return { id, label, ok, detail, files: templates.map((file) => file.path), templates }
}

const fine = (id: StructureCheckId, label: string, detail: string) => check(id, label, detail, [], true)
const generated = ({ name, test }: Context, path: string) => templateFiles(name, test).filter((file) => file.path === path)

async function checkAgents(context: Context): Promise<Check> {
  const label = `AGENTS.md présent et de moins de ${AGENTS_MAX_LINES + 1} lignes`
  const file = await readRegular(context.root, 'AGENTS.md')
  if (file === 'absent') return check('agents', label, 'AGENTS.md est absent.', generated(context, 'AGENTS.md'))
  if (file === 'unreadable') return check('agents', label, `AGENTS.md ${UNREADABLE}`)
  const lines = lineCount(file.text)
  if (lines > AGENTS_MAX_LINES)
    return check('agents', label, `AGENTS.md fait ${lines} lignes (maximum ${AGENTS_MAX_LINES}) : à raccourcir à la main.`)
  return fine('agents', label, `AGENTS.md fait ${lines} lignes.`)
}

async function checkClaude(context: Context): Promise<Check> {
  const label = 'CLAUDE.md pointe vers AGENTS.md'
  const file = await readRegular(context.root, 'CLAUDE.md')
  if (file === 'absent') return check('claude', label, 'CLAUDE.md est absent.', generated(context, 'CLAUDE.md'))
  if (file === 'unreadable') return check('claude', label, `CLAUDE.md ${UNREADABLE}`)
  if (!file.text.includes(CLAUDE_POINTER)) return check('claude', label, `CLAUDE.md ne contient pas ${CLAUDE_POINTER} : à corriger à la main.`)
  return fine('claude', label, `CLAUDE.md contient ${CLAUDE_POINTER}.`)
}

// Dossiers (jusqu'à BIG_FOLDER_DEPTH niveaux) qui dépassent le seuil, sans gros sous-dossier plus précis.
async function bigFolders(root: string): Promise<string[]> {
  // --deduplicate : un fichier en conflit figure à trois étapes de l'index et ne compte qu'une fois.
  const listed = await runGit(root, [...NO_FSMONITOR, 'ls-files', '-z', '--deduplicate'], LIST_FILES_TIMEOUT_MS)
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

async function checkNested({ root }: Context): Promise<Check> {
  const label = `AGENTS.md dans chaque dossier de ${BIG_FOLDER_FILES} fichiers ou plus`
  const folders = await bigFolders(root).catch(() => null)
  if (!folders) return check('nested-agents', label, 'La vérification n’a pas abouti : Git n’a pas pu lister les fichiers suivis.')
  const present = await Promise.all(folders.map((folder) => exists(join(root, folder, 'AGENTS.md'))))
  const missing = folders.filter((_, index) => !present[index])
  if (!missing.length) return fine('nested-agents', label, 'Aucun gros dossier sans AGENTS.md.')
  const templates = missing.map((folder) => ({ path: `${folder}/AGENTS.md`, content: render(folderAgents, { dir: folder }) }))
  return check('nested-agents', label, `Sans AGENTS.md : ${missing.join(', ')}.`, templates)
}

const nonEmptyString = z.string().trim().min(1)
const permissionRules = z.array(nonEmptyString).min(1)
const hookHandler = z.discriminatedUnion('type', [
  z.object({ type: z.literal('command'), command: nonEmptyString }),
  z.object({ type: z.literal('http'), url: z.url() }),
  z.object({ type: z.literal('mcp_tool'), server: nonEmptyString, tool: nonEmptyString }),
  z.object({ type: z.literal('prompt'), prompt: nonEmptyString }),
  z.object({ type: z.literal('agent'), prompt: nonEmptyString }),
])
const hookGroup = z.object({ matcher: z.string().optional(), hooks: z.array(z.unknown()) })

function hasHook(section: unknown): boolean {
  if (typeof section !== 'object' || section === null || Array.isArray(section)) return false
  return Object.values(section).some((groups: unknown) =>
    Array.isArray(groups) && groups.some((group: unknown) => {
      const parsed = hookGroup.safeParse(group)
      return parsed.success && parsed.data.hooks.some((handler) => hookHandler.safeParse(handler).success)
    }))
}

async function checkHardRules(context: Context): Promise<Check> {
  const label = 'Règles dures appliquées par un hook ou des permissions'
  const file = await readRegular(context.root, '.claude/settings.json')
  if (file === 'absent') {
    const hook = generated(context, '.claude/settings.json')
    const detail = hook.length ? '.claude/settings.json est absent.' : 'Aucune commande de test détectée : pas de hook proposé.'
    return check('hard-rules', label, detail, hook)
  }
  if (file === 'unreadable') return check('hard-rules', label, `.claude/settings.json ${UNREADABLE}`)
  try {
    const settings = JSON.parse(file.text) as {
      disableAllHooks?: boolean
      hooks?: unknown
      permissions?: Partial<Record<'allow' | 'deny' | 'ask', unknown>>
    } | null
    const hasPermission = (['allow', 'deny', 'ask'] as const).some((key) =>
      permissionRules.safeParse(settings?.permissions?.[key]).success)
    if (hasPermission || (settings?.disableAllHooks !== true && hasHook(settings?.hooks)))
      return fine('hard-rules', label, '.claude/settings.json définit des hooks ou des permissions.')
  } catch {
    return check('hard-rules', label, '.claude/settings.json n’est pas du JSON valide : à corriger à la main.')
  }
  return check('hard-rules', label, '.claude/settings.json n’a ni hook ni permission : à compléter à la main.')
}

async function checkSpec(context: Context): Promise<Check> {
  const label = 'docs/SPEC.md présent'
  const kinds = await Promise.all(SPEC_FILES.map((path) => kind(context.root, path)))
  if (kinds.includes('file')) return fine('spec', label, 'La spec existe.')
  if (kinds.some((found) => found !== 'absent')) return check('spec', label, 'Un élément nommé SPEC.md n’est pas un fichier ordinaire : à corriger à la main.')
  return check('spec', label, 'docs/SPEC.md est absent.', generated(context, 'docs/SPEC.md'))
}

async function checkTaskSpecs({ root }: Context): Promise<Check> {
  const label = 'Un dossier specs/ pour les specs par tâche'
  const found = await kind(root, 'specs')
  if (found === 'dir') return fine('task-specs', label, 'specs/ existe.')
  if (found !== 'absent') return check('task-specs', label, 'specs existe mais n’est pas un dossier : à corriger à la main.')
  return check('task-specs', label, 'specs/ est absent.', [{ path: SPECS_FILE, content: specsReadme }])
}

async function hasAdr(root: string, folder: string): Promise<boolean> {
  if ((await kind(root, folder)) !== 'dir') return false
  const entries = await readdir(join(root, folder)).catch(() => [])
  const files = await Promise.all(entries.filter((entry) => entry.endsWith('.md')).map((entry) => kind(root, `${folder}/${entry}`)))
  return files.includes('file')
}

async function checkAdr({ root }: Context): Promise<Check> {
  const label = 'Des ADR pour les décisions d’architecture'
  if ((await Promise.all(ADR_FOLDERS.map((folder) => hasAdr(root, folder)))).some(Boolean)) return fine('adr', label, 'Un dossier d’ADR contient au moins un ADR.')
  const target = await kind(root, ADR_FOLDER)
  if (target !== 'absent' && target !== 'dir') return check('adr', label, `${ADR_FOLDER} n’est pas un dossier : à corriger à la main.`)
  return check('adr', label, 'Aucun ADR (docs/adr).', [{ path: ADR_FILE, content: adr }])
}

const TREE_MODE = '040000'

// Un parent de la destination qui n'est pas un dossier sur la base (fichier, lien) empêche d'y écrire.
// Lectures une à une : lancer des centaines de Git d'un coup épuise les descripteurs de fichiers.
async function blockingParent(root: string, baseRevision: string, path: string, known: Map<string, string | null>): Promise<string | undefined> {
  const parents = path.split('/').slice(0, -1).map((_, index, folders) => folders.slice(0, index + 1).join('/'))
  for (const parent of parents) {
    if (!known.has(parent)) known.set(parent, await entryMode(root, baseRevision, parent))
    const mode = known.get(parent)
    if (mode !== null && mode !== TREE_MODE) return parent
  }
  return undefined
}

// Les fichiers s'ajoutent sur la révision de base : ceux qu'elle contient déjà, ou dont un parent y bloque, ne sont ni
// proposés ni écrits. Le plafond du canal s'applique ensuite, sur ce qui reste à ajouter. Une lecture Git en échec
// lève une erreur : elle n'est jamais prise pour un fichier absent.
async function limitToBase(root: string, baseRevision: string | null, item: Check): Promise<Check> {
  if (!item.templates.length) return item
  if (!baseRevision) return unverified(item)
  const notes: string[] = []
  let templates: TemplateFile[] = []
  const parents = new Map<string, string | null>()
  for (const file of item.templates) {
    const blocking = await blockingParent(root, baseRevision, file.path, parents)
    if (blocking) notes.push(`${blocking} n’est pas un dossier sur la branche de base : ${file.path} est à ajouter à la main.`)
    else if ((await entryMode(root, baseRevision, file.path)) !== null)
      notes.push(`${file.path} est présent sur la branche de base, absent du checkout.`)
    else templates.push(file)
  }
  if (templates.length > MAX_AUDIT_FILES) {
    notes.push(`Plus de ${MAX_AUDIT_FILES} fichiers à ajouter, trop pour une correction automatique : à ajouter à la main.`)
    templates = []
  }
  if (!notes.length) return item
  return { ...item, detail: `${item.detail} ${notes.join(' ')}`, templates, files: templates.map((file) => file.path) }
}

const checks: Record<StructureCheckId, (context: Context) => Promise<Check>> = {
  agents: checkAgents,
  claude: checkClaude,
  'nested-agents': checkNested,
  'hard-rules': checkHardRules,
  spec: checkSpec,
  'task-specs': checkTaskSpecs,
  adr: checkAdr,
}

// Le hook s'installe sur la branche de base : la commande de test se lit dans cette révision, pas dans le checkout.
async function contextOf(root: string, baseRevision: string | null): Promise<Context> {
  const test = baseRevision ? await detectTestCommand(refReader(root, baseRevision)) : null
  return { root, name: basename(root), test }
}

// La base n'a pas pu être lue : aucune correction n'est proposée.
const unverified = (item: Check): Check =>
  ({ ...item, detail: `${item.detail} La vérification sur la branche de base n’a pas abouti : aucune correction automatique.`, templates: [], files: [] })

// Lecture seule : rien n'est créé ni modifié.
export async function auditProject(root: string): Promise<ProjectAuditItem[]> {
  const baseRevision = await resolveBaseRevision(root).catch(() => null)
  const context = await contextOf(root, baseRevision)
  const checked = await Promise.all(structureCheckIds.map((id) => checks[id](context)))
  const results: Check[] = []
  for (const item of checked) results.push(await limitToBase(root, baseRevision, item).catch(() => unverified(item)))
  return results.map(({ id, label, ok, detail, files }) => ({ id, label, ok, detail, files }))
}

// Le renderer donne un identifiant et, s'il les a, les fichiers présentés : les fichiers viennent d'un nouvel examen,
// limité à ce point, et la correction est refusée si cette liste diffère de celle que l'utilisateur a vue.
export async function applyAuditFix(root: string, workspaces: string, id: StructureCheckId, shown?: string[]): Promise<ProjectBranch> {
  const baseRevision = await resolveBaseRevision(root).catch(rejectUnverified)
  const found = await checks[id](await contextOf(root, baseRevision))
  const item = await limitToBase(root, baseRevision, found).catch(rejectUnverified)
  if (shown && shown.join('\0') !== item.files.join('\0'))
    throw new Error(`Le bilan est périmé : la branche de base a changé depuis son affichage. Relancez le bilan. ${item.detail}`)
  if (!item.templates.length) throw new Error(`Aucune correction automatique pour ce point. ${item.detail}`)
  return writeOnBranch(root, workspaces, {
    baseRevision,
    branch: `chore/structure-${id}`,
    message: `chore: ajouter ${item.files.join(', ')}`,
    files: item.templates,
  })
}

function rejectUnverified(cause: unknown): never {
  throw new Error('La vérification sur la branche de base n’a pas abouti : rien n’a été écrit.', { cause })
}
