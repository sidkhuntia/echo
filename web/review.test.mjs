import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseDiff } from './diffparse.js'
import { hunkPatch, filePatch, quotePath } from './patch.js'
import { wordRanges, pairRuns, injectMarks } from './wordiff.js'
import { reviewPrompt, noteRef, notesText } from './notes.js'
import * as RD from './review-diff.js'

const git = (cwd, input, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, input, encoding: 'utf8' })

function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'echo-patch-'))
  git(dir, '', 'init', '-q')
  for (const [n, c] of Object.entries(files)) writeFileSync(join(dir, n), c)
  git(dir, '', 'add', '-A'); git(dir, '', 'commit', '-q', '-m', 'base')
  return dir
}
const rows = n => Array.from({ length: n }, (_, i) => `row${i + 1}`)

test('a whole hunk stages, and unstages again', () => {
  const dir = repo({ 'f.txt': rows(30).join('\n') + '\n' })
  const next = rows(30); next[2] = 'TOP'; next[26] = 'BOTTOM'
  writeFileSync(join(dir, 'f.txt'), next.join('\n') + '\n')
  const [f] = parseDiff(git(dir, '', 'diff', '--no-color', '-U1'))
  assert.equal(f.hunks.length, 2)
  git(dir, hunkPatch(f, 0), 'apply', '--cached', '--recount', '-')
  assert.match(git(dir, '', 'diff', '--cached'), /\+TOP/)
  assert.doesNotMatch(git(dir, '', 'diff', '--cached'), /BOTTOM/)
  const [s] = parseDiff(git(dir, '', 'diff', '--cached', '--no-color', '-U1'))
  git(dir, hunkPatch(s, 0, { reverse: true }), 'apply', '--cached', '--recount', '-R', '-')
  assert.equal(git(dir, '', 'diff', '--cached'), '')
})

test('stage only some lines of a hunk', () => {
  const dir = repo({ 'g.txt': 'a\nb\nc\nd\n' })
  writeFileSync(join(dir, 'g.txt'), 'a\nB\nC\nd\nE\n')
  const [f] = parseDiff(git(dir, '', 'diff', '--no-color'))
  const h = f.hunks[0]
  // pick the -b/+B pair and nothing else
  const pick = new Set(h.lines.filter(l => (l.t === 'del' && l.text === 'b') || (l.t === 'add' && l.text === 'B')).map(l => l.i))
  git(dir, hunkPatch(f, 0, { lines: pick }), 'apply', '--cached', '--recount', '-')
  // Git lists the deletions before the additions, so a kept deletion's neighbour sits between them.
  assert.equal(git(dir, '', 'show', ':g.txt'), 'a\nc\nB\nd\n')
  assert.equal(readFileSync(join(dir, 'g.txt'), 'utf8'), 'a\nB\nC\nd\nE\n')
})

test('discard only some lines of a hunk from the working tree', () => {
  const dir = repo({ 'h.txt': 'a\nb\nc\nd\n' })
  writeFileSync(join(dir, 'h.txt'), 'a\nB\nC\nd\n')
  const [f] = parseDiff(git(dir, '', 'diff', '--no-color'))
  const pick = new Set(f.hunks[0].lines.filter(l => l.text === 'C' || l.text === 'c').map(l => l.i))
  git(dir, hunkPatch(f, 0, { lines: pick, reverse: true }), 'apply', '--recount', '-R', '-')
  assert.equal(readFileSync(join(dir, 'h.txt'), 'utf8'), 'a\nc\nB\nd\n')
})

test('unstage only some lines of a staged hunk', () => {
  const dir = repo({ 'u.txt': 'a\nb\nc\n' })
  writeFileSync(join(dir, 'u.txt'), 'A\nb\nC\n')
  git(dir, '', 'add', 'u.txt')
  const [f] = parseDiff(git(dir, '', 'diff', '--cached', '--no-color'))
  const pick = new Set(f.hunks[0].lines.filter(l => l.text === 'C' || l.text === 'c').map(l => l.i))
  git(dir, hunkPatch(f, 0, { lines: pick, reverse: true }), 'apply', '--cached', '--recount', '-R', '-')
  assert.equal(git(dir, '', 'show', ':u.txt'), 'A\nb\nc\n')
})

