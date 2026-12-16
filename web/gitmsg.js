// What to tell the user about a git action (decisions §12). Pure, so the copy is testable.
// Success copy is derived from what actually happened: an action name is never mapped to a
// past-tense claim the server did not confirm (a fetch with no remotes did not "fetch all remotes").

const VERB = {
  add: ['Staging…', 'stage the changes'], unstage: ['Unstaging…', 'unstage the changes'], 'add:intent': ['Marking…', 'mark the files'],
  discard: ['Discarding…', 'discard the changes'], 'discard:restore': ['Restoring…', 'restore the discarded changes'], 'restore:file': ['Restoring…', 'restore the file'],
  commit: ['Committing…', 'commit'], 'commit:all': ['Committing…', 'commit'], amend: ['Amending…', 'amend the commit'], 'amend:noedit': ['Amending…', 'amend the commit'],
  'undo:commit': ['Undoing the commit…', 'undo the commit'],
  fetch: ['Fetching…', 'fetch'], pull: ['Pulling…', 'pull'], push: ['Pushing…', 'push'], 'push:tag': ['Pushing the tag…', 'push the tag'],
  'push:lease': ['Force pushing…', 'force push'], 'push:force': ['Force pushing…', 'force push'], sync: ['Syncing…', 'sync'], publish: ['Publishing…', 'publish the branch'],
  merge: ['Merging…', 'merge'], rebase: ['Rebasing…', 'rebase'], 'rebase:interactive': ['Rebasing…', 'rebase'], 'cherry-pick': ['Cherry-picking…', 'cherry-pick'], revert: ['Reverting…', 'revert'],
  'branch:switch': ['Switching branch…', 'switch branch'], 'branch:track': ['Switching branch…', 'switch branch'], 'branch:create': ['Creating the branch…', 'create the branch'],
  'branch:delete': ['Deleting the branch…', 'delete the branch'], 'branch:delete:force': ['Deleting the branch…', 'delete the branch'], 'branch:delete:remote': ['Deleting the remote branch…', 'delete the remote branch'],
  'branch:rename': ['Renaming the branch…', 'rename the branch'], 'branch:detach': ['Checking out…', 'check out the commit'],
  'stash:create': ['Stashing…', 'stash'], 'stash:apply': ['Applying the stash…', 'apply the stash'], 'stash:pop': ['Popping the stash…', 'pop the stash'], 'stash:drop': ['Dropping the stash…', 'drop the stash'], 'stash:branch': ['Creating the branch…', 'create a branch from the stash'],
  'reset:soft': ['Resetting…', 'reset'], 'reset:mixed': ['Resetting…', 'reset'], 'reset:hard': ['Resetting…', 'reset'],
  'tag:create': ['Creating the tag…', 'create the tag'],
}
const tail = a => a.slice(a.lastIndexOf(':') + 1)

export function progressLabel(body) {
  if (body.action.startsWith('resolve:')) return 'Resolving…'
  return VERB[body.action]?.[0] || 'Working…'
}

// The title of an error toast; the detail is git's own output.
export function failTitle(body) {
  if (body.action === 'apply') return body.target === 'worktree' ? 'Couldn’t discard the hunk' : body.reverse ? 'Couldn’t unstage the hunk' : 'Couldn’t stage the hunk'
  if (body.action.startsWith('resolve:')) return 'Couldn’t resolve the file'
  const m = body.action.match(/^(merge|rebase|cherry-pick|revert):(abort|continue|skip)$/)
  if (m) return `Couldn’t ${m[2]} the ${m[1]}`
  const v = VERB[body.action]?.[1]
  if (!v) return `git ${body.action.replace(/:/g, ' ')} failed`
  return /^(commit|push|pull|fetch|sync|merge|rebase|cherry-pick|revert|stash|reset|force push)$/.test(v) ? `${v[0].toUpperCase()}${v.slice(1)} failed` : `Couldn’t ${v}`
}

const short = h => String(h || '').slice(0, 7)

