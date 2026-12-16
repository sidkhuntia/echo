// The workspace overview: every repository's branch and change counts, and every changed file.
// Opening a repository navigates to /r/<id>/, where the usual echo page runs.
import { esc } from './base.js'
import { notify } from './notify.js'
import { confirmDialog } from './overlay.js'

const $ = s => document.querySelector(s)
const basename = p => p.slice(p.lastIndexOf('/') + 1)
const dirname = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
const store = {
  get: k => { try { return localStorage.getItem('echo:' + k) } catch { return null } },
  set: (k, v) => { try { localStorage.setItem('echo:' + k, v) } catch {} },
}

const state = { repos: [], changes: [], filter: '', dirty: store.get('ws:dirty') === '1', folded: new Set(JSON.parse(store.get('ws:folded') || '[]')), sig: '', loaded: false, busy: false }

const api = async (url, opts) => {
  const res = await fetch(url, opts)
  const text = await res.text()
  if (!res.ok) throw new Error(text.trim() || res.statusText)
  return JSON.parse(text)
}
const post = url => api(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })

// Results are toasts, like everywhere else in echo: errors stay until dismissed.
let lostToast = null
function setStatus(msg, kind = '') {
  if (!msg) return
  notify({ kind: kind === 'err' ? 'error' : kind === 'ok' ? 'success' : 'info', title: msg.split('\n')[0], detail: msg.split('\n').slice(1).join('\n') })
}

const count = r => r.staged + r.unstaged + r.untracked + r.conflicts
const href = id => `/r/${encodeURIComponent(id)}/`
const num = (n, cls = '', label = '') => `<span class="n ${n ? cls : 'zero'}" data-label="${label}">${n || 0}</span>`

function visibleRepos() {
  const f = state.filter.toLowerCase()
  return state.repos.filter(r => (!f || r.name.toLowerCase().includes(f) || (r.branch || '').toLowerCase().includes(f)) && (!state.dirty || count(r) > 0))
}

const skeleton = n => `<div class="ws-skel" role="status" aria-label="Loading">${Array.from({ length: n }, (_, i) => `<div class="skel-row" style="width:${[92, 78, 85, 70][i % 4]}%"></div>`).join('')}</div>`

let reposHTML = ''
function renderRepos() {
  const list = visibleRepos()
  const head = `<div class="ws-row head" role="row"><span>Repository</span><span>Branch</span><span>Sync</span><span class="r">Staged</span><span class="r">Unstaged</span><span class="r">Untracked</span><span class="r">Conflicts</span><span></span></div>`
  const row = r => {
    const sync = r.error ? `<span class="err" title="${esc(r.error)}">Error</span>`
      : !r.upstream ? '<span class="faint">No upstream</span>'
      : r.ahead || r.behind ? `${r.ahead ? `<span class="ah">↑${r.ahead}</span>` : ''} ${r.behind ? `<span class="bh">↓${r.behind}</span>` : ''}`
      : '<span class="faint">In sync</span>'
    return `<div class="ws-row ${count(r) ? 'dirty' : ''}" data-href="${href(r.id)}" title="${esc(r.root)}">
      <a class="nm" href="${href(r.id)}">${esc(r.name)}</a><span class="mono br">${esc(r.branch || '—')}</span><span class="sy">${sync}</span>
      <span class="ws-counts">${num(r.staged, 'add', 'staged')}${num(r.unstaged, '', 'unstaged')}${num(r.untracked, '', 'untracked')}${num(r.conflicts, 'del', 'conflicts')}</span>
      <span class="acts"><a class="btn quiet sm" href="${href(r.id)}">Open</a></span></div>`
  }
  const html = !state.sig ? skeleton(3)
    : head + (list.map(row).join('') || `<div class="empty">${!state.repos.length ? 'No repositories found.' : state.filter ? `No repository matches “${esc(state.filter)}”.` : 'No repository has changes. Clear “Changed only” to see all.'}</div>`)
  // Skip identical markup so a focused repository link survives a refresh.
  if (html !== reposHTML) { reposHTML = html; $('#ws-repos').innerHTML = html; $('#ws-repos').setAttribute('aria-busy', String(!state.sig)) }
  const dirtyN = state.repos.filter(r => count(r) > 0).length
  $('#ws-sum').textContent = state.sig ? `${state.repos.length} ${state.repos.length === 1 ? 'repository' : 'repositories'} · ${dirtyN} with changes` : ''
}

const CODE = { M: 'mod', A: 'add', '?': 'add', D: 'del', U: 'del', R: 'mod', C: 'add' }

