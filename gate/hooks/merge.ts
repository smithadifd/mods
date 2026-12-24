import { isBranch, isHost, isOwner, isRepo, isSha } from './commands'
import { parsePullUrl } from './github'

/** Which pull request a merge command names: the branch's own, one by number, or one by its branch. */
export type Selector = { kind: 'current' } | { kind: 'number'; number: number } | { kind: 'branch'; branch: string }
export type RepoName = { host: string; owner: string; repo: string }
export type Target = { selector: Selector; repo: RepoName | null }

/**
 * A `gh pr merge` found in a shell command: what it names and the head it is pinned to, or why that cannot be told.
 * The grammar is small on purpose. Anything outside it is `unreadable`, and the row then says the gate is not known.
 */
export type Merge = { kind: 'target'; target: Target; pin: string | null } | { kind: 'unreadable'; why: string }

type Word = { text: string; isDynamic: boolean }

const AT_COMMAND = /(?:^|[\n;&|(]|\b(?:then|do|else|if|while|until|time|command|exec)\b)\s*(?:\w+=\S*\s+)*(?:\S*\/)?gh\s[^\n;&|]*\bmerge\b/
const PREFIXES = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', 'time', 'command', 'exec', '!', '{'])
const VALUE_FLAGS = new Set(['-A', '--author-email', '-b', '--body', '-F', '--body-file', '-t', '--subject', '--match-head-commit', '-R', '--repo'])
const PLAIN_FLAGS = new Set(['--admin', '--auto', '--delete-branch', '--merge', '--rebase', '--squash'])

function unreadable(why: string): Merge {
  return { kind: 'unreadable', why }
}

/** The command as lists of words, one list per simple command; null at syntax this mod does not read. */
export function wordsOf(command: string): Word[][] | null {
  const lines: Word[][] = [[]]
  let text = ''
  let isOpen = false
  let isDynamic = false
  let skipNext = false
  const endWord = (): void => {
    if (isOpen && !skipNext) lines[lines.length - 1]?.push({ text, isDynamic })
    if (isOpen) skipNext = false
    text = ''
    isOpen = false
    isDynamic = false
  }
  const endLine = (): void => {
    endWord()
    skipNext = false
    lines.push([])
  }
  let at = 0
  /** Takes one character of an expansion: false for a substitution, which this mod does not read. */
  const dollar = (): boolean => {
    if (command[at + 1] === '(') return false
    if (/[\w{?!#@*$-]/.test(command[at + 1] ?? '')) isDynamic = true
    text += '$'
    return true
  }
  while (at < command.length) {
    const char = command[at] ?? ''
    if (char === "'") {
      const end = command.indexOf("'", at + 1)
      if (end === -1) return null
      text += command.slice(at + 1, end)
      isOpen = true
      at = end + 1
      continue
    }
    if (char === '"') {
      isOpen = true
      at += 1
      while (at < command.length && command[at] !== '"') {
        const inner = command[at] ?? ''
        if (inner === '`') return null
        if (inner === '$') {
          if (!dollar()) return null
        } else if (inner === '\\' && /["\\$`\n]/.test(command[at + 1] ?? '')) {
          at += 1
          if (command[at] !== '\n') text += command[at] ?? ''
        } else text += inner
        at += 1
      }
      if (at >= command.length) return null
      at += 1
      continue
    }
    if (char === '`' || char === '(' || char === ')') return null
    if (char === '\\') {
      const next = command[at + 1]
      if (next === undefined) return null
      if (next !== '\n') {
        text += next
        isOpen = true
      }
      at += 2
      continue
    }
    if (char === '$') {
      isOpen = true
      if (!dollar()) return null
    } else if (char === ' ' || char === '\t' || char === '\r') {
      endWord()
    } else if (char === '#' && !isOpen) {
      while (at < command.length && command[at] !== '\n') at += 1
      continue
    } else if (char === '<' || char === '>' || (char === '&' && command[at + 1] === '>')) {
      if (char === '<' && command[at + 1] === '<') return null
      // A redirection: its number and its file are no words of the command.
      if (/^\d+$/.test(text) && !isDynamic) {
        text = ''
        isOpen = false
      }
      endWord()
      while (/[<>&|]/.test(command[at] ?? '')) at += 1
      skipNext = true
      continue
    } else if (char === ';' || char === '&' || char === '|' || char === '\n') {
      endLine()
    } else {
      text += char
      isOpen = true
      if (char === '*' || char === '?' || char === '[' || char === '{' || (char === '~' && text === '~')) isDynamic = true
    }
    at += 1
  }
  endWord()
  return lines.filter(line => line.length > 0)
}

function repoOf(text: string): RepoName | null {
  const parts = text.split('/')
  const [host, owner, repo] = parts.length === 2 ? ['github.com', ...parts] : parts
  if (parts.length < 2 || parts.length > 3 || host === undefined || owner === undefined || repo === undefined) return null
  return isHost(host) && isOwner(owner) && isRepo(repo) ? { host, owner, repo } : null
}

/** One simple command, its words after any assignment: a merge, or null when it is some other command. */
function mergeOf(words: readonly Word[]): Merge | null {
  const [first, ...rest] = words
  if (first === undefined || first.isDynamic || !(first.text === 'gh' || first.text.endsWith('/gh'))) return null
  const positional: Word[] = []
  let repo: Word | null = null
  let pin: Word | null = null
  let odd: string | null = null
  for (let at = 0; at < rest.length; at += 1) {
    const word = rest[at]
    if (word === undefined) break
    if (word.text === '--') {
      positional.push(...rest.slice(at + 1))
      break
    }
    if (!word.text.startsWith('-') || word.text === '-') {
      positional.push(word)
      continue
    }
    const equals = word.text.startsWith('--') ? word.text.indexOf('=') : -1
    const flag = equals === -1 ? word.text : word.text.slice(0, equals)
    if (flag === '--help' || flag === '-h' || flag === '--disable-auto') return null
    if (VALUE_FLAGS.has(flag)) {
      let value: Word | undefined = { text: word.text.slice(equals + 1), isDynamic: word.isDynamic }
      if (equals === -1) {
        at += 1
        value = rest[at]
      }
      if (value === undefined) odd = `${flag} has no value`
      else if (flag === '-R' || flag === '--repo') repo = value
      else if (flag === '--match-head-commit') pin = value
    } else if (!(equals === -1 && PLAIN_FLAGS.has(flag)) && !/^-[dmrs]+$/.test(flag)) {
      odd = 'it has a flag this mod does not know'
    }
  }
  if (positional[0]?.text !== 'pr' || positional[1]?.text !== 'merge') return null
  if (odd !== null) return unreadable(odd)
  if (positional.length > 3) return unreadable('it names more than one pull request')
  const named = positional[2]
  if (named?.isDynamic === true || repo?.isDynamic === true) return unreadable('it names the pull request through the shell')
  let place: RepoName | null = null
  if (repo !== null) {
    place = repoOf(repo.text)
    if (place === null) return unreadable('it names a repository this mod cannot read')
    if (named === undefined) return unreadable('it names a repository and no pull request')
  }
  const pinned = pin === null ? null : !pin.isDynamic && isSha(pin.text) ? pin.text : 'unread'
  if (named === undefined) return { kind: 'target', target: { selector: { kind: 'current' }, repo: null }, pin: pinned }
  const number = /^#?([1-9][0-9]{0,9})$/.exec(named.text)
  if (number !== null) return { kind: 'target', target: { selector: { kind: 'number', number: Number(number[1]) }, repo: place }, pin: pinned }
  const url = parsePullUrl(named.text)
  if (url !== null) {
    return { kind: 'target', target: { selector: { kind: 'number', number: url.number }, repo: { host: url.host, owner: url.owner, repo: url.repo } }, pin: pinned }
  }
  if (!isBranch(named.text)) return unreadable('it names the pull request in a form this mod does not read')
  return { kind: 'target', target: { selector: { kind: 'branch', branch: named.text }, repo: place }, pin: pinned }
}

/** The merge a shell command makes, or null when it makes none. */
export function parseMerge(command: string): Merge | null {
  if (!/\bgh\b/.test(command) || !/\bmerge\b/.test(command)) return null
  const lines = wordsOf(command)
  if (lines === null) return AT_COMMAND.test(command) ? unreadable('the command uses shell syntax this mod does not read') : null
  const found: Merge[] = []
  let isElsewhere = false
  for (const line of lines) {
    let words = line
    while (words[0] !== undefined && (PREFIXES.has(words[0].text) || /^\w+=/.test(words[0].text))) words = words.slice(1)
    const name = words[0]?.text ?? ''
    // A new folder, or a repository named in the environment, changes which pull request a bare number means.
    if (['cd', 'pushd', 'popd'].includes(name) || line.some(word => /^GH_(?:REPO|HOST)=/.test(word.text))) isElsewhere = true
    const merge = mergeOf(words)
    if (merge === null) continue
    found.push(merge.kind === 'target' && merge.target.repo === null && isElsewhere ? unreadable('the command changes folder or repository first') : merge)
  }
  if (found.length > 1) return unreadable('the command holds more than one merge')
  return found[0] ?? null
}
