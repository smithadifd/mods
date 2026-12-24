import type { TrailCategory, TrailListed, TrailLoaded, TrailMemory, TrailServer, TrailToolShare } from '../types'
import { clean, isRecord } from './model'

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function word(value: unknown): string {
  return typeof value === 'string' ? clean(value) : ''
}

function rows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? (value as unknown[]).filter(isRecord) : []
}

function heaviest<T extends { tokens: number; name?: string }>(list: T[]): T[] {
  return list.sort((a, b) => b.tokens - a.tokens)
}

/** Cuts the engine's context breakdown to what the pane draws, or null when there is none. Nothing at zero is kept. */
export function loadedOf(breakdown: unknown): TrailLoaded | null {
  if (!isRecord(breakdown)) return null
  const categories = rows(breakdown.categories)
  const category = (one: Record<string, unknown>): TrailCategory => ({ id: word(one.id), name: word(one.name), tokens: count(one.tokens) })
  const used = heaviest(categories.filter(one => one.kind === 'used').map(category).filter(one => one.tokens > 0))
  const threshold = count(breakdown.autoCompactThreshold)
  return {
    total: count(breakdown.totalTokens),
    window: count(breakdown.rawMaxTokens),
    percent: count(breakdown.percentage),
    compactsAt: breakdown.isAutoCompactEnabled === true && threshold > 0 ? threshold : null,
    used,
    onDemand: categories.filter(one => one.kind === 'deferred').reduce((sum, one) => sum + count(one.tokens), 0),
    memory: heaviest(rows(breakdown.memoryFiles).map((one): TrailMemory => ({ path: word(one.path), type: word(one.type), tokens: count(one.tokens) }))),
    skills: skillsOf(breakdown.skills),
    servers: serversOf(breakdown.mcpTools),
    agents: heaviest(rows(breakdown.agents).map((one): TrailListed => ({ name: word(one.agentType), source: sourceOf(one.source), tokens: count(one.tokens) }))),
    messages: messagesOf(breakdown.messageBreakdown),
  }
}

/** Whether a breakdown says plainly that what is drawn now stays on this machine. An absent or unknown answer says no. */
export function isKeptHere(breakdown: unknown): boolean {
  return isRecord(breakdown) && breakdown.isPersistedOffBox === false
}

/** The engine's word for where a thing was defined, in plain words. */
const SOURCES: Readonly<Record<string, string>> = {
  userSettings: 'user',
  projectSettings: 'project',
  localSettings: 'local',
  policySettings: 'managed',
  flagSettings: 'command line',
  'built-in': 'built in',
  syncedSkills: 'synced',
}

function sourceOf(source: unknown, plugin?: unknown): string {
  const from = word(plugin)
  if (from !== '') return `plugin ${from}`
  const said = word(source)
  return Object.hasOwn(SOURCES, said) ? (SOURCES[said] ?? said) : said
}

function skillsOf(value: unknown): TrailLoaded['skills'] {
  if (!isRecord(value) || count(value.totalSkills) === 0) return null
  return {
    total: count(value.totalSkills),
    included: count(value.includedSkills),
    tokens: count(value.tokens),
    list: heaviest(rows(value.skillFrontmatter).map((one): TrailListed => ({ name: word(one.name), source: sourceOf(one.source, one.pluginName), tokens: count(one.tokens) }))),
  }
}

/** The MCP tools by server. Only a schema inside the window counts toward a server's tokens. */
function serversOf(value: unknown): TrailServer[] {
  const servers = new Map<string, TrailServer>()
  for (const tool of rows(value)) {
    const name = word(tool.serverName)
    const server = servers.get(name) ?? { name, tokens: 0, loaded: 0, onDemand: 0 }
    servers.set(name, server)
    if (tool.isLoaded === true) {
      server.loaded += 1
      server.tokens += count(tool.tokens)
    } else server.onDemand += 1
  }
  return heaviest([...servers.values()])
}

function messagesOf(value: unknown): TrailLoaded['messages'] {
  if (!isRecord(value)) return null
  const tools = heaviest(
    rows(value.toolCallsByType)
      .map((one): TrailToolShare => {
        const calls = count(one.callTokens)
        const results = count(one.resultTokens)
        return { name: word(one.name), tokens: calls + results, calls, results }
      })
      .filter(one => one.tokens > 0),
  )
  const rest = heaviest(
    [
      { id: 'model', name: "the model's own words", tokens: count(value.assistantMessageTokens) },
      { id: 'person', name: "the person's messages", tokens: count(value.userMessageTokens) },
      { id: 'attached', name: 'attached by the engine', tokens: count(value.attachmentTokens) },
      { id: 'system', name: 'system text sent as messages', tokens: count(value.redirectedContextTokens) },
      { id: 'unattributed', name: 'not itemized', tokens: count(value.unattributedTokens) },
    ].filter(one => one.tokens > 0),
  )
  const total = count(value.toolCallTokens) + count(value.toolResultTokens) + rest.reduce((sum, one) => sum + one.tokens, 0)
  return total === 0 ? null : { total, tools, rest }
}
