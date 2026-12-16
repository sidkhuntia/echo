import test from 'node:test'
import assert from 'node:assert/strict'
import { describeDone, failTitle, progressLabel } from './gitmsg.js'

const ctx = { branch: 'main', upstream: 'origin/main' }

test('staging and unstaging do not toast on success', () => {
  for (const action of ['add', 'unstage', 'apply', 'discard', 'resolve:ours']) assert.equal(describeDone({ action }, {}, ctx), null)
})
test('commit names the new commit', () => {
  const d = describeDone({ action: 'commit', message: 'Fix it\n\nbody' }, { output: '[main 0a35a93] Fix it\n 1 file changed' }, ctx)
  assert.equal(d.kind, 'success')
  assert.equal(d.title, 'Committed 0a35a93 on main')
  assert.equal(d.detail, 'Fix it')
})
test('fetch with nothing new is info, never a fabricated success', () => {
  assert.equal(describeDone({ action: 'fetch' }, { output: '' }, ctx).kind, 'info')
  assert.equal(describeDone({ action: 'fetch' }, { output: ' * [new branch] x -> origin/x' }, ctx).kind, 'success')
})
test('pull and push report what happened', () => {
  assert.equal(describeDone({ action: 'pull' }, { output: 'Already up to date.' }, ctx).title, 'Already up to date')
  assert.equal(describeDone({ action: 'push' }, { output: 'Everything up-to-date' }, ctx).kind, 'info')
  assert.equal(describeDone({ action: 'push' }, { output: 'To origin' }, ctx).title, 'Pushed main')
})
test('publish with a pull request link says so', () => {
  assert.equal(describeDone({ action: 'publish' }, { pr: 'https://x/pull/new/a' }, ctx).title, 'Branch published')
})
test('failure titles are plain language', () => {
  assert.equal(failTitle({ action: 'push' }), 'Push failed')
  assert.equal(failTitle({ action: 'apply', target: 'index' }), 'Couldn’t stage the hunk')
  assert.equal(failTitle({ action: 'apply', target: 'index', reverse: true }), 'Couldn’t unstage the hunk')
  assert.equal(failTitle({ action: 'merge:abort' }), 'Couldn’t abort the merge')
  assert.equal(progressLabel({ action: 'push' }), 'Pushing…')
})
