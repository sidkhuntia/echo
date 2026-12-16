// Pure logic for the Changes list and the commit composer: no DOM, no state, so it can be tested.

export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`

// ---------- rows ----------
// A row's checkbox says whether the file is staged. A file with both sides (partly staged) is mixed in
// either group, and clicking it finishes the move that group offers: stage the rest, or unstage the rest.
export function checkState(c, sec) {
  if (sec === 'merge') return 'unchecked'
  if (c.index && c.work) return 'mixed'
  return sec === 'staged' ? 'checked' : 'unchecked'
}
// The other group a partly staged file also appears in; '' when it has only one side.
export function twinSec(c, sec) {
  if (sec === 'merge' || !c.index || !c.work) return ''
  return sec === 'staged' ? 'work' : 'staged'
}
// Staging or unstaging a staged rename must carry the old path too, or Git keeps half of the move.
export function withRenamed(paths, changes) {
  const out = []
  for (const p of paths) {
    out.push(p)
    const from = changes.get(p)?.from
    if (from && !paths.includes(from)) out.push(from)
  }
  return out
}
export function renameLabel(c) {
  if (!c.from) return ''
  const d = (a, b) => (a.slice(0, a.lastIndexOf('/') + 1) === b.slice(0, b.lastIndexOf('/') + 1) ? b.slice(b.lastIndexOf('/') + 1) : b)
  return d(c.path, c.from)
}
export function partlyTitle(c) {
  const a = c.index, b = c.work
  if (!a || !b) return ''
  const s = x => (x.binary ? 'binary' : `+${x.added} −${x.deleted}`)
  return `Partly staged: ${s(a)} staged, ${s(b)} not`
}

// ---------- group headers ----------
export function groupTotals(rows, sec) {
  const key = sec === 'staged' ? 'index' : sec === 'work' ? 'work' : ''
  let added = 0, deleted = 0, binary = 0
  if (key) for (const c of rows) {
    const st = c[key]
    if (!st) continue
    if (st.binary) binary++
    else { added += st.added; deleted += st.deleted }
  }
  return { files: rows.length, added, deleted, binary }
}

// ---------- keyboard ----------
// Where a roving list lands after a key. Returns the new index, or -1 when the key is not a move.
export function moveIndex(key, idx, len) {
  if (!len) return -1
  if (key === 'ArrowDown') return Math.min(len - 1, idx + 1)
  if (key === 'ArrowUp') return Math.max(0, idx - 1)
  if (key === 'Home') return 0
  if (key === 'End') return len - 1
  return -1
}
// A shift-extended selection: every key between the anchor and the target, inclusive.
export function rangeKeys(keys, anchor, to) {
  const a = keys.indexOf(anchor), b = keys.indexOf(to)
  if (a < 0 || b < 0) return to ? [to] : []
  return keys.slice(Math.min(a, b), Math.max(a, b) + 1)
}
// After a row leaves the list (staged, discarded) focus goes to the next row, else the previous one.
export function neighborKey(keys, key) {
  const i = keys.indexOf(key)
  if (i < 0) return keys[0] || ''
  return keys[i + 1] ?? keys[i - 1] ?? ''
}

// ---------- commit message ----------
// The composer shows a summary line and a description, but the message the rest of the app reads and
// writes stays one string: the first line, a blank line, then the body.
export function splitMessage(v) {
  const s = String(v ?? '')
  const i = s.indexOf('\n')
  if (i < 0) return { summary: s, body: '' }
  return { summary: s.slice(0, i), body: s.slice(i + 1).replace(/^\s*\n/, '').replace(/^\n+/, '') }
}
export function composeMessage(summary, body) {
  const b = String(body ?? '').replace(/\s+$/, '')
  return b.trim() ? `${summary}\n\n${b}` : summary
}
export const SUMMARY_SOFT = 50, SUMMARY_HARD = 72, BODY_WRAP = 72
// The counter stays out of the way until the summary nears the soft limit, then warns past the hard one.
export function summaryCounter(len) {
  if (len < SUMMARY_SOFT - 10) return { text: '', level: '' }
  return { text: `${len}/${SUMMARY_SOFT}`, level: len > SUMMARY_HARD ? 'warn' : len > SUMMARY_SOFT ? 'over' : '' }
}
export function longBodyLines(body) {
  return String(body || '').split('\n').filter(l => l.length > BODY_WRAP).length
}

// ---------- commit validation ----------
// One validator for every way to commit (button, ⌘↵, Enter in the summary), so they all say the same
// thing in the same order: the message first, then what is staged.
export function commitCheck({ summary = '', staged = 0, unstaged = 0, conflicts = 0, takeAll = false, amending = false, all = false }) {
  if (!summary.trim()) return { ok: false, field: 'summary', text: 'Write a commit message first' }
  if (all && conflicts) return { ok: false, field: '', text: 'Resolve the merge conflicts before staging everything' }
  if (amending) return { ok: true }
  if (takeAll) return unstaged ? { ok: true } : { ok: false, field: '', text: 'Nothing to commit' }
  if (!staged) return { ok: false, field: '', text: unstaged ? 'Nothing staged. Stage a file, or use Stage all & commit' : 'Nothing to commit' }
  return { ok: true }
}

// ---------- commit button ----------
export function commitLabel({ staged, unstaged, takeAll, amending }) {
  if (amending) return staged ? `Amend + ${plural(staged, 'file')}` : 'Amend commit'
  if (takeAll) return unstaged ? `Commit ${plural(unstaged, 'file')}` : 'Commit'
  return staged ? `Commit ${plural(staged, 'file')}` : 'Commit'
}
// The line under the message: what stays out of the commit, or why nothing can be committed.
export function stayLine({ staged, unstaged, takeAll, amending }) {
  if (amending) return { kind: 'text', text: staged ? `Adds ${plural(staged, 'staged file')} to the last commit` : 'Rewrites the message of the last commit' }
  if (takeAll && unstaged) return { kind: 'text', text: `Nothing staged: commits all ${plural(unstaged, 'change')} after you confirm` }
  if (!staged) return { kind: 'text', text: unstaged ? 'Nothing staged yet. Stage files to commit them' : '' }
  if (unstaged) return { kind: 'stay', text: `${plural(unstaged, 'unstaged file')} ${unstaged === 1 ? 'stays' : 'stay'} out` }
  return { kind: 'text', text: '' }
}
