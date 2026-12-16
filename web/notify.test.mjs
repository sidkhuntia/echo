import test from 'node:test'
import assert from 'node:assert/strict'
import { createNotifier } from './notify.js'

// A fake clock: timers fire only when the test advances time.
function clock() {
  let t = 0, id = 0
  const timers = new Map()
  return {
    now: () => t,
    setTimer: (fn, ms) => { timers.set(++id, { fn, at: t + ms }); return id },
    clearTimer: i => timers.delete(i),
    advance(ms) {
      const end = t + ms
      for (;;) {
        const next = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!next) break
        t = next[1].at; timers.delete(next[0]); next[1].fn()
      }
      t = end
    },
    pending: () => timers.size,
  }
}
const make = () => { const c = clock(); return { c, n: createNotifier({ now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer }) } }

test('info and success dismiss themselves after 4s', () => {
  const { c, n } = make()
  n.push({ kind: 'success', title: 'Pushed main' })
  n.push({ kind: 'info', title: 'Already up to date' })
  c.advance(3999)
  assert.equal(n.list().length, 2)
  c.advance(1)
  assert.equal(n.list().length, 0)
})

test('errors stay until dismissed and keep their detail', () => {
  const { c, n } = make()
  const h = n.push({ kind: 'error', title: 'Push failed', detail: 'rejected\nhint: fetch first' })
  c.advance(60000)
  assert.equal(n.list().length, 1)
  assert.equal(n.list()[0].detail, 'rejected\nhint: fetch first')
  assert.equal(c.pending(), 0)
  h.dismiss()
  assert.equal(n.list().length, 0)
})

test('an explicit timeout overrides the default, and 0 makes it sticky', () => {
  const { c, n } = make()
  n.push({ kind: 'success', title: 'Branch published', timeout: 12000 })
  n.push({ kind: 'info', title: 'Pinned', timeout: 0 })
  c.advance(11999)
  assert.equal(n.list().length, 2)
  c.advance(1)
  assert.deepEqual(n.list().map(i => i.title), ['Pinned'])
})

test('at most three are visible and the oldest goes first', () => {
  const { n } = make()
  for (const t of ['a', 'b', 'c', 'd']) n.push({ kind: 'error', title: t })
  assert.deepEqual(n.list().map(i => i.title), ['b', 'c', 'd'])
})

test('an identical toast within 2s restarts the timer instead of stacking', () => {
  const { c, n } = make()
  const a = n.push({ kind: 'success', title: 'Committed', detail: 'x' })
  c.advance(1500)
  const b = n.push({ kind: 'success', title: 'Committed', detail: 'x' })
  assert.equal(a, b)
  assert.equal(n.list().length, 1)
  c.advance(3999)
  assert.equal(n.list().length, 1)
  c.advance(1)
  assert.equal(n.list().length, 0)
})

test('the same text after 2s is a new toast; a different detail never dedupes', () => {
  const { c, n } = make()
  n.push({ kind: 'error', title: 'Push failed', detail: 'a' })
  n.push({ kind: 'error', title: 'Push failed', detail: 'b' })
  assert.equal(n.list().length, 2)
  c.advance(2500)
  n.push({ kind: 'error', title: 'Push failed', detail: 'a' })
  assert.equal(n.list().length, 3)
})

test('hover pauses the timer and leaving gives back what was left', () => {
  const { c, n } = make()
  const h = n.push({ kind: 'success', title: 'Fetched' })
  c.advance(1000)
  n.pause(h.id)
  c.advance(60000)
  assert.equal(n.list().length, 1)
  n.resume(h.id)
  c.advance(2999)
  assert.equal(n.list().length, 1)
  c.advance(1)
  assert.equal(n.list().length, 0)
})

test('dedupe while paused resets the remaining time but stays paused', () => {
  const { c, n } = make()
  const h = n.push({ kind: 'info', title: 'Reconnected' })
  c.advance(1500)
  n.pause(h.id)
  n.push({ kind: 'info', title: 'Reconnected' })
  c.advance(10000)
  assert.equal(n.list().length, 1)
  n.resume(h.id)
  c.advance(3999)
  assert.equal(n.list().length, 1)
  c.advance(1)
  assert.equal(n.list().length, 0)
})

test('dismissing twice is harmless and unknown kinds fall back to info', () => {
  const { n } = make()
  const h = n.push({ kind: 'weird', title: 'x' })
  assert.equal(n.list()[0].kind, 'info')
  h.dismiss(); h.dismiss()
  assert.equal(n.list().length, 0)
})