test('part of a new file can be staged', () => {
  const dir = repo({ 'base.txt': 'x\n' })
  writeFileSync(join(dir, 'new.txt'), 'l1\nl2\nl3\n')
  let text = ''
  try { git(dir, '', 'diff', '--no-index', '--no-color', '--', '/dev/null', 'new.txt') } catch (e) { text = e.stdout }
  const [f] = parseDiff(text)
  assert.equal(f.isNew, true)
  const pick = new Set(f.hunks[0].lines.filter(l => l.text !== 'l3').map(l => l.i))
  git(dir, hunkPatch(f, 0, { lines: pick }), 'apply', '--cached', '--recount', '-')
  assert.equal(git(dir, '', 'show', ':new.txt'), 'l1\nl2\n')
})

test('a file without a trailing newline keeps its marker', () => {
  const dir = repo({ 'n.txt': 'a\nb' })
  writeFileSync(join(dir, 'n.txt'), 'a\nB')
  const [f] = parseDiff(git(dir, '', 'diff', '--no-color'))
  git(dir, filePatch(f), 'apply', '--cached', '--recount', '-')
  assert.equal(git(dir, '', 'show', ':n.txt'), 'a\nB')
})

test('a patch with nothing selected is null', () => {
  const [f] = parseDiff('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n')
  assert.equal(hunkPatch(f, 0, { lines: new Set() }), null)
})

test('names with unusual bytes are quoted like Git quotes them', () => {
  assert.equal(quotePath('a b.txt'), 'a b.txt')
  assert.equal(quotePath('é.txt'), '"\\303\\251.txt"')
  assert.equal(quotePath('q"x'), '"q\\"x"')
})

test('word ranges mark only what changed', () => {
  const r = wordRanges('const total = price * qty', 'const total = price * quantity')
  assert.deepEqual(r.a, [[22, 25]])
  assert.deepEqual(r.b, [[22, 30]])
  assert.equal(wordRanges('alpha beta gamma', 'zzz yyy xxx'), null)
})

test('runs of deletions and additions pair up', () => {
  const lines = [{ t: 'del', text: 'a x' }, { t: 'del', text: 'b y' }, { t: 'add', text: 'a X' }, { t: 'add', text: 'b Y' }, { t: 'ctx', text: 'c' }]
  const p = pairRuns(lines)
  assert.equal(p.length, 2)
  assert.equal(p[0][1].text, 'a X')
})

test('marks nest properly around highlight tags and entities', () => {
  const html = '<span class="k">if</span> (a &amp;&amp; b)'
  assert.equal(injectMarks(html, [[1, 4]]), '<span class="k">i<mark class="wd">f</mark></span><mark class="wd"> (</mark>a &amp;&amp; b)')
  assert.equal(injectMarks('x &lt; y', [[2, 3]]), 'x <mark class="wd">&lt;</mark> y')
  assert.equal(injectMarks('plain', []), 'plain')
})

test('the review prompt carries paths, lines, notes and ground rules', () => {
  const notes = [
    { path: 'src/b.go', line: 7, text: 'Why a global?', code: 'var cache = map[string]int{}' },
    { path: 'src/a.go', line: 42, text: 'Handle the error.\nDo not ignore it.', code: 'x, _ := f()' },
    { path: 'src/a.go', line: 3, side: 'old', text: 'Put this back', done: false },
    { path: 'src/a.go', line: 10, end: 14, text: 'Extract this block', code: 'for ...' },
    { path: 'src/d.go', line: 0, text: 'Add tests for this file' },
    { path: 'src/c.go', line: 1, text: 'resolved already', done: true },
  ]
  const p = reviewPrompt({ repo: 'echo', branch: 'main', notes })
  assert.match(p, /left 5 comments/)
  assert.match(p, /1\. src\/a\.go:3 \(removed line\)/)
  assert.match(p, /2\. src\/a\.go:10-14/)
  assert.match(p, /3\. src\/a\.go:42/)
  assert.match(p, /> x, _ := f\(\)/)
  assert.match(p, /src\/b\.go:7/)
  assert.match(p, /src\/d\.go \(whole file\)\n   Add tests/)
  assert.doesNotMatch(p, /resolved already/)
  assert.doesNotMatch(p, /Rejected|Accepted/)
  assert.match(p, /Do not commit, stage, unstage or discard/)
  assert.equal(noteRef({ path: 'a', line: 4, end: 6 }), 'a:4-6')
  assert.match(notesText([notes[0]]), /^1\. src\/b\.go:7\n   > var cache/)
})

