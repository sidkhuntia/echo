// The Git panel's Tools tab: remotes, worktrees, submodules and the reflog.
import { ctx } from './ctx.js'
import * as G from './gitui.js'
import { compareUI } from './compare.js'
import { openMenu } from './overlay.js'

const data = { remotes: [], worktrees: [], submodules: [], reflog: [], loaded: false }
let openSec = new Set(['remotes'])

const shown = () => ctx.$('#insp')?.dataset.insp === 'tools'

export async function refreshTools() {
  if (!shown()) return
  const get = async (k, url) => { try { data[k] = await ctx.api(url) } catch { data[k] = [] } }
  await Promise.all([get('remotes', '/api/remotes'), get('worktrees', '/api/worktrees'), get('submodules', '/api/submodules'), get('reflog', '/api/reflog?limit=100')])
  data.loaded = true
  render()
}

function render() {
  const box = ctx.$('#tools'), e = ctx.esc
  if (!box) return
  if (ctx.state.status && !ctx.state.status.git) { box.innerHTML = '<div class="empty"><b>Not a Git repository</b></div>'; return }
  const sec = (id, title, count, inner) => `<details class="tool-sec" data-sec="${id}"${openSec.has(id) ? ' open' : ''}><summary><span>${title}</span><span class="count">${count}</span></summary>${inner}</details>`
  const branches = (ctx.state.status?.local || []).map(b => `<option value="${e(b.name)}">${e(b.name)}</option>`).join('')
  const remotes = data.remotes.map(r => `<div class="tool-card" data-remote="${e(r.name)}"><span class="tc-top"><b>${e(r.name)}</b></span><span class="tc-sub" title="${e(r.fetch)}">${e(r.fetch)}</span>
      <span class="tc-acts"><button class="btn quiet sm" data-t="fetch">Fetch</button><span class="sp"></span><button class="btn quiet icon sm" data-t="rmore" title="More actions for ${e(r.name)}" aria-label="More actions for remote ${e(r.name)}">⋯</button></span></div>`).join('')
    + `<div class="tool-form"><input class="field" data-f="rname" placeholder="name" spellcheck="false"><input class="field" data-f="rurl" placeholder="URL" spellcheck="false"><button class="btn sm" data-t="radd">Add remote</button></div>`
  const worktrees = data.worktrees.map(w => `<div class="tool-card" data-wt="${e(w.path)}"><span class="tc-top"><b>${e(w.branch || (w.detached ? 'detached' : ''))}</b></span><span class="tc-sub" title="${e(w.path)}">${e(w.path)}</span>
      <span class="tc-acts"><button class="btn quiet sm" data-t="wcopy" title="Copy the command that opens it in echo">Copy open</button><span class="sp"></span>${w.main ? '' : w.locked ? '<span class="sub" title="Locked; run git worktree unlock first">locked</span>' : '<button class="btn quiet icon sm" data-t="wmore" title="More actions for this worktree" aria-label="More actions for worktree">⋯</button>'}</span></div>`).join('')
    + `<div class="tool-form"><input class="field" data-f="wpath" placeholder="folder, e.g. ../feature-x" spellcheck="false"><input class="field" data-f="wname" placeholder="new branch (optional)" spellcheck="false"><select class="field" data-f="wfrom" aria-label="Start from branch"><option value="">from HEAD</option>${branches}</select><button class="btn sm" data-t="wadd">Add worktree</button></div>`
  const subs = data.submodules.length
    ? data.submodules.map(s => `<div class="tool-row"><span class="nm" title="${e(s.path)}"><b>${e(s.path)}</b> <span class="sub">${e(s.hash.slice(0, 7))} ${e(s.detail || '')}</span></span><span class="sub">${e(s.state)}</span></div>`).join('') + '<div class="tool-form"><button class="btn sm" data-t="sub-update" title="git submodule update --init --recursive">Update all (init, recursive)</button></div>'
    : '<div class="faint tool-row">No submodules</div>'
  const reflog = data.reflog.map(r => `<div class="tool-card" data-hash="${e(r.hash)}"><span class="tc-top"><span class="sub">${e(r.short)}</span><span class="nm" title="${e(r.subject)}">${e(r.subject)}</span><span class="sub">${e(ctx.ago(r.time))}</span></span>
      <span class="tc-acts"><button class="btn quiet sm" data-t="rbranch" title="Start a branch at this state">Branch</button><span class="sp"></span><button class="btn quiet icon sm" data-t="rmore2" title="More actions for this state" aria-label="More actions for ${e(r.short)}">⋯</button></span></div>`).join('') || '<div class="faint tool-row">Empty</div>'
  const html = `<div class="tool-form"><button class="btn sm" data-t="compare">Compare branches…</button></div>`
    + sec('remotes', 'Remotes', data.remotes.length, remotes)
    + sec('worktrees', 'Worktrees', data.worktrees.length, worktrees)
    + sec('submodules', 'Submodules', data.submodules.length, subs)
    + sec('reflog', 'Reflog', data.reflog.length, `<p class="faint note">Every place HEAD has been, including commits no branch points at. Recover lost work from here.</p>${reflog}`)
  if (box.dataset.html === html) return
  // The lists changed, so the forms rebuild; carry what was typed (and where focus was) across,
  // so a ref move cannot erase a half-typed remote URL.
  const vals = {}, active = document.activeElement?.dataset?.f
  box.querySelectorAll('[data-f]').forEach(el => vals[el.dataset.f] = el.value)
  box.dataset.html = html
  box.innerHTML = html
  for (const [k, v] of Object.entries(vals)) { const el = box.querySelector(`[data-f="${k}"]`); if (el) el.value = v }
  if (active) box.querySelector(`[data-f="${active}"]`)?.focus({ preventScroll: true })
}

