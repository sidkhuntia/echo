// The review's diff model beyond parsing: hunks that belong to the index or to the working tree (a partly
// staged file in "All changes"), the unchanged lines between hunks, and where the review lands after an action.
// Pure functions over parseDiff()'s files, so web/review.test.mjs can exercise them without a DOM.

// ---------- a hunk's place in its file ----------
const oldCount = h => h.lines.reduce((n, l) => n + (l.o != null ? 1 : 0), 0)
const newCount = h => h.lines.reduce((n, l) => n + (l.n != null ? 1 : 0), 0)
// First and last old-side line a hunk covers. A hunk that only adds has no old lines: its oStart is the
// line before it, so it consumes nothing.
const oFirst = h => (oldCount(h) ? h.oStart : h.oStart + 1)
const oLast = h => (oldCount(h) ? h.oStart + oldCount(h) - 1 : h.oStart)

// The object a hunk's lines were read from: the file itself, or, for a partly staged file, the index or the
// working-tree diff it came from. Patches are built against it, because those two have their own headers.
export const sourceOf = (f, h) => h.src || f
export const sourceIndex = (f, h) => sourceOf(f, h).hunks.indexOf(h)

// ---------- staged or not ----------
// What a hunk can do depends on which side it is on. `scope` is the diff's scope: 'head' (All changes),
// 'worktree' (Unstaged), 'staged', or another one that cannot stage anything.
export function hunkSide(f, h, scope, change) {
  if (scope === 'worktree') return 'work'
  if (scope === 'staged') return 'index'
  if (scope !== 'head') return ''
  if (h.side) return h.side
  if (!change || change.conflict) return ''
  if (change.work && !change.index) return 'work'
  if (change.index && !change.work) return 'index'
  return ''
}
// Staged hunks are labelled in All changes only: in the Staged view everything is, in Unstaged nothing is.
export const isStagedHunk = (f, h, scope, change) => scope === 'head' && hunkSide(f, h, scope, change) === 'index'

// "1 of 2 hunks staged" for a partly staged file, "Staged" for a staged one, nothing otherwise.
export function stagedProgress(f, scope, change) {
  if (scope !== 'head' || !f.hunks.length) return ''
  const n = f.hunks.filter(h => isStagedHunk(f, h, scope, change)).length
  if (!n) return ''
  return n === f.hunks.length ? 'Staged' : `${n} of ${f.hunks.length} hunks staged`
}

// A partly staged file shows its staged hunks, then its unstaged ones. `staged` and `work` are the same file
// parsed from the Staged and the Unstaged diffs; the file keeps the totals of the All changes diff.
export function mergeSides(f, staged, work) {
  const sides = []
  for (const [side, part, scope] of [['index', staged, 'staged'], ['work', work, 'worktree']]) {
    if (!part || !part.hunks.length) continue
    const src = { path: f.path, isNew: part.isNew, isDeleted: part.isDeleted, fileMode: part.fileMode, renamedFrom: part.renamedFrom, scope, hunks: part.hunks }
    for (const h of part.hunks) { h.side = side; h.src = src }
    sides.push(part.hunks)
  }
  if (!sides.length) return false
  f.hunks = sides.flat()
  f.sides = true
  return true
}

// ---------- the lines between hunks ----------
// Gap k lies before hunk k; gap hunks.length is the end of the file. Every row says how many lines are hidden
// (null at the end of a file, until the file is read) and which hunks it can grow.
export function gaps(f) {
  const out = []
  if (f.isNew || f.isDeleted || f.binary || f.note || !f.hunks.length) return out
  const hs = f.hunks
  for (let k = 0; k <= hs.length; k++) {
    const next = hs[k], prev = hs[k - 1]
    // Two sides of one file do not share line numbers: nothing is hidden between them.
    if (next && prev && next.src !== prev.src) continue
    let count
    if (!prev) count = oFirst(next) - 1
    else if (!next) {
      const full = sourceOf(f, prev).fullLen
      // Git ends a hunk with up to 3 unchanged lines unless the file ends first, so fewer means nothing is below.
      if (full == null && trailing(prev) < 3) continue
      count = full == null ? null : full - oLast(prev)
    } else count = oFirst(next) - oLast(prev) - 1
    if (count === 0) continue
    // Between sections the first hunk of the second one has its own "top" gap.
    out.push({ k, count, grows: { up: !!next, down: !!prev } })
  }
  return out
}

const trailing = h => { let n = 0; for (let i = h.lines.length - 1; i >= 0 && h.lines[i].t === 'ctx'; i--) n++; return n }
const CHUNK = 20

// Reads the whole file out of a full-context diff of it (one big hunk): the unchanged lines by old line number.
export function fullOf(part) {
  const map = new Map()
  let last = 0
  for (const h of part?.hunks || []) for (const l of h.lines) if (l.t === 'ctx') { map.set(l.o, { o: l.o, n: l.n, text: l.text }); last = Math.max(last, l.o) }
  return { map, last }
}

const reindex = h => {
  h.lines.forEach((l, i) => { l.i = i })
  h.colored = false
  const first = h.lines.find(l => l.o != null), firstN = h.lines.find(l => l.n != null)
  h.range = `@@ -${h.oStart},${oldCount(h)} +${h.nStart},${newCount(h)} @@`
  return first && firstN
}