const ch = (work, index) => ({ work, index })

test('a partly staged file is drawn from its two diffs, and each hunk is patched against its own', () => {
  const dir = repo({ 'p.txt': rows(40).join('\n') + '\n' })
  const next = rows(40); next[2] = 'TOP'; next[35] = 'BOTTOM'
  writeFileSync(join(dir, 'p.txt'), next.join('\n') + '\n')
  const [first] = parseDiff(git(dir, '', 'diff', '--no-color'))
  git(dir, hunkPatch(first, 0), 'apply', '--cached', '--recount', '-')
  const [head] = parseDiff(git(dir, '', 'diff', 'HEAD', '--no-color'))
  const [st] = parseDiff(git(dir, '', 'diff', '--cached', '--no-color'))
  const [wk] = parseDiff(git(dir, '', 'diff', '--no-color'))
  assert.ok(RD.mergeSides(head, st, wk))
  assert.deepEqual(head.hunks.map(h => h.side), ['index', 'work'])
  assert.equal(RD.stagedProgress(head, 'head', ch(true, true)), '1 of 2 hunks staged')
  const scope = 'head', c = ch(true, true)
  assert.equal(RD.hunkSide(head, head.hunks[0], scope, c), 'index')
  assert.equal(RD.hunkSide(head, head.hunks[1], scope, c), 'work')
  // Unstage the staged one: its source is the staged diff, so the reverse patch applies to the index.
  const s0 = RD.sourceOf(head, head.hunks[0])
  git(dir, hunkPatch(s0, RD.sourceIndex(head, head.hunks[0]), { reverse: true }), 'apply', '--cached', '--recount', '-R', '-')
  assert.equal(git(dir, '', 'diff', '--cached'), '')
  // Stage the other one from its own diff.
  const s1 = RD.sourceOf(head, head.hunks[1])
  git(dir, hunkPatch(s1, RD.sourceIndex(head, head.hunks[1])), 'apply', '--cached', '--recount', '-')
  assert.match(git(dir, '', 'diff', '--cached'), /\+BOTTOM/)
  assert.doesNotMatch(git(dir, '', 'diff', '--cached'), /TOP/)
})

test('a staged file is staged, a work file is not, and only live scopes can stage', () => {
  const f = { path: 'a', hunks: [{ lines: [] }] }
  assert.equal(RD.hunkSide(f, f.hunks[0], 'head', ch(false, true)), 'index')
  assert.equal(RD.hunkSide(f, f.hunks[0], 'head', ch(true, false)), 'work')
  assert.equal(RD.hunkSide(f, f.hunks[0], 'head', ch(true, true)), '')
  assert.equal(RD.hunkSide(f, f.hunks[0], 'commit', ch(true, false)), '')
  assert.equal(RD.isStagedHunk(f, f.hunks[0], 'staged', ch(false, true)), false)
  assert.equal(RD.stagedProgress(f, 'head', ch(false, true)), 'Staged')
})

test('rows for the lines between hunks count them, and expanding grows the neighbours', () => {
  const dir = repo({ 'g.txt': rows(60).join('\n') + '\n' })
  const next = rows(60); next[4] = 'A'; next[50] = 'B'
  writeFileSync(join(dir, 'g.txt'), next.join('\n') + '\n')
  const [f] = parseDiff(git(dir, '', 'diff', '--no-color'))
  assert.equal(f.hunks.length, 2)
  let g = RD.gaps(f)
  // 1 line above A's context (lines 1), 39 hidden between, and the rest below (unknown until read).
  assert.deepEqual(g.map(x => [x.k, x.count]), [[0, 1], [1, 39], [2, null]])
  const [whole] = parseDiff(git(dir, '', 'diff', '--no-color', '-U100000'))
  const full = RD.fullOf(whole)
  assert.equal(RD.expandGap(f, 1, 'down', RD.CHUNK, full), 20)
  assert.equal(RD.gaps(f).find(x => x.k === 1).count, 19)
  // The patch of the grown hunk still applies.
  git(dir, hunkPatch(f, 0), 'apply', '--cached', '--recount', '-')
  assert.match(git(dir, '', 'diff', '--cached'), /\+A/)
  assert.equal(RD.expandGap(f, 1, 'up', Infinity, full), 19)
  assert.ok(!RD.gaps(f).some(x => x.k === 1))
  // Reading the file tells where it ends: nothing is hidden below once the last hunk reaches it.
  assert.equal(RD.expandGap(f, 2, 'down', Infinity, full), 6)
  assert.ok(!RD.gaps(f).some(x => x.k === 2))
})

