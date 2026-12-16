import test from 'node:test'
import assert from 'node:assert/strict'
import * as C from './changes.js'

const st = (a, d) => ({ added: a, deleted: d })

test('checkbox is mixed for a partly staged file in either group', () => {
  assert.equal(C.checkState({ index: st(1, 0) }, 'staged'), 'checked')
  assert.equal(C.checkState({ work: st(1, 0) }, 'work'), 'unchecked')
  assert.equal(C.checkState({ index: st(1, 0), work: st(1, 1) }, 'staged'), 'mixed')
  assert.equal(C.checkState({ index: st(1, 0), work: st(1, 1) }, 'work'), 'mixed')
  assert.equal(C.checkState({ work: st(1, 0) }, 'merge'), 'unchecked')
})

test('a partly staged file has a twin in the other group only', () => {
  const both = { index: st(2, 1), work: st(1, 0) }
  assert.equal(C.twinSec(both, 'staged'), 'work')
  assert.equal(C.twinSec(both, 'work'), 'staged')
  assert.equal(C.twinSec({ index: st(1, 0) }, 'staged'), '')
  assert.match(C.partlyTitle(both), /\+2 −1 staged, \+1 −0 not/)
})

test('acting on a renamed row carries both paths once', () => {
  const m = new Map([['docs/policies.md', { from: 'docs/notes.md' }], ['a.go', {}]])
  assert.deepEqual(C.withRenamed(['docs/policies.md', 'a.go'], m), ['docs/policies.md', 'docs/notes.md', 'a.go'])
  assert.deepEqual(C.withRenamed(['docs/policies.md', 'docs/notes.md'], m), ['docs/policies.md', 'docs/notes.md'])
  assert.equal(C.renameLabel({ path: 'docs/policies.md', from: 'docs/notes.md' }), 'notes.md')
  assert.equal(C.renameLabel({ path: 'docs/policies.md', from: 'old/notes.md' }), 'old/notes.md')
  assert.equal(C.renameLabel({ path: 'a' }), '')
})

test('group totals count files and per-side lines, and call out binaries', () => {
  const rows = [{ index: st(10, 2) }, { index: st(3, 1) }, { index: { binary: true } }]
  assert.deepEqual(C.groupTotals(rows, 'staged'), { files: 3, added: 13, deleted: 3, binary: 1 })
  assert.deepEqual(C.groupTotals(rows, 'merge'), { files: 3, added: 0, deleted: 0, binary: 0 })
})

test('roving keys', () => {
  assert.equal(C.moveIndex('ArrowDown', 0, 3), 1)
  assert.equal(C.moveIndex('ArrowDown', 2, 3), 2)
  assert.equal(C.moveIndex('ArrowUp', 0, 3), 0)
  assert.equal(C.moveIndex('Home', 2, 3), 0)
  assert.equal(C.moveIndex('End', 0, 3), 2)
  assert.equal(C.moveIndex('x', 0, 3), -1)
  assert.equal(C.moveIndex('Home', 0, 0), -1)
  assert.deepEqual(C.rangeKeys(['a', 'b', 'c', 'd'], 'b', 'd'), ['b', 'c', 'd'])
  assert.deepEqual(C.rangeKeys(['a', 'b', 'c', 'd'], 'c', 'a'), ['a', 'b', 'c'])
  assert.deepEqual(C.rangeKeys(['a'], 'zz', 'a'), ['a'])
  assert.equal(C.neighborKey(['a', 'b', 'c'], 'b'), 'c')
  assert.equal(C.neighborKey(['a', 'b', 'c'], 'c'), 'b')
  assert.equal(C.neighborKey(['a'], 'a'), '')
  assert.equal(C.neighborKey(['a', 'b'], 'gone'), 'a')
})

test('message splits into summary and body and composes back', () => {
  assert.deepEqual(C.splitMessage('Add x'), { summary: 'Add x', body: '' })
  assert.deepEqual(C.splitMessage('Add x\n\nWhy.\nMore.'), { summary: 'Add x', body: 'Why.\nMore.' })
  assert.deepEqual(C.splitMessage('Add x\nWhy.'), { summary: 'Add x', body: 'Why.' })
  assert.equal(C.composeMessage('Add x', ''), 'Add x')
  assert.equal(C.composeMessage('Add x', '  \n'), 'Add x')
  assert.equal(C.composeMessage('Add x', 'Why.\n'), 'Add x\n\nWhy.')
  const m = 'Fix y\n\nBecause z.'
  const { summary, body } = C.splitMessage(m)
  assert.equal(C.composeMessage(summary, body), m)
})

test('summary counter shows near 50 and warns past 72', () => {
  assert.equal(C.summaryCounter(12).text, '')
  assert.deepEqual(C.summaryCounter(42), { text: '42/50', level: '' })
  assert.equal(C.summaryCounter(60).level, 'over')
  assert.equal(C.summaryCounter(73).level, 'warn')
  assert.equal(C.longBodyLines('a\n' + 'x'.repeat(80) + '\nb'), 1)
})

test('one validator: message first, then what is staged', () => {
  const base = { summary: '', staged: 0, unstaged: 3 }
  assert.equal(C.commitCheck(base).text, 'Write a commit message first')
  assert.equal(C.commitCheck({ ...base, summary: 'x' }).text, 'Nothing staged. Stage a file, or use Stage all & commit')
  assert.equal(C.commitCheck({ summary: 'x', staged: 0, unstaged: 0 }).text, 'Nothing to commit')
  assert.ok(C.commitCheck({ summary: 'x', staged: 1, unstaged: 0 }).ok)
  assert.ok(C.commitCheck({ summary: 'x', staged: 0, unstaged: 2, takeAll: true }).ok)
  assert.ok(C.commitCheck({ summary: 'x', staged: 0, unstaged: 0, amending: true }).ok)
  assert.equal(C.commitCheck({ summary: ' ', amending: true }).field, 'summary')
  assert.match(C.commitCheck({ summary: 'x', staged: 1, conflicts: 2, all: true }).text, /conflicts/)
})

test('button and line under the message', () => {
  assert.equal(C.commitLabel({ staged: 4, unstaged: 7 }), 'Commit 4 files')
  assert.equal(C.commitLabel({ staged: 1, unstaged: 0 }), 'Commit 1 file')
  assert.equal(C.commitLabel({ staged: 0, unstaged: 3, takeAll: true }), 'Commit 3 files')
  assert.equal(C.commitLabel({ staged: 0, unstaged: 0 }), 'Commit')
  assert.equal(C.commitLabel({ staged: 2, amending: true }), 'Amend + 2 files')
  assert.equal(C.commitLabel({ staged: 0, amending: true }), 'Amend commit')
  assert.deepEqual(C.stayLine({ staged: 4, unstaged: 7 }), { kind: 'stay', text: '7 unstaged files stay out' })
  assert.equal(C.stayLine({ staged: 1, unstaged: 1 }).text, '1 unstaged file stays out')
  assert.equal(C.stayLine({ staged: 0, unstaged: 2 }).kind, 'text')
  assert.equal(C.stayLine({ staged: 2, unstaged: 0 }).text, '')
})