function renderChanges() {
  const f = state.filter.toLowerCase()
  const groups = state.changes
    .map(g => ({ ...g, files: g.changes.filter(c => !f || c.path.toLowerCase().includes(f) || g.name.toLowerCase().includes(f)) }))
    .filter(g => g.files.length)
  const total = groups.reduce((n, g) => n + g.files.length, 0)
  $('#ws-ch-sum').textContent = total ? `${total} ${total === 1 ? 'file' : 'files'} in ${groups.length} ${groups.length === 1 ? 'repository' : 'repositories'}` : '0 files'
  $('#ws-changes').innerHTML = groups.map(g => {
    const folded = state.folded.has(g.id), add = g.files.reduce((n, c) => n + c.added, 0), del = g.files.reduce((n, c) => n + c.deleted, 0)
    const rows = folded ? '' : g.files.map(c => {
      const k = (c.conflict ? 'U' : c.code.trim()[0] || 'M')
      return `<a class="ws-file" href="${href(g.id)}#diff=${encodeURIComponent(c.path)}" title="${esc(c.path)}"><span class="st ${CODE[k] || 'mod'}">${esc(k)}</span>
        <span class="pth"><b>${esc(basename(c.path))}</b> <i>${esc(dirname(c.path))}</i></span>${c.staged ? '<span class="tag">staged</span>' : ''}
        <span class="ct">${c.binary ? '<span class="faint">binary</span>' : `<span class="add">+${c.added}</span> <span class="del">−${c.deleted}</span>`}</span></a>`
    }).join('')
    return `<div class="ws-group ${folded ? 'folded' : ''}"><div class="ws-gh"><button class="fold" data-fold="${esc(g.id)}" aria-expanded="${!folded}" title="${folded ? 'Expand' : 'Fold'}"><svg class="i" viewBox="0 0 16 16"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg></button>
      <a class="gname" href="${href(g.id)}"><b>${esc(g.name)}</b></a><span class="mono faint">${esc(g.branch)}</span><span class="grow"></span>
      <span class="faint">${g.files.length} ${g.files.length === 1 ? 'file' : 'files'}</span><span class="add">+${add}</span><span class="del">−${del}</span></div>${rows}</div>`
  }).join('') || (!state.loaded && !state.failed ? skeleton(4) : `<div class="empty">${state.loaded ? (state.filter ? `No file matches “${esc(state.filter)}”.` : 'No changes in any repository.') : state.failed ? 'Couldn’t load changes. Retrying…' : ''}</div>`)
}

// Changed files are fetched again only when a repository's counts change, not on every snapshot.
let changesTimer = 0
function scheduleChanges() {
  clearTimeout(changesTimer)
  changesTimer = setTimeout(async () => {
    try {
      const next = await api('/ws/changes')
      state.failed = false
      if (!state.loaded || JSON.stringify(next) !== JSON.stringify(state.changes)) { state.changes = next; state.loaded = true; renderChanges() }
    } catch (e) {
      setStatus(e.message, 'err')
      if (!state.loaded) { state.failed = true; renderChanges(); changesTimer = setTimeout(scheduleChanges, 5000) }
    }
  }, 300)
}

function applySnapshot(snap) {
  state.repos = snap.repos
  const sig = JSON.stringify(snap.repos.map(r => [r.id, r.branch, r.staged, r.unstaged, r.untracked, r.conflicts]))
  const first = state.sig === ''
  if (sig !== state.sig) { state.sig = sig; scheduleChanges() }
  renderRepos()
  if (first) renderChanges()
}

async function netAll(what, url, button) {
  if (state.busy) return
  state.busy = true
  document.querySelectorAll('.wsactions button').forEach(b => { b.disabled = true })
  button?.classList.add('busy')
  try {
    const res = await post(url)
    const bad = res.filter(r => !r.ok && !r.skipped), done = res.filter(r => r.ok).length, skipped = res.filter(r => r.skipped).length
    // The server appends "exit status N" after git's own output; show git's last line instead.
    const why = m => m.split('\n').filter(l => l.trim() && !/^exit status \d+$/.test(l.trim())).pop() || m
    const summary = `${what}: ${done} done${skipped ? `, ${skipped} skipped` : ''}${bad.length ? `, ${bad.length} failed` : ''}`
    if (bad.length) notify({ kind: 'error', title: summary, detail: bad.map(r => `${r.id}: ${why(r.message)}`).join('\n') })
    else notify({ kind: 'success', title: summary })
    applySnapshot(await api('/ws/repos'))
  } catch (e) { notify({ kind: 'error', title: `${what} failed`, detail: e.message }) }
  button?.classList.remove('busy')
  state.busy = false
  document.querySelectorAll('.wsactions button').forEach(b => { b.disabled = false })
}

