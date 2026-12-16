import test from 'node:test'
import assert from 'node:assert/strict'
import { rowMatches } from './settings.js'

test('rowMatches needs every word, in any order, ignoring case', () => {
  assert.ok(rowMatches('Show whitespace Tabs and the spaces', 'white tabs'))
  assert.ok(rowMatches('Minimap A thin overview', 'MINI'))
  assert.ok(!rowMatches('Minimap A thin overview', 'mini wrap'))
  assert.ok(rowMatches('anything', ''))
})
