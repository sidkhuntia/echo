// Tests for the language server setup page: node --test web/lsp.test.mjs
//
// The page is built from strings, so what matters is that each state says the right thing, that the
// text of a failed server (which is whatever it wrote to stderr) can never become markup, and that
// install commands reach the Copy button byte for byte.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { alignLine, decorate, fileLine, groupFor, groupServers, listHTML, outcome, position, offsetOf, serverHTML, stateView } from './lsp.js'

const srv = (over = {}) => ({ id: 'gopls', title: 'gopls', group: 'Go', command: 'gopls', extensions: ['.go'], state: 'missing', active: false, colors: false, ...over })
const install = [
  { label: 'Homebrew', command: 'brew install gopls', needs: 'brew', found: true },
  { label: 'Go', command: 'go install golang.org/x/tools/gopls@latest', needs: 'go', found: false, note: 'Installs into ~/go/bin.' },
]

test('each state gets a tone and a label that do not rely on color', () => {
  assert.deepEqual(stateView(srv()).label, 'Not installed')
  assert.equal(stateView(srv()).tone, 'warn')
  assert.equal(stateView(srv({ state: 'ready', path: '/x/gopls' })).label, 'Available')
  assert.match(stateView(srv({ state: 'ready', path: '/x/gopls' })).detail, /\/x\/gopls/)
  assert.equal(stateView(srv({ state: 'running', colors: true })).label, 'Running')
  assert.match(stateView(srv({ state: 'running', colors: true })).detail, /semantic colors are on/)
  assert.match(stateView(srv({ state: 'running', colors: false })).detail, /no semantic colors/)
  assert.deepEqual([stateView(srv({ state: 'failed', message: 'boom' })).tone, stateView(srv({ state: 'failed', message: 'boom' })).detail], ['err', 'boom'])
  assert.equal(stateView(srv({ state: 'starting' })).tone, 'busy')
})

test('an alternative server is optional once its sibling is in use', () => {
  const based = srv({ id: 'basedpyright', title: 'basedpyright', state: 'ready', active: true, path: '/x' })
  const plain = srv({ id: 'pyright', title: 'pyright' })
  const v = stateView(plain, [based, plain])
  assert.equal(v.tone, 'idle')
  assert.match(v.detail, /basedpyright already serves/)
  assert.equal(stateView(plain, [plain]).tone, 'warn')
})

test('servers group by language in catalog order, and a file finds its group', () => {
  const list = [srv(), srv({ id: 'a', group: 'Python', extensions: ['.py', '.pyi'] }), srv({ id: 'b', group: 'Python', extensions: ['.py'] })]
  assert.deepEqual(groupServers(list).map(g => [g.group, g.servers.length]), [['Go', 1], ['Python', 2]])
  assert.equal(groupFor(list, 'cmd/main.go'), 'Go')
  assert.equal(groupFor(list, 'A.PY'), 'Python')
  assert.equal(groupFor(list, 'Makefile'), '')
  assert.equal(groupFor(list, 'notes.txt'), '')
  assert.equal(groupFor(list, ''), '')
})

