import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchedText, aheadBehind, branchItem, branchLabel, remoteState, opBanner, detachedBanner, noGitBanner, noCommitsBanner, stateBanners } from './shell-state.js'

const now = 1_000_000
test('fetchedText says how old the last fetch is, or that there was none', () => {
  assert.equal(fetchedText(0, now), 'Never fetched')
  assert.equal(fetchedText(now - 10, now), 'Last fetched just now')
  assert.equal(fetchedText(now - 180, now), 'Last fetched 3 min ago')
  assert.equal(fetchedText(now - 7200, now), 'Last fetched 2 hours ago')
  assert.equal(fetchedText(now - 86400, now), 'Last fetched 1 day ago')
})
test('branch item shows ahead/behind only when they differ from the upstream', () => {
  const s = { git: true, branch: 'main', remotes: ['origin'], fetchedAt: now - 60, tracking: { upstream: 'origin/main', ahead: 2, behind: 1 } }
  assert.equal(branchItem(s, now).text, 'main ↑2 ↓1')
  assert.match(branchItem(s, now).title, /Last fetched 1 min ago/)
  assert.equal(branchItem({ ...s, tracking: { upstream: 'origin/main', ahead: 0, behind: 0 } }, now).text, 'main')
  assert.equal(aheadBehind({ upstream: 'o/x', gone: true, ahead: 1 }), '')
  assert.equal(branchItem({ git: false }), null)
})
test('detached HEAD reads as plain words; a rebase names its branch', () => {
  assert.equal(branchItem({ git: true, branch: 'detached@9208b4c' }, now).text, 'Detached at 9208b4c')
  assert.equal(branchLabel({ git: true, branch: 'detached@abc', operation: 'rebase', opDetail: { source: 'topic' } }), 'topic (rebasing)')
})
test('remote actions follow the branch state', () => {
  const ids = s => remoteState(s).actions.map(a => a.id)
  assert.deepEqual(ids({ git: true, branch: 'main', remotes: ['origin'], tracking: { upstream: 'origin/main', ahead: 0, behind: 0 } }), ['fetch', 'pull', 'push', 'sync'])
  assert.deepEqual(ids({ git: true, branch: 'main', remotes: ['origin'], tracking: { name: 'main' } }), ['fetch', 'publish'])
  assert.deepEqual(ids({ git: true, branch: 'main', remotes: [] }), [])
  assert.deepEqual(ids({ git: true, branch: 'detached@abc', remotes: ['origin'] }), ['fetch'])
  const both = remoteState({ git: true, branch: 'main', remotes: ['origin'], tracking: { upstream: 'origin/main', ahead: 2, behind: 1 } }).actions
  assert.equal(both.find(a => a.primary).id, 'sync')
  assert.equal(both.find(a => a.id === 'pull').label, 'Pull ↓1')
})
test('operation banner names source, target and step, and explains a disabled Continue in text', () => {
  const rebase = opBanner({ branch: 'detached@1', operation: 'rebase', opDetail: { source: 'feature/checkout', onto: 'main', step: 2, total: 5 } }, 2)
  assert.equal(rebase.text, 'Rebasing feature/checkout onto main · step 2 of 5')
  assert.equal(rebase.detail, 'Resolve 2 conflicted files first, then Continue.')
  assert.deepEqual(rebase.actions.map(a => a.id), ['continue', 'skip', 'abort'])
  assert.equal(rebase.actions[0].disabled, true)
  const merge = opBanner({ branch: 'main', operation: 'merge', opDetail: { source: 'fix/rounding' } }, 0)
  assert.equal(merge.text, 'Merging fix/rounding into main')
  assert.deepEqual(merge.actions.map(a => a.id), ['continue', 'abort'])
  assert.equal(merge.actions[0].disabled, false)
  assert.equal(opBanner({ branch: 'main' }), null)
})
test('detached, no-repository and no-commits banners', () => {
  assert.equal(detachedBanner({ git: true, branch: 'detached@9208b4c' }).detail, 'Detached at 9208b4c')
  assert.equal(detachedBanner({ git: true, branch: 'detached@9208b4c', operation: 'merge' }), null)
  assert.equal(noGitBanner({ git: false }).kind, 'info')
  assert.equal(noCommitsBanner({ git: true, branch: 'main', head: '' }, 2).actions[0].id, 'stage-all')
  assert.equal(noCommitsBanner({ git: true, branch: 'main', head: 'abc' }, 2), null)
  assert.deepEqual(stateBanners({ git: true, branch: 'main', head: 'abc' }), [])
})
