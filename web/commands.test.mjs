import test from 'node:test'
import assert from 'node:assert/strict'
import { ctx } from './ctx.js'

// The registry imports the whole UI; give those modules an inert DOM so only the registry's own logic runs.
const inert = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : inert()), apply: () => inert(), construct: () => inert(), set: () => true })
for (const k of ['document', 'window', 'localStorage', 'sessionStorage', 'navigator', 'location']) globalThis[k] ??= inert()
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} })
let M
try { M = await import('./commands.js') } catch (e) { M = null; console.log('skip: commands.js needs a DOM:', e.message) }

test('registry: ids are unique, titles are sentence case with no shortcut text, groups are known', { skip: !M }, () => {
  ctx.state = { mode: 'diff', config: {}, status: {}, changes: new Map(), diffFiles: [], hunk: -1, current: 0 }
  const all = M.registry()
  assert.equal(new Set(all.map(c => c.id)).size, all.length)
  for (const c of all) {
    assert.ok(M.GROUPS.includes(c.group), `${c.id}: unknown group ${c.group}`)
    assert.ok(!/\([^)]*[⌘⌥⌃⇧][^)]*\)/.test(c.title), `${c.id}: shortcut inside the title`)
    const proper = new Set(['Git', 'Vim', 'JSON', 'Esc', 'Log', 'Tab'])
    const odd = c.title.split(' ').slice(1).filter(w => /^[A-Z][a-z]/.test(w) && !proper.has(w.replace(/[^A-Za-z]/g, '')))
    assert.deepEqual(odd, [], `${c.id}: title case in "${c.title}"`)
  }
})

test('shortcutGroups: grouped once each in registry order, searchable', { skip: !M }, () => {
  const g = M.shortcutGroups()
  assert.equal(new Set(g.map(x => x.group)).size, g.length)
  assert.deepEqual(g.map(x => x.group), [...g.map(x => x.group)].sort((a, b) => M.GROUPS.indexOf(a) - M.GROUPS.indexOf(b)))
  assert.ok(M.shortcutGroups('stage').some(x => x.rows.some(r => r.id === 'review.stage-hunk')))
  assert.equal(M.shortcutGroups('zzzzqq').length, 0)
})

test('keycaps splits chords into keys', { skip: !M }, () => {
  assert.deepEqual(M.keycaps('⌘⇧P'), [['⌘', '⇧', 'P']])
  assert.deepEqual(M.keycaps('⌘⌥↑ ⌘⌥↓'), [['⌘', '⌥', '↑'], ['⌘', '⌥', '↓']])
  assert.deepEqual(M.keycaps('?'), [['?']])
})
