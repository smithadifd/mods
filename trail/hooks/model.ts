import type { Trail, TrailCount, TrailKind, TrailTouch } from '../types'

/**
 * The file tools, and the one field of each that names a path. No other field of any call is read. A tool that is not
 * listed here is counted by its name alone.
 */
export const PATH_FIELDS: Readonly<Record<string, { field: string; kind: TrailKind }>> = {
  Read: { field: 'file_path', kind: 'read' },
  Edit: { field: 'file_path', kind: 'edited' },
  Write: { field: 'file_path', kind: 'edited' },
  NotebookEdit: { field: 'notebook_path', kind: 'edited' },
  Grep: { field: 'path', kind: 'searched' },
  Glob: { field: 'path', kind: 'searched' },
}

/** The tools that run a command. They are counted; the command itself is never looked at. */
export const SHELL_TOOLS: readonly string[] = ['Bash', 'PowerShell']

const KIND_ORDER: readonly TrailKind[] = ['read', 'searched', 'edited']
const LONGEST_PATH = 4096
/**
 * Control characters, the marks that reorder text (the Arabic letter mark among them) and the characters that take no
 * room (zero-width ones, the byte order mark, the soft hyphen): a path or name that holds one is not drawn as it stands.
 */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/
const EVERY_UNSAFE = new RegExp(UNSAFE.source, 'g')

export const OUTSIDE = 'outside the session folder'

export const NO_TRAIL: Trail = {
  session: null,
  files: [],
  earlier: [],
  compactions: 0,
  shell: 0,
  mainShell: 0,
  others: [],
  unnamed: 0,
  unreadable: 0,
  agents: 0,
  agentsUnread: 0,
  unplaced: 0,
  isPartial: false,
  isEarlierPartial: false,
  isFailed: false,
  readAt: null,
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A name fit to draw on one line. */
export function clean(text: string): string {
  return text.replace(EVERY_UNSAFE, ' ').trim()
}

/** An absolute path with `/` between its parts and no `.` or `..` in it, or null for anything else. */
export function pathOf(value: unknown): string | null {
  if (typeof value !== 'string' || value === '' || value.length > LONGEST_PATH || UNSAFE.test(value)) return null
  const hasDrive = /^[A-Za-z]:[\\/]/.test(value)
  if (!hasDrive && !value.startsWith('/')) return null
  const spelled = hasDrive ? value.replace(/\\/g, '/') : value
  const parts: string[] = []
  for (const part of (hasDrive ? spelled.slice(2) : spelled).split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return `${hasDrive ? spelled.slice(0, 2) : ''}/${parts.join('/')}`
}

export function folderOf(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut <= 0 ? '/' : path.slice(0, cut)
}

export function nameOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return name === '' ? path : name
}

/** The part of `path` under `root`, empty for the root itself, or null when it is not under it. */
export function under(path: string, root: string): string | null {
  if (path === root) return ''
  const start = root.endsWith('/') ? root : `${root}/`
  return path.startsWith(start) ? path.slice(start.length) : null
}

export type RawTouch = { path: string; kinds: TrailKind[] }

/** What one conversation's rows come to: names, paths and counts. */
export type Sifted = {
  touches: RawTouch[]
  shell: number
  others: TrailCount[]
  unnamed: number
  unreadable: number
  /** The ids of the sub-agents its calls started. */
  agents: string[]
}

/**
 * Reads rows as the engine lists them. Of each call it takes the tool's name and, for a file tool, the one field that
 * names a path; beside those, whether the call failed and the id of the sub-agent it started. It never reads a row's
 * text, a result, a command or any other argument. A row or call it does not know, or that throws when read, is skipped
 * and counted.
 */
export function sift(rows: unknown): Sifted {
  const touches = new Map<string, RawTouch>()
  const others = new Map<string, number>()
  const agents = new Set<string>()
  let shell = 0
  let unnamed = 0
  let unreadable = 0
  const take = (row: unknown): void => {
    const uses = isRecord(row) ? (row.toolUses ?? []) : null
    if (!Array.isArray(uses)) {
      unreadable += 1
      return
    }
    for (const use of uses as unknown[]) {
      const tool = isRecord(use) && typeof use.tool === 'string' ? clean(use.tool) : ''
      if (!isRecord(use) || tool === '') {
        unreadable += 1
        continue
      }
      if (typeof use.agentId === 'string' && use.agentId !== '') agents.add(use.agentId)
      // A refused or failed call touched nothing the trail can vouch for.
      if (use.isError === true) continue
      if (SHELL_TOOLS.includes(tool)) {
        shell += 1
        continue
      }
      const named = Object.hasOwn(PATH_FIELDS, tool) ? PATH_FIELDS[tool] : undefined
      if (named === undefined) {
        others.set(tool, (others.get(tool) ?? 0) + 1)
        continue
      }
      const path = pathOf(isRecord(use.input) ? use.input[named.field] : undefined)
      if (path === null) unnamed += 1
      else put(touches, { path, kinds: [named.kind] })
    }
  }
  for (const row of Array.isArray(rows) ? (rows as unknown[]) : [null]) {
    try {
      take(row)
    } catch {
      unreadable += 1
    }
  }
  return { touches: [...touches.values()], shell, others: countsOf(others), unnamed, unreadable, agents: [...agents] }
}

/** Adds a touch, joining what is known of its path and moving it to the end: the latest last. */
function put(into: Map<string, RawTouch>, touch: RawTouch): void {
  const known = into.get(touch.path)
  into.delete(touch.path)
  into.set(touch.path, { path: touch.path, kinds: joined(known?.kinds ?? [], touch.kinds) })
}

function joined(a: readonly TrailKind[], b: readonly TrailKind[]): TrailKind[] {
  return KIND_ORDER.filter(kind => a.includes(kind) || b.includes(kind))
}

function countsOf(counts: ReadonlyMap<string, number>): TrailCount[] {
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || compare(a.name, b.name))
}

