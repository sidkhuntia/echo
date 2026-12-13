import test from 'node:test'
import assert from 'node:assert/strict'
import { latestRead, reviewTarget, sameHunk } from './continuity.js'

test('an older tree cannot replace a newer result and concurrent opens share a read', async () => {
  const pending = [], applied = []
  const load = latestRead(() => new Promise(resolve => pending.push(resolve)), v => applied.push(v))
  const old = load(1), fresh = load(2)
  assert.equal(load(2), fresh)
  pending[1]('new')
  await fresh
  pending[0]('old')
  await old
  await load(2)
  assert.deepEqual(applied, ['new'])
  assert.equal(pending.length, 2)
})

test('a failed tree read can retry without a status change', async () => {
  let count = 0, result
  const load = latestRead(async () => { if (!count++) throw Error('offline'); return 'ok' }, v => { result = v })
  await assert.rejects(load(1), /offline/)
  await load(1)
  assert.equal(result, 'ok')
})

test('line picks require identical patch coordinates, signs and contents', () => {
  const a = { range: '@@ -1 +1 @@', lines: [{ t: 'add', text: 'abc' }] }
  assert.ok(sameHunk(a, { ...a, colored: true }))
  assert.ok(!sameHunk(a, { ...a, range: '@@ -3 +3 @@' }))
  for (const lines of [[], [{ t: 'del', text: 'abc' }], [{ t: 'add', text: 'abd' }]]) {
    assert.ok(!sameHunk(a, { ...a, lines }))
  }
  assert.ok(!sameHunk(a, undefined))
})

test('filtered targets are distinct from missing paths', () => {
  const all = [{ path: 'a.go' }, { path: 'b.js', isDeleted: true }]
  assert.deepEqual(reviewTarget('b.js', all.slice(0, 1), all), { index: -1, hidden: true })
  assert.deepEqual(reviewTarget('b.js', all, all), { index: 1, hidden: false })
  assert.deepEqual(reviewTarget('c.js', [], all), { index: -1, hidden: false })
})
