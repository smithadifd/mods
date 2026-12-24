import type { Elements, RenderElement } from 'claude-code'

import type { Evidence, MergeMark, Stamped } from '../types'
import { MERGED, ago, count, judge, jobsPhrase, markOf, mergeLine, reviewsPhrase, short, staleAfter } from './judge'
import type { JobRow, Jobs, Judged, Moved, Reason, ReviewRow, Standing, Tone } from './judge'
import type { Options } from './options'

/** The elements the mod draws with; the same names on every surface. */
export type Ui = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button' | 'Link'>

export type Act = {
  refresh: () => void
  copy: (text: string) => Promise<void>
}

export type Frame = { width: number; now: number; isReading: boolean; options: Options }

/** A merge that was sent and never read back is given up on after this long. */
const MARK_WAIT_MS = 2 * 60_000

const TONE_COLOR: Readonly<Record<Tone, string | undefined>> = { green: 'success', red: 'error', waiting: 'suggestion', other: 'warning', unknown: 'warning' }
const STANDING: Readonly<Record<Standing, { mark: string; words: string; color: string }>> = {
  ready: { mark: '✓', words: 'Ready to merge', color: 'success' },
  'not-ready': { mark: '✗', words: 'Not ready', color: 'error' },
  'not-known': { mark: '?', words: 'Not known', color: 'warning' },
}
const REASON_MARK: Readonly<Record<Reason['kind'], { mark: string; color: string | undefined }>> = {
  bad: { mark: '✗', color: 'error' },
  unknown: { mark: '?', color: 'warning' },
  note: { mark: '·', color: undefined },
}
const REVIEW_WORD: Readonly<Record<ReviewRow['state'], { mark: string; word: string; color: string | undefined }>> = {
  approved: { mark: '✓', word: 'approved', color: 'success' },
  changes: { mark: '✗', word: 'asked changes', color: 'error' },
  commented: { mark: '·', word: 'commented', color: undefined },
  dismissed: { mark: '○', word: 'dismissed', color: 'warning' },
  pending: { mark: '…', word: 'pending', color: undefined },
  unknown: { mark: '?', word: 'not known', color: 'warning' },
}

/** How long until then, rounded up to a minute. */
function within(ms: number): string {
  return `in ${count(Math.max(1, Math.ceil(ms / 60_000)), 'minute')}`
}

