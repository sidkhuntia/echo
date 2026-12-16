import test from 'node:test'
import assert from 'node:assert/strict'
import { capRefs, parseRefs, graphWidth, graphOverflow, graphSVG, layoutGraph, MAX_LANES, LANE } from './graph.js'

test('capRefs shows two chips, counts the rest and keeps the full list for the tooltip', () => {
  const refs = ['HEAD -> main', 'origin/main', 'origin/HEAD', 'tag: v1', 'fix/x']
  const r = capRefs(refs, new Set(['main', 'fix/x']), 2)
  assert.deepEqual(r.shown.map(i => i.label), ['main', 'origin/main'])
  assert.equal(r.extra, 2)
  assert.deepEqual(r.all, ['main', 'origin/main', 'v1', 'fix/x'])
})

test('parseRefs classifies local, remote, tag and detached HEAD and drops origin/HEAD', () => {
  const items = parseRefs(['HEAD', 'tag: v2', 'origin/HEAD', 'dev', 'origin/dev'], new Set(['dev']))
  assert.deepEqual(items.map(i => i.cls), ['head', 'tag', 'loc', 'rem'])
})

test('lane colours never borrow add/del semantics', async () => {
  const { readFileSync } = await import('node:fs')
  const css = readFileSync(new URL('./log.css', import.meta.url), 'utf8')
  const lanes = css.split('\n').filter(l => /^\.graph \.g\d /.test(l)).join('\n')
  assert.ok(lanes.length > 0)
  assert.doesNotMatch(lanes, /--(add|del|warn)\b/)
})

test('past MAX_LANES the graph gets an overflow gutter instead of clamping silently', () => {
  const row = n => ({ before: Array(n).fill({ color: 0 }), after: Array(n).fill({ color: 0 }), col: 0, color: 0, into: [], out: [], merge: false })
  assert.equal(graphOverflow([row(MAX_LANES)]), false)
  assert.equal(graphWidth([row(MAX_LANES)]), LANE * MAX_LANES)
  const wide = [row(MAX_LANES + 3)]
  assert.equal(graphOverflow(wide), true)
  assert.equal(graphWidth(wide), LANE * (MAX_LANES + 1))
  assert.match(graphSVG(wide[0], 26, graphWidth(wide)), /g-over/)
})