// ctx: { branch, upstream, remotes } from the status the UI already has. Returns { kind, title, detail }
// or null when the result is already visible in place (staging, unstaging, discarding).
export function describeDone(body, out = {}, ctx = {}) {
  const a = body.action, text = String(out.output || '')
  const branch = ctx.branch || 'the branch'
  if (a === 'add' || a === 'unstage' || a === 'apply' || a === 'add:intent' || a === 'ignore' || a === 'discard' || a.startsWith('resolve:') || a === 'restore:file') return null
  if (a === 'commit' || a === 'commit:all' || a === 'amend' || a === 'amend:noedit') {
    const m = text.match(/\[([^\]]+?) ([0-9a-f]{7,})\]/)
    const verb = a.startsWith('amend') ? 'Amended' : 'Committed'
    const subject = (body.message || '').trim().split('\n')[0]
    return { kind: 'success', title: m ? `${verb} ${short(m[2])} on ${m[1].replace(' (root-commit)', '')}` : `${verb} on ${branch}`, detail: subject }
  }
  if (a === 'undo:commit') return { kind: 'success', title: 'Undid the last commit', detail: 'Its changes are staged again.' }
  if (a === 'fetch') {
    const where = body.remote ? `Fetched ${body.remote}` : 'Fetched all remotes'
    return /\S/.test(text) ? { kind: 'success', title: where, detail: 'New commits arrived.' } : { kind: 'info', title: where, detail: 'Already up to date.' }
  }
  if (a === 'pull') return /Already up to date/i.test(text) ? { kind: 'info', title: 'Already up to date', detail: ctx.upstream ? `${branch} matches ${ctx.upstream}.` : '' } : { kind: 'success', title: `Pulled into ${branch}`, detail: ctx.upstream ? `From ${ctx.upstream}.` : '' }
  if (a === 'push' || a === 'push:lease' || a === 'push:force') {
    if (/Everything up-to-date/i.test(text)) return { kind: 'info', title: 'Nothing to push', detail: 'The remote already has every commit.' }
    const t = a === 'push' ? (body.tags ? 'Pushed tags' : `Pushed ${branch}`) : `Force pushed ${branch}`
    return { kind: 'success', title: t, detail: ctx.upstream && !body.tags ? `To ${ctx.upstream}.` : '' }
  }
  if (a === 'push:tag') return { kind: 'success', title: `Pushed tag ${body.from || ''}`.trim(), detail: '' }
  if (a === 'sync') return { kind: 'success', title: `Synced ${branch}`, detail: ctx.upstream ? `Pulled and pushed with ${ctx.upstream}.` : '' }
  if (a === 'publish') return { kind: 'success', title: out.pr ? 'Branch published' : `Published ${branch}`, detail: out.pr ? '' : 'It now tracks a remote branch.' }
  if (a === 'merge') return { kind: 'success', title: `Merged ${body.from || 'the branch'} into ${branch}`, detail: '' }
  if (a === 'rebase') return { kind: 'success', title: `Rebased ${branch} onto ${body.from || 'the branch'}`, detail: '' }
  if (a === 'rebase:interactive') return { kind: 'success', title: 'Rebase finished', detail: '' }
  const op = a.match(/^(merge|rebase|cherry-pick|revert):(abort|continue|skip)$/)
  if (op) return { kind: 'success', title: { abort: `Aborted the ${op[1]}`, continue: `Continued the ${op[1]}`, skip: `Skipped the commit in the ${op[1]}` }[op[2]], detail: '' }
  if (a === 'cherry-pick') return { kind: 'success', title: `Cherry-picked ${short(body.from)} onto ${branch}`, detail: '' }
  if (a === 'revert') return { kind: 'success', title: `Reverted ${short(body.from)}`, detail: 'A new commit undoes it.' }
  if (a === 'branch:switch' || a === 'branch:track') return { kind: 'success', title: `Switched to ${(a === 'branch:track' ? String(body.from || '').replace(/^[^/]+\//, '') : body.from) || 'the branch'}`, detail: '' }
  if (a === 'branch:create') return { kind: 'success', title: `Created and switched to ${body.from}`, detail: body.to ? `Started at ${short(body.to) || body.to}.` : '' }
  if (a === 'branch:detach') return { kind: 'success', title: `Checked out ${short(body.from)}`, detail: 'You are not on a branch.' }
  if (a === 'branch:delete' || a === 'branch:delete:force') return { kind: 'success', title: `Deleted branch ${body.from}`, detail: '' }
  if (a === 'branch:delete:remote') return { kind: 'success', title: `Deleted ${body.remote}/${body.from}`, detail: '' }
  if (a === 'branch:rename') return { kind: 'success', title: `Renamed ${body.from} to ${body.to}`, detail: '' }
  if (a === 'stash:create') return /No local changes/i.test(text) ? { kind: 'info', title: 'Nothing to stash', detail: '' } : { kind: 'success', title: 'Stashed your changes', detail: body.message || '' }
  if (a === 'stash:apply') return { kind: 'success', title: `Applied ${body.stashRef}`, detail: '' }
  if (a === 'stash:pop') return { kind: 'success', title: `Popped ${body.stashRef}`, detail: '' }
  if (a === 'stash:drop') return { kind: 'success', title: `Dropped ${body.stashRef}`, detail: '' }
  if (a === 'stash:branch') return { kind: 'success', title: `Created ${body.to} from ${body.stashRef}`, detail: '' }
  if (a.startsWith('reset:')) return { kind: 'success', title: `Reset ${branch} to ${short(body.from)}`, detail: { soft: 'Changes stay staged.', mixed: 'Changes stay in the working tree.', hard: 'Working tree changes were discarded.' }[tail(a)] || '' }
  if (a === 'tag:create') return { kind: 'success', title: 'Tag created', detail: '' }
  if (a.startsWith('remote:')) return { kind: 'success', title: { add: 'Remote added', remove: 'Remote removed', rename: 'Remote renamed', seturl: 'Remote URL changed' }[tail(a)] || 'Remote updated', detail: '' }
  if (a.startsWith('worktree:')) return { kind: 'success', title: tail(a) === 'add' ? 'Worktree added' : 'Worktree removed', detail: '' }
  if (a === 'submodule:update') return { kind: 'success', title: 'Submodules updated', detail: '' }
  return { kind: 'success', title: 'Done', detail: '' }
}