test('a file fingerprint is stable for the same diff and changes with it, so expansions can be re-applied', () => {
  const dir = repo({ 'h.txt': rows(60).join('\n') + '\n' })
  const next = rows(60); next[4] = 'A'; next[50] = 'B'
  writeFileSync(join(dir, 'h.txt'), next.join('\n') + '\n')
  const diff = () => parseDiff(git(dir, '', 'diff', '--no-color'))[0]
  const [a, b] = [diff(), diff()]
  assert.equal(RD.fileSig(a), RD.fileSig(b))
  const [whole] = parseDiff(git(dir, '', 'diff', '--no-color', '-U100000'))
  const full = RD.fullOf(whole)
  const sig = RD.fileSig(a)
  RD.expandGap(a, 1, 'down', RD.CHUNK, full) // the fingerprint is of the diff as read: re-applying the same op on b gives the same file
  RD.expandGap(b, 1, 'down', RD.CHUNK, full)
  assert.deepEqual(a.hunks.map(h => h.lines.length), b.hunks.map(h => h.lines.length))
  assert.equal(RD.fileSig(diff()), sig)
  next[50] = 'C'
  writeFileSync(join(dir, 'h.txt'), next.join('\n') + '\n')
  assert.notEqual(RD.fileSig(diff()), sig)
})

test('after an action the review lands on the next hunk of the same kind', () => {
  const mk = (path, sides) => ({ path, hunks: sides.map(side => ({ side, lines: [] })) })
  const files = [mk('a', ['work', 'work', 'work']), mk('b', ['work'])]
  const changes = new Map([['a', ch(true, true)], ['b', ch(true, false)]])
  const fa = RD.landingFor(files, 'a', 1, 'head', changes)
  assert.deepEqual(fa, { path: 'a', kind: 'work', before: 1, hi: 1, file: 0 })
  // Staged hunk 1: the file is now index, work, work; the next unstaged one is the second of that kind.
  const after = [mk('a', ['index', 'work', 'work']), files[1]]
  assert.deepEqual(RD.landing(after, fa, 'head', changes), { file: 0, hunk: 2 })
  // Nothing left in the file: the first one of that kind in a later file.
  const done = [mk('a', ['index']), files[1]]
  assert.deepEqual(RD.landing(done, { ...fa, before: 1 }, 'head', changes), { file: 1, hunk: 0 })
  // Nothing anywhere: the file's own last hunk, and a vanished file lands nowhere.
  assert.deepEqual(RD.landing([mk('a', ['index'])], fa, 'head', changes), { file: 0, hunk: 0 })
  assert.equal(RD.landing([], fa, 'head', changes), null)
  // The file vanished: the one that took its place.
  assert.deepEqual(RD.landing([files[1]], fa, 'head', changes), { file: 0, hunk: 0 })
})

test('the change map walks every hunk, and the position counts them all', () => {
  const files = [{ path: 'a', hunks: [{ add: 1, del: 0 }, { add: 0, del: 2 }] }, { path: 'b', hunks: [] }, { path: 'c', hunks: [{ add: 3, del: 3 }] }]
  assert.deepEqual(RD.mapTicks(files).map(t => [t.file, t.hunk]), [[0, 0], [0, 1], [1, -1], [2, 0]])
  assert.deepEqual(RD.overallHunk(files, 2, 0), { at: 3, total: 3 })
  assert.equal(RD.tickLabel(files[0], 1, 2, files[0].hunks[1]), 'a, hunk 2 of 2, 0 added, 2 removed')
  assert.equal(RD.formatBytes(600), '600 B')
  assert.equal(RD.formatBytes(2048), '2.0 KB')
})
