import test from 'node:test'
import assert from 'node:assert/strict'
import { tabLabels, nextTab, cursorInfo, posText, indentText, langName, langText, lspLabel, clampFont, fileActions } from './editor-chrome.js'

test('tab labels stay plain until two files share a name', () => {
  assert.deepEqual(tabLabels(['a/x.go', 'b/y.go']), [{ name: 'x.go', dir: '' }, { name: 'y.go', dir: '' }])
  assert.deepEqual(tabLabels(['src/index.ts', 'web/index.ts', 'README.md']), [{ name: 'index.ts', dir: 'src' }, { name: 'index.ts', dir: 'web' }, { name: 'README.md', dir: '' }])
  assert.deepEqual(tabLabels(['a/lib/index.ts', 'b/lib/index.ts']).map(l => l.dir), ['a/lib', 'b/lib'])
  assert.equal(tabLabels(['index.ts', 'src/index.ts'])[0].dir, '')
})
test('arrow keys wrap, Home/End jump, others are ignored', () => {
  assert.equal(nextTab(2, 3, 'ArrowRight'), 0)
  assert.equal(nextTab(0, 3, 'ArrowLeft'), 2)
  assert.equal(nextTab(1, 3, 'Home'), 0)
  assert.equal(nextTab(1, 3, 'End'), 2)
  assert.equal(nextTab(1, 3, 'a'), -1)
  assert.equal(nextTab(0, 0, 'next'), -1)
})
test('cursor text counts from 1', () => {
  assert.equal(posText(cursorInfo('ab\ncde', 0)), 'Ln 1, Col 1')
  assert.equal(posText(cursorInfo('ab\ncde', 5)), 'Ln 2, Col 3')
  assert.equal(posText(cursorInfo('ab\ncde', 1, 5)), 'Ln 1, Col 2 · 4 selected')
})
test('indent, language and lsp wording', () => {
  assert.equal(indentText('  ', 4), 'Spaces: 2')
  assert.equal(indentText('\t', 8), 'Tabs: 8')
  assert.equal(langName('a/b/c.tsx'), 'TypeScript')
  assert.equal(langName('Dockerfile'), 'Dockerfile')
  assert.equal(langName('LICENSE'), 'Plain text')
  assert.equal(langText('Go', lspLabel('ok')), 'Go · ready')
  assert.equal(langText('Go', lspLabel('missing')), 'Go · not installed')
  assert.equal(langText('Go', lspLabel('none')), 'Go')
})
test('editor font never goes below 13', () => {
  assert.equal(clampFont(11), 13); assert.equal(clampFont(12), 13); assert.equal(clampFont(14), 14); assert.equal(clampFont(undefined), 13); assert.equal(clampFont(99), 32)
})
test('the file menu keeps every action in preview, disabling edit-only ones', () => {
  const ids = a => a.map(x => x.id)
  const edit = fileActions({ hasTab: true, text: true, editing: true, git: true, blame: true, json: true })
  assert.deepEqual(ids(edit), ['note', 'open', 'history', 'blame', 'json'])
  assert.ok(edit.every(a => !a.disabled))
  const prev = fileActions({ hasTab: true, text: true, editing: false, git: true, blame: false, json: false })
  assert.deepEqual(ids(prev), ['note', 'open', 'history', 'blame'])
  assert.equal(prev.find(a => a.id === 'note').disabled, true)
  assert.equal(prev.find(a => a.id === 'history').disabled, undefined)
  assert.deepEqual(ids(fileActions({ hasTab: true, text: false, editing: false, git: false })), ['open'])
  assert.deepEqual(fileActions({ hasTab: false }), [])
})
