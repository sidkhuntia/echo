// Shell state, as plain data: what the status bar's branch item says, what each persistent-state banner says,
// and which remote actions the branch popover offers. No DOM and no app state in here, so web/shell-state.test.mjs
// runs it under node. app.js turns these specs into statusbar.set / banner.set calls.

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
export const isDetached = branch => /^detached@/.test(branch || '')
export const detachedSha = branch => (branch || '').replace(/^detached@/, '')

// The branch to show: during a rebase HEAD is detached but the branch being rebased is the one that matters.
export function branchLabel(s) {
  if (!s || s.git === false) return ''
  if (isDetached(s.branch)) return s.operation === 'rebase' && s.opDetail?.source ? `${s.opDetail.source} (rebasing)` : `Detached at ${detachedSha(s.branch)}`
  return s.branch || ''
}

// "Last fetched 3 min ago", or "Never fetched". `fetchedAt` is a Unix time in seconds, 0 or missing when never.
export function fetchedText(fetchedAt, now = Date.now() / 1000) {
  if (!fetchedAt) return 'Never fetched'
  const s = Math.max(0, now - fetchedAt)
  if (s < 60) return 'Last fetched just now'
  if (s < 3600) return `Last fetched ${Math.floor(s / 60)} min ago`
  if (s < 86400) return `Last fetched ${plural(Math.floor(s / 3600), 'hour')} ago`
  return `Last fetched ${plural(Math.floor(s / 86400), 'day')} ago`
}

// "↑2 ↓1": both directions whenever either is non-zero, so the item does not change shape while you pull.
export const aheadBehind = t => (t && t.upstream && !t.gone && (t.ahead || t.behind) ? `↑${t.ahead || 0} ↓${t.behind || 0}` : '')

// The status bar's left item: branch name and how far it is from its upstream; null outside a repository.
export function branchItem(s, now) {
  if (!s || s.git === false || !s.branch) return null
  const detached = isDetached(s.branch)
  const t = s.tracking
  const name = branchLabel(s)
  const ab = detached ? '' : aheadBehind(t)
  const where = detached ? 'HEAD is not on a branch' : t?.gone ? `${t.upstream} was deleted on the remote` : t?.upstream ? `Tracking ${t.upstream}${ab ? `, ${t.ahead || 0} to push, ${t.behind || 0} to pull` : ', up to date'}` : (s.remotes || []).length ? 'No upstream yet' : 'No remote'
  return { text: ab ? `${name} ${ab}` : name, title: `${name}\n${where}\n${fetchedText(s.fetchedAt, now)}\nClick for branches, fetch, pull and push` }
}

// What the branch popover offers for the remote. `actions` are shown in order; `primary` marks the one worth pressing.
export function remoteState(s) {
  const none = { kind: 'none', upstream: '', ahead: 0, behind: 0, actions: [], why: '' }
  if (!s || s.git === false) return none
  const remotes = s.remotes || []
  const t = s.tracking
  if (isDetached(s.branch)) return { ...none, kind: 'detached', actions: remotes.length ? [{ id: 'fetch', label: 'Fetch' }] : [], why: 'Not on a branch, so there is nothing to pull or push.' }
  if (!remotes.length) return { ...none, kind: 'no-remote', why: 'No remote yet. Add one under Tools in the Git panel to fetch, pull and push.' }
  const fetch = { id: 'fetch', label: 'Fetch' }
  if (!t || !t.upstream || t.gone) {
    return { ...none, kind: t?.gone ? 'gone' : 'no-upstream', upstream: t?.upstream || '', actions: [fetch, { id: 'publish', label: 'Publish branch', primary: true }],
      why: t?.gone ? `${t.upstream} was deleted on the remote. Publish to set a new upstream.` : 'This branch is not on the remote yet.' }
  }
  const ahead = t.ahead || 0, behind = t.behind || 0
  return {
    kind: 'tracked', upstream: t.upstream, ahead, behind, why: '',
    actions: [
      fetch,
      { id: 'pull', label: behind ? `Pull ↓${behind}` : 'Pull', primary: behind > 0 && !ahead },
      { id: 'push', label: ahead ? `Push ↑${ahead}` : 'Push', primary: ahead > 0 && !behind },
      { id: 'sync', label: 'Sync', primary: ahead > 0 && behind > 0, title: `Pull${behind ? ` ${behind}` : ''}, then push${ahead ? ` ${ahead}` : ' if ahead'} (${t.upstream})` },
    ],
  }
}