const renameRemote = async name => { const to = await ctx.ask({ title: `Rename ${name}`, ok: 'Rename', input: { label: 'New name', value: name } }); if (to) await ctx.gitAction({ action: 'remote:rename', from: name, to }) }
const setRemoteURL = async name => { const cur = data.remotes.find(r => r.name === name)?.fetch || ''; const url = await ctx.ask({ title: `URL of ${name}`, ok: 'Save', input: { label: 'URL', value: cur } }); if (url) await ctx.gitAction({ action: 'remote:seturl', from: name, url }) }
const removeRemote = async name => { const ok = await ctx.ask({ title: `Remove ${name}`, tone: 'danger', ok: 'Remove', html: '<p>Its remote-tracking branches go with it. Nothing on the server changes.</p>' }); if (ok) await ctx.gitAction({ action: 'remote:remove', from: name }) }
const removeWorktree = async path => { const ok = await ctx.ask({ title: 'Remove this worktree', tone: 'danger', ok: 'Remove', html: `<p>${ctx.esc(path)} and everything in it, including git-ignored files such as .env, is deleted. Git refuses only if tracked files are modified or untracked files exist.</p>` }); if (ok) await ctx.gitAction({ action: 'worktree:remove', from: path }) }

async function click(e) {
  const b = e.target.closest('[data-t]'), c = ctx
  const det = e.target.closest('details.tool-sec')
  if (det && !b) { setTimeout(() => (det.open ? openSec.add(det.dataset.sec) : openSec.delete(det.dataset.sec)), 0); return }
  if (!b) return
  const t = b.dataset.t, row = b.closest('[data-remote], [data-wt], [data-hash]')
  const field = k => c.$('#tools').querySelector(`[data-f="${k}"]`)?.value.trim() || ''
  if (t === 'compare') return compareUI()
  if (t === 'fetch') return c.gitAction({ action: 'fetch', remote: row.dataset.remote })
  if (t === 'rename') return renameRemote(row.dataset.remote)
  if (t === 'seturl') return setRemoteURL(row.dataset.remote)
  if (t === 'remove') return removeRemote(row.dataset.remote)
  if (t === 'rmore') return openMenu(b, [
    { label: 'Rename…', run: () => renameRemote(row.dataset.remote) },
    { label: 'Change URL…', run: () => setRemoteURL(row.dataset.remote) },
    { sep: true },
    { label: 'Remove remote…', danger: true, run: () => removeRemote(row.dataset.remote) },
  ], { align: 'end', label: `Actions for remote ${row.dataset.remote}` })
  if (t === 'wmore') return openMenu(b, [
    { label: 'Remove worktree…', danger: true, run: () => removeWorktree(row.dataset.wt) },
  ], { align: 'end', label: 'Actions for this worktree' })
  if (t === 'rmore2') return openMenu(b, [
    { label: 'Reset current branch here…', run: () => G.resetChoice(row.dataset.hash, c.resetHere) },
  ], { align: 'end', label: 'Actions for this state' })
  if (t === 'radd') return c.gitAction({ action: 'remote:add', from: field('rname'), url: field('rurl') })
  if (t === 'wadd') return c.gitAction({ action: 'worktree:add', from: field('wpath'), name: field('wname'), to: field('wfrom') })
  if (t === 'wremove') return removeWorktree(row.dataset.wt)
  if (t === 'wcopy') return c.copyText(`echo-desk '${row.dataset.wt.replace(/'/g, `'\\''`)}'`).then(() => c.setStatus('Copied the open command', 'ok'))
  if (t === 'sub-update') return c.gitAction({ action: 'submodule:update' })
  if (t === 'rbranch') return G.newBranchAt(row.dataset.hash)
  if (t === 'rreset') return G.resetChoice(row.dataset.hash, c.resetHere)
}

export function initTools() {
  // Remote, worktree and submodule changes move no ref, so re-read the lists after every click.
  ctx.$('#tools')?.addEventListener('click', async e => { await click(e); refreshTools() })
}

export const toolsShown = () => { if (shown()) refreshTools() }