export function addCounts(lists: readonly (readonly TrailCount[])[]): TrailCount[] {
  const all = new Map<string, number>()
  for (const list of lists) for (const one of list) all.set(one.name, (all.get(one.name) ?? 0) + one.count)
  return countsOf(all)
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** The working copy a path sits in, and the main copy of its repository. */
export type Copy = { root: string; main: string }

/**
 * The area of a path: its repository (every working copy of one repository is one area), else its top folder under the
 * session root, else the one area for everything outside.
 */
export function placed(path: string, copy: Copy | null, sessionRoot: string | null): Pick<TrailTouch, 'area' | 'areaName' | 'label'> {
  if (copy !== null) {
    const inside = under(path, copy.root)
    const label = inside === null ? path : inside === '' ? '.' : inside
    const suffix = copy.root === copy.main ? '' : ` (in ${nameOf(copy.root)})`
    return { area: copy.main, areaName: nameOf(copy.main), label: `${label}${suffix}` }
  }
  const inside = sessionRoot === null ? null : under(path, sessionRoot)
  if (inside === null || sessionRoot === null) return { area: '', areaName: OUTSIDE, label: path }
  const cut = inside.indexOf('/')
  if (cut < 0) return { area: sessionRoot, areaName: nameOf(sessionRoot), label: inside === '' ? '.' : inside }
  const folder = inside.slice(0, cut)
  return { area: `${sessionRoot === '/' ? '' : sessionRoot}/${folder}`, areaName: folder, label: inside.slice(cut + 1) }
}

/** Joins lists of touches; a later list's touch of a path is the later one. */
export function mergeTouches(lists: readonly (readonly TrailTouch[])[]): TrailTouch[] {
  const all = new Map<string, TrailTouch>()
  for (const list of lists) {
    for (const one of list) {
      const known = all.get(one.path)
      all.delete(one.path)
      all.set(one.path, known === undefined ? one : { ...one, kinds: joined(known.kinds, one.kinds), isAgentOnly: known.isAgentOnly && one.isAgentOnly })
    }
  }
  return [...all.values()]
}

/** The touches of `list` whose path is in none of `now`. */
export function without(list: readonly TrailTouch[], now: readonly TrailTouch[]): TrailTouch[] {
  const paths = new Set(now.map(one => one.path))
  return list.filter(one => !paths.has(one.path))
}

export type Area = {
  key: string
  /** Told apart by a number where two areas share a name. */
  name: string
  /** Files read or edited. */
  files: number
  read: number
  edited: number
  searched: number
  /** The latest first. */
  touches: TrailTouch[]
}

/** The areas of a list, the one with the most files first. `every` is each touch a name must be told apart among. */
export function areasOf(list: readonly TrailTouch[], every: readonly TrailTouch[] = list): Area[] {
  const names = areaNames(every)
  const areas = new Map<string, Area>()
  for (const one of list) {
    const area = areas.get(one.area) ?? { key: one.area, name: names.get(one.area) ?? one.areaName, files: 0, read: 0, edited: 0, searched: 0, touches: [] }
    areas.set(one.area, area)
    if (one.kinds.includes('read') || one.kinds.includes('edited')) area.files += 1
    for (const kind of one.kinds) area[kind] += 1
    area.touches.unshift(one)
  }
  return [...areas.values()].sort((a, b) => b.files - a.files || b.searched - a.searched || compare(a.name, b.name))
}

function areaNames(list: readonly TrailTouch[]): Map<string, string> {
  const keys = new Map(list.map(one => [one.area, one.areaName]))
  const used = new Map<string, number>()
  const names = new Map<string, string>()
  for (const [key, name] of [...keys].sort((a, b) => compare(a[0], b[0]))) {
    const nth = (used.get(name) ?? 0) + 1
    used.set(name, nth)
    names.set(key, nth === 1 ? name : `${name} (${nth})`)
  }
  return names
}

export function isPartial(trail: Trail): boolean {
  return trail.isPartial || trail.isFailed || trail.unreadable > 0 || trail.unnamed > 0 || trail.agentsUnread > 0
}

const SEGMENT_AREAS = 2
const SEGMENT_NAME = 18

/** The mod's part of the status row: the areas with the most files, counted in files. Empty when there are none. */
export function segmentOf(trail: Trail): string {
  const areas = areasOf(trail.files, [...trail.files, ...trail.earlier]).filter(area => area.files > 0)
  const [first] = areas
  if (first === undefined) return ''
  const top = areas.slice(0, SEGMENT_AREAS).map((area, index) => `${cut(area.name, SEGMENT_NAME)} ${index === 0 ? plural(area.files, 'file') : area.files}`)
  const rest = areas.length - top.length
  if (rest > 0) top.push(`+${plural(rest, 'area')}`)
  return `trail ${top.join(', ')}${isPartial(trail) ? ' (partial)' : ''}`
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`
}

export function cut(text: string, width: number): string {
  return text.length <= width ? text : `${text.slice(0, Math.max(0, width - 1))}…`
}

/** Cut at the start, so a path keeps its file's name. */
export function cutStart(text: string, width: number): string {
  return text.length <= width ? text : `…${text.slice(text.length - Math.max(0, width - 1))}`
}

/** 950, 1.2k, 14k, 1.2M. */
export function tokens(count: number): string {
  if (count < 1000) return String(Math.round(count))
  if (count < 9950) return `${(count / 1000).toFixed(1).replace(/\.0$/, '')}k`
  if (count < 999_500) return `${Math.round(count / 1000)}k`
  return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

/** A bar of `width` cells at most; anything above zero draws at least one. */
export function bar(value: number, most: number, width: number): string {
  if (value <= 0 || most <= 0 || width <= 0) return ''
  return '█'.repeat(Math.max(1, Math.min(width, Math.round((value / most) * width))))
}

export function ago(then: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - then) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  return minutes < 48 * 60 ? `${Math.floor(minutes / 60)}h ago` : `${Math.floor(minutes / 1440)}d ago`
}
