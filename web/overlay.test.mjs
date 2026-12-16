import test from 'node:test'
import assert from 'node:assert/strict'
import {
  stackPush, stackRemove, stackTop, inertPlan, shouldRestoreFocus, enterActivates,
  nextIndex, edgeIndex, typeahead, menuWidth, placeMenu, normalizeItems,
} from './overlay.js'

test('stack: push moves a layer to the top, remove drops it, top is the last', () => {
  let s = stackPush([], 'a')
  s = stackPush(s, 'b')
  assert.equal(stackTop(s), 'b')
  s = stackPush(s, 'a')
  assert.deepEqual(s, ['b', 'a'])
  assert.deepEqual(stackRemove(s, 'a'), ['b'])
  assert.equal(stackTop([]), null)
})

test('inertPlan: everything but the top layer and kept live regions is inert', () => {
  const items = [{ el: 'page' }, { el: 'toast', keep: true }, { el: 'settings' }, { el: 'confirm' }]
  assert.deepEqual(inertPlan(items, 'confirm'), ['page', 'settings'])
  assert.deepEqual(inertPlan(items, 'settings'), ['page', 'confirm'])
})

test('focus return: only to a connected opener and only when nobody newer holds focus', () => {
  assert.equal(shouldRestoreFocus({ openerConnected: true, activeIsBody: true, activeInside: false }), true)
  assert.equal(shouldRestoreFocus({ openerConnected: true, activeIsBody: false, activeInside: true }), true)
  // a dialog a palette command opened already holds focus: leave it there
  assert.equal(shouldRestoreFocus({ openerConnected: true, activeIsBody: false, activeInside: false }), false)
  assert.equal(shouldRestoreFocus({ openerConnected: false, activeIsBody: true, activeInside: false }), false)
})

test('Enter: input and plain focus activate, buttons keep their own, textarea needs the modifier', () => {
  assert.equal(enterActivates({ tag: 'input' }), true)
  assert.equal(enterActivates({ tag: 'DIV' }), true)
  assert.equal(enterActivates({ tag: 'BUTTON' }), false)
  assert.equal(enterActivates({ tag: 'a' }), false)
  assert.equal(enterActivates({ tag: 'span', role: 'button' }), false)
  assert.equal(enterActivates({ tag: 'TEXTAREA' }), false)
  assert.equal(enterActivates({ tag: 'TEXTAREA', mod: true }), true)
})

test('nextIndex wraps and skips disabled items', () => {
  const dis = [false, true, false, false]
  assert.equal(nextIndex(dis, 0, 1), 2)
  assert.equal(nextIndex(dis, 3, 1), 0)
  assert.equal(nextIndex(dis, 0, -1), 3)
  assert.equal(nextIndex(dis, -1, 1), 0)
  assert.equal(nextIndex(dis, -1, -1), 3)
  assert.equal(nextIndex([true, true], 0, 1), -1)
  assert.equal(nextIndex([], -1, 1), -1)
})

test('edgeIndex finds the first and last enabled item', () => {
  const dis = [true, false, false, true]
  assert.equal(edgeIndex(dis, false), 1)
  assert.equal(edgeIndex(dis, true), 2)
})

test('typeahead: prefix match from after the current item, repeated letter cycles', () => {
  const labels = ['Open file', 'Open to the side', 'Copy path', 'Copy name', 'Delete…']
  const none = labels.map(() => false)
  assert.equal(typeahead(labels, none, 'c', -1), 2)
  assert.equal(typeahead(labels, none, 'c', 2), 3)
  assert.equal(typeahead(labels, none, 'cc', 2), 3)
  assert.equal(typeahead(labels, none, 'op', -1), 0)
  assert.equal(typeahead(labels, none, 'del', 0), 4)
  assert.equal(typeahead(labels, none, 'zz', 0), -1)
  assert.equal(typeahead(labels, [false, false, true, false, false], 'c', -1), 3)
  assert.equal(typeahead(labels, none, '', 0), -1)
})

test('menuWidth: at least 220, at most 360, follows the anchor', () => {
  assert.equal(menuWidth(0), 220)
  assert.equal(menuWidth(28), 220)
  assert.equal(menuWidth(300), 300)
  assert.equal(menuWidth(900), 360)
})

const vp = { w: 1000, h: 800 }
test('placeMenu: opens below the anchor, left aligned', () => {
  const p = placeMenu({ anchor: { left: 100, right: 130, top: 50, bottom: 78 }, size: { w: 220, h: 200 }, viewport: vp })
  assert.deepEqual([p.left, p.top, p.flipX, p.flipY], [100, 82, false, false])
})
test('placeMenu: flips above when there is no room below', () => {
  const p = placeMenu({ anchor: { left: 100, right: 130, top: 700, bottom: 728 }, size: { w: 220, h: 300 }, viewport: vp })
  assert.equal(p.flipY, true)
  assert.equal(p.top, 700 - 4 - 300)
})
test('placeMenu: right-aligns to the anchor when it would overflow the right edge', () => {
  const p = placeMenu({ anchor: { left: 950, right: 980, top: 10, bottom: 38 }, size: { w: 220, h: 100 }, viewport: vp })
  assert.equal(p.flipX, true)
  assert.equal(p.left, 980 - 220)
})
test('placeMenu: a tall menu takes the larger side and scrolls inside it', () => {
  const p = placeMenu({ anchor: { left: 10, right: 40, top: 300, bottom: 328 }, size: { w: 220, h: 900 }, viewport: vp })
  assert.equal(p.flipY, false)
  assert.equal(p.maxHeight, 800 - 8 - 332)
})
test('placeMenu: a point opens at the pointer and flips both ways at the corner', () => {
  const p = placeMenu({ anchor: { x: 990, y: 790 }, size: { w: 220, h: 200 }, viewport: vp })
  assert.equal(p.flipX, true)
  assert.equal(p.flipY, true)
  assert.equal(p.left, 990 - 220)
  assert.equal(p.top, 790 - 200)
})
test('placeMenu: side right opens beside the anchor, and to its left when cramped', () => {
  const a = placeMenu({ anchor: { left: 10, right: 300, top: 100, bottom: 128 }, size: { w: 220, h: 200 }, viewport: vp, side: 'right' })
  assert.deepEqual([a.left, a.top, a.flipX], [304, 100, false])
  const b = placeMenu({ anchor: { left: 700, right: 990, top: 100, bottom: 128 }, size: { w: 220, h: 200 }, viewport: vp, side: 'right' })
  assert.deepEqual([b.left, b.flipX], [700 - 4 - 220, true])
})

test('normalizeItems: drops falsy, leading, doubled and trailing separators', () => {
  const out = normalizeItems([false, { sep: true }, { label: 'A' }, { sep: true }, { sep: true }, null, { label: 'B' }, { sep: true }])
  assert.deepEqual(out.map(i => i.sep ? '-' : i.label), ['A', '-', 'B'])
})
test('normalizeItems: reads the legacy check prefix as a checked flag', () => {
  const out = normalizeItems([{ label: '✓  Stacked' }, { label: '    Split' }, { label: 'Plain' }, { label: 'Own', checked: false }])
  assert.deepEqual(out.map(i => [i.label, i.checked]), [['Stacked', true], ['Split', false], ['Plain', undefined], ['Own', false]])
})