// ---------- banners ----------
const OP_VERBS = { merge: ['continue', 'abort'], revert: ['continue', 'abort'], rebase: ['continue', 'skip', 'abort'], 'cherry-pick': ['continue', 'skip', 'abort'] }
const VERB_LABEL = { continue: 'Continue', skip: 'Skip', abort: 'Abort' }

// Merge, rebase, cherry-pick or revert that stopped. `conflicts` is how many files still hold conflicts.
export function opBanner(s, conflicts = 0) {
  const op = s?.operation
  if (!op || !OP_VERBS[op]) return null
  const d = s.opDetail || {}
  const branch = isDetached(s.branch) ? '' : s.branch || ''
  const commit = d.source ? `${d.source}${d.subject ? ` “${d.subject}”` : ''}` : ''
  let text
  if (op === 'merge') text = `Merging ${d.source || 'another branch'} into ${branch || 'the current commit'}`
  else if (op === 'rebase') text = `Rebasing ${d.source ? d.source + ' ' : ''}onto ${d.onto || 'another branch'}${d.total ? ` · step ${d.step || 1} of ${d.total}` : ''}`
  else if (op === 'cherry-pick') text = `Cherry-picking ${commit || 'a commit'}${branch ? ` onto ${branch}` : ''}`
  else text = `Reverting ${commit || 'a commit'}${branch ? ` on ${branch}` : ''}`
  const reason = conflicts ? `Resolve ${plural(conflicts, 'conflicted file')} first, then Continue.` : ''
  const detail = reason || (op === 'rebase' || op === 'cherry-pick' ? 'No conflicts left. Continue, or Skip this commit.' : 'No conflicts left. Continue to finish.')
  return {
    id: 'op', kind: 'warn', text, detail, order: 10,
    actions: OP_VERBS[op].map(v => ({ id: v, label: VERB_LABEL[v], primary: v === 'continue', disabled: v === 'continue' && conflicts > 0, title: v === 'continue' && conflicts > 0 ? reason : '' })),
  }
}

// HEAD is on a commit, not a branch (and no operation is already explaining it).
export function detachedBanner(s) {
  if (!s || s.git === false || !isDetached(s.branch) || s.operation) return null
  return {
    id: 'detached', kind: 'warn', order: 20,
    text: 'You’re not on a branch. Commits made here are easy to lose.',
    detail: `Detached at ${detachedSha(s.branch)}`,
    actions: [{ id: 'branch-here', label: 'Create branch here…', primary: true }],
  }
}

export function noGitBanner(s) {
  if (!s || s.git !== false) return null
  return {
    id: 'nogit', kind: 'info', order: 30,
    text: 'This folder is not a git repository.',
    detail: 'You can still browse and edit files. Run git init in this folder to turn on review, staging and history.',
    actions: [],
  }
}

// A repository with no first commit: "matches HEAD" would be false, there is no HEAD.
export function noCommitsBanner(s, changes = 0) {
  if (!s || s.git === false || s.head || s.error || isDetached(s.branch)) return null
  return {
    id: 'nocommits', kind: 'info', order: 40,
    text: 'No commits yet',
    detail: changes ? 'Stage your first files, then write a first commit message.' : 'Add files here and they will show up for review. Your first commit starts the history.',
    actions: changes ? [{ id: 'stage-all', label: 'Stage all' }] : [],
  }
}

export function bootBanner(message) {
  return {
    id: 'boot', kind: 'error', order: 0,
    text: 'Couldn’t start echo',
    detail: message || 'The server did not answer.',
    actions: [{ id: 'retry', label: 'Retry', primary: true }],
  }
}

// All state banners for one status, in priority order (offline is the feedback layer's and sorts first).
export function stateBanners(s, { conflicts = 0, changes = 0 } = {}) {
  return [opBanner(s, conflicts), detachedBanner(s), noGitBanner(s), noCommitsBanner(s, changes)].filter(Boolean)
}
