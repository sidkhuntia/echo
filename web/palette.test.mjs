import test from 'node:test'
import assert from 'node:assert/strict'
import { matchText, matchPath, subsequence, fileItems, commandItems, wrapIndex, pageIndex, emptyMessage } from './palette.js'

test('matchText: prefix beats word boundary beats substring beats subsequence', () => {
  const s = q => matchText(q, 'cart-item.ts')
  assert.equal(s('cart').kind, 'prefix')
  assert.equal(matchText('item', 'cart-item.ts').kind, 'word')
  assert.equal(matchText('art', 'cart-item.ts').kind, 'substring')
  assert.equal(matchText('crt', 'cart-item.ts').kind, 'subsequence')
  assert.equal(matchText('zz', 'cart-item.ts'), null)
  assert.ok(s('cart').score > matchText('item', 'cart-item.ts').score)
  assert.ok(matchText('item', 'cart-item.ts').score > matchText('art', 'cart-item.ts').score)
})

test('subsequence picks the best alignment, not the first letters it finds', () => {
  const m = subsequence('cart', 'src/api/cart.test.ts')
  assert.deepEqual(m.hits, [8, 9, 10, 11])
})

test('matchPath: a basename match outranks one spread over the directory', () => {
  const a = matchPath('cart', 'src/api/cart.test.ts'), b = matchPath('cart', 'src/cache/artifacts.ts')
  assert.ok(a.score > b.score)
  assert.deepEqual(a.hits, [8, 9, 10, 11])
})

test('fileItems without a query: Recent (max 5), Changed, Files with a "more" count', () => {
  const paths = Array.from({ length: 50 }, (_, i) => `f${i}.ts`)
  const changed = new Map([['f3.ts', {}], ['f4.ts', {}]])
  const r = fileItems({ paths, changed, recent: ['f9.ts', 'f3.ts', 'gone.ts'], raw: '' })
  assert.deepEqual(r.items.filter(i => i.sec === 'Recent').map(i => i.p), ['f9.ts', 'f3.ts'])
  assert.deepEqual(r.items.filter(i => i.sec === 'Changed').map(i => i.p), ['f4.ts'])
  assert.equal(r.items.filter(i => i.sec === 'Files').length, 30)
  assert.equal(r.more, 50 - 3 - 30)
  // each group appears once, in order
  const secs = r.items.map(i => i.sec).filter((s, i, a) => s !== a[i - 1])
  assert.deepEqual(secs, ['Recent', 'Changed', 'Files'])
})

test('fileItems with a query: one flat ranked list, changed files boosted', () => {
  const paths = ['a/util.ts', 'b/util.ts']
  const r = fileItems({ paths, changed: new Map([['b/util.ts', {}]]), recent: [], raw: 'util' })
  assert.equal(r.items[0].p, 'b/util.ts')
  assert.ok(r.items.every(i => !i.sec))
})

test('a plain query that names a command finds it ("stage" finds Stage hunk)', () => {
  const commands = [{ id: 'a', title: 'Stage hunk', group: 'Review', keywords: '' }, { id: 'b', title: 'Go to commit…', group: 'Navigate', keywords: 'sha' }]
  const r = fileItems({ paths: ['README.md'], changed: new Map(), recent: [], raw: 'stage', commands })
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].cmd.id, 'a')
  // a stray subsequence does not drag commands into a file search
  assert.equal(fileItems({ paths: [], changed: new Map(), recent: [], raw: 'gtc', commands }).items.length, 0)
})

test('commandItems: grouped without a query, ranked with one, keywords count', () => {
  const commands = [{ id: 'x', title: 'Toggle minimap', group: 'Settings', keywords: 'editor overview' }, { id: 'y', title: 'Open settings', group: 'View', keywords: '' }]
  assert.deepEqual(commandItems({ commands, raw: '' }).items.map(i => i.sec), ['Settings', 'View'])
  assert.equal(commandItems({ commands, raw: 'overview' }).items[0].cmd.id, 'x')
  assert.equal(commandItems({ commands, raw: 'sett' }).items[0].cmd.id, 'y')
})

test('wrapIndex wraps both ways; pageIndex stops at the ends', () => {
  assert.equal(wrapIndex(0, -1, 5), 4)
  assert.equal(wrapIndex(4, 1, 5), 0)
  assert.equal(wrapIndex(0, 1, 0), 0)
  assert.equal(pageIndex(2, 1, 5), 4)
  assert.equal(pageIndex(2, -1, 5), 0)
})

test('emptyMessage names the query and points at the other mode', () => {
  assert.match(emptyMessage({ mode: 'files', raw: 'zzq' }).title, /No files match “zzq”/)
  assert.match(emptyMessage({ mode: 'files', raw: 'zzq' }).hint, />/)
  assert.match(emptyMessage({ mode: 'commands', raw: 'zzq' }).title, /No commands match/)
})