// Pulls `want` unchanged lines (or all of them) of gap k into a neighbour: 'up' grows the hunk below the gap
// upward, 'down' grows the hunk above it downward. `full` is fullOf() of the same source. Returns the number
// of lines added.
export function expandGap(f, k, dir, want, full) {
  const hs = f.hunks, g = gaps(f).find(x => x.k === k)
  if (!g) return 0
  const src = sourceOf(f, hs[k] || hs[k - 1])
  if (src.fullLen == null) src.fullLen = full.last
  const total = g.count == null ? src.fullLen - oLast(hs[k - 1]) : g.count
  const take = Math.max(0, Math.min(want === Infinity ? total : want, total))
  if (!take) return 0
  let added = 0
  if (dir === 'up' && hs[k]) {
    const h = hs[k], to = oFirst(h) - 1, lines = []
    for (let o = to - take + 1; o <= to; o++) { const r = full.map.get(o); if (!r) break; lines.push({ t: 'ctx', i: 0, o: r.o, n: r.n, text: r.text }) }
    if (lines.length) {
      h.lines.unshift(...lines)
      h.oStart = lines[0].o; h.nStart = lines[0].n
      added = lines.length
    }
  } else if (dir === 'down' && hs[k - 1]) {
    const h = hs[k - 1], from = oLast(h) + 1, lines = []
    for (let o = from; o < from + take; o++) { const r = full.map.get(o); if (!r) break; lines.push({ t: 'ctx', i: 0, o: r.o, n: r.n, text: r.text }) }
    if (lines.length) { h.lines.push(...lines); added = lines.length }
  }
  if (added) reindex(dir === 'up' ? hs[k] : hs[k - 1])
  return added
}
export { CHUNK }

// A short fingerprint of a file's diff as git gave it: path, each hunk's side and header, and every line. Taken
// before any expansion, so it says whether a re-read brought the same diff back (expansions are then re-applied).
export function fileSig(f) {
  let h = 2166136261
  const mix = s => { for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) } }
  mix(f.path); mix('\u0001' + (f.renamedFrom || ''))
  for (const hk of f.hunks) {
    mix('\u0002' + (hk.side || '') + (hk.src?.scope || '') + hk.range)
    for (const l of hk.lines) mix(l.t[0] + l.text + '\n')
  }
  return (h >>> 0).toString(36) + ':' + f.hunks.length
}

// ---------- landing after an action ----------
// Before a hunk is staged, unstaged or discarded, remember what it was: which side's hunks the review should
// walk on, and how many of those come before it in its file.
export function landingFor(files, path, hi, scope, changes) {
  const f = files.find(x => x.path === path)
  const h = f?.hunks[hi]
  if (!h) return null
  const kind = hunkSide(f, h, scope, changes?.get(path))
  if (!kind) return null
  const before = f.hunks.slice(0, hi).filter(x => hunkSide(f, x, scope, changes?.get(path)) === kind).length
  return { path, kind, before, hi, file: files.indexOf(f) }
}

// After the diff is read again: the hunk that takes the acted one's place. The next hunk of the same kind in
// the file, else the first of that kind in a later file, else the last of that kind in the file, else the file
// itself. Returns { file, hunk } as indexes, hunk -1 for "just the file", or null when the file is gone.
export function landing(files, fa, scope, changes) {
  let fi = files.findIndex(f => f.path === fa.path)
  const kindIn = (f, h) => hunkSide(f, h, scope, changes?.get(f.path))
  // The file itself is gone (its last hunk was discarded): the file that moved into its place, or the one before it.
  if (fi < 0) {
    if (!files.length) return null
    const from = Math.min(fa.file ?? 0, files.length - 1)
    for (let k = from; k < files.length; k++) { const i = files[k].hunks.findIndex(h => kindIn(files[k], h) === fa.kind); if (i >= 0) return { file: k, hunk: i } }
    return { file: from, hunk: files[from].hunks.length ? 0 : -1 }
  }
  const same = files[fi].hunks.map((h, i) => [h, i]).filter(([h]) => kindIn(files[fi], h) === fa.kind)
  if (fa.before < same.length) return { file: fi, hunk: same[fa.before][1] }
  for (let k = fi + 1; k < files.length; k++) {
    const i = files[k].hunks.findIndex(h => kindIn(files[k], h) === fa.kind)
    if (i >= 0) return { file: k, hunk: i }
  }
  if (same.length) return { file: fi, hunk: same.at(-1)[1] }
  const n = files[fi].hunks.length
  return { file: fi, hunk: n ? Math.min(fa.hi, n - 1) : -1 }
}

// The step j/k take through the change map: every hunk of every file, in order; a file with no hunks (a binary
// file, a rename) is one tick of its own.
export function mapTicks(files) {
  const out = []
  files.forEach((f, i) => {
    if (!f.hunks.length) out.push({ file: i, hunk: -1, of: 0 })
    else f.hunks.forEach((h, hi) => out.push({ file: i, hunk: hi, of: f.hunks.length }))
  })
  return out
}

export const tickLabel = (f, hi, n, h) => (hi < 0 ? f.path : `${f.path}, hunk ${hi + 1} of ${n}${h && h.add + h.del ? `, ${h.add} added, ${h.del} removed` : ''}`)

// Overall position for the status bar: the current hunk's number among all hunks of the review.
export function overallHunk(files, file, hunk) {
  let n = 0, total = 0
  files.forEach((f, i) => { if (i < file) n += f.hunks.length; total += f.hunks.length })
  return { at: hunk >= 0 ? n + hunk + 1 : 0, total }
}

// Size of the bytes shown for a binary file.
export function formatBytes(n) {
  if (!(n >= 0)) return ''
  if (n < 1024) return `${n} B`
  if (n < 1048576) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  return `${(n / 1048576).toFixed(1)} MB`
}