test('the sentence about the open file says whether its language is covered', () => {
  assert.match(fileLine([srv()], 'a/main.go'), /main\.go: no Go language server is installed/)
  assert.match(fileLine([srv({ state: 'ready', active: true, path: '/x' })], 'main.go'), /Go uses gopls, which starts when it is needed/)
  assert.match(fileLine([srv({ state: 'running', active: true })], 'main.go'), /Go uses gopls\.$/)
  assert.match(fileLine([srv({ state: 'failed', active: true })], 'main.go'), /can't start/)
  assert.equal(fileLine([srv()], 'README.md'), '')
})

test('install commands reach the Copy button unchanged, and a missing tool is called out', () => {
  const html = serverHTML(srv({ install }), [srv()], { open: true })
  assert.match(html, /data-cmd="brew install gopls"/)
  assert.match(html, /data-cmd="go install golang\.org\/x\/tools\/gopls@latest"/)
  assert.match(html, /go was not found on your PATH\. Installs into ~\/go\/bin\./)
  assert.doesNotMatch(html, /brew was not found/)
  assert.match(html, /<details class="lsp-how" data-id="gopls" open>/)
  assert.match(html, />Recheck</)
  assert.doesNotMatch(serverHTML(srv({ install }), [srv()]), / open>/)
})

test('a failure message is text, never markup', () => {
  const evil = `<img src=x onerror=alert(1)> "quoted" & 'single'`
  const html = serverHTML(srv({ state: 'failed', message: evil, hint: evil, title: evil, install: [{ label: evil, command: evil, found: true, note: evil }] }), [srv()])
  assert.doesNotMatch(html, /<img/)
  assert.doesNotMatch(html, /onerror=alert\(1\)>(?!<)/)
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.match(html, /data-cmd="&lt;img/)
})

test('buttons follow the state: retry what failed, restart what runs, disable while busy', () => {
  assert.match(serverHTML(srv({ state: 'failed' }), [srv()]), />Try again</)
  assert.match(serverHTML(srv({ state: 'running' }), [srv()]), />Restart</)
  assert.match(serverHTML(srv({ state: 'ready' }), [srv()]), />Start now</)
  const busy = serverHTML(srv({ state: 'missing' }), [srv()], { busy: true })
  assert.match(busy, /data-lsp="recheck"[^>]* disabled>Checking…</)
  assert.match(serverHTML(srv({ state: 'starting' }), [srv()]), /disabled/)
  // A server with nothing to install has no steps to show.
  assert.doesNotMatch(serverHTML(srv({ state: 'running' }), [srv()]), /How to install/)
})

test('install steps open for failures and for the current file, unless the user chose', () => {
  const list = [srv({ install }), srv({ id: 'x', group: 'Rust', extensions: ['.rs'], install }), srv({ id: 'y', group: 'Java', state: 'failed', extensions: ['.java'], install })]
  const opens = html => [...html.matchAll(/class="lsp-how" data-id="(\w+)"( open)?/g)].map(m => [m[1], !!m[2]])
  assert.deepEqual(opens(listHTML(list, 'Go')), [['gopls', true], ['x', false], ['y', true]])
  assert.deepEqual(opens(listHTML(list, 'Go', new Set(), new Map([['gopls', false], ['x', true]]))), [['gopls', false], ['x', true], ['y', true]])
  assert.match(listHTML(list, 'Go'), /<section class="lsp-group" aria-label="Go"><h5>Go<\/h5>/)
})

test('a recheck says what happened', () => {
  assert.deepEqual(outcome(srv({ state: 'running' })), { tone: 'ok', text: 'gopls is running.' })
  assert.deepEqual(outcome(srv({ state: 'failed', message: 'it broke' })), { tone: 'err', text: "gopls can't start: it broke" })
  assert.deepEqual(outcome(srv({ state: 'failed', message: 'gopls did not start: it broke' })), { tone: 'err', text: 'gopls did not start: it broke' })
  assert.deepEqual(outcome(srv(), ['/a', '/b']), { tone: 'warn', text: 'gopls is still not installed. echo searched 2 folders, listed under Where echo looks.' })
  assert.equal(outcome(undefined).text, '')
})

test('alignLine maps lines across a single edit', () => {
  const old = ['a', 'b', 'c', 'd']
  assert.equal(alignLine(old, ['a', 'b', 'c', 'd'], 2), 2)
  assert.equal(alignLine(old, ['x', 'a', 'b', 'c', 'd'], 3), 2, 'inserted line above shifts later lines')
  assert.equal(alignLine(old, ['a', 'c', 'd'], 1), 2, 'deleted line above shifts later lines')
  assert.equal(alignLine(old, ['a', 'B', 'c', 'd'], 1), -1, 'the changed line has no counterpart')
  assert.equal(alignLine(old, ['a', 'B', 'c', 'd'], 2), 2)
})

test('decorate overlays tokens on their line and follows edits above it', () => {
  const tab = { content: 'one\ntwo\nthree', sem: { text: 'one\ntwo\nthree', byLine: new Map([[1, [{ start: 0, end: 3, cls: 'sem-type' }]]]) } }
  assert.equal(decorate(tab, 1, 'two'), '<span class="sem-type">two</span>')
  assert.equal(decorate(tab, 0, 'one'), 'one', 'a line without tokens is untouched')
  tab.content = 'zero\none\ntwo\nthree'
  assert.equal(decorate(tab, 2, 'two'), '<span class="sem-type">two</span>', 'an inserted line above shifts the token line')
  tab.content = 'zero\none\nTWO\nthree'
  assert.equal(decorate(tab, 2, 'TWO'), 'TWO', 'a changed line is never colored from stale tokens')
})

test('positions round trip through UTF-16 offsets', () => {
  const text = 'ab\nc😀d\n'
  const at = text.indexOf('d')
  assert.deepEqual(position(text, at), { line: 1, character: 3 })
  assert.equal(offsetOf(text, 1, 3), at)
  assert.equal(offsetOf(text, 9, 0), text.length)
  assert.equal(offsetOf(text, 0, 99), 2)
})
