import test from 'node:test'
import assert from 'node:assert/strict'
import { createStatusbar, visibleItems, normalize } from './statusbar.js'

const ids = l => l.map(i => i.id)

test('items are filtered by mode; null shows everywhere', () => {
  const sb = createStatusbar()
  sb.set('pos', { text: 'file 1/3', side: 'right', modes: ['diff'] })
  sb.set('lang', { text: 'Go', side: 'right', modes: ['file'] })
  sb.set('conn', { text: 'Reconnecting…', side: 'right', modes: null })
  sb.setMode('diff')
  assert.deepEqual(ids(sb.visible().right), ['pos', 'conn'])
  sb.setMode('file')
  assert.deepEqual(ids(sb.visible().right), ['lang', 'conn'])
  sb.setMode('log')
  assert.deepEqual(ids(sb.visible().right), ['conn'])
})

test('narrow widths keep only priority 1', () => {
  const sb = createStatusbar()
  sb.set('branch', { text: 'main', priority: 1 })
  sb.set('eol', { text: 'LF', side: 'right' })
  sb.set('pos', { text: 'file 1/3', side: 'right', priority: 1 })
  const v = sb.visible({ narrow: true })
  assert.deepEqual(ids(v.left), ['branch'])
  assert.deepEqual(ids(v.right), ['pos'])
  assert.deepEqual(ids(sb.visible().right), ['eol', 'pos'])
})

test('order sorts within a side, ties keep the order they were first set', () => {
  const sb = createStatusbar()
  sb.set('b', { text: 'b', order: 5 })
  sb.set('a', { text: 'a', order: 1 })
  sb.set('c', { text: 'c', order: 5 })
  assert.deepEqual(ids(sb.visible().left), ['a', 'b', 'c'])
})

test('set replaces, empty text and clear remove, and changes are announced', () => {
  let n = 0
  const sb = createStatusbar({ onChange: () => n++ })
  sb.set('x', { text: 'one' })
  sb.set('x', { text: 'two' })
  assert.equal(sb.get('x').text, 'two')
  sb.set('x', { text: '  ' })
  assert.equal(sb.has('x'), false)
  sb.clear('x')
  assert.equal(n, 3)
})

test('defaults and onClick normalisation', () => {
  const it = normalize('k', { text: 't', onClick: 'nope', side: 'sideways', priority: 3 })
  assert.equal(it.onClick, null)
  assert.equal(it.side, 'left')
  assert.equal(it.priority, 2)
  assert.equal(it.modes, null)
  assert.equal(visibleItems([it], { mode: 'log' }).left.length, 1)
})