$('#ws-fetch').onclick = e => netAll('Fetch all', '/ws/fetch', e.currentTarget)
$('#ws-pull').onclick = e => netAll('Pull all', '/ws/pull', e.currentTarget)
$('#ws-rescan').onclick = async () => {
  try { applySnapshot(await post('/ws/rescan')); scheduleChanges(); notify({ kind: 'success', title: 'Rescanned' }) } catch (e) { notify({ kind: 'error', title: 'Rescan failed', detail: e.message }) }
}
$('#ws-filter').oninput = e => { state.filter = e.target.value; renderRepos(); renderChanges() }
$('#ws-dirty').checked = state.dirty
$('#ws-dirty').onchange = e => { state.dirty = e.target.checked; store.set('ws:dirty', state.dirty ? '1' : '0'); renderRepos() }
$('#ws-changes').addEventListener('click', e => {
  const b = e.target.closest('[data-fold]')
  if (!b) return
  state.folded.has(b.dataset.fold) ? state.folded.delete(b.dataset.fold) : state.folded.add(b.dataset.fold)
  store.set('ws:folded', JSON.stringify([...state.folded]))
  renderChanges()
  for (const x of $('#ws-changes').querySelectorAll('[data-fold]')) if (x.dataset.fold === b.dataset.fold) x.focus()
})
// A whole row opens its repository; the links and buttons inside keep their own meaning.
document.querySelector('.wsmain').addEventListener('click', e => {
  if (e.defaultPrevented || e.target.closest('a, button')) return
  const row = e.target.closest('.ws-row[data-href]')
  if (!row) return
  if (e.metaKey || e.ctrlKey) window.open(row.dataset.href, '_blank')
  else location.href = row.dataset.href
})
// Line counts of an already-changed file move without any repository count changing, so look again on return.
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.loaded) scheduleChanges() })
document.addEventListener('keydown', e => {
  if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { e.preventDefault(); $('#ws-filter').focus() }
  else if (e.key === 'Escape' && document.activeElement.tagName === 'INPUT') document.activeElement.blur()
})

api('/api/instance').then(i => { $('#ws-name').textContent = basename(i.root); document.title = `${basename(i.root)} — echo workspace` }, () => {})
const events = new EventSource('/ws/stream')
events.onopen = () => { if (lostToast) { lostToast.dismiss(); lostToast = null; notify({ kind: 'success', title: 'Reconnected' }) } }
events.onmessage = e => applySnapshot(JSON.parse(e.data))
events.onerror = () => { if (!lostToast) lostToast = notify({ kind: 'error', title: 'Lost the echo server', detail: 'Reconnecting…' }) }

// Other echo processes on this machine (repositories or workspaces outside this one), found again every few seconds.
// A workspace contributes one row per repository it serves, grouped under its name, so every
// open repository is reachable from here — not just the workspace as a single row.
async function stopProcess(port, name) {
  const ok = await confirmDialog({ title: `Stop ${name}`, body: '<p>Its echo process will stop. Running work is finished first. Reopen it with the <code>echo</code> command in its folder.</p>', confirm: 'Stop', destructive: true })
  if (!ok) return
  try { await api('/ws/shutdown', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ port, all: false }) }); notify({ kind: 'info', title: `Stopped ${name}` }); setTimeout(loadElsewhere, 600) }
  catch (e) { notify({ kind: 'error', title: `Could not stop ${name}`, detail: e.message }) }
}
$('#ws-else-list').addEventListener('click', e => {
  const b = e.target.closest('[data-stop]')
  if (b) stopProcess(+b.dataset.stop, b.dataset.name)
})
async function loadElsewhere() {
  try {
    const here = +location.port
    const list = (await api('/ws/instances')).filter(i => i.port !== here)
    $('#ws-else').hidden = !list.length
    const cnt = r => r.files || 0
    const head = '<div class="ws-row else head" role="row"><span>Repository</span><span>Branch</span><span>Port</span><span class="r">Changed</span><span></span></div>'
    const row = (url, root, branch, port, n, stop) => `<div class="ws-row else ${n ? 'dirty' : ''}" data-href="${url}" title="${esc(root)}"><a class="nm" href="${url}">${esc(basename(root))}</a><span class="mono br">${esc(branch || '—')}</span><span class="mono sy">:${port}</span>${num(n || 0, '', 'changed')}<span class="acts"><a class="btn quiet sm" href="${url}">Open</a>${stop ? `<button class="btn quiet sm danger" data-stop="${port}" data-name="${esc(basename(root))}">Stop</button>` : ''}</span></div>`
    const html = head + list.map(i => {
      if (!(i.repos || i.details)) return row(`http://127.0.0.1:${i.port}/`, i.root, i.branch, i.port, i.changes, true)
      const details = (i.details && i.details.length ? i.details : Object.entries(i.repos || {}).map(([id, root]) => ({ id, root, branch: '' })))
        .slice().sort((a, b) => String(a.id).localeCompare(String(b.id)))
      return `<div class="ws-gh-row"><b>${esc(basename(i.root))}</b> · workspace · ${details.length} ${details.length === 1 ? 'repository' : 'repositories'}</div>`
        + details.map(d => row(`http://127.0.0.1:${i.port}/r/${encodeURIComponent(d.id)}/`, d.root, d.branch, i.port, cnt(d), false)).join('')
    }).join('')
    // Rebuilding an unchanged list would drop keyboard focus and swallow a click in progress.
    if (html !== elseHTML) { elseHTML = html; $('#ws-else-list').innerHTML = html }
  } catch {}
}
let elseHTML = ''
loadElsewhere()
setInterval(() => { if (!document.hidden) loadElsewhere() }, 8000)
renderRepos()
renderChanges()
