import test from 'node:test'
import assert from 'node:assert/strict'
import { nextTab } from './tablist.js'

test('horizontal lists use left and right and wrap', () => {
  assert.equal(nextTab('ArrowRight', 0, 3), 1)
  assert.equal(nextTab('ArrowRight', 2, 3), 0)
  assert.equal(nextTab('ArrowLeft', 0, 3), 2)
  assert.equal(nextTab('ArrowDown', 0, 3), -1)
})
test('vertical lists use up and down', () => {
  assert.equal(nextTab('ArrowDown', 0, 4, true), 1)
  assert.equal(nextTab('ArrowUp', 0, 4, true), 3)
  assert.equal(nextTab('ArrowRight', 0, 4, true), -1)
})
test('Home and End jump to the ends, other keys are ignored', () => {
  assert.equal(nextTab('Home', 2, 5), 0)
  assert.equal(nextTab('End', 1, 5), 4)
  assert.equal(nextTab('a', 1, 5), -1)
  assert.equal(nextTab('ArrowRight', 0, 0), -1)
})