function lasted(ms: number | null): string {
  if (ms === null) return ''
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

function cut(text: string, width: number): string {
  return text.length <= width ? text : `${text.slice(0, Math.max(1, width - 1))}…`
}

/** Rows that line up: one Text to a row in a box that keeps its columns on every surface and never wraps them. */
function rowsBox(ui: Ui, key: string, rows: RenderElement[]): RenderElement {
  const { Box } = ui
  return (
    <Box key={key} flexDirection="column" mono overflowX="scroll">
      {rows}
    </Box>
  )
}

function heading(ui: Ui, title: string, note: string): RenderElement {
  const { Box, Text } = ui
  return (
    <Box marginTop={1} gap={1}>
      <Text bold>{title}</Text>
      <Text dimColor>{note}</Text>
    </Box>
  )
}

/** One job: its mark and word first, in columns of their own, so a name of any width moves nothing. */
function jobRow(ui: Ui, row: JobRow, took: number): RenderElement {
  const { Text } = ui
  return (
    <Text wrap="truncate-end" dimColor={!row.isGate}>
      <Text color={row.isGate ? TONE_COLOR[row.tone] : undefined}>{`${markOf(row.tone)} ${row.word.padEnd(12)}`}</Text>
      {took > 0 ? ` ${lasted(row.tookMs).padStart(took)}  ` : ' '}
      {row.name}
      <Text dimColor>{`  ${row.from}${row.isGate ? '' : ', not a gate'}`}</Text>
    </Text>
  )
}

function jobsSection(ui: Ui, judged: Judged, head: string): RenderElement {
  const { Box, Text } = ui
  if (!judged.jobs.known) {
    return (
      <Box key="jobs" flexDirection="column">
        {heading(ui, 'Jobs', `on ${short(head)}`)}
        <Text>
          <Text color="warning">? not known: </Text>
          {judged.jobs.why}
        </Text>
      </Box>
    )
  }
  const jobs: Jobs = judged.jobs.value
  const took = Math.max(...jobs.rows.map(row => lasted(row.tookMs).length))
  const skipped = jobs.skipped > 0 ? `, ${jobs.skipped} skipped` : ''
  return (
    <Box key="jobs" flexDirection="column">
      {heading(ui, 'Jobs', `${jobs.green} of ${jobs.total} green on ${short(head)}${skipped}`)}
      {rowsBox(ui, 'job-rows', jobs.rows.map(row => jobRow(ui, row, took)))}
      {jobs.earlierRuns > 0 && <Text dimColor>{`${count(jobs.earlierRuns, 'earlier run')} on this head left out: the workflow ran again`}</Text>}
    </Box>
  )
}

function reviewRow(ui: Ui, row: ReviewRow, now: number): RenderElement {
  const { Text } = ui
  const { mark, word, color } = REVIEW_WORD[row.state]
  // A review of another commit says nothing for this head, so it never wears its own color.
  const where = row.isOnHead ? 'this head' : row.head === null ? 'head not known' : `on ${short(row.head)}`
  return (
    <Text wrap="truncate-end">
      <Text color={row.isOnHead ? color : undefined} dimColor={!row.isOnHead}>{`${mark} ${word.padEnd(14)}`}</Text>
      <Text color={row.isOnHead ? undefined : 'warning'}>{where.padEnd(16)}</Text>
      <Text dimColor>{ago(now - Date.parse(row.at)).padEnd(10)}</Text>
      {row.by}
      {row.family !== null && <Text dimColor>{`  ${row.family}`}</Text>}
    </Text>
  )
}

function reviewsSection(ui: Ui, judged: Judged, frame: Frame): RenderElement {
  const { Box, Text } = ui
  if (!judged.reviews.known) {
    return (
      <Box key="reviews" flexDirection="column">
        {heading(ui, 'Reviews', '')}
        <Text>
          <Text color="warning">? not known: </Text>
          {judged.reviews.why}
        </Text>
      </Box>
    )
  }
  const rows = judged.reviews.value
  const onHead = rows.filter(row => row.isOnHead).length
  const elsewhere = rows.length - onHead
  const note = rows.length === 0 ? 'none yet' : `${onHead} of this head${elsewhere > 0 ? `, ${elsewhere} of another commit` : ''}`
  return (
    <Box key="reviews" flexDirection="column">
      {heading(ui, 'Reviews', note)}
      {rows.length > 0 && rowsBox(ui, 'review-rows', rows.map(row => reviewRow(ui, row, frame.now)))}
    </Box>
  )
}

function headSection(ui: Ui, evidence: Evidence): RenderElement {
  const { Box, Text } = ui
  const { pull, local } = evidence
  const words = (): { text: string; color: string | undefined } => {
    if (local === null) return { text: '', color: undefined }
    if (local.head === pull.head) return { text: 'the same commit', color: undefined }
    if (local.ahead === null || local.behind === null) return { text: '? another commit; fetch to compare', color: 'warning' }
    const parts = [
      local.ahead > 0 ? `${count(local.ahead, 'commit')} not on the pull request` : '',
      local.behind > 0 ? `${count(local.behind, 'commit')} behind it` : '',
    ].filter(part => part !== '')
    return { text: `${local.ahead > 0 ? '! ' : ''}${parts.join(', ')}`, color: local.ahead > 0 ? 'warning' : undefined }
  }
  const { text, color } = words()
  return (
    <Box key="head" flexDirection="column">
      {heading(ui, 'Head', '')}
      {rowsBox(ui, 'head-rows', [
        <Text wrap="truncate-end">
          {'pull request  '}
          {pull.head.slice(0, 12)}
        </Text>,
        ...(local === null
          ? []
          : [
              <Text wrap="truncate-end">
                {'this folder   '}
                {local.head.slice(0, 12)}
                {'  '}
                <Text color={color} dimColor={color === undefined}>
                  {text}
                </Text>
              </Text>,
            ]),
      ])}
    </Box>
  )
}

function mergeSection(ui: Ui, evidence: Evidence, judged: Judged, act: Act): RenderElement {
  const { Box, Button, Text } = ui
  const line = mergeLine(evidence.pull)
  const note = judged.standing === 'ready' ? 'pinned to this head; this mod never runs it' : 'pinned to this head, which is not ready; this mod never runs it'
  return (
    <Box key="merge" flexDirection="column">
      {heading(ui, 'Merge line', note)}
      <Text>{line}</Text>
      <Box>
        <Button key="copy" label="Copy" hotkey="c" onPress={() => act.copy(line)} />
      </Box>
    </Box>
  )
}

function topRow(ui: Ui, read: Stamped | null, act: Act, frame: Frame): RenderElement {
  const { Box, Button, Text } = ui
  const age = read === null ? '' : `${read.reading.kind === 'limited' ? 'refused' : 'read'} ${ago(frame.now - read.at)}`
  return (
    <Box key="top" gap={1} marginTop={1}>
      <Button key="refresh" label="Refresh" hotkey="r" onPress={() => act.refresh()} />
      <Text dimColor>{frame.isReading ? 'reading…' : age}</Text>
    </Box>
  )
}

function plain(ui: Ui, title: string, detail: string, read: Stamped | null, act: Act, frame: Frame): RenderElement {
  const { Box, Text } = ui
  return (
    <Box flexDirection="column">
      <Text bold>{title}</Text>
      <Text dimColor>{detail}</Text>
      {topRow(ui, read, act, frame)}
    </Box>
  )
}

/** The whole pane. */
export function pane(ui: Ui, read: Stamped | null, act: Act, frame: Frame): RenderElement {
  const { Box, Link, Text } = ui
  const say = (title: string, detail: string): RenderElement => plain(ui, title, detail, read, act, frame)
  if (read === null) return say(frame.isReading ? 'Reading the pull request…' : 'Not read yet', 'It is read with git and gh, and never written to.')
  const { reading } = read
  switch (reading.kind) {
    case 'no-repository':
      return say('No repository here', 'This session is not in a git repository, so there is no pull request to show.')
    case 'no-branch':
      return say('No branch checked out', `The folder is on commit ${short(reading.head)} with no branch, and a pull request belongs to a branch.`)
    case 'no-remote':
      return say('No GitHub repository', 'This repository has no remote on a GitHub host that gh knows.')
    case 'no-pull':
      return say('No pull request', reading.branch === '' ? 'GitHub has no pull request of that name.' : `GitHub has no pull request for the branch ${cut(reading.branch, Math.max(20, frame.width - 45))}.`)
    case 'refused':
      return say('? Not known', `The pull request could not be read: ${reading.why}`)
    case 'limited':
      return say('? Not known', `${reading.why}. It is asked again ${within(reading.until - frame.now)}, and Refresh waits for that too.`)
    case 'pull':
      break
  }
  const { evidence } = reading
  const { pull } = evidence
  const place = `${pull.ref.owner}/${pull.ref.repo}`
  const label = pull.state !== 'open' ? pull.state : pull.isDraft ? 'draft' : 'open, ready for review'
  const header = (
    <Box key="header" flexDirection="column">
      <Text bold wrap="truncate-end">{`#${pull.ref.number} ${pull.title}`}</Text>
      <Text dimColor wrap="truncate-end">{`${place}  ${pull.branch} into ${pull.base}  by ${pull.author}`}</Text>
      <Box gap={1}>
        <Text color={pull.state === 'merged' ? 'merged' : pull.state === 'closed' ? 'error' : pull.isDraft ? 'warning' : undefined}>{label}</Text>
        <Link href={pull.url} label={pull.url} />
      </Box>
    </Box>
  )
  if (pull.state !== 'open') {
    return (
      <Box flexDirection="column">
        {header}
        <Text dimColor>{`This pull request is ${pull.state}: there is nothing left to gate.`}</Text>
        {topRow(ui, read, act, frame)}
      </Box>
    )
  }
  const judged = judge(evidence, frame.options)
  const isStale = frame.now - read.at > staleAfter(frame.options)
  const standing = STANDING[isStale ? 'not-known' : judged.standing]
  return (
    <Box flexDirection="column">
      {header}
      {topRow(ui, read, act, frame)}
      <Box key="verdict" flexDirection="column" marginTop={1}>
        <Text bold color={standing.color}>{`${standing.mark} ${standing.words}`}</Text>
        {isStale && <Text>{'  ? the last read is too old to go by; press Refresh'}</Text>}
        {judged.reasons.map(reason => (
          <Text>
            <Text color={REASON_MARK[reason.kind].color}>{`  ${REASON_MARK[reason.kind].mark} `}</Text>
            {reason.text}
          </Text>
        ))}
      </Box>
      {jobsSection(ui, judged, pull.head)}
      {reviewsSection(ui, judged, frame)}
      {headSection(ui, evidence)}
      {mergeSection(ui, evidence, judged, act)}
    </Box>
  )
}

export function movedWords(number: number, moved: Moved): string {
  return `#${number} moved after ${moved.by}'s review: ${short(moved.from)} is now ${short(moved.to)}`
}

export function limitedWords(number: number, waitMs: number): string {
  return `#${number}'s gate is not known: GitHub's request limit, asked again ${within(waitMs)}`
}

/** The band: one row, only while the head has moved past the last review or GitHub's limit hides a gate that was shown. */
export function band(ui: Ui, mark: '!' | '?', words: string, onHide: () => Promise<void>): RenderElement {
  const { Box, Button, Text } = ui
  return (
    <Box gap={1}>
      <Text wrap="truncate-end">
        <Text color="warning">{`${mark} `}</Text>
        {words}
      </Text>
      <Button key="hide" label="Hide" role="dismiss" onPress={onHide} />
    </Box>
  )
}

function pinWords(pin: string | null, head: string): Reason {
  if (pin === null) return { kind: 'note', text: 'the command is not pinned to a head' }
  if (pin === head) return { kind: 'note', text: 'the command is pinned to this head' }
  return pin === 'unread' ? { kind: 'unknown', text: 'the head it is pinned to cannot be read' } : { kind: 'bad', text: `the command is pinned to ${short(pin)}, another head` }
}

/** The lines under a merge command: the gate as it stood when the command was sent. */
export function mergeRow(ui: Ui, mark: MergeMark | { why: string }, frame: Frame): RenderElement {
  const { Box, Text } = ui
  const notKnown = (why: string): RenderElement => (
    <Text>
      <Text color="warning">{'  ? gate not known: '}</Text>
      {why}
    </Text>
  )
  if ('why' in mark) return notKnown(mark.why)
  if (mark.read === null) {
    return frame.now - mark.askedAt > MARK_WAIT_MS ? notKnown('it was not read in time') : <Text dimColor>{'  gate: reading…'}</Text>
  }
  const { reading } = mark.read
  if (reading.kind === 'refused' || reading.kind === 'limited') return notKnown(reading.why)
  if (reading.kind !== 'pull') return notKnown('there is no pull request to read here')
  const { evidence } = reading
  const { pull } = evidence
  // Whatever else is wrong with it: the reading runs beside the command, so this may be the merge that just went through.
  if (pull.state === 'merged') return notKnown(MERGED)
  const judged = judge(evidence, frame.options)
  const pin = pinWords(mark.pin, pull.head)
  const standing = STANDING[pin.kind === 'bad' ? 'not-ready' : pin.kind === 'unknown' && judged.standing === 'ready' ? 'not-known' : judged.standing]
  const reviews = reviewsPhrase(judged.reviews)
  // The row keeps to about two lines: the first reasons, how many more there are, and always the pin.
  const all = judged.reasons.filter(reason => reason.kind !== 'note').map(reason => reason.text)
  const reasons = [...all.slice(0, 2), ...(all.length > 2 ? [`${count(all.length - 2, 'more reason')}`] : []), pin.text]
  return (
    <Box flexDirection="column">
      <Text>
        <Text color={standing.color}>{`  ${standing.mark} gate at this merge: ${standing.words.toLowerCase()}`}</Text>
        {`  #${pull.ref.number} on ${short(pull.head)}, ${jobsPhrase(judged.jobs)}${reviews === '' ? ', no reviews' : `, ${reviews}`}`}
      </Text>
      <Text dimColor>{`    ${reasons.join('; ')}`}</Text>
    </Box>
  )
}
