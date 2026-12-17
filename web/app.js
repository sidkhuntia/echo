import { renderMarkdown, sanitize } from './markdown.js'
import { highlight, highlightLines } from './highlight.js'
import * as Lsp from './lsp.js'
import { latestRead, reviewTarget, sameHunk } from './continuity.js'
import { parseDiff } from './diffparse.js'
import { splitLines, lineDiff } from './linediff.js'
import { ctx } from './ctx.js'
import * as R from './review.js'
import * as Ops from './ops.js'
import { findConflicts, findIncomplete, conflictLines } from './conflicts.js'
import * as G from './gitui.js'
import { popMenu } from './ui.js'
import * as O from './overlay.js'
import * as RD from './review-diff.js'
import { rebaseUI, rebaseBlockText } from './rebase.js'
import { compareUI } from './compare.js'
import * as T from './tools.js'
import * as Ed from './editor.js'
import { recordSave, serializeSaves, isSaving } from './editing.js'
import * as Rp from './replace.js'
import * as Pv from './preview.js'
import * as FO from './fileops.js'
import { commands, shortcutGroups, kbdFor, keycaps } from './commands.js'
import * as P from './palette.js'
import * as St from './settings.js'
import { wordRanges, pairRuns, injectMarks } from './wordiff.js'
import { layoutGraph, graphWidth, graphSVG, railSVG, LOG_H, HIST_H, capRefs, graphOverflow } from './graph.js'
import { BASE, WS_ID, withBase, storeKey, esc } from './base.js'
import * as TD from './tabdrag.js'
import * as EC from './editor-chrome.js'
import * as MC from './multicursor.js'
import { notify } from './notify.js'
import { initCommitBox } from './commitbox.js'
import { checkState, twinSec, partlyTitle, withRenamed, renameLabel, groupTotals, moveIndex, rangeKeys, neighborKey, splitMessage, composeMessage, summaryCounter, longBodyLines, commitCheck, commitLabel, stayLine } from './changes.js'
import { statusbar } from './statusbar.js'
import { banner } from './banner.js'
import { describeDone, failTitle, progressLabel } from './gitmsg.js'
import * as SS from './shell-state.js'
import { initTablists } from './tablist.js'
import { nextInDialog } from './focus.js'

const $ = s => document.querySelector(s)
const state = {
  amending: false, fileView: false, fileIdx: 0, filePath: '',
  tree: [], treeExtra: [], ignKids: new Map(), ignoredFiles: new Set(), treeStale: true, tabs: [], active: -1, selected: '',
  status: null, changes: new Map(), folded: new Map(),
  config: { vim: false, theme: 'system', diffMode: 'unified' }, mode: 'diff', rail: 'changes', dirOpen: new Map(), treeFocusKey: '', branchFocusKey: '', queueFocusKey: '', queueFocusIdx: -1,
  diffFiles: [], diffSeq: 0, current: -1, hunk: -1, commit: '', returnTo: '', statusSeq: 0,
  // diffStale: the diff missed an update while Files mode was showing; it reloads on the way back to Review.
  diffStale: false, diffReady: Promise.resolve(), diffScroll: 0,
  palette: { items: [], sel: 0 },
  // History: the expanded commit, cached details (commits never change), and folders closed per commit.
  expanded: '', details: new Map(), contains: new Map(), cdirClosed: new Set(), cfileFocusKey: '',
  // hist: the History tab (current branch). log: the Log view. refsKey: HEAD plus a ref signature;
  // both reload only when it changes. fromLog: Review was opened from the Log, so Esc goes back.
  hist: { commits: [], rows: [], seq: 0, error: '', retry: 0 }, log: { commits: [], rows: [], more: false, loading: false, loaded: false, seq: 0, sel: '', rebaseCheck: new Map() },
  refsKey: '', fromLog: false,
  // Branches rail: folders closed by the user, and the rail to restore when leaving the Log.
  bClosed: new Set(), railBeforeLog: '',
  // blameGutter: the per-line blame column (session only). rangeDots: '..' tip to tip, '...' from the merge base.
  blameGutter: false, rangeDots: '..',
  // wrap: soft wrap in the editor and the stacked diff (session only, like the blame column).
  wrap: false,
  // Changes rail groups (merge, staged, work) folded by the user.
  qClosed: new Set(),
  // qsel: rows picked in the Changes rail, as "sec\tpath" keys (one group at a time); qanchor is where Shift-click ranges start.
  qsel: new Set(), qanchor: '',
  // widths: the side panels' dragged widths, written to the desk grid as --tree-w and --git-w.
  widths: { tree: 272, git: 300 },
  // search: the Search rail. ran is the query and options the shown results came from; ctl aborts the one in flight.
  closed: [], recent: (() => { try { return JSON.parse(localStorage.getItem(storeKey('echo:recent'))) || [] } catch { return [] } })(),
  search: { opts: { case: false, word: false, regex: false }, ran: null, res: null, err: '', ctl: null, timer: 0, closed: new Set(), focusKey: '' },
}
statusbar.setMode(state.mode)
const mod = e => e.metaKey || e.ctrlKey
const typing = e => e.target.closest?.('input, textarea, select')
// Scopes that follow the working tree and index, so they reload on every status change.
const LIVE = ['head', 'worktree', 'staged']
// Scopes whose new side is the working tree, so diff line numbers match the file in the editor.
const EDITABLE = ['head', 'worktree']
const GENERATED = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|go\.sum|Cargo\.lock|poetry\.lock|Gemfile\.lock|composer\.lock|bun\.lockb?)$/

const api = async (url, opts) => {
  const res = await fetch(withBase(url), opts)
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  if (!res.ok) throw Object.assign(new Error(String(text || res.statusText).trim()), { status: res.status })
  return data
}
const post = (url, body) => api(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const basename = p => p.slice(p.lastIndexOf('/') + 1)
const dirname = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
const nameFirst = p => `<b>${esc(basename(p))}</b>${dirname(p) ? ` <i>${esc(dirname(p))}</i>` : ''}`
const fullPath = p => `${dirname(p) ? `<i>${esc(dirname(p))}/</i>` : ''}${esc(basename(p))}`
const scope = () => $('#diff-scope').value
const activeTab = () => state.tabs[state.active]

// setStatus is the one call site for feedback. Errors become a sticky toast whose first line is the title
// and whose remaining lines (git's own output) are the detail; anything else is a short note in the status
// bar's corner that goes after 4s. Completions of git actions toast from gitAction, not from here.
let statusTimer = 0
function setStatus(msg, kind = '') {
  const text = String(msg ?? '').trim()
  if (kind === 'err' && text) {
    const [title, ...rest] = text.split('\n').filter(l => l.trim())
    return notify({ kind: 'error', title, detail: rest.join('\n') })
  }
  const s = $('#status')
  clearTimeout(statusTimer)
  s.textContent = text.split('\n').find(l => l.trim()) || ''
  s.title = text
  s.className = kind
  if (text) statusTimer = setTimeout(() => { s.textContent = ''; s.title = ''; s.className = '' }, 4000)
}

const ICON_UNDO = '<svg class="i" viewBox="0 0 16 16"><path d="M5.5 3.5 3 6l2.5 2.5"/><path d="M3 6h6.5a3.5 3.5 0 0 1 0 7H7"/></svg>'

// ---------- dialog ----------
// ask() replaces the browser's confirm and prompt: it resolves true (or the typed text, with `input`)
// when confirmed and null when cancelled by the button, Escape, or a click outside. `html` is trusted
// markup, so callers escape whatever they put in it. tone 'danger' paints the primary with --del;
// any tone starts with Cancel focused. overlay.js owns the layout, focus return and stacking.
const ask = opts => O.ask(opts)

// ---------- change codes ----------
function codeLetter(c) {
  if (conflicted(c)) return 'U'
  if (c.code === '??') return 'A'
  return c.code[1] !== ' ' ? c.code[1] : c.code[0]
}
const codeWord = { M: 'modified', A: 'new', D: 'deleted', R: 'renamed', C: 'copied', U: 'conflict', T: 'type' }
const badge = (letter, word = codeWord[letter]) => `<span class="st ${letter}" title="${word || letter}">${letter}</span>`
const codeTag = c => badge(codeLetter(c), codeWord[codeLetter(c)] || c.code.trim())
const statHTML = c => c.binary ? '<span class="faint">bin</span>' : `${c.added ? `<span class="add">+${c.added}</span>` : ''}${c.deleted ? `<span class="del">−${c.deleted}</span>` : ''}`
// Conflicted files sit in their own group until `git add` marks them resolved.
const conflicted = c => /U/.test(c.code) || c.code === 'AA' || c.code === 'DD'

// ---------- status ----------
function applyStatus(s, schedule = true) {
  // The server restarted with different web assets; this page's code no longer matches its API.
  if (state.status?.build && s.build && s.build !== state.status.build) return staleBuild()
  const first = !state.status
  state.status = s
  state.statusSeq++
  state.changes = new Map((s.changes || []).map(c => [c.path, c]))
  if (first && !s.git) setRail('files')
  state.treeStale = true
  document.body.classList.toggle('no-git-repo', !s.git)
  $('#insp').inert = !s.git
  $('#git-rail').inert = !s.git
  $('#commit-dock').hidden = state.rail !== 'changes' || !s.git
  renderGit(); renderQueue()
  if (state.rail === 'files') ensureTree().then(renderTree)
  // Files changed on disk, so shown line numbers may be stale.
  if (state.search.res) scheduleSearch()
  syncTabs()
  refreshGutter()
  renderStateBanners()
  FO.refreshSide()
  if (state.mode === 'file') Ops.renderConflictBar()
  if (schedule && LIVE.includes(scope())) state.mode === 'diff' ? scheduleDiff() : (state.diffStale = true)
}

function staleBuild() {
  persistSession()
  if (!sessionSaved && state.tabs.some(t => t.content !== t.saved)) {
    setStatus('echo was updated. Save your edits, then reload the page.', 'err')
    return
  }
  location.reload()
}

async function refreshAll() {
  try {
    applyStatus(await api('/api/git/status'), false)
    await Promise.all([ensureTree().then(renderTree), loadDiff()])
  } catch (e) { setStatus(e.message, 'err') }
}

const readTree = latestRead(async () => {
  const nodes = (await api('/api/tree')) || []
  const children = new Map()
  for (const dir of state.ignKids.keys()) {
    try { children.set(dir, await api('/api/tree?dir=' + encodeURIComponent(dir))) } catch { children.set(dir, null) }
  }
  return { nodes, children }
}, ({ nodes, children }, generation) => {
  if (generation !== state.statusSeq) return
  state.tree = nodes.filter(n => !n.dir && !n.ignored)
  state.treeExtra = nodes.filter(n => n.dir || n.ignored)
  state.ignoredFiles.clear()
  for (const [dir, files] of children) {
    if (!state.ignKids.has(dir)) continue
    if (files) state.ignKids.set(dir, files)
    else state.ignKids.delete(dir)
  }
  state.treeStale = false
})

async function ensureTree() {
  if (!state.treeStale) return
  try { await readTree(state.statusSeq) }
  catch (e) { setStatus('Could not refresh files. Reopen Files to retry. ' + e.message, 'err') }
}

// ---------- file index ----------
function setRail(rail) {
  if (rail === 'logside') rail = 'changes'
  state.rail = rail
  document.querySelectorAll('.rail-switch button').forEach(b => { b.classList.toggle('on', b.dataset.rail === rail); b.setAttribute('aria-selected', String(b.dataset.rail === rail)) })
  $('#tree-panel').classList.toggle('rail-files', rail === 'files')
  $('#qwrap').hidden = rail !== 'changes'
  $('#files-pane').hidden = rail !== 'files'
  $('#branches').hidden = rail !== 'branches'
  $('#search-pane').hidden = rail !== 'search'
  $('#notes').hidden = rail !== 'notes'
  $('#commit-dock').hidden = rail !== 'changes' || state.status?.git === false
  $('.filter-row').hidden = rail === 'search' || rail === 'notes'
  const noun = rail === 'branches' ? 'branches' : rail === 'files' ? 'files' : 'changed files'
  $('#file-filter').placeholder = 'Filter ' + noun
  $('#file-filter').setAttribute('aria-label', 'Filter ' + noun)
  renderFilterNote(0, 0)
  if (rail === 'files') ensureTree().then(renderTree)
  else if (rail === 'branches') renderBranches()
  else if (rail === 'search') $('#search-input').focus()
  else if (rail === 'notes') R.renderNotesPane()
  else renderQueue()
}

// ---------- content search ----------
// The server runs git grep; the browser only debounces, cancels the superseded request, and groups by file.
function scheduleSearch(delay = 250) {
  clearTimeout(state.search.timer)
  state.search.timer = setTimeout(runSearch, delay)
}

async function runSearch() {
  const s = state.search, q = $('#search-input').value
  s.ctl?.abort()
  if (q.length < 2) { s.ran = s.res = null; s.err = ''; return renderSearch() }
  const ran = { q, ...s.opts }, ctl = s.ctl = new AbortController()
  const params = new URLSearchParams({ q })
  for (const [k, on] of Object.entries(s.opts)) if (on) params.set(k, '1')
  try {
    s.res = await api('/api/search?' + params, { signal: ctl.signal })
    s.err = ''
  } catch (e) {
    if (ctl.signal.aborted) return
    s.res = null
    s.err = e.message
  }
  if (s.ran?.q !== ran.q) s.closed.clear()
  s.ran = ran
  renderSearch()
}

// searchRegex rebuilds the query in JavaScript to mark matches; git grep reports only where a line matched.
function searchRegex({ q, case: exact, word, regex }) {
  let src = regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (word) src = `(?<![A-Za-z0-9_])(?:${src})(?![A-Za-z0-9_])`
  try { return new RegExp(src, exact ? 'g' : 'gi') } catch { return null }
}

function markMatches(text, re) {
  if (!re) return esc(text)
  let h = '', at = 0
  for (const m of text.matchAll(re)) {
    if (!m[0]) break
    h += esc(text.slice(at, m.index)) + `<mark>${esc(m[0])}</mark>`
    at = m.index + m[0].length
  }
  return h + esc(text.slice(at))
}

function renderSearch() {
  const s = state.search, box = $('#search-results'), meta = $('#search-meta')
  $('#replace-files').disabled = !s.res?.matches.length
  if (s.err) { meta.textContent = ''; box.innerHTML = `<div class="empty"><b>Search failed</b>${esc(s.err)}</div>`; return }
  if (!s.res) { meta.textContent = ''; box.innerHTML = ''; return }
  const files = new Map()
  for (const m of s.res.matches) files.has(m.path) ? files.get(m.path).push(m) : files.set(m.path, [m])
  const n = s.res.matches.length
  if (!n) { meta.textContent = ''; box.innerHTML = `<div class="empty">No results for “${esc(s.ran.q)}”.</div>`; return }
  meta.textContent = s.res.truncated
    ? `${n.toLocaleString()}+ results in ${files.size} files — refine your search`
    : `${n.toLocaleString()} result${n === 1 ? '' : 's'} in ${files.size} file${files.size === 1 ? '' : 's'}`
  const re = searchRegex(s.ran)
  let h = ''
  for (const [path, ms] of files) {
    const closed = s.closed.has(path)
    h += `<div class="group-label qgroup sgroup" tabindex="-1" data-k="g:${esc(path)}" data-path="${esc(path)}" title="${esc(path)}"><span class="tw">${closed ? '▸' : '▾'}</span><span class="gname">${nameFirst(path)}</span><span class="count">${ms.length}</span></div>`
    if (!closed) h += ms.map(m => `<div class="srow" tabindex="-1" data-k="r:${esc(path)}:${m.line}" data-path="${esc(path)}" data-line="${m.line}" title="${esc(path)}:${m.line}"><span class="sline">${m.line}</span><span class="stext">${markMatches(m.text.trimStart(), re)}</span></div>`).join('')
  }
  // One roving Tab stop over file groups and match rows, as in the Changes rail; the
  // remembered row wins, else the first. Focus returns to it after a re-render.
  const hadFocus = box.contains(document.activeElement) && !!document.activeElement?.dataset?.k
  box.innerHTML = h
  const keyRows = [...box.querySelectorAll('.sgroup, .srow')]
  if (!keyRows.some(el => el.dataset.k === s.focusKey)) s.focusKey = keyRows[0]?.dataset.k || ''
  keyRows.forEach(el => el.tabIndex = el.dataset.k === s.focusKey ? 0 : -1)
  if (hadFocus) box.querySelector(`[data-k="${CSS.escape(s.focusKey)}"]`)?.focus({ preventScroll: true })
}

// The Changes rail follows VS Code: conflicts, then what is staged (HEAD → index), then what is not
// (index → working tree). A partly staged file shows in both groups with each side's own counts.
const ICON = {
  plus: '<svg class="i" viewBox="0 0 16 16"><path d="M8 3.5v9M3.5 8h9"/></svg>',
  minus: '<svg class="i" viewBox="0 0 16 16"><path d="M3.5 8h9"/></svg>',
  discard: ICON_UNDO,
  open: '<svg class="i" viewBox="0 0 16 16"><path d="M4 2h5l3 3v9H4z"/><path d="M9 2v3h3"/></svg>',
  fold: '<svg class="i" viewBox="0 0 16 16"><path d="M4 6 8 2.5 12 6M4 9.5 8 13l4-3.5"/></svg>',
  unfold: '<svg class="i" viewBox="0 0 16 16"><path d="M4 2.5 8 6l4-3.5M4 6.5 8 10l4-3.5"/></svg>',
}
const GROUPS = [
  { sec: 'merge', label: 'Conflicts', has: c => conflicted(c) },
  { sec: 'staged', label: 'Staged', has: c => !conflicted(c) && !!c.index },
  { sec: 'work', label: 'Unstaged', has: c => !conflicted(c) && !!c.work },
]
// Each group's letter describes its own side: code[0] for the index, code[1] for the working tree.
function sideTag(c, sec) {
  const y = sec === 'staged' ? c.code[0] : sec === 'work' ? (c.code === '??' ? 'A' : c.code[1]) : 'U'
  return badge(y, c.code === '??' ? 'untracked' : codeWord[y] || y)
}
const sideStat = st => !st ? '' : st.binary ? '<span class="faint">bin</span>' : `${st.added ? `<span class="add">+${st.added}</span>` : ''}${st.deleted ? `<span class="del">−${st.deleted}</span>` : ''}`
// A row's share of the biggest change in the list, split into added and deleted. The square root
// keeps a one-line fix visible beside a 500-line file.
function churnBar(st, most) {
  if (!st) return ''
  if (st.binary) return '<span class="faint">bin</span>'
  const n = st.added + st.deleted
  if (!n) return ''
  const w = Math.max(8, Math.sqrt(n / most) * 100)
  return `<span class="churn"><span style="width:${w.toFixed(1)}%"><i class="p" style="flex:${st.added}"></i><i class="m" style="flex:${st.deleted}"></i></span></span>`
}
const iconBtn = (act, icon, title, name = '') => `<button class="btn quiet icon xs" data-act="${act}" tabindex="-1" title="${title}" aria-label="${title.replace(/ \(.*/, '')}${name ? ' ' + esc(name) : ''}">${icon}</button>`
// The group a row belongs to decides which scope shows its diff: staged rows the index, the rest the working tree.
const secScope = sec => sec === 'staged' ? 'staged' : 'worktree'

const skelRows = (widths = [72, 54, 84, 62, 48], label = 'Loading') => `<div class="skel-list" role="status" aria-busy="true" aria-label="${label}">${widths.map(w => `<div class="skel-row" style="width:${w}%"></div>`).join('')}</div>`
const skelDiffHTML = () => `<div class="skel-diff" role="status" aria-busy="true" aria-label="Loading the diff"><div class="skel-file"><div class="skel-head"><div class="skel-row" style="width:180px"></div></div><div class="skel-code">${[64, 82, 48, 76, 58, 70].map(w => `<div class="skel-row" style="width:${w}%"></div>`).join('')}</div></div></div>`
const errCardHTML = (title, body) => `<div class="inline-err" role="alert"><b>${esc(title)}</b>${body ? `<span>${esc(body)}</span>` : ''}</div>`

// Whether keyboard focus is on a keyed Changes row or group header right now (renderQueue
// restores it by key after a rebuild).
function hadQueueFocus(q) {
  const a = document.activeElement
  return !!a?.dataset?.k && q.contains(a)
}

const CHEVRON = '<svg class="i" viewBox="0 0 16 16"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg>'
const MORE_ICON = '<svg class="i" viewBox="0 0 16 16"><circle cx="3.5" cy="8" r=".9"/><circle cx="8" cy="8" r=".9"/><circle cx="12.5" cy="8" r=".9"/></svg>'
const secName = { merge: 'Conflicts', staged: 'Staged', work: 'Unstaged' }

function renderFilterNote(shown, total) {
  const note = $('#filter-note'), f = $('#file-filter').value.trim()
  $('#filter-clear').hidden = !f
  const on = !!f && state.rail === 'changes' && total > 0
  note.hidden = !on
  note.textContent = on ? `${shown} of ${plural(total, 'changed file')} match` : ''
}

// The Changes list is one listbox widget: one Tab stop, ↑↓ Home End move, Space stages or unstages,
// Enter opens the diff, ⌘↵ opens the editor, Backspace discards (after a confirm), Shift+↑↓ extends
// the selection. Group headers sit outside the listboxes, with real buttons, so they stay reachable.
function renderQueue() {
  const q = $('#queue')
  const all = [...state.changes.values()]
  $('#change-count').textContent = all.length || ''
  const empty = html => { q.innerHTML = html; q.removeAttribute('role'); delete q.dataset.html; renderFilterNote(0, 0); renderPickBar() }
  if (state.status && !state.status.git) return empty(`<div class="empty"><b>Not a Git repository</b>You can still browse and edit files. Run <code>git init</code> here to turn on review and history.</div>`)
  if (!all.length && state.status?.error) return empty(errCardHTML('Can’t read changes', state.status.error))
  if (!all.length && state.status && !state.status.head) return empty(`<div class="empty"><b>Nothing to commit yet</b>Files you add here show up for review.</div>`)
  if (!all.length) return empty(`<div class="empty"><b>No changes</b>The working tree matches HEAD.<div class="empty-act"><button class="btn sm quiet" data-qempty="files">Browse files</button></div></div>`)
  const filter = $('#file-filter').value.trim().toLowerCase()
  const list = all.filter(c => !filter || c.path.toLowerCase().includes(filter) || (c.from || '').toLowerCase().includes(filter))
  renderFilterNote(list.length, all.length)
  const shown = new Set(GROUPS.filter(g => !state.qClosed.has(g.sec)).flatMap(g => list.filter(g.has).map(c => qkey(g.sec, c.path))))
  for (const k of state.qsel) if (!shown.has(k)) state.qsel.delete(k)
  const size = st => st && !st.binary ? st.added + st.deleted : 0
  const most = Math.max(1, ...list.flatMap(c => [size(c.index), size(c.work)]))
  const row = (c, sec) => {
    const k = qkey(sec, c.path), st = sec === 'staged' ? c.index : sec === 'work' ? c.work : null
    const cs = checkState(c, sec), twin = twinSec(c, sec)
    const gone = sec === 'staged' ? c.code[0] === 'D' : sec === 'work' && c.code[1] === 'D'
    const letter = sec === 'staged' ? c.code[0] : sec === 'work' ? (c.code === '??' ? 'A' : c.code[1]) : 'U'
    const word = c.code === '??' ? 'untracked' : codeWord[letter] || letter
    const stats = st ? (st.binary ? 'binary' : `+${st.added} −${st.deleted}`) : ''
    const dir = dirname(c.path)
    const label = `${basename(c.path)}${dir ? ' in ' + dir : ''}${c.from ? `, renamed from ${c.from}` : ''}, ${word}${stats ? ', ' + stats : ''}, ${twin ? 'partly staged' : sec === 'staged' ? 'staged' : sec === 'merge' ? 'conflicted' : 'not staged'}`
    const acts = [
      sec === 'merge' ? `<button class="btn quiet xs" data-act="ours" tabindex="-1" title="Take our side of the whole file (the branch you are on; during a rebase, the branch being rebased onto)">Ours</button><button class="btn quiet xs" data-act="theirs" tabindex="-1" title="Take their side of the whole file">Theirs</button>` : '',
      !gone ? iconBtn('open', ICON.open, 'Open in editor (⌘↵)', basename(c.path)) : '',
      sec === 'work' ? iconBtn('discard', ICON.discard, c.code === '??' ? 'Delete this untracked file (⌫)' : 'Discard unstaged changes (⌫)', basename(c.path)) : '',
    ].join('')
    const boxTitle = sec === 'merge' ? 'Mark resolved (stage)' : sec === 'staged' ? 'Unstage (Space)' : 'Stage (Space)'
    return `<div class="qrow${gone ? ' gone' : ''}${state.qsel.has(k) ? ' picked' : ''}" role="option" aria-selected="${state.qsel.has(k)}" tabindex="-1" aria-label="${esc(label)}" data-k="${esc(k)}" data-path="${esc(c.path)}" data-sec="${sec}"${twin ? ` data-twin="${twin}"` : ''} title="${esc(c.path)}${c.from ? ' ← ' + esc(c.from) : ''}${twin ? '\n' + esc(partlyTitle(c)) : ''}">
      <label class="check qcheck" title="${boxTitle}"><input type="checkbox" tabindex="-1" data-qbox aria-label="${boxTitle.replace(/ \(.*/, '')} ${esc(basename(c.path))}"${cs === 'checked' ? ' checked' : ''}${cs === 'mixed' ? ' aria-checked="mixed"' : ''}></label>
      ${sideTag(c, sec)}<span class="qpath"><b>${esc(basename(c.path))}</b>${c.from ? `<i class="qfrom">← ${esc(renameLabel(c))}</i>` : dir ? `<i>${esc(dir)}</i>` : ''}</span>
      <span class="qacts">${acts}</span>
      <span class="qstats">${st ? `<span class="qnum">${sideStat(st)}</span>${churnBar(st, most)}` : ''}</span>
    </div>`
  }
  const bulk = {
    staged: `<button class="btn quiet sm" data-act="unstage-all">Unstage all</button>`,
    work: `<button class="btn quiet sm" data-act="stage-all">Stage all</button><button class="btn quiet icon sm" data-act="group-more" aria-haspopup="menu" aria-label="More actions for unstaged files" title="More actions">${MORE_ICON}</button>`,
    merge: `<button class="btn quiet sm" data-act="stage-all">Mark all resolved</button>`,
  }
  let h = ''
  for (const g of GROUPS) {
    const rows = list.filter(g.has)
    if (!rows.length) continue
    const closed = state.qClosed.has(g.sec), t = groupTotals(rows, g.sec)
    const nums = `${t.added ? `<span class="add">+${t.added}</span>` : ''}${t.deleted ? `<span class="del">−${t.deleted}</span>` : ''}${t.binary ? '<span class="faint">bin</span>' : ''}`
    h += `<section class="qsec" data-sec="${g.sec}"><div class="qhead" data-sec="${g.sec}"><button class="qchev btn quiet icon sm" data-qtoggle aria-expanded="${!closed}" aria-controls="ql-${g.sec}" aria-label="${secName[g.sec]}, ${plural(rows.length, 'file')}" title="${closed ? 'Expand' : 'Collapse'} ${secName[g.sec].toLowerCase()}">${CHEVRON}</button>`
      + `<span class="qname">${secName[g.sec]}</span><span class="qsum"><span class="qn">${rows.length}<span class="qw"> ${rows.length === 1 ? 'file' : 'files'}</span></span>${nums}</span><span class="qbulk">${bulk[g.sec]}</span></div>`
    if (!closed) h += `<div class="qlist" id="ql-${g.sec}" role="listbox" aria-multiselectable="true" aria-label="${secName[g.sec]} files">${rows.map(c => row(c, g.sec)).join('')}</div>`
    h += '</section>'
  }
  const html = h || `<div class="empty">No changed file matches “${esc(filter)}”.<div class="empty-act"><button class="btn sm quiet" data-qempty="clear">Clear filter</button></div></div>`
  q.setAttribute('role', 'group'); q.setAttribute('aria-label', 'Changed files')
  // A status tick that changes nothing must not rebuild the rows under the pointer or keyboard.
  const hadFocus = hadQueueFocus(q) // read before a rebuild takes the focused row away
  if (q.dataset.html !== html) { q.dataset.html = html; q.innerHTML = html }
  // One roving Tab stop across every row of every group; the remembered row wins, else the row the
  // review is on, else the first. A row that left the list (staged, discarded) hands focus to the row now at its place.
  const keyRows = [...q.querySelectorAll('.qrow')]
  if (!keyRows.some(el => el.dataset.k === state.queueFocusKey)) {
    const cur = currentPath(), sc = scope()
    const at = state.queueFocusIdx >= 0 && hadFocus ? keyRows[Math.min(state.queueFocusIdx, keyRows.length - 1)]
      : keyRows.find(el => el.dataset.path === cur && (sc === 'head' || secScope(el.dataset.sec) === sc)) || keyRows[0]
    state.queueFocusKey = at?.dataset.k || ''
  }
  keyRows.forEach(el => el.tabIndex = el.dataset.k === state.queueFocusKey ? 0 : -1)
  if (hadFocus) q.querySelector(`[data-k="${CSS.escape(state.queueFocusKey)}"]`)?.focus({ preventScroll: true })
  markQueueCurrent()
  renderPickBar()
}

// Multi-select in the Changes list: click picks one, ⌘/Ctrl-click toggles, Shift-click or Shift+↑↓ extends
// from the anchor. A pick lives in one group, since Stage and Unstage only make sense for one side at a time.
const qkey = (sec, path) => sec + '\t' + path
const pickedIn = sec => [...state.qsel].filter(k => k.startsWith(sec + '\t')).map(k => k.slice(sec.length + 1))
const pickedSec = () => state.qsel.size ? [...state.qsel][0].split('\t')[0] : ''
const queueRows = () => [...$('#queue').querySelectorAll('.qrow')]

// The selection bar overlays the bottom of the list, so rows never move when it appears.
function renderPickBar() {
  const bar = $('#pickbar'), sec = pickedSec()
  const on = state.qsel.size >= 2 && sec !== 'merge'
  bar.hidden = !on
  if (!on) { bar.innerHTML = ''; return }
  const staged = sec === 'staged'
  const html = `<b>${state.qsel.size} selected</b><span class="grow"></span>`
    + `<button class="btn sm" data-pick="${staged ? 'unstage' : 'stage'}">${staged ? ICON.minus + 'Unstage' : ICON.plus + 'Stage'}</button>`
    + `<button class="btn sm" data-pick="discard">Discard…</button>`
    + `<button class="btn sm" data-pick="note">Note</button>`
    + `<button class="btn quiet icon sm" data-pick="clear" title="Clear the selection (Esc)" aria-label="Clear the selection"><svg class="i" viewBox="0 0 16 16"><path d="m4.5 4.5 7 7m0-7-7 7"/></svg></button>`
  if (bar.dataset.html !== html) { bar.dataset.html = html; bar.innerHTML = html }
}

// Keeps the rows' look and aria-selected in step with state.qsel without rebuilding them
// (replacing the clicked element between pointer events would swallow a double-click).
function markPicked() {
  for (const r of queueRows()) {
    const on = state.qsel.has(r.dataset.k)
    r.classList.toggle('picked', on)
    r.setAttribute('aria-selected', String(on))
  }
  renderPickBar()
}

// Returns true when the click only changed the selection, so the caller skips opening the diff.
function pick(e, sec, path) {
  const k = qkey(sec, path)
  const keys = queueRows().filter(r => r.dataset.sec === sec).map(r => r.dataset.k)
  if (e.shiftKey && state.qanchor && state.qanchor.startsWith(sec + '\t') && keys.includes(state.qanchor)) {
    state.qsel = new Set(rangeKeys(keys, state.qanchor, k))
  } else if (mod(e) || e.shiftKey) {
    if (pickedSec() !== sec) state.qsel.clear()
    state.qsel.has(k) ? state.qsel.delete(k) : state.qsel.add(k)
    state.qanchor = k
  } else { state.qsel = new Set([k]); state.qanchor = k; markPicked(); return false }
  markPicked()
  return true
}

// Bulk actions take the paths of one group as it is shown, so a filter narrows them too.
function groupRows(sec) {
  const g = GROUPS.find(g => g.sec === sec)
  const filter = $('#file-filter').value.toLowerCase()
  return [...state.changes.values()].filter(c => g.has(c) && (!filter || c.path.toLowerCase().includes(filter)))
}
const groupPaths = sec => groupRows(sec).map(c => c.path)

// A list of changed files for a dialog: the first few, then how many more.
function fileListHTML(rows, sec, max = 6, verb = false) {
  const outcome = c => verb && c.code === '??' ? '<span class="o hit">delete file</span>' : `<span class="o">${sideStat(c[sec === 'staged' ? 'index' : 'work'])}</span>`
  const items = rows.slice(0, max).map(c => `<li title="${esc(c.path)}">${sideTag(c, sec)}<span class="p">${esc(c.path)}</span>${outcome(c)}</li>`)
  if (rows.length > max) items.push(`<li class="more">…and ${rows.length - max} more</li>`)
  return `<ul class="dialog-files">${items.join('')}</ul>`
}
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`

// Throws away every unstaged edit in the Changes group, and deletes its untracked files. Staged work stays.
async function discardAll() {
  const rows = groupRows('work')
  if (!rows.length) return
  const fresh = rows.filter(c => c.code === '??').length
  const ok = await ask({
    title: `Discard ${plural(rows.length, 'unstaged change')}`, tone: 'danger', ok: 'Discard all',
    html: `${fileListHTML(rows, 'work', 6, true)}<div class="slip-total"><span>${rows.length - fresh} edited · ${fresh} untracked</span><span>staged work is kept</span></div>`,
  })
  if (ok) gitAction({ action: 'discard', paths: rows.map(c => c.path), worktree: true })
}

// Build a folder tree from the flat, sorted path list. Folders open by default when they hold a change or the open file.
function buildTree(paths, extra = []) {
  const root = { dirs: new Map(), files: [], changed: 0 }
  const ensure = (parts, upto) => {
    let node = root
    const lineage = [root]
    for (let i = 0; i < upto; i++) {
      if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { path: parts.slice(0, i + 1).join('/'), dirs: new Map(), files: [], changed: 0 })
      node = node.dirs.get(parts[i])
      lineage.push(node)
    }
    return lineage
  }
  for (const p of paths) {
    const parts = p.split('/')
    const lineage = ensure(parts, parts.length - 1)
    lineage[lineage.length - 1].files.push(p)
    if (state.changes.has(p)) lineage.forEach(n => n.changed++)
  }
  // Empty and ignored folders, ignored files, and what an opened ignored folder listed.
  for (const n of extra) {
    const parts = n.path.split('/')
    if (n.dir) {
      const lineage = ensure(parts, parts.length)
      if (n.ignored) lineage[lineage.length - 1].ignored = true
    } else {
      const lineage = ensure(parts, parts.length - 1)
      lineage[lineage.length - 1].files.push(n.path)
      if (n.ignored) state.ignoredFiles.add(n.path)
    }
  }
  return root
}

// Numeric-aware, so V2 sorts before V10; punctuation (dotfiles) first.
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare
// What the Files tree adds to the file list: not while filtering, and an ignored folder's loaded listing.
const treeExtra = () => $('#file-filter').value ? [] : [...state.treeExtra, ...[...state.ignKids.values()].flat()]

// The paths the tree shows: the filter applied; the window below decides how many are drawn.
const treePaths = () => {
  const filter = $('#file-filter').value.toLowerCase()
  return state.tree.map(f => f.path).filter(p => !filter || p.toLowerCase().includes(filter))
}
// A folder opens by default when it holds a change or the open file; a choice the user made wins.
const dirIsOpen = (d, filter, open) => filter ? true : state.dirOpen.has(d.path) ? state.dirOpen.get(d.path) : d.changed > 0 || (open || '').startsWith(d.path + '/')
const allDirs = (node, out = []) => {
  for (const [, d] of node.dirs) if (!d.ignored || state.dirOpen.get(d.path) === true) { out.push(d); allDirs(d, out) }
  return out
}

// The tree draws only the rows in view (plus a margin) between two spacers, so a repository with
// a hundred thousand files costs the same to scroll as one with a hundred. Use the same row size for the spacers and visible rows.
const TREE_WINDOW_MIN = 400
let treeRows = [], treeRowKeys = []

function renderTree() {
  if (state.rail !== 'files') return
  paintTreeActs()
  const filter = $('#file-filter').value.toLowerCase()
  const open = activeTab()?.path
  const root = buildTree(treePaths(), treeExtra())
  const isOpen = d => dirIsOpen(d, filter, open)
  const pad = depth => `style="padding-left:${6 + depth * 14}px"`
  const name = n => {
    if (!filter) return esc(n)
    const at = n.toLowerCase().indexOf(filter)
    return at < 0 ? esc(n) : `${esc(n.slice(0, at))}<mark>${esc(n.slice(at, at + filter.length))}</mark>${esc(n.slice(at + filter.length))}`
  }
  const rows = [], keys = []
  const render = (node, depth) => {
    for (const [n, d] of [...node.dirs].sort((a, b) => natural(a[0], b[0]))) {
      const o = isOpen(d)
      keys.push('d:' + d.path)
      rows.push(`<div class="tnode dir${d.ignored ? ' ignored' : ''}" draggable="true" tabindex="-1" data-k="d:${esc(d.path)}" data-dir="${esc(d.path)}" ${pad(depth)} title="${esc(d.path)}"><span class="tw">${o ? '▾' : '▸'}</span><svg class="i ic" viewBox="0 0 16 16"><path d="M2 4.5h4l1.5 1.5H14v6.5H2z"/></svg><span class="nm">${esc(n)}</span>${d.changed ? `<span class="count">${d.changed}</span>` : ''}</div>`)
      if (o) render(d, depth + 1)
    }
    for (const p of [...node.files].sort((a, b) => natural(basename(a), basename(b)))) {
      const c = state.changes.get(p)
      keys.push('f:' + p)
      rows.push(`<div class="tnode ${state.ignoredFiles.has(p) ? 'ignored ' : ''}${state.selected === p || open === p ? 'active' : ''}" draggable="true" tabindex="-1" data-k="f:${esc(p)}" data-path="${esc(p)}" ${pad(depth)} title="${esc(p)}"><span class="tw"></span><svg class="i ic" viewBox="0 0 16 16"><path d="M4 2h5l3 3v9H4z"/><path d="M9 2v3h3"/></svg><span class="nm">${name(basename(p))}</span>${c ? codeTag(c) : ''}</div>`)
    }
  }
  render(root, 0)
  treeRows = rows
  treeRowKeys = keys
  // The keyboard focus row: the remembered one if it still exists, else the open file's,
  // else the first row. paintTreeWindow gives it the tree's one Tab stop.
  if (!keys.includes(state.treeFocusKey)) state.treeFocusKey = (open && keys.includes('f:' + open)) ? 'f:' + open : keys[0] || ''
  const hadFocus = $('#tree').contains(document.activeElement)
  paintTreeWindow(true)
  if (hadFocus) focusTreeKey(state.treeFocusKey)
  syncTreeCollapse(root)
}

// focusTreeRow puts keyboard focus on a row by index, scrolling and repainting the window
// when the row is outside it (large trees render only the rows near the scroll position).
function focusTreeRow(idx) {
  const box = $('#tree')
  if (!treeRowKeys.length) return
  idx = Math.max(0, Math.min(treeRowKeys.length - 1, idx))
  state.treeFocusKey = treeRowKeys[idx]
  const rowH = parseFloat(getComputedStyle(box).getPropertyValue('--tree-row')) || 20
  const top = idx * rowH
  if (top < box.scrollTop || top + rowH > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, top - box.clientHeight / 2)
  paintTreeWindow(true)
  box.querySelector(`.tnode[data-k="${CSS.escape(state.treeFocusKey)}"]`)?.focus({ preventScroll: true })
}

function focusTreeKey(key) {
  const i = treeRowKeys.indexOf(key)
  if (i >= 0) focusTreeRow(i)
}

function paintTreeWindow(force = false) {
  const box = $('#tree'), total = treeRows.length
  if (!total) { box.innerHTML = '<div class="empty">No path matches.</div>'; return }
  // One Tab stop for the whole tree (roving tabindex); the keydown handler below moves it.
  const applyTabStop = () => box.querySelectorAll('.tnode').forEach(el => el.tabIndex = el.dataset.k === state.treeFocusKey ? 0 : -1)
  if (total < TREE_WINDOW_MIN) { if (force) { box.innerHTML = treeRows.join(''); applyTabStop() } return }
  const rowHeight = parseFloat(getComputedStyle(box).getPropertyValue('--tree-row'))
  const maxTop = Math.max(0, total * rowHeight - (box.clientHeight || 600))
  if (box.scrollTop > maxTop) box.scrollTop = maxTop // a shorter list (filter, collapse) must not leave the window past its end
  const first = Math.max(0, Math.floor(box.scrollTop / rowHeight) - 20)
  const last = Math.min(total, Math.ceil((box.scrollTop + (box.clientHeight || 600)) / rowHeight) + 20)
  if (!force && box.dataset.first === String(first) && box.dataset.last === String(last)) return
  box.dataset.first = first; box.dataset.last = last
  box.innerHTML = `<div style="height:${first * rowHeight}px"></div>${treeRows.slice(first, last).join('')}<div style="height:${(total - last) * rowHeight}px"></div>`
  applyTabStop()
}
let treeFrame
$('#tree').addEventListener('scroll', () => { cancelAnimationFrame(treeFrame); treeFrame = requestAnimationFrame(() => paintTreeWindow()) })

const loadingDirs = new Set()
async function toggleDir(path) {
  if ($('#file-filter').value) return // a filter draws every folder open, so a click would only change what shows after it clears
  if (loadingDirs.has(path)) { loadingDirs.delete(path); state.dirOpen.set(path, false); renderTree(); return } // a second click cancels the load
  const row = $(`#tree .tnode.dir[data-dir="${CSS.escape(path)}"]`)
  const open = row?.querySelector('.tw').textContent !== '▾'
  state.dirOpen.set(path, open)
  // An ignored folder is listed only when opened, so a huge node_modules costs nothing until asked for.
  if (open && row.classList.contains('ignored') && !state.ignKids.has(path)) {
    loadingDirs.add(path)
    try { state.ignKids.set(path, await api('/api/tree?dir=' + encodeURIComponent(path))) } catch (e) { state.dirOpen.set(path, false); setStatus(e.message, 'err') }
    if (!loadingDirs.delete(path)) return // cancelled meanwhile: already drawn closed
  }
  renderTree()
}

// One button folds every folder in the tree and unfolds them again. A filter already shows the tree
// flattened, so there is nothing to fold while one is typed and the button steps out of the way.
function syncTreeCollapse(root = buildTree(treePaths(), treeExtra())) {
  if (state.rail !== 'files') return
  const b = $('#tree-collapse')
  b.hidden = !!$('#file-filter').value.trim()
  const open = allDirs(root).some(d => dirIsOpen(d, false, activeTab()?.path))
  b.innerHTML = ICON[open ? 'fold' : 'unfold']
  b.title = open ? 'Collapse all folders' : 'Expand all folders'
}

$('#tree-collapse').onclick = () => {
  const dirs = allDirs(buildTree(treePaths(), treeExtra()))
  const open = !dirs.some(d => dirIsOpen(d, false, activeTab()?.path))
  dirs.forEach(d => state.dirOpen.set(d.path, open))
  renderTree()
}

// Staging shows its result at once: the lists and the commit button move to the new side before Git
// answers, and the real status replaces this guess a moment later (or undoes it if Git refused).
const sumStat = (a, b) => a && b ? { ...a, added: a.added + b.added, deleted: a.deleted + b.deleted } : a || b || null
function guessStaged(paths, to) {
  for (const path of paths) {
    const c = state.changes.get(path)
    if (!c || conflicted(c) || (to === 'work' && c.from)) continue // a staged rename moves as a pair: wait for Git
    if (to === 'staged' && c.work) {
      state.changes.set(path, { ...c, code: (c.code === '??' ? 'A' : c.code[0] !== ' ' ? c.code[0] : c.code[1]) + ' ', index: sumStat(c.index, c.work), work: null, staged: true })
    } else if (to === 'work' && c.index) {
      state.changes.set(path, { ...c, code: c.code[0] === 'A' ? '??' : ' ' + c.code[0], work: sumStat(c.work, c.index), index: null, staged: false })
    }
  }
  renderQueue(); renderGit()
  state.diffFiles.forEach((f, i) => { if (paths.includes(f.path)) rerenderFile(i) })
}
const stage = (paths, button, key) => { if (!paths.length) return; guessStaged(paths, 'staged'); return gitAction({ action: 'add', paths }, button, { key }) }
// Staging a merge file marks it resolved, so files that still hold conflict markers ask first (as the editor's Mark resolved does).
async function stageMerge(paths, button) {
  const left = []
  for (const p of paths) {
    try {
      const tab = state.tabs.find(t => t.path === p)
      const text = tab ? tab.content : (await fetchFile(p)).content || ''
      if (findConflicts(text).length || findIncomplete(text) >= 0) left.push(p)
    } catch { /* unreadable (deleted by one side): nothing to check */ }
  }
  if (left.length) {
    const ok = await ask({ title: 'Stage with markers left', tone: 'warn', ok: 'Stage anyway',
      html: `<p>${left.length === 1 ? `<b>${esc(left[0])}</b> still holds` : `${plural(left.length, 'file')} still hold`} conflict markers. Staging marks ${left.length === 1 ? 'it' : 'them'} resolved, and the markers will be committed as text.</p>` })
    if (!ok) return
  }
  return stage(paths, button, 'stage-all')
}
const stageIn = (sec, paths, button) => sec === 'merge' ? stageMerge(paths, button) : stage(paths, button, 'stage-all')
// A staged rename is one row but two paths; unstaging only the new one would leave the old path's delete staged.
const unstage = paths => { if (!paths.length) return; paths = withRenamed(paths, state.changes); guessStaged(paths, 'work'); return gitAction({ action: 'unstage', paths }) }
// Taking a whole file's side throws away the other side, so it asks first.
// The server snapshots before resolving, and delete conflicts resolve to
// keep (add) or drop (rm) instead of a checkout.
async function resolveWhole(paths, side) {
  if (!paths.length) return
  const ok = await ask({ title: paths.length === 1 ? `Take ${side} for ${basename(paths[0])}` : `Take ${side} for ${plural(paths.length, 'file')}`,
    tone: 'warn', ok: `Take ${side}`,
    html: `<p>The other side of ${paths.length === 1 ? `<b>${esc(paths[0])}</b>` : plural(paths.length, 'file')} is thrown away. A snapshot is kept first, so Restore brings it back.</p>${fileListHTML(paths.map(p => state.changes.get(p)).filter(Boolean), 'work', 6)}` })
  if (ok) gitAction({ action: 'resolve:' + side, paths })
}
// In the review, staging a file is a decision made, so the view moves on to the next file with work left.
function advanceFrom(i) {
  if (scope() !== 'head') return
  const j = state.diffFiles.findIndex((f, k) => k > i && state.changes.get(f.path)?.work)
  if (j >= 0) goFile(j)
}
// From the unstaged list or view only the working tree goes back to the index; elsewhere the file returns to HEAD.
// Nothing brings a discarded change back, so one file asks too, not just "Discard all".
async function discard(paths, worktree) {
  if (!paths.length) return
  // A staged rename is one row; going back to HEAD must restore its old path too, or half the move stays staged.
  if (!worktree) paths = withRenamed(paths, state.changes)
  const rows = paths.map(p => state.changes.get(p)).filter(Boolean)
  const fresh = rows.filter(c => c.code === '??' || !worktree && c.code[0] === 'A').length
  const ok = await ask({
    title: paths.length === 1 ? `Discard changes to ${basename(paths[0])}` : `Discard changes to ${plural(paths.length, 'file')}`,
    tone: 'danger', ok: 'Discard',
    html: `<p class="say">${worktree ? 'Unstaged changes go back to the index.' : 'Staged and unstaged changes go back to HEAD.'}${fresh ? ` ${plural(fresh, 'new file')} will be deleted.` : ''}</p>${fileListHTML(rows, worktree ? 'work' : 'staged', 6, true)}`,
  })
  if (ok) gitAction({ action: 'discard', paths, worktree })
}

// ---------- diff ----------
let diffTimer, diffController
function scheduleDiff() { clearTimeout(diffTimer); diffTimer = setTimeout(loadDiff, 120) }

function loadDiff() {
  clearTimeout(diffTimer)
  diffController?.abort()
  diffController = new AbortController()
  return state.diffReady = fetchDiff(diffController.signal)
}

async function fetchDiff(signal) {
  state.diffStale = false
  state.cleanShown = false
  const seq = ++state.diffSeq // before any early return, so a message also retires an older request still in flight
  const sc = scope()
  const params = new URLSearchParams({ scope: sc, ignoreWhitespace: $('#ignore-ws').checked ? '1' : '0' })
  if (sc === 'range') {
    const from = $('#diff-from').value.trim(), to = $('#diff-to').value.trim()
    if (!from || !to) return diffMessage('Compare two refs', 'Type a “from” and “to” ref — a branch, tag, or commit.')
    params.set('from', from); params.set('to', to); params.set('dots', state.rangeDots === '...' ? '3' : '2')
  }
  if (sc === 'commit') {
    const ref = $('#diff-commit').value.trim()
    if (!ref) return diffMessage('Pick a commit', 'Choose one under History in the Git panel, or type a hash.')
    params.set('ref', ref)
  }
  if (state.status && !state.status.git) return diffMessage('Not a git repository', 'Open files from the sidebar to read or edit them. Run git init in this folder to turn on review, staging and history.')
  if (state.config.renames !== false) params.set('renames', '1')
  state.diffParams = params
  if (!$('#diff .dfile')) $('#diff').innerHTML = skelDiffHTML()
  try {
    const data = await api('/api/diff?' + params, { signal })
    if (seq !== state.diffSeq) return
    const key = params.toString()
    const anchor = key === state.renderedKey && state.mode === 'diff' && !state.fileView ? diffPos() : null
    state.renderedKey = key
    state.diffAll = parseDiff(data.text)
    // A partly staged file is drawn from its staged and its unstaged diffs, so each hunk can be staged or unstaged.
    if (sc === 'head') await R.splitSides(state.diffAll, params, signal)
    if (seq !== state.diffSeq) return
    // Git lists untracked files last; the sidebar runs in path order, so the review does too.
    if (LIVE.includes(sc)) state.diffAll.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    await R.restoreExpansions(state.diffAll) // context pulled in earlier stays while a file's diff is unchanged
    if (seq !== state.diffSeq) return
    state.diffFiles = filterFiles(state.diffAll)
    renderDiff(anchor)
  } catch (e) {
    if (seq === state.diffSeq) diffError('Can’t diff that', e.message)
  }
}

// A clean tree gets a calm centered state with branch context and one clear action.
function cleanHTML() {
  const last = state.hist.commits[0], t = state.status?.tracking
  const tracked = !!(t && t.upstream && !t.gone)
  const line = (k, v) => `<div class="quiet-row"><span>${k}</span><b>${v}</b></div>`
  const act = tracked && t.ahead
    ? `<button class="btn sm quiet-act" data-empty="sync">${t.behind ? 'Pull and push' : `Push ${plural(t.ahead, 'commit')}`}</button>`
    : state.status?.head ? `<button class="btn sm quiet-act" data-empty="log">View commit log</button>` : ''
  return `<div class="quiet-card">`
    + (last ? line('Last commit', `<span class="mono">${esc(last.short)}</span> ${esc(last.subject)} <span class="faint">${ago(last.time)}</span>`) : '')
    + (tracked ? line('Branch', t.ahead || t.behind ? `${t.behind ? `<span class="in">↓${t.behind}</span> ` : ''}${t.ahead ? `<span class="out">↑${t.ahead}</span> ` : ''}vs ${esc(t.upstream)}` : `up to date with ${esc(t.upstream)}`) : '')
    + act + `</div>`
}

function diffError(title, body) {
  state.diffFiles = []
  R.review.sel = null
  state.diffAll = []
  state.current = -1
  state.hunk = -1
  $('#diff-summary').textContent = ''
  renderTrace()
  renderPos()
  $('#diff').innerHTML = `<div class="diff-empty">${errCardHTML(title, body)}</div>`
}

function diffMessage(title, body, extra = '', keepAll = false) {
  state.diffFiles = []
  R.review.sel = null
  if (!keepAll) state.diffAll = []
  state.current = -1
  state.hunk = -1
  $('#diff-summary').textContent = ''
  renderTrace()
  renderPos()
  $('#diff').innerHTML = `<div class="diff-empty"><div class="empty"><b>${esc(title)}</b>${esc(body)}</div>${extra}</div>`
}

function isFolded(f) {
  if (state.folded.has(f.path)) return state.folded.get(f.path)
  return GENERATED.test(f.path) || f.lines > 1500
}

// ---------- drawing huge diffs lazily ----------
const LAZY_LINES = 6000
// Which unrendered bodies are within a screen and a half of the viewport get drawn. Driven by scroll and
// by each render, from measured positions rather than an observer, so it also works in a hidden tab.
function observeLazy() { renderNear() }
function renderNear() {
  if (!state.lazy) return
  const view = $('#diff'), vr = view.getBoundingClientRect(), margin = 1500
  // Measure first, write second: rendering a body between measurements forced a reflow
  // before the next body's rect could be read, one per file while scrolling a lazy diff.
  // Rects are the pass-start ones; the scroll handler re-runs this every frame, so a body
  // this pass's margin decisions missed is picked up on the next one.
  const near = []
  for (const el of view.querySelectorAll('.dbody[data-lazy]')) {
    const r = el.getBoundingClientRect()
    if (r.top > vr.bottom + margin) break
    if (r.bottom >= vr.top - margin) near.push(+el.closest('.dfile').dataset.i)
  }
  for (const i of near) renderBody(i)
}

function renderBody(i) {
  const f = state.diffFiles[i]
  if (!f || f.rendered || isFolded(f)) return false
  const sec = $(`#diff .dfile[data-i="${i}"]`)
  if (!sec) return false
  f.rendered = true
  const body = sec.querySelector('.dbody')
  body.removeAttribute('data-lazy'); body.style.minHeight = ''
  body.innerHTML = R.bodyHTML(f, (h, hi) => hunkHTML(h, hi, f.path, f.hunks.length, f))
  return true
}

// Navigation asks for a file before it looks for its hunks.
const ensureRendered = i => { if (state.lazy) renderBody(i) }

// stepHunk found nothing in what is drawn: draw the next file (or the previous) and look again.
function renderNextLazy(dir) {
  const from = state.current < 0 ? 0 : state.current
  for (let k = from + dir; k >= 0 && k < state.diffFiles.length; k += dir) if (renderBody(k)) return true
  return false
}

// ---------- filtering the review ----------
// Narrows the changed files by name or content and by notes; the full list stays in
// state.diffAll so clearing the filter brings every file back.
function filterFiles(all) {
  const q = ($('#diff-filter')?.value || '').trim().toLowerCase(), st = $('#diff-status')?.value || 'all'
  const ext = q.startsWith('.') && !q.slice(1).includes('.') ? q : ''
  return all.filter(f => {
    if (q && !(ext ? f.path.toLowerCase().endsWith(ext) : f.path.toLowerCase().includes(q) || (q.length > 1 && f.hunks.some(h => h.lines.some(l => l.text.toLowerCase().includes(q)))))) return false
    if (st === 'new') return f.isNew
    if (st === 'deleted') return f.isDeleted
    if (st === 'renamed') return !!f.renamedFrom
    if (st === 'modified') return !f.isNew && !f.isDeleted && !f.renamedFrom
    if (st === 'noted') return R.hasNotes(f)
    return true
  })
}

function refilter() {
  if (!state.diffAll) return
  state.diffFiles = filterFiles(state.diffAll)
  renderDiff()
}

// The button offers whichever move is left: fold everything while any file is open, else unfold.
function syncCollapseLabel() {
  const open = state.diffFiles.some(f => !isFolded(f)), b = $('#diff-collapse')
  b.title = b.ariaLabel = open ? 'Collapse all files' : 'Expand all files'
  b.dataset.open = open ? '1' : ''
}

function renderDiff(anchor = null) {
  const files = state.diffFiles
  const pick = R.review.sel
  if (pick) {
    const file = files.find(f => f.path === pick.path)
    if (state.fileView || pick.key !== state.renderedKey || !file || isFolded(file) || !sameHunk(pick.source, file.hunks[pick.hi])) {
      R.review.sel = null
      setStatus('Line selection cleared because the review changed')
    } else file.rendered = true
  }
  syncCollapseLabel()
  const added = files.reduce((s, f) => s + f.added, 0), deleted = files.reduce((s, f) => s + f.deleted, 0)
  const total = state.diffAll?.length ?? files.length
  const stagedFiles = scope() === 'head' ? files.filter(fullyStaged).length : -1
  $('#diff-summary').innerHTML = files.length ? `${files.length}${total !== files.length ? ` of ${total}` : ''} file${total === 1 ? '' : 's'}  <span class="add">+${added}</span> <span class="del">−${deleted}</span>${stagedFiles >= 0 ? ` <span class="sum-staged" title="Files with nothing left unstaged"><b>${stagedFiles}</b> of ${files.length} staged</span>` : ''}` : ''
  if (!files.length && total) {
    state.cleanShown = false
    return diffMessage('No file matches the filter', 'Clear the filter above to see all changed files again.', emptyAct('clear', 'Clear filter'), true)
  }
  if (!files.length) {
    const sc = scope(), staged = [...state.changes.values()].filter(c => c.index && !conflicted(c)).length, unstaged = [...state.changes.values()].filter(c => c.work && !conflicted(c)).length
    const why = {
      head: state.status && !state.status.head
        ? ['No commits yet', 'Nothing has been written here yet. When an agent adds files, they show up here and your first commit starts the history.']
        : ['Nothing to review', 'The working tree matches HEAD. When an agent writes something, it shows up here.'],
      worktree: staged ? [`All ${plural(staged, 'file')} ${staged === 1 ? 'is' : 'are'} staged`, 'Nothing is left to stage.', emptyAct('commit', 'Commit them')] : ['No unstaged changes', 'Everything is clean.'],
      staged: unstaged ? ['Nothing staged', `${plural(unstaged, 'file')} with changes ${unstaged === 1 ? 'is' : 'are'} not staged yet.`, emptyAct('stage-all', 'Stage all changes')] : ['Nothing staged', 'There are no changes to stage.'],
    }[sc] || ['No differences', 'These refs point at the same content.']
    state.cleanShown = sc === 'head'
    return diffMessage(why[0], why[1], state.cleanShown ? cleanHTML() : why[2] || '')
  }
  if (state.fileView) return renderFileView()
  const view = $('#diff'), top = view.scrollTop
  // A huge diff draws file bodies only as they come near the screen.
  state.lazy = files.reduce((n, f) => n + f.lines, 0) > LAZY_LINES
  files.forEach(f => { if (!state.lazy) f.rendered = true })
  delete view.dataset.path // only the Files view sets it, so its scroll offset is not reused here
  // Drawing the diff again (every status tick) must not drop focus from the hunk it was on.
  const held = document.activeElement?.closest?.('#diff .hunk'), heldAt = held && { path: state.diffFiles[+held.closest('.dfile').dataset.i]?.path, h: held.dataset.h }
  view.innerHTML = files.map(fileHTML).join('')
  if (heldAt) view.querySelector(`.dfile[data-i="${files.findIndex(f => f.path === heldAt.path)}"] .hunk[data-h="${heldAt.h}"]`)?.focus({ preventScroll: true })
  const index = anchor ? files.findIndex(f => f.path === anchor.path) : -1
  const section = index >= 0 && view.querySelector(`.dfile[data-i="${index}"]`)
  if (section && state.lazy) ensureRendered(index)
  view.scrollTop = section ? offsetIn(section, view) + anchor.off : top
  R.refocusEditor()
  fillBinarySizes()
  observeLazy()
  state.current = -1
  renderTrace()
  updateCurrent()
  // After a hunk action the scroll position kept the old place, so the current hunk was the one above
  // the acted hunk. Focus the hunk that took its place (or the next one when it is still listed).
  const fa = state.focusAfter
  state.focusAfter = null
  const t = fa && RD.landing(files, fa, scope(), state.changes)
  if (t) t.hunk >= 0 ? goHunk(t.file, t.hunk, true) : goFile(t.file)
}

// One button for an empty review: the thing its sentence tells you to do.
const emptyAct = (act, label) => `<div class="empty-act"><button class="btn sm" data-empty="${act}">${label}</button></div>`

// ---------- Files view: one changed file at a time, the whole file, no hunk chrome ----------
// The review's other view. It fetches a file with the whole file as context, so there is nothing to
// expand, and CSS hides the hunk headers and their actions; staging stays per file, in its header.
async function wholeFile(i) {
  const f = state.diffFiles[i]
  if (!f || f.ctx === 100000 || f.binary || f.note || !f.hunks.length || !state.diffParams) return
  const p = new URLSearchParams(state.diffParams)
  p.set('path', f.path); p.set('context', '100000')
  if (f.renamedFrom) p.set('oldPath', f.renamedFrom)
  const seq = state.diffSeq
  try {
    const nf = parseDiff((await api('/api/diff?' + p)).text)[0]
    if (!nf || !state.fileView || seq !== state.diffSeq || state.diffFiles[i]?.path !== f.path) return
    nf.ctx = 100000
    nf.compact = f.compact || f
    state.diffFiles[i] = nf
    const j = state.diffAll.findIndex(x => x.path === f.path)
    if (j >= 0) state.diffAll[j] = nf
  } catch (e) { setStatus(e.message, 'err') }
}

async function renderFileView(i) {
  const files = state.diffFiles
  if (i === undefined) i = Math.max(0, files.findIndex(f => f.path === state.filePath))
  const f = files[i]
  if (!f) return
  state.fileIdx = i; state.filePath = f.path
  if (isFolded(f) && !state.folded.has(f.path)) state.folded.set(f.path, false)
  const seq = state.diffSeq
  await wholeFile(i)
  // A newer diff, another file or the other view took over while the file loaded.
  if (!state.fileView || state.fileIdx !== i || seq !== state.diffSeq && state.diffFiles[i]?.path !== f.path) return
  const cur = state.diffFiles[i], view = $('#diff'), same = view.querySelector(`.dfile[data-i="${i}"]`) && view.dataset.path === cur.path, top = view.scrollTop
  state.lazy = false
  cur.rendered = true
  view.dataset.path = cur.path
  view.innerHTML = fileHTML(cur, i)
  view.scrollTop = same ? top : 0
  state.current = -1
  renderTrace()
  updateCurrent()
  $('#file-prev').disabled = i === 0
  $('#file-next').disabled = i >= state.diffFiles.length - 1
}

function setFileView(on) {
  state.fileView = on
  try { localStorage.setItem(storeKey('echo:fileView'), on ? '1' : '') } catch {}
  $('#diff').classList.toggle('fileview', on)
  document.querySelectorAll('#view-seg button').forEach(b => {
    const sel = (b.dataset.view === 'file') === on
    b.classList.toggle('on', sel)
    b.setAttribute('aria-selected', String(sel))
  })
  const at = state.diffFiles[state.current]?.path || state.filePath
  if (on && at) state.filePath = at
  // Files that were fetched whole go back to their normal hunks, or Hunks would show them as one big hunk.
  if (!on) {
    const back = f => f.compact || f
    state.diffFiles = state.diffFiles.map(back)
    if (state.diffAll) state.diffAll = state.diffAll.map(back)
  }
  if (state.diffFiles.length) {
    renderDiff()
    if (!on && at) { const i = state.diffFiles.findIndex(f => f.path === at); if (i >= 0) goFile(i) }
  }
}
document.querySelectorAll('#view-seg button').forEach(b => b.onclick = () => setFileView(b.dataset.view === 'file'))
$('#file-prev').onclick = () => stepFile(-1)
$('#file-next').onclick = () => stepFile(1)
try { if (localStorage.getItem(storeKey('echo:fileView'))) setFileView(true) } catch {}

// ---------- change map ----------
// A 20px strip under the Review toolbar: one segment per file, one tick per hunk. Additions rise above the
// baseline and deletions drop below it. A segment grows with the square root of its changed lines, so one
// huge file cannot squeeze the rest down to nothing. It is one composite widget: a single Tab stop, ←/→ move
// between ticks, Enter jumps to the one in focus.
const tickH = (n, max) => n ? Math.round(2 + max * Math.min(1, Math.sqrt(n / 30))) : 0
// In All changes, a file with nothing left unstaged has been looked at, so it fades.
const fullyStaged = f => { const c = scope() === 'head' && state.changes.get(f.path); return !!(c && c.index && !c.work && !conflicted(c)) }
// Everything staged is the finished state, not a faded one, so the strip only fades while some are left.

function renderTrace() {
  const files = state.diffFiles, box = $('#trace')
  box.hidden = state.config.trace === false || state.mode !== 'diff' || !files.length
  if (box.hidden) { box.innerHTML = ''; return }
  const had = box.contains(document.activeElement) && document.activeElement.dataset
  const done = files.map(fullyStaged), fade = done.some(d => !d)
  box.innerHTML = files.map((f, i) => {
    const n = f.hunks.length, c = scope() === 'head' && state.changes.get(f.path)
    const ticks = n ? f.hunks.map((h, hi) => {
      const label = RD.tickLabel(f, hi, n, h), staged = RD.isStagedHunk(f, h, scope(), c)
      return `<button type="button" role="option" class="ctick${staged ? ' staged' : ''}" tabindex="-1" data-i="${i}" data-h="${hi}" style="left:${((hi + .5) / n * 100).toFixed(2)}%" aria-label="${esc(label)}" title="${esc(`${label}${h.context ? ` · ${hunkLabel(h.context)}` : ''}`)}"><span class="a" style="height:${tickH(h.add, 9)}px"></span><span class="d" style="height:${tickH(h.del, 6)}px"></span></button>`
    }).join('') : `<button type="button" role="option" class="ctick bare" tabindex="-1" data-i="${i}" data-h="-1" style="left:50%" aria-label="${esc(f.path)}" title="${esc(f.path)}"><span class="a" style="height:2px"></span></button>`
    return `<div class="cseg${fade && done[i] ? ' done' : ''}" role="group" aria-label="${esc(`${f.path}${f.binary ? '' : `, ${f.added} added, ${f.deleted} removed`}`)}" style="flex-grow:${Math.sqrt(f.added + f.deleted + 1).toFixed(2)}" title="${esc(f.path)}  +${f.added} −${f.deleted}">${ticks}</div>`
  }).join('')
  markTrace()
  if (had) box.querySelector(`.ctick[data-i="${had.i}"][data-h="${had.h}"]`)?.focus({ preventScroll: true })
}

function markTrace() {
  const box = $('#trace')
  const ticks = [...box.querySelectorAll('.ctick')]
  if (!ticks.length) return
  const cur = ticks.find(t => +t.dataset.i === state.current && +t.dataset.h === state.hunk) || ticks.find(t => +t.dataset.i === state.current) || ticks[0]
  box.querySelectorAll('.cseg').forEach(sg => sg.classList.toggle('cur', +sg.firstElementChild.dataset.i === state.current))
  // One roving Tab stop: the tick of the current hunk.
  for (const t of ticks) { const on = t === cur; t.tabIndex = on ? 0 : -1; t.setAttribute('aria-selected', String(on && +t.dataset.i === state.current)); t.classList.toggle('cur', on && +t.dataset.i === state.current) }
}

// Takes you to a hunk. `focus` puts keyboard focus on it too (after an action, so focus never falls to the page).
async function goHunk(i, hi, focus = false) {
  if (state.mode !== 'diff') await setMode('diff')
  const f = state.diffFiles[i]
  if (!f) return
  ensureRendered(i)
  if (isFolded(f)) { state.folded.set(f.path, false); rerenderFile(i) }
  const view = $('#diff'), el = hi >= 0 && view.querySelector(`.dfile[data-i="${i}"] .hunk[data-h="${hi}"]`)
  if (!el) return goFile(i)
  view.scrollTop = offsetIn(el, view) - 60
  updateCurrent(true)
  if (focus) el.focus({ preventScroll: true })
}

// The status bar's review items, and the polite announcement of a move made with j/k/n/p.
function renderPos(announce = false) {
  const f = state.mode === 'diff' && state.diffFiles[state.current], live = $('#review-live')
  if (!f) { statusbar.clear('review-pos'); statusbar.clear('review-staged'); if (live) live.textContent = ''; return }
  const o = RD.overallHunk(state.diffFiles, state.current, state.hunk)
  statusbar.set('review-pos', { text: `file ${state.current + 1}/${state.diffFiles.length}${o.total ? ` · hunk ${o.at || '–'}/${o.total}` : ''}`, title: 'Current file and hunk. Click to go to a file (⌘K)', onClick: () => openPalette(), side: 'right', order: 10, modes: ['diff'], priority: 1 })
  if (scope() === 'head') {
    const n = state.diffFiles.filter(fullyStaged).length
    statusbar.set('review-staged', { text: `${n} of ${state.diffFiles.length} files staged`, title: 'Files with nothing left unstaged', side: 'right', order: 11, modes: ['diff'] })
  } else statusbar.clear('review-staged')
  if (announce && live) live.textContent = `${f.path}, file ${state.current + 1} of ${state.diffFiles.length}${state.hunk >= 0 ? `, hunk ${state.hunk + 1} of ${f.hunks.length}` : ''}`
}

function rerenderFile(i) {
  const sec = $(`#diff .dfile[data-i="${i}"]`)
  if (!sec) return
  state.diffFiles[i].rendered = true
  sec.outerHTML = fileHTML(state.diffFiles[i], i)
  fillBinarySizes()
  state.current = -1
  updateCurrent()
  // Folding (or expanding) one file shifts every file below it, which can pull a lazily-drawn
  // placeholder into view without a scroll event. Draw what is now visible, or the next file
  // sits blank until the next scroll.
  renderNear()
}

function toggleFold(i) {
  const f = state.diffFiles[i]
  state.folded.set(f.path, !isFolded(f))
  syncCollapseLabel()
  rerenderFile(i)
}

// Five blocks, GitHub-style, showing the add/delete balance of a file.
function blocksHTML(f) {
  const total = f.added + f.deleted
  if (!total) return ''
  const a = Math.round((f.added / total) * 5)
  return `<span class="blocks">${[0, 1, 2, 3, 4].map(k => `<i class="${k < a ? 'a' : 'd'}"></i>`).join('')}</span>`
}

// Images show before and after side by side; the "before" side is wherever the old version lives for
// the view being shown.
const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i
function imageDiffHTML(f) {
  if (!IMAGE.test(f.path)) return ''
  const sc = scope(), url = (rev, p = f.path) => `${withBase('/api/raw')}?path=${encodeURIComponent(p)}${rev ? '&rev=' + encodeURIComponent(rev) : ''}`
  // The refs the loaded diff used, not whatever has since been typed into the inputs.
  const dp = state.diffParams, commit = dp?.get('ref') || '', from = dp?.get('from') || '', to = dp?.get('to') || ''
  const sides = { head: ['head', ''], worktree: ['index', ''], staged: ['head', 'index'], commit: [commit + '^', commit], range: [from, to] }[sc]
  if (!sides) return ''
  const fig = (label, src) => `<figure><figcaption>${label}</figcaption><img src="${esc(src)}" alt="${esc(label)} version of ${esc(f.path)}" loading="lazy"></figure>`
  return `<div class="dimg">${f.isNew ? '' : fig('before', url(sides[0], f.renamedFrom || f.path))}${f.isDeleted ? '' : fig('after', url(sides[1]))}</div>`
}

// The sticky file header: where the file is and what happened to it, how big, how far along staging is, and
// the actions, always on screen. Its path keeps the file name when the room runs out.
const FILE_ICON = {
  discard: '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5 3 6l2.5 2.5"/><path d="M3 6h6.5a3.5 3.5 0 0 1 0 7H7"/></svg>',
  more: '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="12.5" cy="8" r="1"/></svg>',
}
function pathHTML(f) {
  const dir = dirname(f.path), old = f.renamedFrom
  const was = old ? `<span class="dold" title="Renamed from ${esc(old)}">${esc(dirname(old) === dir ? basename(old) : old)}</span><span class="darrow" aria-hidden="true">→</span>` : ''
  return `<span class="dpath" title="${esc(f.path)}">${was}${dir ? `<span class="ddir"><bdi dir="ltr">${esc(dir)}/</bdi></span>` : ''}<b class="dname">${esc(basename(f.path))}</b></span>`
}

// A binary file has no hunks: its size, and a way to open it.
function binaryHTML(f) {
  const c = state.changes.get(f.path)
  const size = f.isDeleted ? 'deleted' : '<span class="bsize" data-bsize="' + esc(f.path) + '">…</span>'
  return imageDiffHTML(f) + `<div class="dnote bin-note"><span>Binary file · ${size}</span>${f.isDeleted ? '' : `<button class="btn sm" data-act="open">Open file</button>`}</div>`
}
// The size comes from the file's own response headers, so a big binary is never read.
function fillBinarySizes() {
  document.querySelectorAll('#diff [data-bsize]').forEach(async el => {
    try {
      const r = await fetch(`${withBase('/api/raw')}?path=${encodeURIComponent(el.dataset.bsize)}`, { method: 'HEAD' })
      const n = Number(r.headers.get('content-length'))
      el.textContent = r.ok && n >= 0 ? RD.formatBytes(n) : 'size unknown'
    } catch { el.textContent = 'size unknown' }
  })
}

function fileHTML(f, i) {
  const sc = scope()
  const c = LIVE.includes(sc) ? state.changes.get(f.path) : null
  const folded = isFolded(f)
  const kind = f.renamedFrom ? 'renamed' : f.isNew ? 'new' : f.isDeleted ? 'deleted' : 'modified'
  const letter = f.renamedFrom ? 'R' : f.isNew ? 'A' : f.isDeleted ? 'D' : 'M'
  const canStage = c && (c.work || conflicted(c)) && sc !== 'staged'
  const canUnstage = c && c.index && !conflicted(c) && sc !== 'worktree'
  const progress = RD.stagedProgress(f, sc, c)
  const acts = [
    R.notable() ? '<button class="btn quiet sm" data-act="note" title="Add a note for the agent on this whole file">Note</button>' : '',
    canUnstage ? '<button class="btn sm" data-act="unstage" title="Unstage every change in this file">Unstage file</button>' : '',
    canStage ? '<button class="btn sm" data-act="stage" title="Stage every change in this file and go to the next one">Stage file</button>' : '',
    c ? `<button class="btn quiet icon xs danger-hover" data-act="discard" aria-label="Discard changes to ${esc(basename(f.path))}" title="Discard changes to this file">${FILE_ICON.discard}</button>` : '',
    `<button class="btn quiet icon xs" data-act="more" aria-haspopup="menu" aria-label="More actions for ${esc(basename(f.path))}" title="Open, history, copy path, more context">${FILE_ICON.more}</button>`,
  ].join('')
  const fnotes = !folded && f.path ? R.fileNotesHTML(f) : ''
  const conflictNote = c && conflicted(c) ? `<div class="dnote cf-note">Conflicted — resolve in the <button class="btn sm quiet" data-act="open">Editor</button> with Accept current / incoming / both, or take a whole side from Changes. Staging marks it resolved.</div>` : ''
  let body = ''
  const lazy = !folded && state.lazy && !f.rendered && f.hunks.length && !f.note && !f.binary
  if (lazy) body = ''
  else if (!folded) {
    if (f.note) body = `<div class="dnote">${esc(f.note)}</div>`
    else if (f.binary) body = binaryHTML(f)
    else if (!f.hunks.length) body = f.renamedFrom && !f.mode ? '' : `<div class="dnote">${f.renamedFrom ? `Renamed from <b>${esc(f.renamedFrom)}</b>${f.mode ? '; ' : '.'}` : ''}${f.mode ? `Mode changed ${esc(f.mode.from)} → ${esc(f.mode.to)}.` : ''}${!f.renamedFrom && !f.mode ? (f.isNew ? 'Empty new file.' : 'Metadata change only.') : ''}</div>`
    else body = R.bodyHTML(f, (h, hi) => hunkHTML(h, hi, f.path, f.hunks.length, f))
  }
  const unsaved = state.tabs.some(t => t.path === f.path && t.content !== t.saved)
  const why = folded && !state.folded.has(f.path) ? (GENERATED.test(f.path) ? 'generated' : f.lines > 1500 ? 'large' : '') : ''
  const mode = f.mode ? `<span class="note" title="${esc(f.mode.from)} → ${esc(f.mode.to)}">mode ${esc((f.mode.from || '').slice(-3))}→${esc((f.mode.to || '').slice(-3))}</span>` : ''
  const counts = f.binary ? '' : `${blocksHTML(f)}${f.added ? `<span class="add">+${f.added}</span>` : ''}${f.deleted ? `<span class="del">−${f.deleted}</span>` : ''}`
  const stat = mode + counts + (why ? `<span class="note">${why} · ${f.lines.toLocaleString()} lines</span>` : '') + (unsaved ? '<span class="note unsaved" title="The diff shows the file on disk; save with ⌘S in the editor">unsaved edits</span>' : '')
  return `<section class="dfile ${folded ? 'folded' : ''}" data-i="${i}">
    <header class="dfile-head"><button class="fold" aria-expanded="${!folded}" aria-label="${folded ? 'Show' : 'Hide'} the diff of ${esc(basename(f.path))}">▶</button>${badge(letter, kind)}${pathHTML(f)}<span class="dstat">${stat}</span>${progress ? `<span class="dprog${progress === 'Staged' ? ' all' : ''}">${progress}</span>` : ''}${why ? '<button class="btn sm" data-act="unfold">Show diff</button>' : ''}<span class="spacer"></span><span class="dacts">${acts}</span></header>
    <div class="dbody"${lazy ? ` data-lazy style="min-height:${f.lines * 20 + f.hunks.length * 44}px"` : ''}>${conflictNote}${fnotes}${body}</div>
  </section>`
}

const rowClass = l => l.t === 'add' ? 'r-add' : l.t === 'del' ? 'r-del' : l.t === 'meta' ? 'r-meta' : ''
// data-n is the line in the new version; double-clicking any line opens the editor there.
// A staged hunk of a partly staged file is numbered against the index, so it cannot jump to a line on disk.
const textCell = (l, cls, jump = true) => `<span class="tx ${cls}"${jump ? ` data-n="${l.n ?? l.at}"` : ''}${R.lineAttr(l)}>${l.html || esc(l.text) || ' '}</span>`

// Each hunk is colored as two streams, old (context + deleted) and new (context + added), so a
// comment or string that opens above a line still colors it. Context rows take the new stream's color.
// Only what the hunk shows is seen: a token opened above the hunk is invisible to it.
function colorHunk(h, path) {
  h.colored = true
  const old = h.lines.filter(l => l.t === 'ctx' || l.t === 'del'), cur = h.lines.filter(l => l.t === 'ctx' || l.t === 'add')
  for (const side of [old, cur]) {
    const rows = highlightLines(side.map(l => l.text).join('\n'), path)
    if (rows) side.forEach((l, i) => { if (side === cur || l.t === 'del') l.html = rows[i] })
  }
  // Inside a changed line, mark the words that differ from the line it replaced.
  if (state.config.wordDiff !== false) {
    for (const [d, a] of pairRuns(h.lines)) {
      const r = wordRanges(d.text, a.text)
      if (!r) continue
      d.html = injectMarks(d.html ?? esc(d.text), r.a, 'wd wd-del')
      a.html = injectMarks(a.html ?? esc(a.text), r.b, 'wd wd-add')
    }
  }
}

// Git's hunk heading is a whole line (the server picks the right one per language); the header wants
// the name in it: a Go func with its receiver, a JS function or arrow, a class, a Markdown or HTML
// heading's text, or anything up to its opening brace (a CSS rule, a C or Java function).
function hunkLabel(line) {
  const s = line.trim()
  let m
  if (!s) return ''
  if ((m = s.match(/^#{1,6}\s+(.*?)\s*#*$/))) return m[1]
  if ((m = s.match(/^<h[1-6][^>]*>(.*?)(?:<\/h[1-6]>|$)/i))) return m[1].replace(/<[^>]*>/g, '').trim()
  if ((m = s.match(/^func\s+(\([^)]*\)\s*)?([\w.]+)/))) return (m[1] || '') + m[2]
  if ((m = s.match(/^type\s+(\w+)/))) return 'type ' + m[1]
  if ((m = s.match(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+([\w$]+)/))) return m[1]
  if ((m = s.match(/^(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=/))) return m[1]
  if ((m = s.match(/^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:pub\s+)?(class|struct|enum|trait|interface|impl)\s+([\w$]+)/))) return `${m[1]} ${m[2]}`
  if ((m = s.match(/^(?:async\s+)?def\s+(\w+)/))) return m[1]
  if ((m = s.match(/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/))) return m[1]
  return s.replace(/\s*\{.*$/, '').replace(/\s*[:(]$/, '') || s
}

// The header reads as a place, not Git's @@ line: which hunk of how many, the enclosing function Git
// found, its size, and the lines it covers in the new version. The raw @@ range stays as the tooltip.
function hunkHTML(h, hi, path, total, f) {
  if (!h.colored) colorHunk(h, path)
  const split = state.config.diffMode === 'split' && !stackedOnly.matches
  const label = hunkLabel(h.context)
  const nums = h.lines.filter(l => l.n != null), olds = h.lines.filter(l => l.o != null)
  const span = (a, b, word) => a === b ? `${word} ${a}` : `${word}s ${a}–${b}`
  const where = nums.length ? span(nums[0].n, nums.at(-1).n, 'line') : olds.length ? span(olds[0].o, olds.at(-1).o, 'old line') : h.range
  return `<div class="hunk${split ? ' split' : ''}${R.hunkClass(f, h)}" data-h="${hi}" tabindex="-1" role="group" aria-label="Hunk ${hi + 1} of ${total}">${R.hunkHeadHTML(f, h, hi, total, where, label)}${split ? splitRows(h, f, hi) : stackedRows(h, f, hi)}</div>`
}

// The speech bubble in a line-number cell: it appears when the pointer is over the number, and stays
// where the line already has a note. Clicking it writes a note; clicking the number selects the line.
const NOTE_ICON = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3.5h10v7H8.5L5.5 13v-2.5H3z"/></svg>'
const noteBubble = (f, l, noted) => f && l && l.t !== 'meta' && R.notable() ? `<i class="cm${noted ? ' on' : ''}" title="${noted ? 'This line has a note. Add another' : 'Add a note for the agent'}">${NOTE_ICON}</i>` : ''

function pickedClass(f, hi, line) {
  const pick = R.review.sel
  return pick && pick.path === f?.path && pick.hi === hi && pick.lines.has(line.i) ? ' lsel' : ''
}

const CBX = '<i class="cbx" aria-hidden="true"></i>'
function stackedRows(h, f, hi) {
  const jump = !(f?.sides && h.side === 'index'), pick = !!f && R.canPick(f, h)
  return h.lines.map(l => {
    const noted = !(f?.sides && h.side === 'index') && R.hasNoteAt(f, l)
    const cls = rowClass(l) + (noted ? ' noted' : '') + pickedClass(f, hi, l)
    const sign = l.t === 'add' ? '+' : l.t === 'del' ? '−' : ''
    const da = R.lineAttr(l)
    const bubbleOld = l.n == null && jump ? noteBubble(f, l, noted) : ''
    const bubbleNew = l.n != null && jump ? noteBubble(f, l, noted) : ''
    const pk = pick && (l.t === 'add' || l.t === 'del')
    return `<span class="no ${cls}"${da}>${bubbleOld}${l.o ?? ''}</span><span class="no ${cls}"${da}>${bubbleNew}${l.n ?? ''}</span><span class="sg ${cls}${pk ? ' pk' : ''}"${da}${pk ? ' title="Pick this line to stage or discard just it"' : ''}><b class="sgn">${sign}</b>${pk ? CBX : ''}</span>${textCell(l, cls, jump)}${f && l.t !== 'meta' && jump ? R.noteRowsHTML(f, hi, l) : ''}`
  }).join('')
}

// Split view: old on the left, new on the right. A run of deletions followed by additions is paired
// row by row; the shorter side is padded with empty cells.
function splitRows(h, f, hi) {
  const jump = !(f?.sides && h.side === 'index')
  const side = (l, isNew) => {
    if (!l) return `<span class="no r-none ${isNew ? 'ns' : ''}"></span><span class="tx r-none"></span>`
    const noted = jump && R.hasNoteAt(f, l)
    const cls = rowClass(l) + (noted ? ' noted' : '') + pickedClass(f, hi, l)
    return `<span class="no ${cls} ${isNew ? 'ns' : ''}"${R.lineAttr(l)}>${jump ? noteBubble(f, l, noted) : ''}${isNew ? l.n : l.o}</span>${textCell(l, cls, jump)}`
  }
  const notes = l => (f && l && jump ? R.noteRowsHTML(f, hi, l) : '')
  let out = '', dels = [], adds = []
  const flush = () => {
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) out += side(dels[k], false) + side(adds[k], true) + notes(dels[k]) + notes(adds[k])
    dels = []; adds = []
  }
  for (const l of h.lines) {
    if (l.t === 'del') { if (adds.length) flush(); dels.push(l) }
    else if (l.t === 'add') adds.push(l)
    else { flush(); out += l.t === 'meta' ? `<span class="meta">${esc(l.text)}</span>` : side(l, false) + side(l, true) + notes(l) }
  }
  flush()
  return out
}

// Two columns do not fit a phone: at that size the diff is always stacked, whatever the saved layout.
const stackedOnly = matchMedia('(max-width: 700px), (pointer: coarse) and (max-width: 900px)')
stackedOnly.addEventListener('change', () => { if (state.diffFiles.length && state.config.diffMode === 'split') renderDiff() })
function syncLayoutSwitch(m) {
  document.querySelectorAll('.layout-switch button').forEach(b => {
    const on = b.dataset.layout === m
    b.classList.toggle('on', on)
    b.setAttribute('aria-selected', String(on))
  })
}
function setDiffMode(m) {
  state.config.diffMode = m
  syncLayoutSwitch(m)
  const cur = state.current
  R.keepDraft()
  if (state.diffFiles.length) { renderDiff(); if (cur >= 0) goFile(cur) }
  post('/api/config', { diffMode: m }).catch(e => setStatus(e.message, 'err'))
}

// ---------- jump between review and editor ----------
// The editor opens on the double-clicked line; line numbers only match the file when the diff's new side is the working tree.
// o in Review: open the file in the editor at the current hunk's first changed line (e expands context instead).
function openCurrentHunk() {
  const f = state.diffFiles[state.current]
  if (!f || f.isDeleted) return
  const sec = $(`#diff .dfile[data-i="${state.current}"]`)
  const h = f.hunks[state.hunk >= 0 ? state.hunk : +(sec?.querySelector('.hunk.current') || sec?.querySelector('.hunk'))?.dataset.h]
  const first = h?.lines.find(l => l.t === 'add' || l.t === 'del')
  if (first) openAtLine(f.path, first.n ?? first.at)
  else openFile(f.path, { fromReview: true })
}

function openAtLine(path, line) {
  openFile(path, { line: EDITABLE.includes(scope()) ? line : 0, fromReview: true })
}

// Esc in the editor returns to the diff line nearest the caret.
async function backToReview() {
  const ed = $('#editor'), path = state.returnTo
  const line = ed.value.slice(0, ed.selectionStart).split('\n').length
  state.returnTo = ''
  ed.blur()
  setStatus(path)
  await setMode('diff')
  const i = state.diffFiles.findIndex(f => f.path === path)
  if (i < 0) return
  if (isFolded(state.diffFiles[i])) { state.folded.set(path, false); rerenderFile(i) }
  const view = $('#diff')
  const cells = [...view.querySelectorAll(`.dfile[data-i="${i}"] .tx[data-n]`)]
  if (!cells.length) return goFile(i)
  const best = cells.reduce((a, c) => Math.abs(c.dataset.n - line) < Math.abs(a.dataset.n - line) ? c : a)
  view.scrollTop = offsetIn(best, view) - view.clientHeight / 3
  updateCurrent()
}

// Position of an element inside the diff scroller, independent of offsetParent quirks.
const offsetIn = (el, view) => el.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop

function updateCurrent(announce = false) {
  const view = $('#diff')
  const secs = view.querySelectorAll('.dfile')
  let cur = secs.length ? +secs[0].dataset.i : -1
  secs.forEach(s => { if (offsetIn(s, view) - view.scrollTop <= 40) cur = +s.dataset.i })
  // A short last hunk can never scroll up to the top, so once the view bottoms out the last one counts.
  const atEnd = view.scrollTop > 0 && view.scrollTop + view.clientHeight >= view.scrollHeight - 2
  if (atEnd && secs.length) cur = +secs[secs.length - 1].dataset.i
  // The current hunk is the last one in the current file whose header has reached the top, which is
  // also where j and k leave it.
  const hunks = cur >= 0 ? [...(view.querySelector(`.dfile[data-i="${cur}"]`)?.querySelectorAll('.hunk') || [])] : []
  let hunk = -1
  for (const h of hunks) { if (!atEnd && hunk >= 0 && offsetIn(h, view) > view.scrollTop + 61) break; hunk = +h.dataset.h }
  if (cur === state.current && hunk === state.hunk) return
  if (cur !== state.current) { secs.forEach(s => s.classList.toggle('current', +s.dataset.i === cur)); state.current = cur; markQueueCurrent() }
  state.hunk = hunk
  view.querySelector('.hunk.current')?.classList.remove('current')
  hunks.find(h => +h.dataset.h === hunk)?.classList.add('current')
  markTrace()
  $('#file-prev').disabled = cur <= 0
  $('#file-next').disabled = cur >= state.diffFiles.length - 1
  renderPos(announce)
}

// In the Unstaged or Staged view only the row of the matching group is current; All changes marks both.
function markQueueCurrent() {
  const cur = currentPath(), sc = scope()
  document.querySelectorAll('.qrow').forEach(r => {
    const on = r.dataset.path === cur && (sc === 'head' || secScope(r.dataset.sec) === sc)
    r.classList.toggle('current', on)
    on ? r.setAttribute('aria-current', 'true') : r.removeAttribute('aria-current')
  })
}

function currentPath() {
  if (state.mode === 'diff') return state.diffFiles[state.current]?.path
  return activeTab()?.path
}

function goFile(i) {
  if (state.fileView) return void (i === state.fileIdx && $(`#diff .dfile[data-i="${i}"]`) ? ($('#diff').scrollTop = 0) : renderFileView(i))
  ensureRendered(i)
  const view = $('#diff')
  const sec = view.querySelector(`.dfile[data-i="${i}"]`)
  if (!sec) return
  view.scrollTop = offsetIn(sec, view) - 14
  updateCurrent(true)
}

function stepFile(dir) {
  if (state.mode !== 'diff' || !state.diffFiles.length) return
  goFile(Math.max(0, Math.min(state.diffFiles.length - 1, state.current + dir)))
}

function stepHunk(dir) {
  const view = $('#diff')
  const hunks = [...view.querySelectorAll('.dfile:not(.folded) .hunk')]
  if (!hunks.length) return
  const pos = view.scrollTop + 60
  const tops = hunks.map(h => offsetIn(h, view))
  let idx = dir > 0 ? tops.findIndex(t => t > pos + 1) : tops.findLastIndex(t => t < pos - 1)
  if (idx < 0) { if (state.lazy && renderNextLazy(dir)) return stepHunk(dir); return }
  view.scrollTop = tops[idx] - 60
  updateCurrent(true)
}

async function goTo(path, sec = '') {
  revealCanvas()
  await setMode('diff')
  // In a one-sided view, a row from the other group flips the view to that group's side.
  if (sec && (scope() === 'worktree' || scope() === 'staged') && scope() !== secScope(sec)) {
    $('#diff-scope').value = secScope(sec)
    syncScopeInputs()
    await loadDiff()
  }
  function locate() {
    const target = reviewTarget(path, state.diffFiles, state.diffAll)
    if (!target.hidden) return target.index
    clearDiffFilter()
    setStatus('Review filters cleared to reveal ' + path)
    return state.diffFiles.findIndex(f => f.path === path)
  }
  let i = locate()
  if (i < 0 && state.changes.has(path) && scope() !== 'head') {
    $('#diff-scope').value = 'head'
    syncScopeInputs()
    await loadDiff()
    i = locate()
  }
  if (i < 0 && sec) return setStatus('No visible diff for ' + path)
  if (i < 0) return openFile(path)
  if (isFolded(state.diffFiles[i])) { state.folded.set(path, false); rerenderFile(i) }
  goFile(i)
}

// Review always compares with HEAD: All, Unstaged or Staged. A commit or a range of refs is only ever
// reached from the Log or History, and shows as a chip that takes you back.
// The scoped-review chip names exactly what is being shown: the commit (short
// hash and subject) or the range ("main…feature/checkout").
function scopeChipLabel() {
  const sc = scope()
  if (sc === 'commit') {
    const hash = state.commit || ''
    const found = [...state.hist.commits, ...state.log.commits].find(c => c.hash === hash)
    const subj = found?.subject || state.details.get(hash)?.subject || ''
    return `Commit ${hash.slice(0, 7) || $('#diff-commit').value || ''}${subj ? ' · ' + subj : ''}`.trim()
  }
  if (sc === 'range') {
    const from = $('#diff-from').value.trim(), to = $('#diff-to').value.trim()
    return from && to ? `${from}…${to}` : 'Comparing'
  }
  return ''
}

// One way out of a scoped review: × and Esc both go back to where the scoped
// diff was opened from — the Log when it came from there, else the working tree.
function exitScoped() {
  if (state.fromLog) { setMode('log'); return }
  state.fromLog = false
  setScope('head')
}

function syncScopeInputs() {
  const sc = scope(), live = ['head', 'worktree', 'staged'].includes(sc)
  document.querySelectorAll('#scope-seg button').forEach(b => b.classList.toggle('on', b.dataset.scope === sc))
  $('#scope-seg').hidden = !live
  $('#scope-chip').hidden = live
  $('#scope-chip-text').textContent = scopeChipLabel()
  $('#scope-chip').title = sc === 'range' ? `${$('#diff-from').value.trim()}${state.rangeDots === '...' ? '...' : '..'}${$('#diff-to').value.trim()}` : scopeChipLabel()
  const back = state.fromLog ? 'Back to the log (Esc)' : 'Back to working-tree changes (Esc)'
  $('#scope-chip-x').title = back
  $('#scope-chip-x').setAttribute('aria-label', back)
  $('#range-inputs').hidden = sc !== 'range'
  $('#diff-commit').hidden = true
  if (scope() !== 'commit') state.commit = ''
  renderHistoryCurrent()
  // The clean-tree screen quotes the last commit, which may arrive after the diff.
  if (state.cleanShown && !state.diffFiles.length) renderDiff()
}

// ---------- files and tabs ----------
async function fetchFile(path) {
  return api(`/api/file?path=${encodeURIComponent(path)}`)
}

// The textarea turns CRLF into LF, so tabs hold LF text and remember the file's line ending for saving.
// A file that mixes endings is saved with LF.
function fromDisk(data) {
  const crlf = data.content.includes('\r\n') && !/(^|[^\r])\n/.test(data.content)
  const content = data.content.replace(/\r\n/g, '\n')
  return { content, saved: content, eol: crlf ? '\r\n' : '\n', hash: data.hash, binary: data.binary, tooLarge: !!data.tooLarge, size: data.size || 0, conflict: '' }
}

async function openFile(path, { line = 0, fromReview = false, find: hit = null } = {}) {
  let i = state.tabs.findIndex(t => t.path === path)
  if (i < 0) {
    try {
      const seen = state.changes.get(path)?.hash ?? null // before the await: a refresh landing mid-fetch must not hide a newer disk version
      const data = await fetchFile(path)
      state.tabs.push({ path, ...fromDisk(data), seen, preview: isMarkdown(path) })
      i = state.tabs.length - 1
    } catch (e) { return setStatus(e.message, 'err') }
  }
  if (line) state.tabs[i].preview = false
  state.active = i
  state.selected = path
  state.recent = [path, ...state.recent.filter(p => p !== path)].slice(0, 30)
  try { localStorage.setItem(storeKey('echo:recent'), JSON.stringify(state.recent)) } catch {}
  state.returnTo = fromReview ? path : ''
  revealCanvas()
  setMode('file')
  renderTabs()
  renderTree()
  if (line && !activeTab().binary) placeCaret(line)
  if (hit) showFind(hit.q, hit, false)
  else if (find.open) paintFind()
  if (fromReview) setStatus(`${path} — Esc returns to review`) // otherwise the tab and the status bar items already say which file
}

function placeCaret(line) {
  const ed = $('#editor'), text = ed.value
  let at = 0
  for (let k = 1; k < line; k++) {
    const nl = text.indexOf('\n', at)
    if (nl < 0) break
    at = nl + 1
  }
  ed.focus({ preventScroll: true })
  ed.setSelectionRange(at, at)
  ed.scrollTop = Math.max(0, lineTopAt(activeTab(), line - 1) - ed.clientHeight / 3)
  ed.scrollLeft = 0
  paintGutter()
}

async function closeTab(i, force = false) {
  const t = state.tabs[i]
  if (t.content !== t.saved && !force) {
    const ok = await ask({ title: 'Close without saving', tone: 'danger', ok: 'Discard edits', html: `<p><b>${esc(t.path)}</b> has changes that were never saved.</p>` })
    if (!ok || state.tabs[i] !== t) return
  }
  // The caret and scroll of the tab on screen live in the textarea until it is switched away from.
  if (t === shownTab) { const ed = $('#editor'); t.caret = ed.selectionStart; t.scroll = ed.scrollTop }
  state.closed.unshift({ path: t.path, caret: t.caret || 0, scroll: t.scroll || 0 })
  state.closed.length = Math.min(state.closed.length, 20)
  state.tabs.splice(i, 1)
  if (state.active >= state.tabs.length || state.active > i) state.active--
  if (state.active < 0 && state.tabs.length) state.active = 0
  renderTabs(); renderEditor()
}

async function reopenClosedTab() {
  const c = state.closed.shift()
  if (!c) return setStatus('No closed tab to reopen')
  await openFile(c.path)
  const t = activeTab()
  if (t && t.path === c.path) {
    t.caret = c.caret; t.scroll = c.scroll
    // openFile already put the tab on screen; forget that so renderEditor applies the saved position.
    if (shownTab === t) shownTab = null
    renderEditor()
  }
}

function renderTabs() {
  const el = $('#tabs'), hadFocus = el.contains(document.activeElement)
  const labels = EC.tabLabels(state.tabs.map(t => t.path))
  const on = state.mode === 'file' ? state.active : -1
  el.innerHTML = state.tabs.map((t, i) => {
    const dirty = t.content !== t.saved, l = labels[i], cur = i === on
    return `<div class="tab${cur ? ' active' : ''}${dirty ? ' dirty' : ''}" role="tab" id="tab-${i}" aria-selected="${cur}" tabindex="${i === (on < 0 ? 0 : on) ? 0 : -1}" data-i="${i}" draggable="true" title="${esc(t.path)}" aria-label="${esc(l.name)}${l.dir ? ' in ' + esc(l.dir) : ''}${dirty ? ', unsaved changes' : ''}"><span class="tab-name">${esc(l.name)}</span>${l.dir ? `<span class="tab-dir">${esc(l.dir)}</span>` : ''}<button class="x" data-close="${i}" tabindex="${cur ? 0 : -1}" title="Close" aria-label="Close ${esc(l.name)}"><span aria-hidden="true">×</span></button></div>`
  }).join('')
  if (hadFocus) el.querySelector('.tab[tabindex="0"]')?.focus({ preventScroll: true })
  el.querySelector('.tab.active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
}

function activateTab(i) {
  if (i < 0 || i >= state.tabs.length) return
  state.active = i; state.selected = state.tabs[i].path; state.returnTo = ''
  setMode('file'); renderTabs(); renderTree()
}

// With no file open the editor offers the files you had open last as one-click starts.
function emptyEditorHTML() {
  const recent = state.recent.filter(p => !state.tabs.some(t => t.path === p)).concat(state.recent.filter(p => state.tabs.some(t => t.path === p))).slice(0, 5)
  const list = recent.length ? `<div class="empty-actions" role="group" aria-label="Recent files">${recent.map(p => `<button class="btn sm" data-recent="${esc(p)}" title="${esc(p)}">${esc(basename(p))}</button>`).join('')}</div>` : ''
  return `<div class="empty"><b>No file open</b>Press <kbd>⌘K</kbd> to find one, or pick a file in the sidebar.${list}</div>`
}

let shownTab = null
function renderEditor() {
  const file = state.mode === 'file'
  const tab = activeTab()
  const text = file && !!tab && !tab.binary && !tab.tooLarge
  const preview = text && isMarkdown(tab.path) && tab.preview
  const editing = text && !preview
  $('#save').hidden = !text
  $('#md-switch').hidden = !text || !isMarkdown(tab.path)
  document.querySelectorAll('#md-switch button').forEach(b => {
    const on = (b.dataset.md === 'preview') === !!preview
    b.classList.toggle('on', on)
    b.setAttribute('aria-selected', String(on))
  })
  // Save keeps its slot (disabled until there is something to save) so the bar never shifts when a file turns dirty.
  $('#blame-toggle').hidden = !editing || !state.status?.git
  $('#file-more').hidden = !file || !tab
  $('#blame-toggle').classList.toggle('on', state.blameGutter)
  $('#blame-toggle').setAttribute('aria-pressed', String(!!state.blameGutter))
  $('.stage').classList.toggle('blame-on', editing && state.blameGutter)
  if (editing) ensureBlame(tab)
  $('#blame-ghost').hidden = true // painted again below, once the textarea holds this tab
  $('#file-path').innerHTML = tab ? `${dirname(tab.path) ? `<i>${esc(dirname(tab.path))}/</i>` : ''}<b>${esc(basename(tab.path))}</b>` : ''
  $('#file-crumb').hidden = !file || !tab
  $('#stage-count').textContent = text ? `${lineCount(tab)} lines${tab.content !== tab.saved ? ' · unsaved' : ''}` : ''
  $('#highlight').classList.toggle('active', file && !text)
  $('#md').classList.toggle('active', !!preview)
  if (preview) renderPreview(tab)
  $('#editor').classList.toggle('active', editing)
  $('#gutter').classList.toggle('active', editing)
  $('#save').disabled = !tab || tab.content === tab.saved
  if (editing && shownTab !== tab) {
    // The textarea is shared by every tab: keep where the outgoing one was, and put the incoming one back.
    const ed = $('#editor')
    if (shownTab) Object.assign(shownTab, { caret: ed.selectionStart, scroll: ed.scrollTop })
    shownTab = tab
    MC.clear() // extra carets are offsets into the outgoing file
    if (ed.value !== tab.content) ed.value = tab.content
    const at = Math.min(tab.caret || 0, ed.value.length)
    ed.setSelectionRange(at, at)
    ed.scrollTop = tab.scroll || 0
  } else if (editing && $('#editor').value !== tab.content) $('#editor').value = tab.content
  paintBlameGhost()
  if (file && !text) {
    $('#highlight').innerHTML = !tab
      ? emptyEditorHTML()
      : Pv.IMAGE.test(tab.path) ? Pv.imageViewHTML(tab)
      : tab.tooLarge ? `<div class="empty"><b>File too large to edit</b>${(tab.size / 1048576).toFixed(1)} MB. <button class="btn sm" data-open-ext>Open in default app</button></div>`
      : `<div class="empty"><b>Binary file</b>Not shown. <button class="btn sm" data-open-ext>Open in default app</button></div>`
  }
  renderBanner()
  Ops.renderConflictBar()
  refreshGutter()
  paintSyntax()
  if (editing) Lsp.refresh()
  paintFind()
  Ed.onRender()
  FO.paintSide()
}

// ---------- syntax highlighting ----------
// highlight.js colors the whole buffer; the textarea's text turns transparent and a layer behind it
// draws the visible rows. An unknown language or a huge file stays plain text.
// ponytail: re-tokenizes the buffer on each change (linear, capped at 200 KB); chunk it if it ever lags.
function paintSyntax() {
  const layer = $('#syntax'), ed = $('#editor'), tab = activeTab()
  const editing = state.mode === 'file' && ed.classList.contains('active') && !!tab
  if (editing && tab.hl?.text !== tab.content) tab.hl = { text: tab.content, rows: highlightLines(tab.content, tab.path) }
  const rows = editing && tab.hl.rows
  ed.classList.toggle('hl', !!rows)
  layer.classList.toggle('active', !!rows)
  if (!rows) { layer.innerHTML = ''; Ed.paintExtras(); return }
  const [first, last] = visibleRange(tab)
  let h = ''
  for (let i = first; i < last; i++) h += `<div class="sl" style="top:${lineTop(i) - ed.scrollTop}px">${Ed.decorateRow(Lsp.decorate(tab, i, rows[i] ?? ''))}</div>`
  layer.innerHTML = `<div style="transform:translateX(${-ed.scrollLeft}px)">${h}</div>`
  Ed.paintExtras()
}

// ---------- markdown preview ----------
// Files that open rendered: Markdown, and CSV or TSV as a table.
const isMarkdown = p => /\.(md|markdown|mdown|mkd|csv|tsv)$/i.test(p)

// resolvePath joins a link in a document to a repository path; "/x" is the repository root, as on GitHub.
function resolvePath(from, link) {
  const parts = link.startsWith('/') ? [] : dirname(from).split('/').filter(Boolean)
  for (const seg of link.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') { if (!parts.length) return null; parts.pop() } else parts.push(seg)
  }
  return parts.join('/')
}

// mdURL keeps web and in-page links, points repository images at /api/raw, and drops other schemes.
function mdURL(tab) {
  return (v, kind) => {
    v = v.trim()
    if (v.startsWith('#')) return kind === 'link' ? v : null
    if (/^https?:/i.test(v) || (kind === 'link' && /^mailto:/i.test(v))) return v
    if (/^[a-z][\w+.-]*:|^\/\//i.test(v)) return null
    if (kind === 'link') return v
    let rel
    try { rel = resolvePath(tab.path, decodeURIComponent(v.split(/[?#]/)[0])) } catch { return null }
    return rel ? `${withBase('/api/raw')}?path=${encodeURIComponent(rel)}` : null
  }
}

function renderPreview(tab) {
  const view = $('#md')
  if (view.shownTab === tab && view.shownText === tab.content) return
  const same = view.shownTab === tab
  if (view.shownTab && !same) view.shownTab.mdScroll = view.scrollTop
  let doc
  if (Pv.isTable(tab.path)) doc = Pv.csvDoc(tab)
  else {
    doc = document.createElement('article')
    doc.className = 'md-doc'
    // A bug in the renderer must not take the editor down with it: say so in the preview and go on.
    try { doc.append(...sanitize(renderMarkdown(tab.content), mdURL(tab)).childNodes) } catch (e) {
      doc.innerHTML = `<p class="faint">The preview could not be drawn (${esc(e.message)}). Switch to Edit to see the text.</p>`
    }
  }
  view.replaceChildren(doc)
  if (!Pv.isTable(tab.path)) { try { paintPreview(doc) } catch {} }
  if (!same) view.scrollTop = tab.mdScroll || 0
  view.shownTab = tab
  view.shownText = tab.content
  initPreviewNotes(view.firstElementChild)
}

// ---------- notes in the Markdown preview ----------
// Each block the renderer draws knows the source lines it came from (data-src="a-b"). Pointing at a
// block shows a speech bubble in the margin that writes a note on those lines; a block that has a
// note is tinted and keeps a bubble for each, which edits it. The notes are the same ones the editor
// and the diff show, because they point at the same lines of the file.
let mdResizeObs = null
function initPreviewNotes(doc) {
  if (!doc || !doc.classList.contains('md-doc')) return
  doc.insertAdjacentHTML('beforeend', `<div class="md-marks"><div class="md-ns"></div><button class="md-add" type="button" hidden title="Add a note for the agent on this part" aria-label="Add a note for the agent on this part">${NOTE_ICON}</button></div>`)
  // One observer for the session, moved to the newest preview: an observer per render leaked
  // one (and its detached document) on every Markdown preview.
  mdResizeObs ??= new ResizeObserver(paintPreviewNotes)
  mdResizeObs.disconnect()
  mdResizeObs.observe(doc)
  paintPreviewNotes()
}

function previewBlocks(doc) {
  return [...doc.querySelectorAll('[data-src]')].map(el => ({ el, r: el.getBoundingClientRect(), range: el.dataset.src.split('-').map(Number) }))
}

function paintPreviewNotes() {
  const view = $('#md'), tab = view.shownTab, doc = view.querySelector('.md-doc')
  const ns = doc?.querySelector(':scope > .md-marks > .md-ns')
  if (!ns || !tab || !view.classList.contains('active')) return
  const base = doc.getBoundingClientRect().top
  let h = ''
  for (const { el, r, range: [a, b] } of previewBlocks(doc)) {
    const notes = R.notesIn(tab.path, a, b)
    el.classList.toggle('md-noted', notes.length > 0)
    if (notes.length) h += `<button class="md-nm" type="button" data-nid="${esc(notes[0].id)}" style="top:${r.top - base + 2}px" title="${notes.length > 1 ? `${notes.length} notes for the agent are here. Click to edit the first` : 'A note for the agent is here. Click to edit'}" aria-label="Edit the note for the agent">${NOTE_ICON}</button>`
  }
  ns.innerHTML = h
}

let mdHover = null, mdHoverRaf = 0, mdHoverEv = null
$('#md').addEventListener('mousemove', e => {
  mdHoverEv = e
  if (mdHoverRaf) return
  // At most one scan per frame: previewBlocks measures every block, which a raw mousemove
  // stream would otherwise redo for every pixel of pointer travel.
  mdHoverRaf = requestAnimationFrame(() => {
    mdHoverRaf = 0
    const e = mdHoverEv
    if (!e) return // the pointer left before this frame ran (mouseleave clears the event)
    const view = $('#md'), tab = view.shownTab, doc = view.querySelector('.md-doc'), add = doc?.querySelector('.md-add')
    if (!add || !tab) return
    // The block under the pointer: the smallest one whose rows contain it (a list item, not its list).
    let best = null
    for (const b of previewBlocks(doc)) if (e.clientY >= b.r.top && e.clientY < b.r.bottom && (!best || b.r.height < best.r.height)) best = b
    // A block that has a note shows that note's bubble in the same place instead.
    if (!best || R.notesIn(tab.path, best.range[0], best.range[1]).length) { add.hidden = true; mdHover = null; return }
    mdHover = best.range
    add.style.top = best.r.top - doc.getBoundingClientRect().top + 2 + 'px'
    add.hidden = false
  })
})
$('#md').addEventListener('mouseleave', () => { mdHoverEv = null; const add = $('#md .md-add'); if (add) add.hidden = true })
$('#md').addEventListener('click', e => {
  const tab = $('#md').shownTab
  if (!tab) return
  const nm = e.target.closest('.md-nm')
  if (nm) return R.openNoteById(nm.dataset.nid)
  if (e.target.closest('.md-add') && mdHover) R.noteOnLines(tab.path, mdHover[0], mdHover[1], tab.content)
})

// A fenced block names its language on the <code>, so the preview can color it the way the
// editor would, and a mermaid fence can become a diagram. This runs after sanitize(), which has
// already vetted the document, so what it adds is echo's own markup and never the document's.
const LANG = 'md-lang-'

function paintPreview(doc) {
  const blocks = [...doc.querySelectorAll('pre > code')].map(code => [code, langOf(code)])
  for (const [code, lang] of blocks) {
    if (!lang || lang === 'mermaid') continue
    const html = highlight(code.textContent, lang)
    if (html != null) code.innerHTML = html
  }
  // The previous document's diagrams are gone with the previous document.
  diagrams.clear()
  for (const [code, lang] of blocks) if (lang === 'mermaid') drawDiagram(code)
}

const langOf = code => [...code.classList].find(c => c.startsWith(LANG))?.slice(LANG.length).toLowerCase()

// ---------- diagrams ----------
// A ```mermaid fence renders as a diagram. mermaid's own build travels in the binary as a zip
// (vendor/mermaid.zip, served from memory) and is imported the first time a document has one, so
// a repository without diagrams never pays for it. A fence mermaid cannot parse keeps its source.
const MERMAID = '/vendor/mermaid/mermaid.esm.min.mjs'
const diagrams = new Map()
let mermaidLib = 0, diagramSeq = 0

function mermaid() {
  mermaidLib ||= import(MERMAID).then(m => m.default)
  return mermaidLib
}

// mermaidColors reads echo's theme tokens, so a diagram sits in the theme instead of on top of it.
function mermaidColors() {
  const s = getComputedStyle(document.documentElement)
  const v = n => s.getPropertyValue(n).trim()
  return {
    background: v('--sunk'), primaryColor: v('--surface-2'), primaryTextColor: v('--fg'),
    primaryBorderColor: v('--line-2'), secondaryColor: v('--surface'), tertiaryColor: v('--surface'),
    lineColor: v('--muted'), textColor: v('--fg'), mainBkg: v('--surface-2'), nodeBorder: v('--line-2'),
    clusterBkg: v('--surface'), clusterBorder: v('--line'), edgeLabelBackground: v('--sunk'),
    labelBoxBkgColor: v('--surface-2'), labelBoxBorderColor: v('--line-2'), labelTextColor: v('--fg'),
    actorBkg: v('--surface-2'), actorBorder: v('--line-2'), actorTextColor: v('--fg'),
    actorLineColor: v('--muted'), signalColor: v('--muted'), signalTextColor: v('--fg'),
    loopTextColor: v('--fg'), activationBkgColor: v('--surface-2'), activationBorderColor: v('--line-2'),
    noteBkgColor: v('--surface-2'), noteTextColor: v('--fg'), noteBorderColor: v('--line'),
    sectionBkgColor: v('--surface-2'), altSectionBkgColor: v('--surface'), gridColor: v('--line'),
    todayLineColor: v('--accent'), taskBkgColor: v('--surface-2'), taskBorderColor: v('--line-2'),
    pie1: v('--accent'), pie2: v('--info'), pie3: v('--add'), pie4: v('--warn'), pie5: v('--del'),
  }
}

async function mermaidReady() {
  const api = await mermaid()
  api.initialize({
    startOnLoad: false, securityLevel: 'strict', theme: 'base', themeVariables: mermaidColors(),
    fontFamily: getComputedStyle(document.body).fontFamily, fontSize: '14px',
  })
  return api
}

async function drawDiagram(code) {
  const src = code.textContent
  const pre = code.parentElement
  pre.classList.add('md-drawing')
  const box = document.createElement('div')
  box.className = 'md-diagram'
  const id = 'md-diagram-' + ++diagramSeq
  try {
    await paintDiagram(box, src, id)
    if (pre.dataset.src) box.dataset.src = pre.dataset.src // keeps the note bubble and tint
    diagrams.set(box, src)
    pre.replaceWith(box)
  } catch {
    pre.classList.remove('md-drawing')
    document.getElementById('d' + id)?.remove()
  }
}

// paintDiagram is the one place a diagram box is filled, so a redraw cannot leave out the button.
async function paintDiagram(box, src, id) {
  box.innerHTML = await renderDiagram(src, id)
  sizeDiagram(box.querySelector(':scope > svg'), false)
  if (!box.querySelector('.md-expand')) box.append(expandButton(box))
}

// mermaid hands back an svg of width="100%" capped at the size it was drawn, which stretches a
// narrow diagram to the column and makes labels blurry on a wide screen. The viewBox says how wide
// it really is: full size is that width and no more, and Fit fills the window instead.
function sizeDiagram(svg, fit) {
  const w = svg?.viewBox.baseVal.width
  if (!w) return
  svg.style.width = fit ? '100%' : `${w}px`
  svg.style.maxWidth = fit ? 'none' : '100%'
}

// renderDiagram draws a source and returns the svg; strict mode is what keeps a label in the
// diagram from becoming markup, since mermaid sanitizes what it draws the way the page
// sanitizes a document.
async function renderDiagram(src, id) {
  return (await (await mermaidReady()).render(id, src)).svg
}

function expandButton(box) {
  const b = document.createElement('button')
  b.className = 'btn quiet icon xs md-expand'
  b.title = 'Expand the diagram (Esc closes it)'
  b.setAttribute('aria-label', 'Expand the diagram')
  b.innerHTML = '<svg class="i" viewBox="0 0 16 16"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>'
  b.onclick = () => openDiagram(box)
  return b
}

// ---------- the expanded diagram ----------
// Expanding moves the drawn svg into a card over the page rather than drawing it a second time:
// one copy means one set of ids and no flicker. Closing puts it back.
const expanded = { box: null, svg: null, src: '', focus: null }

function openDiagram(box) {
  const svg = box.querySelector(':scope > svg')
  if (!svg) return
  expanded.box = box
  expanded.svg = svg
  expanded.src = diagrams.get(box) || ''
  // Focus goes back to this diagram's own button, whatever the click did to the focus.
  expanded.focus = box.querySelector('.md-expand')
  $('#diagram-body').replaceChildren(svg)
  // Esc, the backdrop and × close it through the layer; closing tears the diagram back down.
  diagramLayer = O.openLayer($('#diagram'), { opener: expanded.focus, focus: () => $('#diagram-size'), onClose: teardownDiagram })
  // Expanded means readable: the diagram opens at the size it was drawn, and the button shrinks it.
  setDiagramFit(false)
}

let diagramLayer = null
function teardownDiagram() {
  $('#diagram-body').replaceChildren()
  if (expanded.box?.isConnected) { sizeDiagram(expanded.svg, false); expanded.box.append(expanded.svg) }
  expanded.box = expanded.svg = null
  expanded.focus = null
  diagramLayer = null
}
function closeDiagram() { O.closeLayer(diagramLayer) }

function setDiagramFit(fit) {
  $('#diagram-body').classList.toggle('actual', !fit)
  const svg = $('#diagram-body').querySelector('svg')
  sizeDiagram(svg, fit)
  if (svg && !fit) svg.style.maxWidth = 'none' // full size may be wider than the card; the body scrolls
  $('#diagram-size').textContent = fit ? 'Full size' : 'Fit'
}

// A theme change repaints what is on screen, so the diagrams on it follow, the open one included.
async function repaintDiagrams() {
  for (const [box, src] of diagrams) {
    if (!box.isConnected) { diagrams.delete(box); continue }
    if (box === expanded.box) continue // its svg is in the card; that branch below repaints it
    try { await paintDiagram(box, src, 'md-diagram-' + ++diagramSeq) } catch {}
  }
  if (expanded.svg?.isConnected) {
    try {
      const body = $('#diagram-body'), box = expanded.box
      const fit = !body.classList.contains('actual')
      const drawn = await renderDiagram(expanded.src, 'md-diagram-' + ++diagramSeq)
      if (!diagramLayer || diagramLayer.closed || expanded.box !== box) return // closed or swapped while drawing
      body.innerHTML = drawn
      expanded.svg = body.querySelector('svg')
      setDiagramFit(fit)
    } catch {}
  }
}

$('#diagram').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeDiagram() })
$('#diagram-size').onclick = () => setDiagramFit($('#diagram-body').classList.contains('actual'))

function setPreview(on) {
  const tab = activeTab()
  if (!tab || !isMarkdown(tab.path) || state.mode !== 'file') return
  if (tab.preview && !on) tab.mdScroll = $('#md').scrollTop
  tab.preview = on
  renderEditor()
  if (!on) $('#editor').focus({ preventScroll: true })
}

function scrollToAnchor(hash) {
  let id = hash.replace(/^#/, '')
  try { id = decodeURIComponent(id) } catch {}
  $('#md').querySelector(`[id="${CSS.escape('md-' + id.toLowerCase())}"]`)?.scrollIntoView({ block: 'start' })
}

// ---------- change bars ----------
// Bars beside the line numbers compare the editor text with HEAD (staged lines drawn hollow) or with the index.
const LINE = 20, PAD = 10
const gutterBase = () => state.config.gutterBase === 'index' ? 'index' : 'head'

function lineCount(tab) {
  if (tab.countFor !== tab.content) { tab.countFor = tab.content; tab.count = tab.content.split('\n').length }
  return tab.count
}

function tabLines(tab) {
  if (tab.linesFor !== tab.content) { tab.linesFor = tab.content; tab.lines = tab.content.split('\n') }
  return tab.lines
}

// ---------- find in file ----------
// ⌘F opens a bar over the editor; matches are tinted by a transparent-text layer above the textarea, so
// they show on top of the syntax colors and selection without touching either.
// ponytail: matches are per line (no multi-line regex), capped at FIND_MAX; a match scrolled off to the right is not revealed.
const FIND_MAX = 5000
const find = { open: false, q: '', opts: { case: false, word: false, regex: false }, idx: 0, list: [], byLine: new Map(), sig: '', text: null, bad: false }
const inEditor = () => state.mode === 'file' && $('#editor').classList.contains('active') && !!activeTab()
// What is selected in the editor, when it is focused and sits on one line: the seed for a search.
function editorSelection() {
  const ed = $('#editor')
  if (document.activeElement !== ed) return ''
  const t = ed.value.slice(ed.selectionStart, ed.selectionEnd)
  return t.includes('\n') ? '' : t
}

function computeFind(tab) {
  const sig = tab.path + '\0' + find.q + JSON.stringify(find.opts)
  if (find.sig === sig && find.text === tab.content) return
  find.sig = sig
  find.text = tab.content
  find.list = []
  find.byLine = new Map()
  const re = find.q ? searchRegex({ q: find.q, ...find.opts }) : null
  find.bad = !!find.q && !re
  if (re) {
    const lines = tabLines(tab)
    let off = 0
    for (let i = 0; i < lines.length && find.list.length < FIND_MAX; i++) {
      for (const m of lines[i].matchAll(re)) {
        if (!m[0] || find.list.length >= FIND_MAX) break
        const x = { line: i, s: m.index, e: m.index + m[0].length, off: off + m.index }
        find.list.push(x)
        find.byLine.has(i) ? find.byLine.get(i).push(x) : find.byLine.set(i, [x])
      }
      off += lines[i].length + 1
    }
  }
  // the current match is the first one at or after the caret
  const at = find.list.findIndex(m => m.off >= $('#editor').selectionStart)
  find.idx = at < 0 ? 0 : at
}

function paintFind() {
  const layer = $('#findmarks'), ed = $('#editor'), tab = activeTab()
  const on = find.open && inEditor()
  $('#findbar').hidden = !on
  if (on) computeFind(tab)
  const n = find.list.length
  layer.classList.toggle('active', on && n > 0)
  if (!on) { layer.innerHTML = ''; return }
  const c = $('#find-count')
  c.textContent = !find.q ? '' : find.bad ? 'Invalid' : n ? `${find.idx + 1} of ${n.toLocaleString()}${n >= FIND_MAX ? '+' : ''}` : 'No results'
  c.classList.toggle('none', !!find.q && !n)
  if (!n) { layer.innerHTML = ''; return }
  const [first, last] = visibleRange(tab), lines = tabLines(tab), cur = find.list[find.idx]
  let h = ''
  for (let i = first; i < last; i++) {
    const ms = find.byLine.get(i)
    if (!ms) continue
    let at = 0, row = ''
    for (const m of ms) {
      row += esc(lines[i].slice(at, m.s)) + `<mark${m === cur ? ' class="cur"' : ''}>${esc(lines[i].slice(m.s, m.e))}</mark>`
      at = m.e
    }
    h += `<div class="sl" style="top:${lineTop(i) - ed.scrollTop}px">${row + esc(lines[i].slice(at))}</div>`
  }
  layer.innerHTML = `<div style="transform:translateX(${-ed.scrollLeft}px)">${h}</div>`
}

function revealMatch() {
  const m = find.list[find.idx]
  if (m) {
    const ed = $('#editor'), top = lineTopAt(activeTab(), m.line)
    if (top < ed.scrollTop || top + LINE > ed.scrollTop + ed.clientHeight) ed.scrollTop = Math.max(0, top - ed.clientHeight / 3)
  }
  paintFind()
}

// showFind turns the layer on for a query. Without `focus` the editor keeps it, which is how a hit
// from the content search arrives: the file opens with every occurrence marked.
function showFind(q, opts, focus = true) {
  if (!inEditor()) return false
  find.open = true
  find.sig = ''
  if (q != null) { find.q = q; if (opts) find.opts = { case: !!opts.case, word: !!opts.word, regex: !!opts.regex } }
  const box = $('#find-input')
  box.value = find.q
  document.querySelectorAll('#findbar [data-fopt]').forEach(b => b.setAttribute('aria-pressed', find.opts[b.dataset.fopt]))
  revealMatch() // unhides the bar: a hidden field cannot take focus
  if (focus) { box.focus(); box.select() }
  return true
}

function closeFind(refocus = true) {
  if (!find.open) return
  find.open = false
  paintFind()
  const m = find.list[find.idx], ed = $('#editor')
  if (!refocus || !inEditor()) return
  ed.focus({ preventScroll: true })
  if (m) ed.setSelectionRange(m.off, m.off + m.e - m.s)
}

function stepFind(dir) {
  if (!find.list.length) return
  find.idx = (find.idx + dir + find.list.length) % find.list.length
  revealMatch()
}

$('#find-input').addEventListener('input', e => { find.q = e.target.value; paintFind(); revealMatch() })
$('#find-input').addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return // Enter or Esc here belongs to the IME
  if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1) }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind() }
})
$('#find-prev').onclick = () => { stepFind(-1); $('#find-input').focus() }
$('#find-next').onclick = () => { stepFind(1); $('#find-input').focus() }
$('#find-close').onclick = () => closeFind()
document.querySelectorAll('#findbar [data-fopt]').forEach(b => b.onclick = () => {
  const o = b.dataset.fopt
  find.opts[o] = !find.opts[o]
  b.setAttribute('aria-pressed', find.opts[o])
  paintFind()
  revealMatch()
  $('#find-input').focus()
})

// ---------- word wrap ----------
// With wrap on, a line is as tall as it needs to be, so the gutter and the syntax layer can no longer
// sit on a fixed 20px pitch. The only measurement that agrees with the browser about tabs, wide
// characters and words too long to fit is the browser itself: a hidden mirror, one block per line,
// given exactly the textarea's content box. Line heights are kept as a running offset, so a keystroke
// or a scroll costs a batch of measurements, not one per line in the file.
let wrap = { tab: null, text: null, w: 0, n: 0, filled: 0, at: 0, h: [], top: [0] }

// Same left edge, same width as the textarea's content box: shift either and tabs and long lines
// break in a different place, and every line below the first is off by a row. The content box is
// narrower than the stage, because the textarea's own scrollbar sits inside it, so the width is read
// off the textarea and published for the syntax layer rather than derived from the stage.
function wrapGeom() {
  const ed = $('#editor'), cs = getComputedStyle(ed)
  const left = parseFloat(cs.paddingLeft)
  const w = ed.clientWidth - left - parseFloat(cs.paddingRight)
  $('.stage').style.setProperty('--content-w', w + 'px')
  return { left, w }
}

function wrapBox() {
  const m = $('#wrap-mirror'), g = wrapGeom()
  m.style.left = g.left + 'px'
  m.style.width = g.w + 'px'
  return m
}

// The measurements belong to one text wrapped at one width; anything else starts over.
function wrapSync(tab) {
  const n = lineCount(tab), w = wrapGeom().w
  if (wrap.tab !== tab || wrap.text !== tab.content || wrap.w !== w || wrap.n !== n) {
    wrap = { tab, text: tab.content, w, n, filled: 0, at: 0, h: [], top: [0] }
  }
}

// Measure lines up to `upto`. One write and one batch of reads, so the browser lays the batch out
// once; the blocks are dropped afterwards, since only the numbers are read again. The mirror holds
// this batch alone, so its first child is line `wrap.filled`, not line 0.
function wrapMeasure(tab, upto) {
  const to = Math.min(lineCount(tab), upto)
  if (wrap.filled >= to) return
  const from = wrap.filled, lines = tabLines(tab), m = wrapBox()
  let html = ''
  for (let i = from; i < to; i++) html += `<div>${esc(lines[i])}</div>`
  m.innerHTML = html
  const kids = m.children
  for (let i = from; i < to; i++) {
    wrap.h[i] = kids[i - from].offsetHeight
    wrap.top[i + 1] = wrap.top[i] + wrap.h[i]
  }
  wrap.filled = to
  m.innerHTML = ''
}

// Which line starts at the given offset. Only the measured prefix is searched, so the walk resumes
// from the last answer; stepping over it is arithmetic on cached numbers.
function wrapAt(y) {
  let i = Math.max(0, Math.min(wrap.at || 0, wrap.filled - 1))
  while (i > 0 && wrap.top[i] > y) i--
  while (i < wrap.filled - 1 && wrap.top[i + 1] <= y) i++
  wrap.at = i
  return i
}

// The lines the editor is showing. Without wrap that is a division by the line height; with wrap the
// measured offsets decide it, and a line can be several rows tall. A jump past what has been measured
// doubles the batch until the answer is inside it.
function visibleRange(tab) {
  const ed = $('#editor'), n = lineCount(tab)
  if (!state.wrap) {
    const first = Math.max(0, Math.floor((ed.scrollTop - PAD) / LINE) - 2)
    return [first, Math.min(n, first + Math.ceil(ed.clientHeight / LINE) + 4)]
  }
  wrapSync(tab)
  wrapMeasure(tab, Math.max(80, Math.ceil(ed.clientHeight / LINE) + 8))
  const y = ed.scrollTop - PAD, bottom = y + ed.clientHeight + 2 * LINE
  let first = 0
  for (;;) {
    first = wrapAt(y)
    // Keep measuring until the window also covers the viewport bottom, not just its top.
    if (wrap.filled >= n || (first < wrap.filled - 1 && wrap.top[wrap.filled] > bottom)) break
    wrapMeasure(tab, wrap.filled * 2 + 80)
  }
  let last = first
  while (last < wrap.filled - 1 && wrap.top[last + 1] <= bottom) last++
  return [Math.max(0, first - 1), Math.min(n, last + 2)]
}

// Where a line starts. The wrap case is only valid once the line is measured, which lineTopAt does.
const lineTop = i => state.wrap ? PAD + wrap.top[i] : PAD + i * LINE
function lineTopAt(tab, i) {
  if (state.wrap) { wrapSync(tab); wrapMeasure(tab, i + 1) }
  return lineTop(i)
}

// With wrap on, the caret is not at the end of a fixed row, so where it sits is asked of the mirror
// with a marker in the line: the same block the browser just wrapped.
function caretSpot(tab, line, col) {
  const m = wrapBox()
  m.innerHTML = `<div>${esc(tabLines(tab)[line].slice(0, col))}<i class="caret"></i></div>`
  const at = m.firstElementChild.lastElementChild
  const spot = { x: at.offsetLeft, y: at.offsetTop }
  m.innerHTML = ''
  return spot
}

// Bases are refetched whenever the status changes, since a commit or stage moves HEAD or the index.
async function ensureBase(tab) {
  if (!state.status?.git) { tab.base = null; return }
  if (tab.base?.seq === state.statusSeq) return
  const seq = state.statusSeq
  const get = rev => api(`/api/file?path=${encodeURIComponent(tab.path)}&rev=${rev}`)
  try {
    const [head, index] = await Promise.all([get('head'), get('index')])
    tab.base = { seq, head, index }
  } catch { tab.base = null }
}

async function refreshGutter() {
  const tab = activeTab()
  if (state.mode !== 'file' || !tab || tab.binary || tab.tooLarge) return paintGutter()
  await ensureBase(tab)
  if (tab !== activeTab()) return
  computeMarks(tab)
  paintGutter()
}

function computeMarks(tab) {
  const b = tab.base
  const key = `${b?.seq}|${gutterBase()}`
  if (tab.marksFor === tab.content && tab.marksKey === key) return
  tab.marksFor = tab.content
  tab.marksKey = key
  tab.marks = null
  if (!b || b.head.binary || b.index.binary) return
  // Ignored files are in neither HEAD nor the index and never appear as changes, so they get no bars.
  if (!b.head.exists && !b.index.exists && !state.changes.has(tab.path)) return
  const cur = splitLines(tab.content)
  const vsIndex = lineDiff(splitLines(b.index.exists ? b.index.content : ''), cur)
  if (gutterBase() === 'index') { tab.marks = { kinds: vsIndex.marks, staged: [], dels: new Map([...vsIndex.dels].map(p => [p, false])) }; return }
  const vsHead = lineDiff(splitLines(b.head.exists ? b.head.content : ''), cur)
  // A line that differs from HEAD but not from the index is staged. Unstaged edits on top win.
  const staged = vsHead.marks.map((k, i) => !!k && !vsIndex.marks[i])
  // Unstaged deletions come from the index diff: next to a staged edit, HEAD sees the pair as one modified block.
  const dels = new Map([...vsHead.dels].map(p => [p, !vsIndex.dels.has(p)]))
  for (const p of vsIndex.dels) dels.set(p, false)
  tab.marks = { kinds: vsHead.marks, staged, dels }
}

// Only the visible rows are drawn, so large files cost the same as small ones.
function paintGutter() {
  const g = $('#gutter'), ed = $('#editor'), tab = activeTab()
  if (state.mode !== 'file' || !tab || tab.binary) { g.innerHTML = ''; return }
  const n = lineCount(tab), mk = tab.marks
  const [first, last] = visibleRange(tab)
  // Conflict markers get their own tick, so a conflict is visible while scrolled.
  const lines = tabLines(tab)
  // Only complete conflict blocks count, so a Markdown ======= underline gets no tick.
  if (tab.cfFor !== tab.content) { tab.cfFor = tab.content; tab.cfLines = conflictLines(tab.content) }
  const cfLines = tab.cfLines
  // The blame column labels the first line of each run of lines from the same commit.
  const bl = state.blameGutter && freshBlame(tab)
  const noteLines = R.noteLinesFor(tab.path)
  let h = '', seen = false
  for (let i = first; i < last; i++) {
    // The first row on screen is labelled even mid-run; rows above the viewport are clipped.
    const vis = !seen && lineTop(i) - ed.scrollTop + (state.wrap ? wrap.h[i] : LINE) > 0
    if (vis) seen = true
    const kind = mk?.kinds[i], del = mk?.dels.get(i), end = i === n - 1 ? mk?.dels.get(n) : undefined
    const cf = i < lines.length && cfLines.has(i)
    let who = ''
    if (bl) {
      const k = bl.lines[i], c = bl.commits[k]
      if (c && (vis || bl.lines[i - 1] !== k)) who = uncommitted(c) ? '<span class="gbl new">Not committed yet</span>'
        : `<span class="gbl" data-hash="${esc(c.hash)}" title="${esc(c.summary)}\n${esc(c.author)}, ${esc(new Date(c.time * 1000).toLocaleString())}\n${esc(c.hash.slice(0, 7))} · click to see the commit">${esc(c.author)} · ${ago(c.time).replace(' ago', '')}</span>`
    }
    const nid = noteLines.get(i + 1)
    h += `<div class="gl${cf ? ' cf' : ''}" style="top:${lineTop(i) - ed.scrollTop}px${state.wrap ? `;height:${wrap.h[i]}px` : ''}">${who}${nid ? `<i class="gn" data-nid="${esc(nid)}" title="A note for the agent is here. Click to edit.">${NOTE_ICON}</i>` : ''}${i + 1}`
      + (cf ? `<i class="gb cf" title="Conflict marker"></i>` : '')
      + (kind ? `<i class="gb ${kind}${mk.staged[i] ? ' staged' : ''}" title="${kind === 'add' ? 'Added' : 'Modified'}${mk.staged[i] ? ', staged' : ''}"></i>` : '')
      + (del !== undefined ? `<i class="gd${del ? ' staged' : ''}"></i>` : '')
      + (end !== undefined ? `<i class="gd end${end ? ' staged' : ''}"></i>` : '')
      + '</div>'
  }
  g.innerHTML = h
}

function renderBanner() {
  const tab = activeTab()
  const b = $('#banner')
  if (state.mode !== 'file' || !tab?.conflict) { b.hidden = true; return }
  const deleted = tab.conflict === 'deleted'
  b.innerHTML = `<span class="grow"><b>${esc(basename(tab.path))}</b> ${deleted ? 'was deleted on disk.' : 'changed on disk while you had unsaved edits.'}</span>
    ${deleted ? '<button class="btn sm" data-banner="close">Close tab</button>' : '<button class="btn sm" data-banner="reload">Take disk version</button>'}
    <button class="btn sm primary" data-banner="overwrite">${deleted ? 'Recreate with mine' : 'Keep mine and overwrite'}</button>`
  b.hidden = false
}

async function reloadTab(tab) {
  Object.assign(tab, fromDisk(await fetchFile(tab.path)))
}

// Keep open tabs honest when an agent edits files: clean tabs reload quietly, dirty ones get a banner.
async function syncTabs() {
  let changed = false
  for (const tab of [...state.tabs]) {
    if (isSaving(tab)) continue // our own write: the hash below is not ours yet
    const expected = state.changes.get(tab.path)?.hash ?? null
    if (expected === tab.seen) continue
    tab.seen = expected
    if (expected && expected === tab.hash) { if (tab.conflict) { tab.conflict = ''; changed = true } continue }
    let data
    try { data = await fetchFile(tab.path) } catch (e) {
      // Only a 404 means the file is gone; a network blip is retried on the next status.
      if (e.status === 404) { tab.conflict = 'deleted'; changed = true } else tab.seen = undefined
      continue
    }
    if (data.hash === tab.hash) { if (tab.conflict) { tab.conflict = ''; changed = true } continue }
    if (tab.content === tab.saved) {
      Object.assign(tab, fromDisk(data))
      if (tab === activeTab()) setStatus(`Reloaded ${tab.path} — it changed on disk`)
    } else tab.conflict = 'changed'
    changed = true
  }
  if (changed) { renderTabs(); if (state.mode === 'file') renderEditor() }
}

async function saveFile(force = false, auto = false) {
  const tab = activeTab()
  if (!tab || tab.binary || tab.tooLarge || state.mode !== 'file') return
  // In Markdown preview the textarea is hidden and may hold another file's text.
  if ($('#editor').classList.contains('active')) {
    Ed.beforeSave(auto)
    tab.content = $('#editor').value
  }
  const sent = tab.content
  // Queued behind a save in flight, so the base hash below is the one that save returned. If that save
  // already wrote this text, there is nothing left to send.
  const queued = isSaving(tab)
  return serializeSaves(tab, async () => {
    if (queued && !force && sent === tab.saved) return true
    tab.saving = true
    try {
      const content = tab.eol === '\r\n' ? sent.replace(/\n/g, '\r\n') : sent
      const res = await post('/api/file', { action: 'save', path: tab.path, content, baseHash: tab.hash, force })
      recordSave(tab, sent, res.hash)
      state.diffStale = true
      renderTabs(); renderEditor()
      setStatus('Saved ' + tab.path, 'ok')
      return true
    } catch (e) {
      if (e.status === 409) {
        tab.conflict = /deleted/.test(e.message) ? 'deleted' : 'changed'
        renderEditor()
      }
      setStatus(e.message, 'err')
      return false
    } finally { tab.saving = false }
  })
}

async function fileAction(action, dir = '') {
  const current = state.selected || activeTab()?.path
  if (action !== 'create' && !current) return setStatus('Select a file first')
  const path = action === 'create' ? await ask({ title: 'Name the new file', ok: 'Create', input: { label: 'Path, relative to the repository', placeholder: 'src/name.ext', value: dir && dir + '/', end: true } }) : current
  if (!path) return
  const newPath = action === 'rename' ? await ask({ title: 'Rename this file', ok: 'Rename', input: { label: 'New path', value: path } }) : ''
  if (action === 'rename' && !newPath) return
  try {
    await post('/api/file', { action, path, newPath, content: '' })
    const i = state.tabs.findIndex(t => t.path === path)
    if (i >= 0 && action === 'rename') state.tabs[i].path = newPath
    state.selected = newPath || path
    await refreshAll()
    if (action === 'create') openFile(path)
    else { renderTabs(); renderEditor() }
  } catch (e) { setStatus(e.message, 'err') }
}

// ---------- mode ----------
// setMode returns a promise that settles once the diff is current, so callers can scroll within it.
function setMode(m) {
  const was = state.mode
  if (was === 'diff' && m !== 'diff') { state.diffScroll = $('#diff').scrollTop; state.diffPos = diffPos() }
  state.mode = m
  statusbar.setMode(m)
  document.querySelectorAll('.mode-switch button').forEach(b => b.classList.toggle('on', b.dataset.mode === m))
  $('#diff-bar').hidden = m !== 'diff'
  renderTrace()
  $('#log-extra').hidden = m !== 'log' || $('#log-more').getAttribute('aria-expanded') !== 'true'
  $('#file-bar').hidden = m !== 'file'
  $('#log-bar').hidden = m !== 'log'
  $('#log').classList.toggle('active', m === 'log')
  if (m !== 'diff') state.fromLog = false
  // The Log gets IntelliJ's branch list beside it; leaving puts the sidebar back as it was.
  if (m === 'log' && was !== 'log') {
    // The Log is the history, so a History or Log drawer beside it is closed: the room goes to the graph.
    if (gitOpen() && ( $('#insp').dataset.insp === 'history' || $('#insp').dataset.insp === 'log')) toggleGit(false)
    if (state.rail !== 'branches' && state.status?.git) { state.railBeforeLog = state.rail; setRail('branches') }
  }
  if (was === 'log' && m !== 'log' && state.railBeforeLog) { if (state.rail === 'branches') setRail(state.railBeforeLog); state.railBeforeLog = '' }
  if (m === 'log') { if (!state.log.loaded) loadLog(); $('#log-rows').focus({ preventScroll: true }) }
  $('#file-crumb').hidden = m !== 'file' || !activeTab()
  $('#diff').classList.toggle('active', m === 'diff')
  if (m === 'diff' && was !== 'diff') {
    $('#diff').scrollTop = state.diffScroll
    // Reload what changed while editing; otherwise re-render so "unsaved edits" notes are current.
    if (state.diffStale) state.diffReady = loadDiff()
    else { if (state.diffFiles.length) renderDiff(); state.diffReady = Promise.resolve() }
  }
  renderTabs(); renderEditor(); markQueueCurrent(); renderPos()
  return state.diffReady
}

// ---------- commit ----------
function changeTally() {
  const all = [...state.changes.values()]
  return { conflicts: all.filter(conflicted).length, staged: all.filter(c => !conflicted(c) && c.index), unstaged: all.filter(c => !conflicted(c) && c.work) }
}

// The header says exactly what a commit would take; the button and the line under the message say which commit the default is.
const WARN_ICON = '<svg class="i" viewBox="0 0 16 16"><path d="M8 2.5 14 13H2z"/><path d="M8 6.5v3M8 11.2v.1"/></svg>'
const stat = t => `${t.added ? `<span class="add">+${t.added}</span>` : ''}${t.deleted ? `<span class="del">−${t.deleted}</span>` : ''}`
const commitInputs = () => {
  const t = changeTally(), ns = t.staged.length, nu = t.unstaged.length
  return { t, ns, nu, staged: ns, unstaged: nu, conflicts: t.conflicts, all: !!state.config.commitAll, takeAll: !!state.config.commitAll && !ns, amending: !!state.amending }
}
function renderCommit() {
  // HEAD moved since the message was loaded (checkout, pull, a commit from a terminal): amending would rewrite the wrong commit.
  if (state.amending && state.amendHash && state.amendHash !== state.status?.head) { state.amending = false; state.amendHash = null }
  const c = commitInputs(), { t, ns, nu, takeAll } = c
  const s = state.status || {}
  const detached = !!s.branch?.startsWith('detached@')
  // Header: what this commit is and what it contains.
  const taking = takeAll ? t.unstaged : t.staged
  const tot = groupTotals(taking, takeAll ? 'work' : 'staged')
  $('#commit-title').innerHTML = state.amending ? 'Amend last commit' : detached ? 'Commit <span class="cd-branch">(detached HEAD)</span>' : `Commit to <span class="cd-branch">${esc(s.branch || 'HEAD')}</span>`
  $('#commit-tally').innerHTML = taking.length ? `${plural(taking.length, 'file')} ${stat(tot)}` : 'Nothing staged'
  $('#commit-label').textContent = commitLabel(c)
  $('#commit').disabled = state.amending ? false : takeAll ? !nu : !ns
  // The rail and the title bar's Git button carry the same staged badge; one of them is on screen.
  for (const id of ['#rail-staged', '#tb-staged']) { $(id).hidden = !ns; $(id).textContent = ns }
  $('#git-toggle').title = ns ? `Git panel (⌘J) · ${plural(ns, 'file')} staged` : 'Git panel (⌘J)'
  // A stale validation message goes once what it complained about is fixed.
  if (state.commitErr && commitCheck({ ...c, summary: splitMessage($('#commit-message').value).summary }).ok) state.commitErr = null
  // One fixed-height slot under the fields: a validation message, the amend banner, the detached warning,
  // or the line saying what stays out. Switching between them never changes the dock's height.
  const sl = $('#commit-notice')
  let html
  if (state.commitErr) html = `<span class="cd-err" role="alert">${WARN_ICON}<span>${esc(state.commitErr)}</span></span>`
  else if (state.amending) html = `<div class="cd-bar"><span class="cd-bar-t" title="${esc(state.amendSubject || '')}">Amending <code>${esc((state.amendHash || '').slice(0, 7))}</code>${state.amendSubject ? ` · ${esc(state.amendSubject)}` : ''}</span><button class="btn sm quiet" data-cd="amend-cancel">Cancel</button></div>`
  else if (detached) html = `<div class="cd-bar"><span class="cd-bar-t" title="Commits made here belong to no branch and can be lost when you switch away">Not on a branch</span><button class="btn sm" data-cd="branch">Create branch…</button></div>`
  else {
    const l = stayLine(c)
    html = l.kind === 'stay' ? `<button class="cd-stay" data-cd="stay">${esc(l.text)}<svg class="i" viewBox="0 0 16 16"><path d="m6 3.5 4.5 4.5L6 12.5"/></svg></button>` : l.text ? `<span class="cd-hint">${esc(l.text)}</span>` : ''
  }
  if (sl.dataset.html !== html) { sl.dataset.html = html; sl.innerHTML = html }
  sl.classList.toggle('has-bar', state.amending || (detached && !state.commitErr))
}
$('#commit-notice').addEventListener('click', e => {
  const k = e.target.closest('[data-cd]')?.dataset.cd
  if (k === 'amend-cancel') cancelAmend()
  else if (k === 'stay') openGroup('work')
  else if (k === 'branch') G.newBranchAt(state.status?.head || 'HEAD')
})
function cancelAmend() {
  state.amending = false; state.amendHash = null; state.amendSubject = ''
  $('#commit-message').value = ''; G.fillTemplate(); $('#commit-message').dispatchEvent(new Event('input'))
  renderCommit()
}

// The commit split-button menu is built when it opens, from what is true then.
function commitMenuItems() {
  const { ns, nu, all } = commitInputs(), remotes = (state.status?.remotes || []).length
  const stageAll = nu && !state.amending && (ns || !all)
  const grp1 = [
    !state.amending && { id: 'push', label: 'Commit & push', kbd: '⌘⇧↵', disabled: !remotes, title: remotes ? '' : 'No remote to push to', run: () => commitAndPush(!!all && !ns) },
    stageAll && { id: 'all', label: ns ? `Stage ${plural(nu, 'more file')} & commit` : 'Stage all & commit', run: () => doCommit(true) },
  ].filter(Boolean)
  return [
    ...grp1,
    grp1.length && { sep: true },
    { id: 'amend', label: 'Amend last commit…', title: 'Edit the last commit’s message and add what is staged', run: () => amend() },
    { id: 'amend-keep', label: 'Amend, keep message', disabled: !ns, title: ns ? 'Add the staged changes to the last commit and keep its message' : 'Nothing is staged to add to the last commit', run: () => gitAction({ action: 'amend:noedit', ...G.commitOpts() }, $('#commit')) },
    { sep: true },
    { id: 'undo', label: 'Undo last commit…', danger: true, title: 'Move the branch back one commit; its changes stay staged', run: () => undoLastCommit() },
  ]
}

// Amend replaces the last commit's message, so an empty box is filled with it to edit; choosing Amend
// again (or a message typed first) rewrites the commit with what the box holds and whatever is staged.
async function amend() {
  const box = $('#commit-message')
  if (box.value.trim() && !G.isTemplate(box.value)) { return gitAction({ action: 'amend', message: box.value, ...G.commitOpts() }, $('#commit')) }
  const head = state.status?.head
  if (!head) return setCommitErr('There is no commit to amend yet')
  try {
    const d = await api('/api/commit?hash=' + encodeURIComponent(head))
    box.value = d.body ? d.subject + '\n\n' + d.body : d.subject
    box.focus()
    // The commit button now amends: it adds what is staged to the last commit with the message in the box.
    state.amending = true
    state.amendHash = head
    state.amendSubject = d.subject
    renderCommit()
  } catch (e) { setStatus(e.message, 'err') }
}

// Input validation shows beside the control, not as a toast.
function setCommitErr(text, field = '') {
  state.commitErr = text
  renderCommit()
  if (field === 'summary') $('#commit-message').focus()
}

async function undoLastCommit() {
  const last = state.hist.commits[0]
  if (!last) return setStatus('There is no commit to undo', 'err')
  const pushed = state.status?.tracking && state.status.tracking.ahead === 0 && state.status.tracking.upstream
  const ok = await ask({ title: 'Undo the last commit', tone: pushed ? 'warn' : '', ok: 'Undo commit', html: `<p><span class="mono">${esc(last.short)}</span> ${esc(last.subject)}</p><p>The branch moves back one commit and its changes stay staged.</p>${pushed ? '<p class="note">This commit looks pushed; pushing the branch afterwards needs a force push.</p>' : ''}` })
  if (!ok) return
  // The box may hold the undone commit's message from an amend; leaving it would make the next Amend rewrite the parent.
  if (state.amending) cancelAmend()
  gitAction({ action: 'undo:commit' })
}

// Committing everything is the one commit that reaches past what the user staged, so it always asks.
async function doCommit(all) {
  const message = $('#commit-message').value
  const c = commitInputs()
  if (state.amending && !splitMessage(message).summary.trim()) return setCommitErr('Write a commit message first', 'summary')
  if (state.amending) return amend()
  const chk = commitCheck({ ...c, summary: splitMessage(message).summary, takeAll: all, all })
  if (!chk.ok) return setCommitErr(chk.text, chk.field)
  state.commitErr = null
  if (!all) return gitAction({ action: 'commit', message, ...G.commitOpts() }, $('#commit'))
  const t = c.t
  const fresh = t.unstaged.filter(c => c.code === '??').length
  const ok = await ask({
    title: 'Commit everything, staged or not', tone: 'warn', ok: 'Stage all & Commit',
    html: `<p class="say">All staged <b>and</b> unstaged changes will be committed.</p>`
      + (t.unstaged.length ? fileListHTML(t.unstaged, 'work') : '')
      + `<div class="dialog-quote">${esc(message.trim())}</div>`
      + `<div class="slip-total"><span>${t.staged.length} already staged · ${t.unstaged.length} to stage</span><span>${fresh ? `${fresh} untracked` : ''}</span></div>`,
  })
  if (ok) return gitAction({ action: 'commit:all', message, ...G.commitOpts() }, $('#commit'))
}
async function commitAndPush(all) {
  if (await doCommit(all)) gitAction({ action: upstream() ? 'push' : 'publish' }, $('#commit'))
}

// ---------- ledger ----------
function renderGit() {
  const s = state.status || {}
  $('#branch-name').textContent = SS.isDetached(s.branch) ? SS.branchLabel(s).replace('Detached at', 'Detached') : s.branch || (s.git === false ? 'no repository' : '—')
  $('#repo-name').textContent = s.root ? basename(s.root) : ''
  document.title = s.root ? `${basename(s.root)} — ${s.branch || 'echo'}` : 'echo'
  renderTracking()
  G.remotes().then(list => {
    const web = (list.find(r => r.name === 'origin' && r.web) || list.find(r => r.web))?.web
    const a = $('#remote-open')
    a.hidden = !web
    if (web) a.href = web
  })
  // A picked branch that no longer exists falls back to HEAD, not to whichever option is first.
  const keep = (s.branches || []).includes($('#branch-select').value) ? $('#branch-select').value : s.branch
  const local = new Map((s.local || []).map(b => [b.name, b]))
  const branchHTML = (s.branches || []).map(b => `<option value="${esc(b)}" ${b === keep ? 'selected' : ''}>${esc(b)}${counts(local.get(b))}</option>`).join('')
  const bsel = $('#branch-select')
  if (bsel.dataset.html !== branchHTML) { bsel.dataset.html = branchHTML; bsel.innerHTML = branchHTML }
  const staged = [...state.changes.values()].filter(c => c.staged).length
  $('#staged-count').textContent = staged ? `${staged} staged` : 'Nothing staged'
  renderCommit()
  const tr = s.tracking
  $('#sum-branch').innerHTML = `${esc(s.branch || '')}${tr && !tr.gone && (tr.ahead || tr.behind) ? ` <span class="track">${tr.behind ? `<span class="in">↓${tr.behind}</span>` : ''}${tr.ahead ? `<span class="out">↑${tr.ahead}</span>` : ''}</span>` : ''}${s.git !== false ? ` <span class="faint">· ${s.fetchedAt ? 'fetched ' + esc(ago(s.fetchedAt)) : 'never fetched'}</span>` : ''}`
  $('#sum-stash').textContent = (s.stashes || []).length || ''
  const stashHTML = (s.stashes || []).map(x => `<div class="stash-row"><div class="stash-top"><b>${esc(x.ref)}</b><span class="stash-subj" title="${esc(x.subject)}">${esc(x.subject)}</span></div><div class="stash-acts"><button class="btn sm quiet" data-act="show" data-ref="${esc(x.ref)}" title="See what is in this stash">Show</button><button class="btn sm" data-act="apply" data-ref="${esc(x.ref)}">Apply</button><span class="sp"></span><button class="btn quiet icon sm" data-act="more" data-ref="${esc(x.ref)}" title="More actions for ${esc(x.ref)}" aria-label="More actions for ${esc(x.ref)}">⋯</button></div></div>`).join('') || '<div class="list-row muted"><span>No stashes</span></div>'
  const stashBox = $('#stashes')
  if (stashBox.dataset.html !== stashHTML) { stashBox.dataset.html = stashHTML; stashBox.innerHTML = stashHTML }
  // History and the log reload only when HEAD or a ref moved; "contains" answers go stale at the same moment.
  const key = `${s.head || ''}:${s.refsSig || ''}`
  if (key !== state.refsKey) {
    state.refsKey = key
    state.contains.clear(); containsGen++; inflightContains.clear()
    T.toolsShown()
    loadHistory()
    if (state.log.loaded) loadLog()
    if (state.mode === 'file') ensureBlame(activeTab())
  }
  renderLogRefs()
  renderBranches()
  if (branchPopOpen()) { renderBranchHead(); renderBranchPop() }
}

// ---------- branches ----------
const ICONS = {
  branch: '<svg class="i ic" viewBox="0 0 16 16"><circle cx="5" cy="3.5" r="1.5"/><circle cx="5" cy="12.5" r="1.5"/><circle cx="11" cy="5.5" r="1.5"/><path d="M5 5v6M11 7c0 2.5-6 2-6 4"/></svg>',
  tag: '<svg class="i ic" viewBox="0 0 16 16"><path d="M2.5 2.5h5l6 6-5 5-6-6z"/><circle cx="5.5" cy="5.5" r="1"/></svg>',
  dir: '<svg class="i ic" viewBox="0 0 16 16"><path d="M2 4.5h4l1.5 1.5H14v6.5H2z"/></svg>',
}

const COPY_ICON = '<svg class="i" viewBox="0 0 16 16"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5"/></svg>'
const CHECK_ICON = '<svg class="i" viewBox="0 0 16 16"><path d="m3.5 8.5 3 3 6-7"/></svg>'
const copyBtn = (ref, cls) => `<button class="${cls}" data-copyref="${esc(ref)}" title="Copy name" aria-label="Copy ${esc(ref)}">${COPY_ICON}</button>`
async function copyRef(btn) {
  const ref = btn.dataset.copyref
  try {
    await copyText(ref)
    btn.innerHTML = CHECK_ICON
    setStatus('Copied ' + ref)
    setTimeout(() => { btn.innerHTML = COPY_ICON }, 1200)
  } catch (e) { setStatus('Could not copy: ' + e.message, 'err') }
}

const trackHTML = b => b && !b.gone && (b.ahead || b.behind) ? `<span class="track">${b.behind ? `<span class="in">↓${b.behind}</span>` : ''}${b.ahead ? `<span class="out">↑${b.ahead}</span>` : ''}</span>` : b?.gone ? '<span class="track"><span class="gone">gone</span></span>' : ''
const mergedHTML = b => b?.merged ? '<span class="merged" title="Merged into the current branch: safe to delete">merged</span>' : ''
const remoteMergedHTML = (s, ref) => s.remoteMerged?.includes(ref) ? '<span class="merged" title="Merged into the current branch: safe to delete from the remote">merged</span>' : ''

function renderBranches() {
  if (state.rail !== 'branches') return
  const hadFocus = $('#branches').contains(document.activeElement)
  const s = state.status || {}, f = $('#file-filter').value.toLowerCase()
  const inLog = state.mode === 'log' ? $('#log-ref').value : ''
  const local = new Map((s.local || []).map(b => [b.name, b]))
  const match = n => !f || n.toLowerCase().includes(f)
  // Long leaf names keep a middle ellipsis (both ends visible) instead of
  // truncating the distinctive end away; the full ref stays in the tooltip.
  const midEllipsis = n => n.length > 30 ? `${n.slice(0, 14)}…${n.slice(-13)}` : n
  const row = (ref, kind, label, depth, extra = '') => `<div class="tnode bref ${ref === inLog ? 'active' : ''} ${kind === 'local' && ref === s.branch ? 'current' : ''}" tabindex="-1" data-k="br:${kind}:${esc(ref)}" data-ref="${esc(ref)}" data-kind="${kind}" style="padding-left:${6 + depth * 14}px" title="${esc(ref)}\nClick to filter the Log · ⋯ for actions (Checkout is first) · ⌘↵ to check out"><span class="tw"></span>${kind === 'tag' ? ICONS.tag : ICONS.branch}<span class="nm" title="${esc(ref)}">${esc(midEllipsis(label))}</span>${kind === 'local' && ref === s.branch ? '<span class="bcur" title="Current branch">✓</span>' : ''}${extra}${copyBtn(ref, 'bcopy')}<button class="bmore" data-more title="Actions for ${esc(ref)} (Checkout is first)" aria-label="Actions for ${esc(ref)}">⋯</button></div>`
  // Names group into folders by their "/" prefixes, as IntelliJ does ("feat/x" sits under "feat").
  const tree = (key, names, kind, depth) => {
    const render = (node, d) => {
      let h = ''
      for (const [n, dir] of [...node.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
        const open = f || !state.bClosed.has(key + ':' + dir.path)
        h += `<div class="tnode dir" tabindex="-1" data-k="bd:${esc(key + ':' + dir.path)}" data-bdir="${esc(key + ':' + dir.path)}" style="padding-left:${6 + d * 14}px"><span class="tw">${open ? '▾' : '▸'}</span>${ICONS.dir}<span class="nm">${esc(n)}</span></div>`
        if (open) h += render(dir, d + 1)
      }
      for (const p of node.files) h += row(p, kind, basename(p), d, kind === 'local' ? trackHTML(local.get(p)) + mergedHTML(local.get(p)) : kind === 'remote' ? remoteMergedHTML(s, p) : '')
      return h
    }
    return render(buildTree(names.filter(match)), depth)
  }
  const section = (key, title, names, kind) => {
    if (!names.length) return ''
    const open = f || !state.bClosed.has(key)
    const body = tree(key, names, kind, 1)
    if (f && !body) return ''
    return `<div class="tnode dir bsec" tabindex="-1" data-k="bd:${esc(key)}" data-bdir="${key}"><span class="tw">${open ? '▾' : '▸'}</span><span class="nm">${title}</span><span class="count">${names.length}</span></div>${open ? body : ''}`
  }
  const top = (ref, label) => `<div class="tnode bref ${inLog === ref ? 'active' : ''}" tabindex="-1" data-k="br:view:${ref}" data-ref="${ref}" data-kind="view" style="padding-left:6px"><span class="tw"></span><span class="nm">${label}</span></div>`
  $('#branches').innerHTML = s.git === false ? '<div class="empty">Not a Git repository.</div>'
    : top('all', 'All branches') + top('HEAD', `Current branch${s.branch ? ` <span class="faint">${esc(s.branch)}</span>` : ''}`)
      + section('local', 'Local', (s.local || []).map(b => b.name), 'local')
      + section('remote', 'Remote', s.remote || [], 'remote')
      + section('tags', 'Tags', s.tags || [], 'tag')
  // One roving Tab stop (see the keydown handler below); the remembered row wins, else the
  // row the Log is filtered by, else the first.
  const box = $('#branches'), rowsAll = [...box.querySelectorAll('.tnode')]
  if (!rowsAll.some(el => el.dataset.k === state.branchFocusKey)) {
    const active = box.querySelector('.bref.active') || rowsAll[0]
    state.branchFocusKey = active?.dataset.k || ''
  }
  rowsAll.forEach(el => el.tabIndex = el.dataset.k === state.branchFocusKey ? 0 : -1)
  if (hadFocus) box.querySelector(`.tnode[data-k="${CSS.escape(state.branchFocusKey)}"]`)?.focus({ preventScroll: true })
}

// refActions lists what a ref's menu offers, IntelliJ-style, relative to the current branch.
function refActions(ref, kind) {
  const s = state.status || {}, cur = s.branch && !s.branch.startsWith('detached@') ? s.branch : ''
  const isCur = kind === 'local' && ref === cur
  const localNames = new Set((s.local || []).map(b => b.name))
  const short = kind === 'remote' ? ref.slice(ref.indexOf('/') + 1) : ref
  const a = []
  if (!isCur) {
    const checkout = kind === 'local' ? { action: 'branch:switch', from: ref }
      : kind === 'remote' ? (localNames.has(short) ? { action: 'branch:switch', from: short } : { action: 'branch:track', from: ref })
      : { action: 'branch:detach', from: ref }
    a.push([kind === 'tag' ? 'Checkout (detached)' : kind === 'remote' && !localNames.has(short) ? `Checkout as ${short}` : 'Checkout', checkout])
  }
  a.push(['New branch from here…', 'new'])
  a.push(['Tag here…', 'tag'])
  if (kind === 'tag') a.push(['Push tag…', 'pushtag'])
  if (kind === 'local') a.push(['Rename…', 'rename'])
  if (!isCur && cur) {
    a.push([`Merge into ${cur}…`, 'merge'])
    a.push([`Rebase ${cur} onto this…`, 'rebase'])
    a.push([`Rebase ${cur} onto this interactively…`, 'irebase'])
    a.push(['Cherry-pick its commits…', 'pickrange'])
    a.push([`Compare with ${cur}`, 'compare'])
  }
  a.push(['Copy name', 'copy'])
  a.push(['Show in Log', 'log'])
  if (kind === 'local' && !isCur) a.push(['Delete…', 'delete', 'danger'])
  if (kind === 'remote') a.push([`Delete on ${ref.slice(0, ref.indexOf('/'))}…`, 'delete-remote', 'danger'])
  return a
}

// Ref actions grouped for the menu: checkout; create and rename; integrate and compare; log; delete last.
const refGroup = what => typeof what === 'object' ? 0 : ['new', 'tag', 'pushtag', 'rename'].includes(what) ? 1 : what === 'log' || what === 'copy' ? 3 : what.startsWith('delete') ? 4 : 2
function openRefMenu(ref, kind, anchor) {
  const items = []
  let last = -1
  for (const [label, what, cls] of refActions(ref, kind)) {
    const g = refGroup(what)
    if (last >= 0 && g !== last) items.push({ sep: true })
    last = g
    items.push({ label, danger: cls === 'danger', run: () => runRefAction(ref, kind, what) })
  }
  return O.openMenu(anchor, items, { side: 'right', head: ref })
}
async function runRefAction(ref, kind, what) {
  toggleBranchPop(false)
  if (what === 'copy') {
    try { await copyText(ref); setStatus('Copied ' + ref) } catch (e) { setStatus('Could not copy: ' + e.message, 'err') }
  } else if (what === 'new') {
    const name = await ask({ title: 'Name the new branch', ok: 'Create', html: `<p class="note">Starts from <b>${esc(ref)}</b>.</p>`, input: { label: 'Branch name', placeholder: 'feature/name' } })
    if (name) await gitAction({ action: 'branch:create', from: name, to: ref })
  } else if (what === 'tag') {
    const name = await ask({ title: 'Name the new tag', ok: 'Create tag', html: `<p class="note">An annotated tag at <b>${esc(ref)}</b>. It stays on this computer until you push it.</p>`, input: { label: 'Tag name', placeholder: 'v1.2.3' } })
    if (name) await gitAction({ action: 'tag:create', from: name, to: kind === 'tag' ? ref + '^{commit}' : ref })
  } else if (what === 'pushtag') {
    const ok = await ask({ title: `Push tag ${ref}`, tone: 'danger', ok: 'Push tag', html: `<p>Sends <b>${esc(ref)}</b> to the remote. Others can fetch it at once, and a repository that builds releases from tags will start one. A pushed tag is not meant to be changed or removed afterwards.</p>` })
    if (ok) await gitAction({ action: 'push:tag', from: ref })
  } else if (what === 'rename') await G.renameBranch(ref)
  else if (what === 'merge' || what === 'rebase') G.integrate(ref, what)
  else if (what === 'delete') await G.deleteBranch(ref)
  else if (what === 'delete-remote') await G.deleteRemoteBranch(ref)
  else if (what === 'irebase') ctx.rebaseUI?.(ref)
  else if (what === 'pickrange') pickRange(ref)
  else if (what === 'compare') startCompare(state.status.branch, ref)
  else if (what === 'log') {
    await setMode('log')
    setLogRef(ref)
  } else await gitAction(what)
}

// Cherry-pick every commit a branch has that the current one lacks (cur..ref), oldest first.
async function pickRange(ref) {
  const cur = state.status?.branch
  const ok = await ask({ title: `Cherry-pick ${ref}`, ok: 'Cherry-pick', html: `<p>Applies the commits on <b>${esc(ref)}</b> that <b>${esc(cur)}</b> does not have, as new commits on <b>${esc(cur)}</b>.</p>` })
  if (ok) gitAction({ action: 'cherry-pick', from: `${cur}..${ref}` })
}

// setLogRef filters the Log to one ref; tags are not in the branch list, so they get an option on demand.
function setLogRef(ref) {
  state.log.compare = null
  const sel = $('#log-ref')
  if (![...sel.options].some(o => o.value === ref)) sel.add(new Option(ref, ref))
  sel.value = ref
  loadLog()
  renderBranches()
}

// ---------- branch popover ----------
// The home of remote state: branch name and copy, upstream and ahead/behind, when it was last fetched, and the
// Fetch / Pull / Push / Sync / Publish buttons, over a filterable list of branches and tags. It is a layer on
// the overlay stack (focus trap, inert page, focus returns to the opener) around a combobox: the filter holds
// focus, arrows move the highlight, Enter switches, ⌘Enter opens the row's menu.
let branchSel = 0 // the highlighted row, as repoSel is in the repo popover
let branchLayer = null
const branchPopOpen = () => !!branchLayer && !branchLayer.closed
function toggleBranchPop(open = !branchPopOpen(), trigger = $('#branch')) {
  if (!open) {
    if (!branchPopOpen()) return
    O.closeMenu('api')
    O.closeLayer(branchLayer)
    branchLayer = null
    return
  }
  if (state.status?.git === false || branchPopOpen()) return
  toggleThemes(false)
  toggleRepoPop(false)
  $('#branch-filter').value = ''
  branchSel = 0
  renderBranchHead()
  renderBranchPop()
  placeBranchPop(trigger)
  $('#branch').setAttribute('aria-expanded', 'true')
  branchLayer = O.openLayer($('#branch-layer'), {
    opener: trigger,
    focus: () => $('#branch-filter'),
    onClose: () => { $('#branch').setAttribute('aria-expanded', 'false'); branchLayer = null },
  })
}

// Under the title bar's branch button, or above the status bar's; a full-width sheet on a phone.
function placeBranchPop(trigger) {
  const pop = $('#branch-pop')
  for (const k of ['left', 'top', 'bottom', 'width', 'maxHeight']) pop.style[k] = ''
  if (compact.matches) return
  const r = trigger.getBoundingClientRect(), w = Math.min(380, innerWidth - 16)
  pop.style.width = w + 'px'
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px'
  if (trigger.closest('.statusbar')) { pop.style.bottom = innerHeight - r.top + 4 + 'px'; pop.style.maxHeight = Math.max(260, r.top - 12) + 'px' }
  else { pop.style.top = r.bottom + 4 + 'px'; pop.style.maxHeight = Math.max(260, innerHeight - r.bottom - 12) + 'px' }
}

// The remote part of the header: it follows the status while the popover is open, so a fetch updates it in place.
function renderBranchHead() {
  const s = state.status || {}, rs = SS.remoteState(s), det = SS.isDetached(s.branch), t = s.tracking
  $('#bp-name').textContent = SS.branchLabel(s) || '—'
  const copy = $('#bp-copy')
  copy.hidden = det || !s.branch
  copy.dataset.copyref = det ? '' : s.branch || ''
  $('#bp-track').textContent = rs.kind === 'tracked' ? `${rs.upstream} · ↑${rs.ahead} ↓${rs.behind}${rs.ahead || rs.behind ? '' : ' · up to date'}`
    : rs.kind === 'gone' ? `${rs.upstream} · gone` : rs.kind === 'no-upstream' ? 'No upstream' : rs.kind === 'no-remote' ? 'No remote' : det ? 'Not on a branch' : ''
  $('#bp-fetched').textContent = (s.remotes || []).length ? SS.fetchedText(s.fetchedAt) : ''
  const shown = new Map(rs.actions.map(a => [a.id, a]))
  for (const id of ['fetch', 'pull', 'push', 'sync', 'publish']) {
    const b = $('#bp-' + id), a = shown.get(id)
    b.hidden = !a
    if (!a) continue
    b.querySelector('.lbl').textContent = a.label
    b.classList.toggle('primary', !!a.primary)
    b.title = a.title || (id === 'fetch' ? `Fetch all remotes (git fetch --all --prune)\n${SS.fetchedText(s.fetchedAt)}` : id === 'publish' ? `Push ${t?.name || s.branch || 'this branch'} and set its upstream (git push -u)` : id === 'pull' ? 'git pull' : 'git push')
  }
  $('#bp-acts').hidden = !rs.actions.length
  const why = $('#bp-why')
  why.hidden = !rs.why
  why.textContent = rs.why
}

function renderBranchPop() {
  const s = state.status || {}, f = $('#branch-filter').value.toLowerCase()
  const match = n => !f || n.toLowerCase().includes(f)
  let n = 0
  const item = (ref, kind, extra = '') => {
    const i = n++, cur = kind === 'local' && ref === s.branch
    return `<div class="th bp-row ${cur ? 'on' : ''} ${i === branchSel ? 'sel' : ''}" role="option" id="bp-opt-${i}" aria-selected="${i === branchSel}" data-i="${i}" data-ref="${esc(ref)}" data-kind="${kind}" title="${esc(ref)}"><span class="ok" aria-hidden="true">${cur ? '✓' : ''}</span><span class="nm">${esc(ref)}</span>${cur ? '<span class="sr-only">, current branch</span>' : ''}${extra}${copyBtn(ref, 'bcopy')}<button type="button" class="go" data-more tabindex="-1" aria-label="Actions for ${esc(ref)}" title="Actions (⌘↵)">›</button></div>`
  }
  const sec = (title, rows, more = 0) => rows.length ? `<div role="group" aria-label="${title}"><h5 aria-hidden="true">${title}</h5>${rows.join('')}${more ? `<div class="bp-more faint">${more} more — keep typing</div>` : ''}</div>` : ''
  const local = (s.local || []).filter(b => match(b.name))
  const remote = (s.remote || []).filter(match)
  const tags = (s.tags || []).filter(match)
  const total = local.length + Math.min(remote.length, 50) + Math.min(tags.length, 30)
  branchSel = Math.min(branchSel, Math.max(0, total - 1)) // clamped before any row is numbered, below
  $('#branch-list').innerHTML = sec('Local', local.map(b => item(b.name, 'local', trackHTML(b) + mergedHTML(b))))
    + sec('Remote', remote.slice(0, 50).map(r => item(r, 'remote', remoteMergedHTML(s, r))), Math.max(0, remote.length - 50))
    + sec('Tags', tags.slice(0, 30).map(t => item(t, 'tag')), Math.max(0, tags.length - 30))
    || '<div class="bp-more faint" role="presentation">No branch or tag matches.</div>'
  if (total) $('#branch-filter').setAttribute('aria-activedescendant', 'bp-opt-' + branchSel)
  else $('#branch-filter').removeAttribute('aria-activedescendant')
}

// Move the highlight without rebuilding the rows (a rebuild under the pointer would eat hover and clicks).
function setBranchSel(i) {
  const rows = [...document.querySelectorAll('#branch-list .bp-row')]
  if (!rows.length) return
  branchSel = (i + rows.length) % rows.length
  rows.forEach((r, k) => { r.classList.toggle('sel', k === branchSel); r.setAttribute('aria-selected', String(k === branchSel)) })
  $('#branch-filter').setAttribute('aria-activedescendant', rows[branchSel].id)
  rows[branchSel].scrollIntoView({ block: 'nearest' })
}

// Enter on a row: switch to it. A dirty tree asks first, with the popover still open behind the question.
async function checkoutRef(ref, kind) {
  const first = refActions(ref, kind)[0]
  if (!first || typeof first[1] !== 'object') return toggleBranchPop(false) // already on it
  const dirty = state.changes.size
  if (dirty) {
    const ok = await ask({ title: `Switch to ${ref}?`, ok: 'Switch', html: `<p>You have ${plural(dirty, 'uncommitted change')}. Git brings them along when it can, and stops without changing anything when they would be overwritten.</p>` })
    if (!ok) return $('#branch-filter').focus()
  }
  toggleBranchPop(false)
  await gitAction(first[1])
}

async function newBranchHere() {
  toggleBranchPop(false)
  const name = await ask({ title: 'Name the new branch', ok: 'Create', html: '<p class="note">Starts from the current commit.</p>', input: { label: 'Branch name', placeholder: 'feature/name' } })
  if (name) await gitAction({ action: 'branch:create', from: name })
}

// ---------- repositories ----------
// Each repository runs in its own echo process on its own port; the server finds its siblings.
// A workspace process serves many repositories, so the switcher lists every one of them
// grouped under its workspace instead of collapsing the workspace to a single row.
let repos = [], repoSel = 0, repoState = 'loading' // 'loading', 'ok', or the load error
// Keys: ws:<id> is a repository of this workspace, p:<port> is another echo process's
// single repository, pr:<port>:<id> is a repository inside another workspace process.
const hereKey = () => BASE ? 'ws:' + WS_ID : 'p:' + location.port
// Anchors a popover card under its trigger: left edge (or right edge) aligned, inside the viewport.
function placePop(scrim, trigger, side = 'start') {
  const r = trigger.getBoundingClientRect(), card = scrim.querySelector('.pop-card')
  card.style.marginTop = Math.round(r.bottom + 4) + 'px'
  if (side === 'end') { card.style.marginRight = Math.max(8, Math.round(innerWidth - r.right)) + 'px'; card.style.marginLeft = '' }
  else { card.style.marginLeft = Math.max(8, Math.round(r.left)) + 'px'; card.style.marginRight = '' }
}

// The switcher is a layer (inert page behind, Tab trapped, Esc, focus back to the opener), anchored under the repository button.
let repoLayer = null
const repoPopOpen = () => !!repoLayer && !repoLayer.closed
async function toggleRepoPop(open = !repoPopOpen()) {
  if (!open) return void (repoPopOpen() && O.closeLayer(repoLayer))
  if (repoPopOpen()) return
  toggleThemes(false)
  toggleBranchPop(false)
  $('#repo-pop').classList.toggle('in-ws', !!BASE)
  placePop($('#repo-pop'), $('#repo'), 'start')
  $('#repo').classList.add('open'); $('#repo').setAttribute('aria-expanded', 'true')
  $('#repo-filter').value = ''
  repos = []; repoSel = 0; repoState = 'loading' // no stale rows from the last open
  repoLayer = O.openLayer($('#repo-pop'), { focus: () => $('#repo-filter'), onClose: () => { repoLayer = null; $('#repo').classList.remove('open'); $('#repo').setAttribute('aria-expanded', 'false') } })
  renderRepoPop()
  try {
    // Every repository open in echo: this workspace's own, then every repository in every
    // other echo process (a workspace contributes one row per repository it serves).
    const procs = (await api(BASE ? '/ws/instances' : '/api/instances')).filter(r => !BASE || r.port !== +location.port)
    const own = BASE ? (await api('/ws/repos')).repos.map(r => ({ key: 'ws:' + r.id, group: 'own', root: r.root, branch: r.branch, changes: wsChanged(r), port: +location.port })) : []
    repos = own.concat(expandProcs(procs))
    repoState = 'ok'
  } catch (e) { notify({ kind: 'error', title: 'Could not list repositories', detail: e.message }); repos = []; repoState = e.message || 'failed' }
  // The repository you are in is always a row, even if the process registry has not caught up with it yet.
  if (repoState === 'ok' && !repos.some(r => r.key === hereKey())) {
    const st = state.status || {}
    repos.unshift({ key: hereKey(), group: BASE ? 'own' : 'solo', root: st.root || '', branch: st.branch || '', changes: state.changes.size, port: +location.port })
  }
  // Start on the first other repository, so ⌘⇧O then Enter hops away like an app switcher
  // (unless the user already typed a filter, which has its own first match).
  if (!$('#repo-filter').value) repoSel = Math.max(0, repos.findIndex(r => r.key !== hereKey()))
  if (repoPopOpen()) renderRepoPop()
}

// expandProcs turns sibling processes into switcher rows: one row for a single repository,
// one row per repository for a workspace (grouped under it). Details carry branch and
// change counts; the Repos map is the fallback when details are missing.
function expandProcs(procs) {
  const out = []
  for (const p of procs) {
    if (p.repos || p.details) {
      const details = (p.details && p.details.length ? p.details : Object.entries(p.repos || {}).map(([id, root]) => ({ id, root, branch: '', staged: 0, unstaged: 0, untracked: 0, conflicts: 0 })))
        .slice().sort((a, b) => String(a.id).localeCompare(String(b.id)))
      for (const d of details) {
        out.push({ key: `pr:${p.port}:${d.id}`, group: 'ext:' + p.port, root: d.root, branch: d.branch || '', changes: wsChanged(d), port: p.port, wsRoot: p.root, repoID: d.id })
      }
      if (!details.length) out.push({ key: 'p:' + p.port, group: 'solo', root: p.root, branch: p.branch || '', changes: p.changes || 0, port: p.port, wsRoot: p.root })
    } else {
      out.push({ key: 'p:' + p.port, group: 'solo', root: p.root, branch: p.branch || '', changes: p.changes || 0, port: p.port })
    }
  }
  return out
}

// Every word typed must appear in the repository's name or branch (or its workspace's name).
// The folder path is not searched: in a workspace it is the same for all of them, so a word
// from it would match everything.
const repoMatches = () => {
  const words = $('#repo-filter').value.toLowerCase().split(/\s+/).filter(Boolean)
  return repos.filter(r => { const hay = `${basename(r.root)} ${r.branch || ''} ${r.wsRoot ? basename(r.wsRoot) : ''}`.toLowerCase(); return words.every(w => hay.includes(w)) })
}

function renderRepoPop() {
  const here = hereKey(), list = repoMatches()
  repoSel = Math.min(repoSel, Math.max(0, list.length - 1))
  const row = (r, i) => {
    const cur = r.key === here
    const state_ = r.changes ? `<span class="rs-n" title="${r.changes} changed ${r.changes === 1 ? 'file' : 'files'}">${r.changes} changed</span>` : '<span class="rs-n zero">Clean</span>'
    return `<div class="rs-row ${cur ? 'on' : ''} ${i === repoSel ? 'sel' : ''}" role="option" id="rp-opt-${i}" aria-selected="${i === repoSel}" ${cur ? 'aria-current="true"' : ''} data-key="${esc(r.key)}" data-i="${i}" title="${esc(r.root)}">
    <span class="rs-ok" aria-hidden="true">${cur ? CHECK_SVG : ''}</span>
    <span class="rs-name"><b>${esc(basename(r.root) || r.root || 'This repository')}</b>${r.branch ? `<span class="rs-meta">${esc(r.branch)}</span>` : ''}</span>
    <span class="rs-end">${state_}${r.group === 'solo' && !cur ? `<button class="rs-stop" data-repo-stop="${r.port}" tabindex="-1" aria-label="Stop ${esc(basename(r.root))}" title="Stop this echo process">Stop</button>` : ''}</span></div>`
  }
  // One heading per group, in first-seen order: this workspace, other repositories, and each outside workspace.
  const seen = new Set()
  let html = ''
  list.forEach((r, i) => {
    if (!seen.has(r.group)) {
      seen.add(r.group)
      if (r.group === 'own') html += `<h5 class="rs-h">This workspace</h5>`
      else if (r.group === 'solo') html += `<h5 class="rs-h">${BASE ? 'Elsewhere' : 'Open repositories'}</h5>`
      else if (r.group.startsWith('ext:')) html += `<h5 class="rs-h rs-gh"><span>${esc(basename(r.wsRoot || ''))} <span class="rs-meta">workspace · :${r.port}</span></span><button class="rs-stop" data-repo-stop="${r.port}" tabindex="-1" title="Stop this workspace's echo process">Stop</button></h5>`
    }
    html += row(r, i)
  })
  $('#repo-list').innerHTML = html
    || (repos.length ? '<div class="rs-empty">No open repository matches.</div>'
      : repoState === 'loading' ? skelRows([64, 48, 74])
      : repoState === 'ok' ? '<div class="rs-empty">No open repositories.</div>'
      : errCardHTML('Could not list repositories', repoState))
  $('#repo-home').hidden = !BASE
  if (list.length) $('#repo-filter').setAttribute('aria-activedescendant', 'rp-opt-' + repoSel)
  else $('#repo-filter').removeAttribute('aria-activedescendant')
  $('#repo-list .sel')?.scrollIntoView({ block: 'nearest' })
}

function switchRepo(key, newTab) {
  let url
  if (key.startsWith('ws:')) url = `/r/${encodeURIComponent(key.slice(3))}/`
  else if (key.startsWith('pr:')) {
    const cut = key.slice(3).indexOf(':')
    url = `http://127.0.0.1:${key.slice(3, 3 + cut)}/r/${encodeURIComponent(key.slice(4 + cut))}/`
  } else url = `http://127.0.0.1:${key.slice(2)}/`
  toggleRepoPop(false)
  persistSession(true)
  if (newTab) window.open(url, '_blank')
  else if (key !== hereKey()) location.href = url
}

// stopRepo shuts one echo process down, or every one of them. The request is answered before the
// server stops, so the tab that asked can say so; a tab on the stopped repository keeps its page and
// says the server is gone, like any other lost connection.
async function stopRepo(port, all) {
  const found = repos.find(r => r.port === port)
  const isWS = !!found?.wsRoot
  const what = all ? 'every echo process' : basename(found?.wsRoot || found?.root || '')
  const n = isWS ? repos.filter(r => r.port === port).length : 0
  const ok = await ask({ title: all ? 'Stop every echo process' : `Stop ${what}`, tone: 'danger', ok: 'Stop', html: `<p>${all ? 'Every repository open in echo will stop.' : isWS ? `<b>${esc(what)}</b>’s echo process will stop (${n} ${n === 1 ? 'repository' : 'repositories'}).` : `<b>${esc(what)}</b>’s echo process will stop.`}</p><p class="note">Running work is finished first. Reopen a repository with the <code>echo</code> command in its folder.</p>` })
  if (!ok) return
  let res
  try { res = await post(BASE ? '/ws/shutdown' : '/api/shutdown', { port: all ? 0 : port, all }) } catch (e) { return void notify({ kind: 'error', title: 'Could not stop echo', detail: e.message }) }
  if (all) return res?.failed?.length ? void notify({ kind: 'error', title: 'echo is stopping, but not everywhere', detail: `Still running on port ${res.failed.join(', ')}` }) : void notify({ kind: 'info', title: 'echo is stopping' })
  if (port === +location.port) {
    // This tab's own repository is gone: hop to another open one, or close the tab if none is left.
    const next = repos.find(r => r.port && r.port !== port)
    if (next) return void (location.href = `http://127.0.0.1:${next.port}/`)
    window.close()
    return setStatus('echo stopped. You can close this tab.', 'ok')
  }
  setStatus(`stopped ${what}`, 'ok')
  repos = repos.filter(r => r.port !== port)
  renderRepoPop()
}

// ---------- workspace bar ----------
// In a workspace every repository is a chip with its name and, where something changed, the count. It polls (a stream
// per tab would use up the browser's few connections to this one origin) and only while the tab is visible.
// Settings can turn the bar off; ⌘⇧O still switches.
let wsRepos = []
const wsChanged = r => r.staged + r.unstaged + r.untracked + r.conflicts
const wsBarOn = () => !!BASE && state.config.workspaceBar !== false
function renderWsBar() {
  const bar = $('#wsbar')
  bar.hidden = !wsBarOn()
  if (bar.hidden) return
  const first = !bar.firstChild, left = bar.scrollLeft
  const chip = r => {
    const n = wsChanged(r)
    const tip = [r.root, r.branch, r.ahead ? `${r.ahead} to push` : '', r.behind ? `${r.behind} to pull` : '', r.error].filter(Boolean).join('\n')
    return `<a class="ws-chip ${r.id === WS_ID ? 'on' : ''} ${n ? 'dirty' : ''} ${r.conflicts ? 'conflict' : ''}" href="/r/${encodeURIComponent(r.id)}/" title="${esc(tip)}">${esc(r.name)}${n ? `<em>${n}</em>` : ''}</a>`
  }
  const html = `<a class="ws-home" href="/" title="Workspace overview: every repository and every change" aria-label="Workspace overview"><svg class="i" viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/></svg></a>${wsRepos.map(chip).join('')}<a class="ws-chip files ${WS_ID === '_files' ? 'on' : ''}" href="/r/_files/" title="Files in the workspace folder that are in no repository">Files</a>`
  // Most polls change nothing; leave the nodes alone so focus and a press in progress survive.
  if (!first && html === bar.dataset.html) return
  bar.dataset.html = html
  bar.innerHTML = html
  // The bar keeps where it was scrolled to between polls; the first time it brings this repository into view.
  if (first) bar.querySelector('.ws-chip.on')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  else bar.scrollLeft = left
}
async function pollWsBar(force) {
  if (!wsBarOn() || (document.hidden && force !== true)) return
  try { wsRepos = (await api('/ws/repos')).repos; renderWsBar() } catch {}
}
function applyWsBar() {
  if (!BASE) return
  $('#wsbar').hidden = !wsBarOn()
  if (wsBarOn() && !wsRepos.length) pollWsBar(true)
  else if (wsBarOn()) renderWsBar()
}
function startWsBar() {
  pollWsBar(true)
  setInterval(pollWsBar, 5000)
  document.addEventListener('visibilitychange', () => pollWsBar())
  // The session is saved before the page leaves, which a plain link would not do.
  $('#wsbar').addEventListener('click', e => { if (e.target.closest('a') && !e.metaKey && !e.ctrlKey && !e.shiftKey) persistSession(true) })
  // The bar has no scrollbar, so a wheel mouse scrolls it sideways.
  $('#wsbar').addEventListener('wheel', e => {
    const bar = e.currentTarget
    if (e.deltaX || e.ctrlKey || bar.scrollWidth <= bar.clientWidth) return
    bar.scrollLeft += e.deltaY
    e.preventDefault()
  }, { passive: false })
}

// ---------- graph ----------
// layoutGraph assigns each commit a lane. lanes[j] is the commit that lane j is heading down to;
// a row records the lanes above it (before), below it (after), which lanes end in its node (into),
// and which lane each parent continues on (out). Lanes are not compacted, so a lane keeps its column.
// Decorations from %D: "HEAD -> main", "origin/main", "tag: v1", or a bare "HEAD" when detached.
const narrowMQ = matchMedia('(max-width: 700px)')
function refChips(refs, cap = narrowMQ.matches ? 1 : 2) {
  const local = new Set((state.status?.local || []).map(b => b.name))
  const { shown, extra, all } = capRefs(refs, local, cap)
  const fullTitle = all.join('\n')
  const chips = shown.map(i => `<span class="chip ${i.cls}"${i.title ? ` title="${esc(i.title)}"` : ` title="${esc(fullTitle)}"`}>${esc(i.label)}</span>`).join('')
  return chips + (extra > 0 ? `<span class="chip more" title="${esc(fullTitle)}">+${extra}</span>` : '')
}

// ---------- log ----------
// Active-filter summary ("Author: Ada · 12 commits") shared by the log bar
// line and the status-bar log item. With nothing filtered it is just the
// count and where it came from ("47 commits · all branches").
function logFilterParts() {
  const parts = [], v = id => $(id)?.value.trim() || ''
  if (v('#log-q')) parts.push(`Search: ${v('#log-q')}`)
  if ($('#log-ref').value && $('#log-ref').value !== 'all') parts.push(`Ref: ${$('#log-ref').value}`)
  if (v('#log-author')) parts.push(`Author: ${v('#log-author')}`)
  if (v('#log-path')) parts.push(`Path: ${v('#log-path')}`)
  if (v('#log-since')) parts.push(`Since: ${v('#log-since')}`)
  if (v('#log-until')) parts.push(`Until: ${v('#log-until')}`)
  if (v('#log-merges') === 'only') parts.push('Merges only')
  if (v('#log-merges') === 'no') parts.push('No merges')
  return parts
}

function updateLogSummary() {
  const L = state.log
  const parts = logFilterParts()
  const count = L.commits.length ? `${L.commits.length}${L.more ? '+' : ''} ${L.commits.length === 1 && !L.more ? 'commit' : 'commits'}` : ''
  const bar = parts.length ? [...parts, count].filter(Boolean).join(' · ') : count
  $('#log-summary').textContent = bar
  $('#log-more-n').textContent = logFilterCount() || ''
  const cmp = L.compare ? `Comparing ${L.compare.a}…${L.compare.b}` : ''
  const sel = L.commits.find(c => c.hash === L.sel)
  const text = [cmp || count, !cmp && !parts.length ? ($('#log-ref').value && $('#log-ref').value !== 'all' ? $('#log-ref').value : 'all branches') : '', sel?.short || ''].filter(Boolean).join(' · ')
  statusbar.set('log-summary', {
    text, modes: ['log'], side: 'right', order: 20, priority: 1,
    title: sel ? `${sel.short} · ${sel.subject}\n${sel.hash}` : (bar || 'Commit history'),
  })
}

// ---------- log ----------
async function loadLog(append = false) {
  const L = state.log
  L.loaded = true
  const params = new URLSearchParams({ ref: $('#log-ref').value || 'all', skip: append ? L.commits.length : 0 })
  for (const [k, id] of [['q', '#log-q'], ['author', '#log-author'], ['path', '#log-path'], ['since', '#log-since'], ['until', '#log-until'], ['merges', '#log-merges']]) {
    const v = $(id).value.trim()
    if (v) params.set(k, v)
  }
  const seq = ++L.seq
  L.loading = true
  renderCompareBar()
  if (!append && !L.commits.length) $('#log-rows').innerHTML = skelRows([78, 62, 86, 54, 72, 66])
  try {
    if (L.compare) {
      // Two lists, each laid out on its own: what b has that a lacks, then the reverse.
      const { a, b } = L.compare
      const side = ref => { const p = new URLSearchParams(params); p.delete('skip'); p.set('limit', '500'); p.set('ref', ref); return api('/api/history?' + p) }
      const [onlyB, onlyA] = await Promise.all([side(`${a}..${b}`), side(`${b}..${a}`)])
      if (seq !== L.seq) return
      L.groups = [{ title: `Only in ${b}`, n: onlyB.commits.length, more: onlyB.more }, { title: `Only in ${a}`, n: onlyA.commits.length, more: onlyA.more }]
      L.commits = onlyB.commits.concat(onlyA.commits)
      L.rows = layoutGraph(onlyB.commits).concat(layoutGraph(onlyA.commits))
      L.more = false
      $('#log-rows').scrollTop = 0
      return renderLog()
    }
    L.groups = null
    $('#log-more-n').textContent = logFilterCount() || ''
    const data = await api('/api/history?' + params)
    if (seq !== L.seq) return
    L.commits = append ? L.commits.concat(data.commits) : data.commits
    L.more = data.more
    L.rows = layoutGraph(L.commits)
    if (!append) $('#log-rows').scrollTop = 0
    renderLog()
  } catch (e) {
    // A failed next page keeps the commits already shown; only a first page has nothing to keep.
    if (seq === L.seq && append) { L.more = false; renderLog(); setStatus('Could not load more commits: ' + e.message, 'err') }
    else if (seq === L.seq) $('#log-rows').innerHTML = `<div class="diff-empty">${errCardHTML('Can’t load the log', e.message)}<button class="btn sm" data-log-retry>Retry</button></div>`
  } finally { if (seq === L.seq) L.loading = false }
}

function renderLog() {
  const L = state.log, w = graphWidth(L.rows), view = $('#log-rows')
  updateLogSummary()
  if (!L.commits.length && !L.groups) {
    view.innerHTML = '<div class="empty"><b>No commits match</b><span>Clear a filter to see more history.</span></div>'
    $('#log-detail').innerHTML = ''
    L.sel = ''
    view.setAttribute('aria-activedescendant', '')
    updateLogSummary()
    if ($('#insp')?.dataset.insp === 'log') renderInspLog()
    return
  }
  const top = view.scrollTop
  const headRow = `<div class="lhead" aria-hidden="true"><span style="width:${w}px" title="${graphOverflow(L.rows) ? 'More than 16 lanes: extra lanes converge on the dashed gutter at the right' : ''}"></span><span>Subject</span><span>Hash</span><span class="lh-auth">Author</span><span class="lh-time">Date</span></div>`
  const rowLabel = c => [c.subject, c.refs?.length ? `refs ${c.refs.filter(r => !r.endsWith('/HEAD')).join(', ')}` : '', c.short, c.author, ago(c.time)].filter(Boolean).join(', ')
  const rowsHTML = (from, to) => L.commits.slice(from, to).map((c, k) => { const i = from + k; return `<div class="lrow ${c.hash === L.sel ? 'sel' : ''}${c.unpushed ? ' unpushed' : ''}" role="option" id="log-${CSS.escape(c.hash)}" aria-selected="${c.hash === L.sel}" aria-label="${esc(rowLabel(c))}" data-hash="${esc(c.hash)}">${graphSVG(L.rows[i], LOG_H, w)}<span class="lsub">${pushMark(c)}${refChips(c.refs)}<span class="ltext" title="${esc(c.subject)}">${esc(c.subject)}</span></span><span class="lhash" title="${esc(c.hash)}">${esc(c.short)}</span><span class="lauth">${esc(c.author)}</span><span class="ltime" title="${esc(new Date(c.time * 1000).toLocaleString())}">${ago(c.time)}</span></div>` }).join('')
  const head = g => `<div class="lgroup">${esc(g.title)}<span class="faint">${g.n}${g.more ? '+' : ''} commit${g.n === 1 ? '' : 's'}</span></div>${g.n ? '' : '<div class="lmore faint">Nothing — the other side already has all of it.</div>'}`
  view.innerHTML = headRow + (L.groups ? head(L.groups[0]) + rowsHTML(0, L.groups[0].n) + head(L.groups[1]) + rowsHTML(L.groups[0].n)
    : rowsHTML(0) + (L.more ? '<div class="lmore faint">Loading more…</div>' : ''))
  view.scrollTop = top
  const sel = L.commits.find(c => c.hash === L.sel)
  view.setAttribute('aria-activedescendant', sel ? `log-${sel.hash}` : '')
  if (sel) { paintLogDetail(); loadDetail(L.sel) }
  else if (L.commits.length) selectLog(L.commits[0].hash)
  else { L.sel = ''; $('#log-detail').innerHTML = '' }
  updateLogSummary()
  if ($('#insp')?.dataset.insp === 'log') renderInspLog()
}

function selectLog(hash, scroll = false) {
  state.log.sel = hash
  document.querySelectorAll('#log-rows .lrow[aria-selected="true"]').forEach(el => el.setAttribute('aria-selected', 'false'))
  $('#log-rows .lrow.sel')?.classList.remove('sel')
  const row = $(`#log-rows .lrow[data-hash="${CSS.escape(hash)}"]`)
  row?.classList.add('sel')
  row?.setAttribute('aria-selected', 'true')
  $('#log-rows').setAttribute('aria-activedescendant', row?.id || '')
  if (scroll) row?.scrollIntoView({ block: 'nearest' })
  paintLogDetail()
  $('#log-detail').scrollTop = 0
  loadDetail(hash)
  updateLogSummary()
  if ($('#insp')?.dataset.insp === 'log') renderInspLog()
}

function stepLog(dir) {
  const L = state.log
  const i = Math.min(L.commits.length - 1, Math.max(0, L.commits.findIndex(c => c.hash === L.sel) + dir))
  if (L.commits[i]) selectLog(L.commits[i].hash, true)
}

function paintLogDetail() {
  const c = state.log.commits.find(c => c.hash === state.log.sel)
  const box = $('#log-detail'), hf = box.contains(document.activeElement) && !!document.activeElement?.dataset?.k
  box.innerHTML = c ? `<div class="ld-head"><div class="ld-subject">${esc(c.subject)}</div><button class="btn sm" data-diff title="Show this commit's diff in Review (Esc comes back)">View diff</button></div>
    <div class="ld-refs">${refChips(c.refs, 99)}</div><div class="ld-body">${detailHTML(c.hash)}</div>` : ''
  applyCfileTabStop(box, hf)
}

// While a commit's diff from the Log is on screen, the Log's commits live in the right
// Git panel, so another commit is one click away and the left Changes rail stays put.
// Same rows as History: click selects, a file opens its diff.
function inspLogDetailHTML(hash) {
  const c = state.log.commits.find(c => c.hash === hash)
  return `${c ? `<div class="c-subj">${esc(c.subject)}</div>` : ''}${detailHTML(hash)}`
}
function renderInspLog() {
  const L = state.log, w = graphWidth(L.rows), view = $('#insp-log')
  if (!view) return
  const focusHash = view.contains(document.activeElement) ? document.activeElement?.dataset?.hash : null
  view.innerHTML = L.commits.map((c, i) => `<div class="commit-row ${c.hash === L.sel ? 'open' : ''}${c.unpushed ? ' unpushed' : ''}" tabindex="${c.hash === L.sel || (!L.sel && i === 0) ? 0 : -1}" data-hash="${esc(c.hash)}" data-short="${esc(c.short)}" title="${esc(c.subject)}">
      <span class="c-graph">${graphSVG(L.rows[i], HIST_H, w)}</span>
      <div class="c-main"><div class="c-subject">${refChips(c.refs)}<span class="c-text">${esc(c.subject)}</span></div>
      <div class="c-meta">${pushMark(c)}<b>${esc(c.short)}</b><span class="c-author">${esc(c.author)}</span><span class="c-time">${ago(c.time)}</span></div></div>
    </div>${c.hash === L.sel ? `<div class="c-detail"><span class="c-graph" style="width:${w}px">${railSVG(L.rows[i].after, w)}</span><div class="c-dbody">${inspLogDetailHTML(c.hash)}</div></div>` : ''}`).join('')
      || `<div class="list-row muted"><span>No commits match</span></div>`
  view.querySelector('.commit-row.open')?.scrollIntoView({ block: 'nearest' })
  if (focusHash) view.querySelector(`.commit-row[data-hash="${CSS.escape(focusHash)}"]`)?.focus({ preventScroll: true })
  renderHistoryCurrent()
  if (L.sel && L.commits.some(c => c.hash === L.sel)) loadDetail(L.sel)
}
const showInspLog = () => { if (state.log.commits.length) toggleGit(true, 'log') }

function openLogDiff() {
  const c = state.log.commits.find(c => c.hash === state.log.sel)
  if (!c) return
  state.fromLog = true
  const path = $('#log-path').value.trim()
  const shown = path ? goCommitFile(c.hash, path) : showCommitDiff(c.hash, c.short)
  shown.then(() => { state.fromLog = true; showInspLog(); setStatus('Esc returns to the log') })
}

function renderLogRefs() {
  const s = state.status || {}, sel = $('#log-ref')
  const remotes = new Set(s.remotes || [])
  const names = (s.branches || []).filter(b => !remotes.has(b) && !b.endsWith('/HEAD'))
  const key = names.join('\n')
  if (sel.dataset.key === key) return
  sel.dataset.key = key
  const keep = sel.value || 'all'
  // A ref outside the branch group (a tag or remote ref from setLogRef) stays; a branch that is gone resets the list.
  const extra = sel.selectedOptions[0] && sel.selectedOptions[0].parentElement.tagName !== 'OPTGROUP' && keep !== 'all' && keep !== 'HEAD'
  sel.innerHTML = `<option value="all">All branches</option><option value="HEAD">Current branch</option>${names.length ? `<optgroup label="Branch">${names.map(b => `<option value="${esc(b)}">${esc(b)}</option>`).join('')}</optgroup>` : ''}`
  if (extra && !names.includes(keep)) sel.add(new Option(keep, keep))
  const found = [...sel.options].some(o => o.value === keep)
  sel.value = found ? keep : 'all'
  if (!found && state.log.loaded) loadLog()
}

async function loadHistory() {
  const H = state.hist
  if (state.status && !state.status.git) return
  clearTimeout(H.retry)
  const seq = ++H.seq
  if (!H.commits.length) $('#history').innerHTML = skelRows([74, 58, 82, 64])
  try {
    const data = await api('/api/history?ref=HEAD&limit=100')
    if (seq !== H.seq) return
    H.commits = data.commits
    H.rows = layoutGraph(data.commits)
    H.error = ''
  } catch (e) {
    if (seq !== H.seq) return
    // History only reloads when a ref moves, so a failed load (say, echo restarting) must retry on its own.
    // The last good list stays on screen meanwhile.
    H.error = e.message
    H.retry = setTimeout(loadHistory, 3000)
  }
  renderHistory()
}

// ---------- history ----------
// Whether a commit is on a remote: an amber ↑ for one that only exists locally, a quiet ✓ for one that is
// pushed. Nothing is drawn for a repository with no remote, since nothing could have been pushed.
function pushMark(c) {
  if (!state.status?.remotes?.length) return ''
  return c.unpushed
    ? '<span class="pm up" title="Not pushed: no remote branch has this commit yet">↑</span>'
    : '<span class="pm ok" title="Pushed: a remote branch has this commit">✓</span>'
}

function renderHistory() {
  const { commits, rows } = state.hist, w = graphWidth(rows)
  const focusHash = $('#history').contains(document.activeElement) ? document.activeElement?.dataset?.hash : null
  $('#history').innerHTML = commits.map((c, i) => `<div class="commit-row ${c.hash === state.expanded ? 'open' : ''}${c.unpushed ? ' unpushed' : ''}" tabindex="${c.hash === state.expanded || (!state.expanded && i === 0) ? 0 : -1}" data-hash="${esc(c.hash)}" data-short="${esc(c.short)}" title="${esc(c.subject)}\nClick to expand. Click a file in it to see its diff.">
      <span class="c-graph">${graphSVG(rows[i], HIST_H, w)}</span>
      <div class="c-main"><div class="c-subject">${refChips(c.refs)}<span class="c-text">${esc(c.subject)}</span></div>
      <div class="c-meta">${pushMark(c)}<b>${esc(c.short)}</b><span class="c-author">${esc(c.author)}</span><span class="c-time" title="${esc(new Date(c.time * 1000).toLocaleString())}">${ago(c.time)}</span></div></div>
    </div>${c.hash === state.expanded ? `<div class="c-detail"><span class="c-graph" style="width:${w}px">${railSVG(rows[i].after, w)}</span><div class="c-dbody">${historyDetailHTML(c.hash)}</div></div>` : ''}`).join('')
    || (state.hist.error ? errCardHTML('Couldn’t load history', `${state.hist.error} — retrying…`) : '<div class="list-row muted"><span>No commits yet</span></div>')
  if (focusHash) $(`#history .commit-row[data-hash="${CSS.escape(focusHash)}"]`)?.focus({ preventScroll: true })
  renderHistoryCurrent()
  if (state.expanded && commits.some(c => c.hash === state.expanded)) loadDetail(state.expanded)
}

// The History row clips a long subject to one line, so the open detail repeats it in full, before anything loads.
function historyDetailHTML(hash) {
  const c = state.hist.commits.find(c => c.hash === hash)
  return `${c ? `<div class="c-subj">${esc(c.subject)}</div>` : ''}${detailHTML(hash)}`
}

// Whether "Rebase from here…" can succeed for this commit. The History list is
// HEAD's own ancestry, so a merge in it between the commit and HEAD (or no
// parent at all) blocks the rebase at once; the plan endpoint then confirms
// or blocks precisely for commits outside that list (see loadDetail).
function rebaseBlockReason(hash) {
  const checked = state.log.rebaseCheck.get(hash)
  if (checked && checked.key === state.refsKey) return checked.reason
  const d = state.details.get(hash)
  if (d && !d.error && !(d.parents || []).length) return 'Root commit: there is no parent to rebase onto'
  const idx = state.hist.commits.findIndex(c => c.hash === hash)
  if (idx >= 0 && state.hist.commits.slice(0, idx + 1).some(c => (c.parents || []).length > 1))
    return 'The range to HEAD contains a merge commit, which interactive rebase would flatten'
  return ''
}

const rebaseChecksInFlight = new Set()
function checkRebasePlan(hash) {
  const L = state.log, key = state.refsKey
  if (L.rebaseCheck.get(hash)?.key === key || rebaseChecksInFlight.has(hash)) return
  rebaseChecksInFlight.add(hash)
  api('/api/rebase/plan?onto=' + encodeURIComponent(hash + '^'))
    .then(() => L.rebaseCheck.set(hash, { key, reason: '' }), e => L.rebaseCheck.set(hash, { key, reason: rebaseBlockText(e.message) }))
    .finally(() => { rebaseChecksInFlight.delete(hash); paintDetail(hash) })
}

function detailHTML(hash) {
  const d = state.details.get(hash)
  if (!d) return '<div class="faint">Loading…</div>'
  if (d.error) return `<div class="err">${esc(d.error)}</div>`
  const when = t => `<span title="${esc(new Date(t * 1000).toLocaleString())}">${ago(t)}</span>`
  const by = d.committer && d.committer !== d.author ? ` · committed by ${esc(d.committer)} ${when(d.commitTime)}` : ''
  const parents = d.parents.map(p => `<button class="c-link mono" data-go="${esc(p)}" title="Show parent ${esc(p)}">${esc(p.slice(0, 7))}</button>`).join(' ')
  const isHead = d.hash === state.status?.head
  const rbReason = rebaseBlockReason(d.hash)
  // Until the plan endpoint has answered for the current refs the button is off and says so (checkRebasePlan repaints).
  const rbPending = !rbReason && state.log.rebaseCheck.get(d.hash)?.key !== state.refsKey
  if (rbPending) checkRebasePlan(d.hash)
  return `${d.body ? `<div class="c-body">${esc(d.body)}</div>` : ''}
    <div class="c-line"><span title="${esc(d.authorEmail)}">${esc(d.author)}</span> ${when(d.authorTime)}${by}</div>
    <div class="c-line mono c-hashline"><span class="c-hash" title="${esc(d.hash)}">${esc(d.hash)}</span></div>
    ${parents ? `<div class="c-line">${d.parents.length > 1 ? 'Parents' : 'Parent'} ${parents}</div>` : '<div class="c-line faint">Root commit</div>'}
    <div class="c-line c-acts">
      <span class="c-actgroup">
        <button class="btn sm" data-act="pick" title="Apply this commit's changes on the current branch">Cherry-pick</button>
        <button class="btn sm" data-act="branch" title="Start a new branch at this commit">New branch…</button>
        <button class="btn sm c-copy" data-copy="${esc(d.hash)}" title="Copy the full commit id">Copy</button>
      </span>
      <span class="c-actgroup rewrite"><span class="c-grouplabel">Rewrites history</span>
        <button class="btn sm quiet" data-act="revert" title="Add a new commit that undoes this one">Revert</button>
        <button class="btn sm quiet" data-act="reset" ${isHead ? 'disabled' : ''} title="${isHead ? 'The branch is already at this commit; pick an older one to reset to' : 'Move the current branch back to this commit (soft, mixed or hard)'}">Reset…</button>
        <button class="btn sm quiet" data-act="irebase" ${rbReason || rbPending ? 'disabled' : ''} title="${esc(rbReason || (rbPending ? 'Checking that this range can be rebased…' : 'Reorder, squash, reword or drop the commits from here to HEAD'))}">${rbPending ? 'Checking…' : 'Rebase from here…'}</button>
      </span>
      ${isHead ? '<span class="c-why">Branch is already at this commit</span>' : ''}
      ${rbReason ? `<span class="c-why">${esc(rbReason)}</span>` : ''}
    </div>
    <div class="c-line c-refs">${containsHTML(hash)}</div>
    <div class="c-files-head">${d.files.length} file${d.files.length === 1 ? '' : 's'} changed${d.parents.length > 1 ? ' <span class="faint">vs first parent</span>' : ''}</div>
    <div class="c-files">${commitTreeHTML(d)}</div>`
}

function containsHTML(hash) {
  const c = state.contains.get(hash)
  if (!c) return '<span class="faint">Finding branches…</span>'
  if (c.error) return `<span class="faint">Branches unavailable</span>`
  const chip = (cls, n) => `<span class="chip ${cls}">${esc(n)}</span>`
  const n = c.branches.length + c.remotes.length
  const chips = [...c.branches.map(b => chip('loc', b)), ...c.remotes.map(b => chip('rem', b)), ...c.tags.map(t => chip('tag', t))]
  const shown = chips.slice(0, 12).join('') + (chips.length > 12 ? `<span class="faint">+${chips.length - 12} more</span>` : '')
  const label = n ? `In ${n} branch${n === 1 ? '' : 'es'}` : 'Not on any branch'
  return chips.length ? `<span class="faint">${label}</span> ${shown}` : `<span class="faint">${label}</span>`
}

function commitTreeHTML(d) {
  const files = new Map(d.files.map(f => [f.path, f]))
  const render = (node, depth) => {
    let h = ''
    for (const [n, dir] of [...node.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
      // Chains of single-child folders collapse into one row ("web/static/js"), as IntelliJ does.
      let label = n, cur = dir
      while (cur.files.length === 0 && cur.dirs.size === 1) { const [[cn, cd]] = cur.dirs; label += '/' + cn; cur = cd }
      const open = !state.cdirClosed.has(d.hash + ':' + cur.path)
      h += `<div class="tnode dir" tabindex="-1" data-k="cd:${d.hash}:${esc(cur.path)}" data-cdir="${esc(cur.path)}" style="padding-left:${depth * 14}px"><span class="tw">${open ? '▾' : '▸'}</span><span class="nm">${esc(label)}</span></div>`
      if (open) h += render(cur, depth + 1)
    }
    for (const p of node.files) {
      const f = files.get(p)
      h += `<div class="tnode${state.cfileOpen === d.hash + ':' + p ? ' active' : ''}" tabindex="-1" data-k="cf:${d.hash}:${esc(p)}" data-cfile="${esc(p)}" style="padding-left:${depth * 14}px" title="${esc(p)}\nShow this file in the commit diff"><span class="tw"></span>${badge(f.code)}<span class="nm">${esc(basename(p))}</span><span class="stat">${statHTML(f)}</span></div>`
    }
    return h
  }
  return render(buildTree(d.files.map(f => f.path)), 0) || '<div class="faint">No file changes</div>'
}

const inflightDetail = new Set(), inflightContains = new Set()
let containsGen = 0
async function loadDetail(hash) {
  const jobs = []
  // A failed answer is painted once but refetched on the next expand.
  if ((!state.details.has(hash) || state.details.get(hash).error) && !inflightDetail.has(hash)) {
    inflightDetail.add(hash)
    jobs.push(api('/api/commit?hash=' + encodeURIComponent(hash)).then(d => state.details.set(hash, d), e => state.details.set(hash, { error: e.message })).finally(() => inflightDetail.delete(hash)))
  }
  if ((!state.contains.has(hash) || state.contains.get(hash).error) && !inflightContains.has(hash)) {
    inflightContains.add(hash)
    // A ref move while this runs bumps containsGen; the old answer is then dropped, not cached.
    const gen = containsGen
    const put = v => { if (gen === containsGen) state.contains.set(hash, v) }
    jobs.push(api('/api/commit/contains?hash=' + encodeURIComponent(hash)).then(put, e => put({ error: e.message })).finally(() => { if (gen === containsGen) inflightContains.delete(hash) }))
  }
  // Details and branches arrive separately; repaint as each lands so a slow --contains never blocks the files.
  for (const j of jobs) j.then(() => paintDetail(hash))
  await Promise.all(jobs)
}

// One roving Tab stop over a commit detail's file rows (see the c-files keydown handler);
// the remembered row wins, else the first. paintDetail and paintLogDetail call this after
// every repaint so keyboard focus survives them.
function applyCfileTabStop(box, hadFocus) {
  const rows = [...box.querySelectorAll('.c-files .tnode')]
  if (!rows.length) return
  if (!rows.some(el => el.dataset.k === state.cfileFocusKey)) state.cfileFocusKey = rows[0].dataset.k
  rows.forEach(el => el.tabIndex = el.dataset.k === state.cfileFocusKey ? 0 : -1)
  if (hadFocus) box.querySelector(`.tnode[data-k="${CSS.escape(state.cfileFocusKey)}"]`)?.focus({ preventScroll: true })
}

function paintDetail(hash) {
  const el = $(`#history .commit-row[data-hash="${CSS.escape(hash)}"] + .c-detail .c-dbody`)
  if (el) {
    const hf = el.contains(document.activeElement) && !!document.activeElement?.dataset?.k
    el.innerHTML = historyDetailHTML(hash)
    applyCfileTabStop(el, hf)
  }
  const side = $(`#insp-log .commit-row[data-hash="${CSS.escape(hash)}"] + .c-detail .c-dbody`)
  if (side) {
    const hf = side.contains(document.activeElement) && !!document.activeElement?.dataset?.k
    side.innerHTML = inspLogDetailHTML(hash)
    applyCfileTabStop(side, hf)
  }
  if (state.log.sel === hash) paintLogDetail()
}

// Opening a commit shows its diff in Review; clicking the open row again folds it.
function selectCommit(hash, short = hash.slice(0, 7)) {
  state.expanded = state.expanded === hash ? '' : hash
  renderHistory()
  if (state.expanded) loadDetail(hash)
  $(`#history .commit-row[data-hash="${CSS.escape(hash)}"]`)?.scrollIntoView({ block: 'nearest' })
  // Expanding a commit only shows its details; the diff opens when one of its files is clicked.
}

async function showCommitDiff(hash, short) {
  const same = scope() === 'commit' && state.commit === hash && state.mode === 'diff'
  state.commit = hash
  $('#diff-scope').value = 'commit'
  $('#diff-commit').value = short
  syncScopeInputs()
  state.commit = hash
  renderHistoryCurrent()
  await setMode('diff')
  if (same) return commitLoad
  $('#diff').scrollTop = 0
  commitLoad = loadDiff()
  await commitLoad
}
let commitLoad // the commit diff still loading, so a second file click waits for the same list

async function goCommitFile(hash, path) {
  await showCommitDiff(hash, hash.slice(0, 7))
  const i = state.diffFiles.findIndex(f => f.path === path)
  if (i < 0) return setStatus(`${path} has no text diff in this commit`)
  if (isFolded(state.diffFiles[i])) { state.folded.set(path, false); rerenderFile(i) }
  goFile(i)
}

// Counts are against the upstream as of the last fetch: the status bar item and the branch popover say how old that is.
function renderTracking() {
  const s = state.status || {}, t = s.tracking
  const remote = (s.remotes || []).length > 0
  const tracked = !!(t && t.upstream && !t.gone)
  renderBranchItem()
  // A branch with no upstream has nothing to pull: the panel offers Publish Branch, which is also its push.
  const fresh = remote && !tracked
  $('#pull-label').textContent = fresh ? 'Publish Branch' : 'Pull'
  $('#pull').title = fresh ? `Push ${t?.name || s.branch || 'this branch'} and set its upstream (git push -u)` : 'git pull'
  $('#pull').classList.toggle('primary', fresh)
  document.querySelector('.push-split').hidden = fresh
  $('#pull-more').hidden = fresh
  $('#rail-out').hidden = !(tracked && t.ahead > 0)
  $('#rail-out').textContent = t?.ahead || ''
  $('#rail-out').parentElement.title = tracked && t.ahead ? `History · ${plural(t.ahead, 'commit')} to push` : 'History'
}

// The status bar's left item: branch, ahead/behind, and (in its tooltip) how stale the counts are.
function renderBranchItem() {
  const it = SS.branchItem(state.status)
  if (!it) return statusbar.clear('branch')
  statusbar.set('branch', { ...it, icon: 'branch', label: 'Branch and remote', side: 'left', order: 0, priority: 1, onClick: () => toggleBranchPop(true, $('.statusbar [data-sb="branch"]')) })
}
setInterval(renderBranchItem, 30000)

// Persistent states (stopped merge/rebase, detached HEAD, no repository, no commits) live in banners above the review.
const bannerSig = new Map()
const BANNER_RUN = {
  continue: () => Ops.runOp('continue'), skip: () => Ops.runOp('skip'), abort: () => Ops.runOp('abort'),
  'branch-here': () => newBranchHere(),
  'stage-all': () => stage([...state.changes.keys()], null, 'stage-all'),
  retry: () => retryBoot(),
}
function renderStateBanners() {
  const conflicts = [...state.changes.values()].filter(c => c.conflict).length
  const specs = SS.stateBanners(state.status, { conflicts, changes: state.changes.size })
  const want = new Set(specs.map(b => b.id))
  for (const id of ['op', 'detached', 'nogit', 'nocommits']) if (!want.has(id) && bannerSig.delete(id)) banner.clear(id)
  for (const b of specs) {
    const sig = JSON.stringify(b)
    if (bannerSig.get(b.id) === sig) continue // rebuilding an unchanged banner would drop focus from its buttons
    bannerSig.set(b.id, sig)
    banner.set(b.id, { ...b, actions: b.actions.map(a => ({ ...a, run: () => BANNER_RUN[a.id]?.() })) })
  }
}
 // "last fetched 3 min ago" in the tooltip goes stale on its own

function counts(b) {
  if (!b || !b.upstream) return ''
  if (b.gone) return '  (gone)'
  return (b.behind ? `  ↓${b.behind}` : '') + (b.ahead ? `  ↑${b.ahead}` : '')
}

// ---------- blame ----------
const blameInline = () => state.config.blame !== 'off'
const uncommitted = c => !c.hash.replace(/0/g, '')
// Blame is for the text in the editor; once you type, it is stale until the next fetch lands.
const freshBlame = tab => tab?.blame && tab.blame.content === tab.content && tab.blame.key === state.refsKey ? tab.blame.data : null

async function ensureBlame(tab) {
  if (!tab || tab.binary || !state.status?.git || (!blameInline() && !state.blameGutter) || freshBlame(tab)) return
  const content = tab.content, key = state.refsKey, seq = tab.blameSeq = (tab.blameSeq || 0) + 1
  try {
    const data = await post('/api/blame', { path: tab.path, content: tab.eol === '\r\n' ? content.replace(/\n/g, '\r\n') : content })
    if (seq !== tab.blameSeq) return
    tab.blame = { content, key, data }
  } catch (e) { if (state.blameGutter && seq === tab.blameSeq) setStatus(`Blame unavailable: ${e.message}`, 'err'); return }
  if (tab === activeTab()) { paintGutter(); paintBlameGhost() }
}

let charWidth = 0, edPadL = 0, edTabSize = 0, edPadBlame = null
function paintBlameGhost() {
  const g = $('#blame-ghost'), ed = $('#editor'), tab = activeTab()
  const b = state.mode === 'file' && blameInline() && ed.classList.contains('active') && freshBlame(tab)
  if (!b) { g.hidden = true; return }
  const text = ed.value, pos = ed.selectionEnd
  let line = 1
  for (let k = text.indexOf('\n'); k >= 0 && k < pos; k = text.indexOf('\n', k + 1)) line++
  const c = b.commits[b.lines[line - 1]]
  const top = lineTopAt(tab, line - 1) - ed.scrollTop
  if (!c || top < 0 || top > ed.clientHeight - LINE) { g.hidden = true; return }
  const start = text.lastIndexOf('\n', pos - 1) + 1, nl = text.indexOf('\n', pos)
  const tw = edTabSize || (edTabSize = parseInt(getComputedStyle(ed).tabSize, 10) || 4)
  const cols = [...text.slice(start, nl < 0 ? undefined : nl)].reduce((n, ch) => ch === '\t' ? n + tw - n % tw : n + 1, 0)
  if (!charWidth) { const cx = document.createElement('canvas').getContext('2d'); cx.font = getComputedStyle(ed).font; charWidth = cx.measureText('0000000000').width / 10 }
  g.textContent = uncommitted(c) ? 'You · not committed yet' : `${c.author}, ${ago(c.time)} · ${c.summary}`
  // The ghost sits after the last character of the line; a wrapped line's end is measured, not counted.
  const spot = state.wrap ? caretSpot(tab, line - 1, (nl < 0 ? text.length : nl) - start) : { x: cols * charWidth, y: 0 }
  // Padding depends on the blame gutter (72px vs 242px), so the cache is keyed by its state.
  const padBlame = $('.stage').classList.contains('blame-on')
  if (edPadBlame !== padBlame) { edPadL = 0; edPadBlame = padBlame }
  const left = (edPadL || (edPadL = parseFloat(getComputedStyle(ed).paddingLeft))) + spot.x + 36 - ed.scrollLeft
  // Clamp to what is visible: the stage minus the scrollbar and minimap. Too little room, or the line's end
  // scrolled out of sight, hides the ghost rather than printing it over code or past the edge.
  const room = $('.stage').clientWidth - left - ($('.stage').classList.contains('mm-on') ? 104 : 22)
  if (room < 120 || left < 0) { g.hidden = true; return }
  g.style.maxWidth = room + 'px'
  g.style.left = left + 'px'
  g.style.top = top + spot.y + 'px'
  g.hidden = false
}

// showCommitInLog opens the Log on exactly one commit, the way pasting its hash into search does.
async function showCommitInLog(hash) {
  state.log.compare = null
  $('#log-q').value = hash.slice(0, 12)
  $('#log-author').value = ''; $('#log-path').value = ''
  for (const id of ['#log-since', '#log-until', '#log-merges']) $(id).value = ''
  await setMode('log')
  loadLog()
}

async function openFileHistory(path) {
  state.log.compare = null
  $('#log-q').value = ''; $('#log-author').value = ''
  $('#log-path').value = path
  $('#log-ref').value = 'HEAD'
  await setMode('log')
  loadLog()
  setStatus(`History of ${path} on the current branch`)
}

// ---------- compare ----------
// Comparing a with b lists what each side has that the other lacks, like IntelliJ's "Compare with".
async function startCompare(a, b) {
  state.log.compare = { a, b }
  $('#log-q').value = ''; $('#log-author').value = ''; $('#log-path').value = ''
  await setMode('log')
  loadLog()
}

function renderCompareBar() {
  const c = state.log.compare
  $('#log-compare').hidden = !c
  $('#log-ref').hidden = !!c
  if (c) $('#log-compare').innerHTML = `<span class="faint">Compare</span><b title="${esc(c.a)}">${esc(c.a)}</b><button class="btn quiet sm" data-cmp="swap" title="Swap the two sides">⇄</button><b title="${esc(c.b)}">${esc(c.b)}</b>
    <button class="btn sm" data-cmp="diff" title="Files ${esc(c.b)} changed since it forked from ${esc(c.a)} (${esc(c.a)}...${esc(c.b)})">Files changed</button><button class="btn quiet sm" data-cmp="close" title="Stop comparing">×</button>`
}

async function openCompareDiff() {
  const { a, b } = state.log.compare
  $('#diff-scope').value = 'range'
  $('#diff-from').value = a
  $('#diff-to').value = b
  setRangeDots('...')
  syncScopeInputs()
  state.fromLog = true
  await setMode('diff')
  $('#diff').scrollTop = 0
  await loadDiff()
  setStatus(`Files changed on ${b} since it forked from ${a} — Esc returns to the comparison`)
}

function setRangeDots(d) {
  state.rangeDots = d
  $('#range-dots').textContent = d
  $('#range-dots').title = d === '...'
    ? 'Three dots: only what “to” added since it forked from “from”, like a pull request. Click for two dots.'
    : 'Two dots: compare the two tips. Click for three dots: only what “to” added since it forked from “from”, like a pull request.'
}

// The async Clipboard API can be denied (embedded browsers, permissions); the textarea path still works on a click.
async function copyText(text) {
  try { return await navigator.clipboard.writeText(text) } catch {}
  const ta = Object.assign(document.createElement('textarea'), { value: text })
  ta.style.cssText = 'position:fixed;opacity:0'
  document.body.appendChild(ta)
  ta.select()
  const ok = document.execCommand('copy')
  ta.remove()
  if (!ok) throw new Error('the browser blocked clipboard access')
}

function ago(unix) {
  const s = Date.now() / 1000 - unix
  const [n, u] = s < 60 ? [0, ''] : s < 3600 ? [s / 60, 'm'] : s < 86400 ? [s / 3600, 'h'] : s < 2592000 ? [s / 86400, 'd'] : s < 31536000 ? [s / 2592000, 'mo'] : [s / 31536000, 'y']
  return u ? `${Math.floor(n)}${u} ago` : 'just now'
}

function renderHistoryCurrent() {
  document.querySelectorAll('.commit-row').forEach(r => r.classList.toggle('current', r.dataset.hash === state.commit))
}

// run() is the one in-flight guard. While fn runs the trigger button is busy (spinner, aria-busy, disabled)
// and the status bar shows `label` with a spinner. `key` rejects a second run with the same key (a
// double-clicked Commit), `net` allows one network action at a time. It resolves to fn's result, or null
// when the run was refused.
const running = new Set()
let netRunning = 0, runSeq = 0
async function run(label, fn, { button = null, key = '', net = false } = {}) {
  if (key && running.has(key)) return null
  if (net && netRunning > 0) { setStatus('Another network action is still running'); return null }
  const sb = 'run:' + ++runSeq
  if (key) running.add(key)
  if (net) { netRunning++; document.body.classList.add('net-busy') }
  const was = button?.disabled
  if (button) { button.classList.add('busy'); button.setAttribute('aria-busy', 'true'); button.disabled = true }
  // A quick local action (stage) would only flash the spinner, so it appears after a beat; network actions show at once.
  const show = () => statusbar.set(sb, { text: label, title: label, side: 'left', order: -10, priority: 1, icon: 'spinner' })
  const t = net ? (show(), 0) : setTimeout(show, 250)
  try { return await fn() }
  finally {
    clearTimeout(t); statusbar.clear(sb)
    if (key) running.delete(key)
    if (net && --netRunning === 0) document.body.classList.remove('net-busy')
    if (button) { button.classList.remove('busy'); button.removeAttribute('aria-busy'); button.disabled = was }
  }
}

const NET = new Set(['fetch', 'pull', 'push', 'push:tag', 'push:lease', 'push:force', 'sync', 'publish', 'branch:delete:remote', 'submodule:update'])
const COMMITS = new Set(['commit', 'commit:all', 'amend', 'amend:noedit'])

// The controls that change the repository. They stop working while the server is unreachable (see the stream below).
const MUTATING = '#commit, #commit-more, #push, #push-more, #pull, .bp-act, #stash-create, #switch-branch, #create-branch, [data-act="stage"], [data-act="unstage"], [data-act="discard"], [data-act="stage-all"], [data-act="unstage-all"], [data-act="discard-all"], [data-hact="stage"], [data-hact="unstage"], [data-hact="discard"]'

async function gitAction(body, button, opts = {}) {
  if (state.disconnected) { notify({ kind: 'info', title: 'echo is not reachable', detail: 'Nothing was changed. Try again once it reconnects.' }); return false }
  const st = state.status || {}
  if (body.action === 'fetch' && !body.remote && state.status && !(st.remotes || []).length) { notify({ kind: 'info', title: 'No remotes to fetch', detail: 'Add a remote in the Git panel first.' }); return false }
  const msgCtx = { branch: st.branch, upstream: st.tracking?.upstream }
  const sentMessage = body.message
  let failed = false
  const ok = await run(progressLabel(body), async () => {
    try {
      const out = await post('/api/git', body)
      const done = describeDone(body, out, msgCtx)
      // Only an http(s) address becomes a link (a host's output is not trusted to be one).
      const pr = /^https?:\/\//i.test(out.pr || '') ? out.pr : ''
      if (done) notify({ ...done, ...(pr ? { detail: pr, timeout: 12000, action: { label: 'Open pull request', run: () => window.open(pr, '_blank', 'noopener') } } : {}) })
      if (body.action.startsWith('remote:')) G.resetRemotes()
      if (COMMITS.has(body.action)) { if ($('#commit-message').value === (sentMessage ?? $('#commit-message').value)) $('#commit-message').value = ''; G.fillTemplate(); $('#commit-message').dispatchEvent(new Event('input')) }
      // Amend mode ends only once the amend went through, so a failing hook leaves the retry an amend.
      if (body.action === 'amend' || body.action === 'amend:noedit') { state.amending = false; state.amendHash = null }
      return true
    } catch (e) { failed = true; notify({ kind: 'error', title: failTitle(body), detail: e.message }); return false }
  }, { button, key: opts.key || (COMMITS.has(body.action) ? 'commit' : ''), net: NET.has(body.action) })
  if (ok === null) return false
  await refreshAll()
  if (COMMITS.has(body.action)) renderCommit()
  return !failed && ok
}

// ---------- palette ----------
// Two modes: Files (go to a file, and commands whose title matches) and Commands (the whole registry). The mode is
// a token left of the input; the input never holds the ">" itself. Matching and ranking live in palette.js.
const CHECK_SVG = '<svg class="i" viewBox="0 0 16 16"><path d="m3.5 8.5 3 3 6-7"/></svg>'
const keycapsHTML = k => keycaps(k).map(chord => chord.map(c => `<kbd>${esc(c)}</kbd>`).join('')).join(' ')
function highlightHits(s, hits) {
  const set = new Set(hits)
  return [...s].map((ch, i) => set.has(i) ? `<mark>${esc(ch)}</mark>` : esc(ch)).join('')
}

// The palette is a layer: it remembers the opener, makes the page inert and gives focus back on close,
// but never takes it back from a dialog that a command opened in the meantime.
let paletteLayer = null
const paletteOpen = () => !!paletteLayer && !paletteLayer.closed
async function openPalette(initial = '') {
  const el = $('#palette')
  if (!paletteOpen()) paletteLayer = O.openLayer(el, { focus: () => $('#palette-input'), backdrop: false, requestClose: closePalette, onClose: () => { paletteLayer = null } })
  state.palette = { items: [], sel: 0, mode: initial.startsWith('>') ? 'commands' : 'files', more: 0 }
  $('#palette-input').value = initial.replace(/^>\s*/, '')
  renderPalette()
  $('#palette-input').focus()
  // Open at once so keys typed meanwhile land in the palette; repaint when a stale tree arrives.
  if (state.treeStale) ensureTree().then(() => { if (paletteOpen()) renderPalette(state.palette.items[state.palette.sel]?.p) })
}

function setPaletteMode(mode) {
  state.palette.mode = mode
  renderPalette()
}

function renderPalette(keepPath) {
  const input = $('#palette-input')
  // A ">" typed first turns the box into command search; it is never kept in the field.
  if (state.palette.mode === 'files' && input.value.startsWith('>')) { input.value = input.value.slice(1).replace(/^\s+/, ''); state.palette.mode = 'commands' }
  const mode = state.palette.mode, raw = input.value
  input.placeholder = mode === 'commands' ? 'Run a command…' : 'Go to file…'
  $('#palette-mode').textContent = mode === 'commands' ? 'Commands' : 'Files'
  $('#palette-mode').dataset.mode = mode
  let res
  if (mode === 'commands') res = P.commandItems({ commands: commands(), raw })
  else {
    // Files and change maps are replaced as a unit when a new snapshot arrives.
    if (state.pathTree !== state.tree || state.pathChanges !== state.changes) {
      state.pathTree = state.tree
      state.pathChanges = state.changes
      state.paths = [...new Set([...state.changes.keys(), ...state.tree.map(f => f.path)])]
    }
    res = P.fileItems({ paths: state.paths, changed: state.changes, recent: state.recent, raw, commands: raw.trim() ? commands() : [] })
  }
  const sel = keepPath ? Math.max(0, res.items.findIndex(it => it.p === keepPath)) : 0
  state.palette = { items: res.items, sel, mode, more: res.more || 0, raw }
  paintPalette()
}

// The footer says which mode this is and which keys work now. It never repeats the highlighted row.
function syncPaletteFoot() {
  const p = state.palette, it = p.items[p.sel]
  const mode = $('#palette-foot-mode'), pri = $('#palette-primary-hint'), alt = $('#palette-alt-hint')
  if (!mode || !pri || !alt) return
  mode.textContent = p.mode === 'commands' ? 'Commands · Backspace for files' : 'Files · type > for commands'
  alt.hidden = true
  if (!it) { pri.parentElement.hidden = true; return }
  pri.parentElement.hidden = false
  if (it.cmd) pri.textContent = 'Run'
  else {
    pri.textContent = 'Open'
    alt.hidden = false
    alt.querySelector('span').textContent = state.changes.has(it.p) ? 'View diff' : 'Open to side'
  }
}

function movePalette(delta, page = false) {
  const p = state.palette, n = p.items.length
  if (!n) return
  const next = page ? P.pageIndex(p.sel, delta, n) : P.wrapIndex(p.sel, delta, n)
  if (next === p.sel) return
  const old = $('#pitem-' + p.sel), row = $('#pitem-' + next)
  old?.classList.remove('sel')
  old?.setAttribute('aria-selected', 'false')
  p.sel = next
  row?.classList.add('sel')
  row?.setAttribute('aria-selected', 'true')
  if (row) $('#palette-input').setAttribute('aria-activedescendant', row.id)
  row?.scrollIntoView({ block: 'nearest' })
  syncPaletteFoot()
}

function paintPalette() {
  const { items, sel, more, mode, raw = '' } = state.palette
  let html = '', curSec = ''
  items.forEach((it, i) => {
    if (it.sec && it.sec !== curSec) {
      curSec = it.sec
      html += `<div class="pgroup" role="presentation">${esc(curSec)}</div>`
    }
    const cls = `pitem ${it.cmd ? 'cmd' : ''} ${i === sel ? 'sel' : ''}`, at = `role="option" id="pitem-${i}" aria-selected="${i === sel}" data-i="${i}"`
    if (it.cmd) {
      html += `<div class="${cls}" ${at}><span class="pname">${highlightHits(it.cmd.title, it.hits)}</span>${it.sec ? '' : `<i>${esc(it.cmd.group)}</i>`}${it.cmd.kbd ? `<span class="pkeys">${keycapsHTML(it.cmd.kbd)}</span>` : ''}</div>`
      return
    }
    const c = state.changes.get(it.p)
    const cut = it.p.lastIndexOf('/') + 1
    const name = highlightHits(it.p.slice(cut), it.hits.filter(h => h >= cut).map(h => h - cut))
    const dir = highlightHits(it.p.slice(0, cut), it.hits.filter(h => h < cut))
    html += `<div class="${cls}" ${at}><span class="pname">${name}</span><i>${dir}</i>${c ? codeTag(c) : ''}</div>`
  })
  if (more) html += `<div class="pmore" role="presentation">${more} more files. Keep typing to narrow them.</div>`
  if (!items.length) {
    const m = P.emptyMessage({ mode, raw })
    html = `<div class="pempty" role="presentation"><b>${esc(m.title)}</b><span>${esc(m.hint).replace('&gt;', '<kbd>&gt;</kbd>')}</span></div>`
  }
  $('#palette-list').innerHTML = html
  if (items.length) $('#palette-input').setAttribute('aria-activedescendant', 'pitem-' + sel)
  else $('#palette-input').removeAttribute('aria-activedescendant')
  $('#palette-list .sel')?.scrollIntoView({ block: 'nearest' })
  syncPaletteFoot()
}

function closePalette() { O.closeLayer(paletteLayer) }

function choosePalette(i, alt = false) {
  const it = state.palette.items[i]
  if (!it) return
  closePalette()
  if (it.cmd) return void setTimeout(() => it.cmd.run(), 0)
  if (alt) {
    if (state.changes.has(it.p)) goTo(it.p)
    else FO.openSide(it.p)
    return
  }
  if (state.tree.some(f => f.path === it.p)) openFile(it.p)
  else goTo(it.p)
}

// ---------- themes ----------
// Ids match the [data-theme] blocks in themes.css. "system" follows macOS: echo paper when light, echo ink when dark.
const THEMES = [
  ['echo-paper', 'echo paper', 'light', 'echo'], ['ayu-light', 'Ayu Light', 'light', 'Ayu'], ['catppuccin-latte', 'Catppuccin Latte', 'light', 'Catppuccin'],
  ['everforest-light', 'Everforest Light', 'light', 'Everforest'], ['github-light', 'GitHub Light', 'light', 'Primer'], ['gruvbox-light', 'Gruvbox Light', 'light', 'Gruvbox'],
  ['kanagawa-lotus', 'Kanagawa Lotus', 'light', 'Kanagawa'], ['light-owl', 'Light Owl', 'light', 'Night Owl'], ['one-light', 'One Light', 'light', 'Atom'],
  ['rose-pine-dawn', 'Rosé Pine Dawn', 'light', 'Rosé Pine'], ['solarized-light', 'Solarized Light', 'light', 'Solarized'], ['tokyo-night-day', 'Tokyo Night Day', 'light', 'Tokyo Night'],
  ['echo-ink', 'echo ink', 'dark', 'echo'], ['ayu-dark', 'Ayu Dark', 'dark', 'Ayu'], ['ayu-mirage', 'Ayu Mirage', 'dark', 'Ayu'],
  ['catppuccin-frappe', 'Catppuccin Frappé', 'dark', 'Catppuccin'], ['catppuccin-macchiato', 'Catppuccin Macchiato', 'dark', 'Catppuccin'], ['catppuccin-mocha', 'Catppuccin Mocha', 'dark', 'Catppuccin'],
  ['dracula', 'Dracula', 'dark', 'Dracula'], ['everforest-dark', 'Everforest Dark', 'dark', 'Everforest'], ['github-dark', 'GitHub Dark', 'dark', 'Primer'],
  ['github-dark-dimmed', 'GitHub Dark Dimmed', 'dark', 'Primer'], ['gruvbox-dark', 'Gruvbox Dark', 'dark', 'Gruvbox'], ['kanagawa-wave', 'Kanagawa Wave', 'dark', 'Kanagawa'],
  ['night-owl', 'Night Owl', 'dark', 'Night Owl'], ['nord', 'Nord', 'dark', 'Nord'], ['one-dark', 'One Dark', 'dark', 'Atom'],
  ['poimandres', 'Poimandres', 'dark', 'Poimandres'], ['rose-pine', 'Rosé Pine', 'dark', 'Rosé Pine'], ['rose-pine-moon', 'Rosé Pine Moon', 'dark', 'Rosé Pine'],
  ['solarized-dark', 'Solarized Dark', 'dark', 'Solarized'], ['tokyo-night', 'Tokyo Night', 'dark', 'Tokyo Night'],
]
const osLight = matchMedia('(prefers-color-scheme: light)')
const themeId = () => THEMES.some(t => t[0] === state.config.theme) ? state.config.theme : 'system'

function applyTheme() {
  const id = themeId()
  document.documentElement.dataset.theme = id === 'system' ? (osLight.matches ? 'echo-paper' : 'echo-ink') : id
  try { localStorage.setItem('echo:theme', id) } catch {}
  // Diagrams bake their colors in, so they are drawn again in the new theme.
  if (diagrams.size) repaintDiagrams()
}

// Theme tokens cascade on each sample. No probe nodes or layout reads.
function swatchHTML(id) {
  return `<span class="swatch" aria-hidden="true" data-theme="${id}"><i></i><i></i><i></i><i></i><i></i></span>`
}

// themeSel is the highlighted row. Moving it previews that theme; Escape puts the saved one back.
let themeSel = 0
function previewTheme() {
  const rows = [...document.querySelectorAll('#theme-list .th-row')]
  themeSel = Math.max(0, Math.min(themeSel, rows.length - 1))
  rows.forEach((r, i) => r.classList.toggle('sel', i === themeSel))
  if (rows[themeSel]) $('#theme-filter').setAttribute('aria-activedescendant', (rows[themeSel].id ||= 'th-opt-' + themeSel))
  const id = rows[themeSel]?.dataset.themeId
  if (!id) return
  document.documentElement.dataset.theme = id === 'system' ? (osLight.matches ? 'echo-paper' : 'echo-ink') : id
  rows[themeSel].scrollIntoView({ block: 'nearest' })
}

function renderThemes() {
  const q = $('#theme-filter').value.trim().toLowerCase()
  const cur = themeId()
  const item = (id, name, note, sw) => `<div class="rs-row th-row ${cur === id ? 'on' : ''}" role="option" aria-selected="${cur === id}" data-theme-id="${id}"><span class="rs-ok" aria-hidden="true">${cur === id ? CHECK_SVG : ''}</span>${swatchHTML(sw)}<span class="rs-name"><b>${esc(name)}</b></span><span class="rs-meta">${esc(note)}</span></div>`
  // Same names and order as the Settings grid: System, Dark, Light.
  const group = kind => {
    const list = THEMES.filter(t => t[2] === kind && (t[1] + ' ' + t[3]).toLowerCase().includes(q))
    return list.length ? `<h5 class="rs-h">${kind === 'light' ? 'Light' : 'Dark'}</h5>` + list.map(t => item(t[0], t[1], t[3], t[0])).join('') : ''
  }
  const system = !q || 'system'.includes(q) ? item('system', 'System', 'echo paper / ink', osLight.matches ? 'echo-paper' : 'echo-ink') : ''
  $('#theme-list').innerHTML = (system + group('dark') + group('light')) || '<div class="rs-empty">No theme matches.</div>'
  previewTheme()
}

async function setTheme(id) {
  state.config.theme = id
  applyTheme()
  if (themePopOpen()) renderThemes()
  try { await post('/api/config', { theme: id }) } catch (e) { notify({ kind: 'error', title: 'Could not save the theme', detail: e.message }) }
}

// The theme popover is a layer under the ⋯ button. Moving the highlight previews a theme; Esc puts the saved one back.
let themeLayer = null
const themePopOpen = () => !!themeLayer && !themeLayer.closed
function toggleThemes(open = !themePopOpen()) {
  if (!open) return void (themePopOpen() && O.closeLayer(themeLayer))
  if (themePopOpen()) return
  toggleRepoPop(false)
  placePop($('#theme-pop'), $('#more-open'), 'end')
  $('#theme-filter').value = ''
  themeSel = Math.max(0, ['system', ...THEMES.filter(t => t[2] === 'dark').map(t => t[0]), ...THEMES.filter(t => t[2] === 'light').map(t => t[0])].indexOf(themeId()))
  themeLayer = O.openLayer($('#theme-pop'), { focus: () => $('#theme-filter'), onClose: () => { themeLayer = null; applyTheme() } })
  renderThemes()
}

function setInspector(tab) {
  $('#insp').dataset.insp = tab
  T.toolsShown()
  document.querySelectorAll('.insp-switch button').forEach(b => { const on = b.dataset.insp === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on) })
  if (tab === 'log') renderInspLog()
  markRail()
}

// ---------- Git drawer ----------
// The Git panel floats over the review from the rail on the right, so the diff keeps the width until
// you ask for Git. Opening it on Commit with something staged puts the caret in the message.
const gitOpen = () => $('.desk').classList.contains('git-open')
const gitPinned = () => !!state.config.gitPinned
let gitOpener = null
function toggleGit(open = !gitOpen(), tab = '') {
  if (tab) setInspector(tab)
  if (open) revealCanvas()
  const opener = open ? document.activeElement : null
  if (open && !gitOpen()) gitOpener = opener
  const hadFocus = !open && document.activeElement?.closest('#git-panel')
  $('.desk').classList.toggle('git-open', open)
  markRail()
  syncGitScrim()
  syncSheets(opener)
  // Closing with focus inside the panel hands it back to whatever opened it (not to the top of the page).
  if (hadFocus && !compact.matches) { if (gitOpener?.isConnected) gitOpener.focus({ preventScroll: true }); else document.activeElement?.blur() }
  if (open && $('#insp').dataset.insp === 'commit' && changeTally().staged.length) $('#commit-message').focus({ preventScroll: true })
}
// Layout settings: the Git panel docked or as a drawer, and which side each panel sits on.
function applyLayout(changed = false) {
  const desk = $('.desk'), pinned = gitPinned()
  desk.classList.toggle('swap', !!state.config.swapPanels)
  desk.classList.toggle('no-rail', !state.config.showRail)
  fitGit()
  document.body.classList.toggle('git-shown-rail', !!state.config.showRail)
  // Choosing pin opens the panel and unpinning closes it; loading the page leaves it collapsed, pinned or not.
  if (changed) desk.classList.toggle('git-open', pinned)
  $('#git-pin').setAttribute('aria-pressed', pinned)
  $('#git-pin').title = pinned ? 'Unpin: let the Git panel float when there is little room' : 'Always dock the Git panel beside the review'
  markRail()
  if (settingsOpen()) renderSettings()
}
async function saveSetting(patch) {
  Object.assign(state.config, patch)
  try { await post('/api/config', patch); setStatus('Settings saved', 'ok') } catch (e) { setStatus(e.message, 'err') }
}

// Settings is a layer: overlay.js traps Tab, makes the page inert and hands focus back to the opener.
let settingsLayer = null
const settingsOpen = () => !!settingsLayer && !settingsLayer.closed
function closeSettings() { O.closeLayer(settingsLayer); settingsLayer = null }
function openSettings() {
  if (settingsOpen()) return
  if (helpOpen()) closeHelp()
  toggleThemes(false)
  settingsLayer = O.openLayer($('#settings'), {
    focus: () => $('#settings .set-body'),
    // Esc in the search box clears what was typed; the next Esc closes Settings.
    requestClose: layer => { const q = $('#settings-search'); if (document.activeElement === q && q.value) { q.value = ''; filterSettings() } else O.closeLayer(layer) },
  })
  $('#settings-search').value = ''
  filterSettings()
  renderSettings()
}
// Search across every pane: matching rows only, each under its pane's heading. An empty box restores the panes.
function filterSettings() {
  const q = $('#settings-search').value.trim()
  const n = St.applyFilter($('#settings .set-body'), q)
  const body = $('#settings .set-body')
  body.querySelector('.set-none')?.remove()
  if (q && !n) body.insertAdjacentHTML('beforeend', `<p class="set-none" role="status">No settings match “${esc(q)}”.</p>`)
  $('#settings .set-nav').toggleAttribute('data-muted', !!q)
  if (q) document.querySelectorAll('#settings .set-nav button').forEach(b => { b.classList.remove('on'); b.removeAttribute('aria-current') })
  else showSettingsPane($('#settings .set-nav .on')?.dataset.pane || state.settingsPane || 'appearance')
  body.scrollTop = 0
}
$('#settings-search').addEventListener('input', filterSettings)
function showSettingsPane(pane) {
  state.settingsPane = pane
  if ($('#settings-search').value) { $('#settings-search').value = ''; St.applyFilter($('#settings .set-body'), ''); $('#settings .set-body .set-none')?.remove() }
  $('#settings .set-body').scrollTop = 0
  document.querySelectorAll('#settings [data-pane]').forEach(el => {
    if (el.closest('.set-nav')) {
      const on = el.dataset.pane === pane
      el.classList.toggle('on', on)
      if (on) el.setAttribute('aria-current', 'page')
      else el.removeAttribute('aria-current')
    } else el.hidden = el.dataset.pane !== pane
  })
}
function renderSettings() {
  const cur = { gitPinned: gitPinned() ? '1' : '0', swapPanels: state.config.swapPanels ? '1' : '0', showRail: state.config.showRail ? '1' : '0', diffMode: state.config.diffMode }
  document.querySelectorAll('#settings [data-set]').forEach(b => {
    const on = cur[b.dataset.set] === b.dataset.val
    b.classList.toggle('on', on)
    b.setAttribute('aria-pressed', on)
  })
  $('#vim-mode').checked = !!state.config.vim // the palette can toggle it while Settings is closed
  // Plain settings: an element with data-cfg shows and edits the config key it names.
  document.querySelectorAll('#settings [data-cfg]').forEach(el => {
    let v = state.config[el.dataset.cfg]
    if (el.dataset.cfg === 'fontSize') v = Math.max(13, v || 13) // an older config can hold 11 or 12
    if (el.type === 'checkbox') el.checked = !!v
    else {
      el.value = v ?? ''
      if (el.tagName === 'SELECT' && el.selectedIndex === -1) el.selectedIndex = 0 // unset key: show the first option
    }
  })
  const selectedTheme = $('#set-themes').contains(document.activeElement) ? document.activeElement.dataset.themeId : null
  const id = themeId()
  const preview = sw => `<span class="theme-sample" data-theme="${sw}" aria-hidden="true"><i>−</i><i>+</i><b>fn</b> review()</span>`
  const card = (tid, name, sw) => `<button class="set-theme ${id === tid ? 'on' : ''}" aria-pressed="${id === tid}" data-theme-id="${tid}" title="${esc(name)}">${preview(sw)}<span>${esc(name)}</span></button>`
  const group = kind => `<h5>${kind === 'light' ? 'Light' : 'Dark'}</h5><div class="set-grid">${THEMES.filter(t => t[2] === kind).map(t => card(t[0], t[1], t[0])).join('')}</div>`
  $('#set-themes').innerHTML = `<div class="set-grid">${card('system', 'System', osLight.matches ? 'echo-paper' : 'echo-ink')}</div>` + group('dark') + group('light')
  if (selectedTheme) document.querySelector(`#set-themes [data-theme-id="${CSS.escape(selectedTheme)}"]`)?.focus({ preventScroll: true })
}

function markRail() {
  const tab = gitOpen() && $('#insp').dataset.insp
  document.querySelectorAll('#git-rail [data-open]').forEach(b => b.classList.toggle('on', b.dataset.open === tab))
  $('#git-toggle').setAttribute('aria-pressed', gitOpen())
}

// ---------- wiring ----------
const batchFor = (sec, path) => state.qsel.size > 1 && state.qsel.has(qkey(sec, path)) ? pickedIn(sec) : [path]
// Stage or unstage what a row's checkbox, Space or the selection bar means: the other side of this group.
function toggleStage(sec, paths, button) {
  if (sec === 'staged') unstage(paths)
  else stageIn(sec, paths, button)
}
// Hands focus to the next row in the group before it leaves, so keyboard staging walks down the list.
function keepQueueFocus(sec, paths) {
  const keys = queueRows().filter(r => r.dataset.sec === sec).map(r => r.dataset.k)
  const gone = new Set(paths.map(p => qkey(sec, p)))
  const left = keys.filter(k => !gone.has(k))
  const cur = keys.indexOf(state.queueFocusKey)
  const next = gone.has(state.queueFocusKey) || cur < 0 ? left.find(k => keys.indexOf(k) > cur) || left[left.length - 1] : ''
  if (next) state.queueFocusKey = next
  state.queueFocusIdx = Math.max(0, queueRows().findIndex(r => r.dataset.k === state.queueFocusKey))
}
function discardRows(sec, paths) {
  if (sec === 'work') return discard(paths, true)
  if (sec === 'staged') return discard(paths, false)
}
function openGroup(sec) {
  state.qClosed.delete(sec)
  renderQueue()
  const row = $(`#queue .qrow[data-sec="${sec}"]`)
  if (!row) return
  state.queueFocusKey = row.dataset.k
  queueRows().forEach(el => el.tabIndex = el === row ? 0 : -1)
  row.focus()
}

$('#queue').addEventListener('click', e => {
  const empty = e.target.closest('[data-qempty]')?.dataset.qempty
  if (empty === 'files') return setRail('files')
  if (empty === 'clear') { $('#file-filter').value = ''; return $('#file-filter').dispatchEvent(new Event('input')) }
  const act = e.target.closest('[data-act]')?.dataset.act
  const head = e.target.closest('.qhead')
  if (head) {
    const sec = head.dataset.sec
    if (act === 'stage-all') stageIn(sec, groupPaths(sec), e.target.closest('[data-act]'))
    else if (act === 'unstage-all') unstage(groupPaths(sec))
    else if (act === 'group-more') O.openMenu(e.target.closest('[data-act]'), [{ id: 'discard-all', label: 'Discard all unstaged changes…', danger: true, run: () => discardAll() }], { align: 'end', label: 'More actions for unstaged files' })
    else { state.qClosed.has(sec) ? state.qClosed.delete(sec) : state.qClosed.add(sec); renderQueue(); $(`#queue .qhead[data-sec="${sec}"] [data-qtoggle]`)?.focus() }
    return
  }
  const row = e.target.closest('.qrow')
  if (!row) return
  state.queueFocusKey = row.dataset.k
  const { path, sec } = row.dataset
  if (e.target.closest('.qcheck')) {
    e.preventDefault() // the list re-renders from the new status; the native toggle would only flicker
    const paths = batchFor(sec, path)
    keepQueueFocus(sec, paths)
    return toggleStage(sec, paths)
  }
  const batch = () => batchFor(sec, path)
  if (act === 'ours' || act === 'theirs') resolveWhole(batch(), act)
  else if (act === 'discard') discardRows(sec, batch())
  else if (act === 'open') openFile(path)
  else if (!pick(e, sec, path)) goTo(path, sec)
})
// Moving the pointer or focus onto a row lights the same file's other row (a partly staged file shows in both groups).
function markTwin(row) {
  const q = $('#queue')
  q.querySelectorAll('.qrow.twin').forEach(r => r.classList.remove('twin'))
  const twin = row?.dataset.twin
  if (twin) q.querySelector(`.qrow[data-k="${CSS.escape(qkey(twin, row.dataset.path))}"]`)?.classList.add('twin')
}
$('#queue').addEventListener('mouseover', e => markTwin(e.target.closest('.qrow')))
$('#queue').addEventListener('mouseleave', () => markTwin(null))
$('#queue').addEventListener('focusin', e => {
  const row = e.target.closest('.qrow')
  markTwin(row)
  if (row) { state.queueFocusKey = row.dataset.k; state.queueFocusIdx = queueRows().indexOf(row) }
})
$('#queue').addEventListener('focusout', e => { if (!$('#queue').contains(e.relatedTarget)) markTwin(null) })

function focusQueueRow(idx, rows = queueRows()) {
  if (!rows.length) return
  idx = Math.max(0, Math.min(rows.length - 1, idx))
  state.queueFocusKey = rows[idx].dataset.k
  state.queueFocusIdx = idx
  rows.forEach(el => el.tabIndex = el.dataset.k === state.queueFocusKey ? 0 : -1)
  rows[idx].focus()
}
$('#queue').addEventListener('keydown', e => {
  const row = e.target.closest('.qrow')
  if (!row || e.target !== row || e.altKey) return
  const rows = queueRows(), idx = rows.indexOf(row), { path, sec } = row.dataset
  if (idx < 0) return
  const stop = () => { e.preventDefault(); e.stopPropagation() }
  if (mod(e)) {
    if (e.key === 'Enter') { stop(); openFile(path) }
    else if (e.key.toLowerCase() === 'a') { // select the whole group the focus is in
      stop()
      state.qsel = new Set(rows.filter(r => r.dataset.sec === sec).map(r => r.dataset.k))
      state.qanchor = row.dataset.k
      markPicked()
    }
    return
  }
  const to = moveIndex(e.key, idx, rows.length)
  if (to >= 0) {
    stop()
    const target = rows[to]
    if (e.shiftKey && target.dataset.sec === sec) {
      const keys = rows.filter(r => r.dataset.sec === sec).map(r => r.dataset.k)
      if (!state.qanchor || !keys.includes(state.qanchor)) state.qanchor = row.dataset.k
      state.qsel = new Set(rangeKeys(keys, state.qanchor, target.dataset.k))
      markPicked()
    } else if (state.qsel.size) { state.qsel.clear(); state.qanchor = target.dataset.k; markPicked() }
    focusQueueRow(to, rows)
  } else if (e.key === ' ') {
    stop()
    const paths = batchFor(sec, path)
    keepQueueFocus(sec, paths)
    toggleStage(sec, paths)
  } else if (e.key === 'Enter') {
    stop()
    goTo(path, sec)
  } else if (e.key === 'Backspace' || e.key === 'Delete') {
    stop()
    const paths = batchFor(sec, path)
    keepQueueFocus(sec, paths)
    discardRows(sec, paths)
  }
})
$('#queue').addEventListener('dblclick', e => {
  const row = e.target.closest('.qrow')
  if (row && !e.target.closest('[data-act], .qcheck') && state.tree.some(f => f.path === row.dataset.path)) openFile(row.dataset.path)
})
$('#queue').addEventListener('contextmenu', e => {
  const row = e.target.closest('.qrow')
  if (!row) return
  e.preventDefault()
  const { path, sec } = row.dataset, c = state.changes.get(path)
  const paths = batchFor(sec, path)
  const many = paths.length > 1
  O.openMenu({ x: e.clientX, y: e.clientY }, [
    sec === 'staged' ? { label: 'Unstage', kbd: 'Space', run: () => unstage(paths) } : { label: sec === 'merge' ? 'Mark resolved (stage)' : 'Stage', kbd: 'Space', run: () => stageIn(sec, paths) },
    { label: 'Open diff', kbd: '↵', disabled: many, run: () => goTo(path, sec) },
    { label: 'Open in editor', kbd: '⌘↵', disabled: many, run: () => openFile(path) },
    ...(c?.code === '??' ? [{ label: 'Add intent to add (git add -N)', run: () => G.intentToAdd(paths) }] : []),
    { sep: true },
    { label: 'Stash these files…', run: () => G.stashFiles(withRenamed(paths, state.changes)) },
    { label: 'Add to .gitignore', run: () => G.ignorePaths(paths) },
    { label: 'Reveal in file manager', disabled: many, run: () => FO.reveal(path) },
    { label: 'Copy relative path', disabled: many, run: () => copyText(path) },
    { label: 'Copy file name', disabled: many, run: () => copyText(basename(path)) },
    ...(sec === 'work' ? [{ sep: true }, { label: c?.code === '??' ? 'Delete untracked file…' : 'Discard changes…', kbd: '⌫', danger: true, run: () => discard(paths, true) }]
      : sec === 'staged' ? [{ sep: true }, { label: 'Discard staged and unstaged changes (back to HEAD)…', kbd: '⌫', danger: true, run: () => discard(paths, false) }] : []),
  ], { head: many ? plural(paths.length, 'file') : basename(path) })
})
// The selection bar (a sibling of the list, overlaying its bottom edge).
$('#pickbar').addEventListener('click', async e => {
  const what = e.target.closest('[data-pick]')?.dataset.pick
  if (!what) return
  const sec = pickedSec(), paths = pickedIn(sec)
  if (what === 'clear') { state.qsel.clear(); markPicked(); return }
  if (what === 'note') { R.addFileNotes(paths); return }
  if (what === 'discard') { await discardRows(sec, paths); return }
  state.qsel.clear()
  keepQueueFocus(sec, paths)
  markPicked()
  if (what === 'stage') stage(paths)
  else unstage(paths)
})
$('#filter-clear').onclick = () => { $('#file-filter').value = ''; $('#file-filter').dispatchEvent(new Event('input')); $('#file-filter').focus() }
$('#file-filter').addEventListener('keydown', e => { if (e.key === 'Escape' && $('#file-filter').value) { e.preventDefault(); e.stopPropagation(); $('#filter-clear').click() } })
$('#search-input').oninput = () => scheduleSearch()
$('#search-input').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); scheduleSearch(0) } })
document.querySelectorAll('.search-opts button').forEach(b => b.onclick = () => {
  const on = state.search.opts[b.dataset.opt] = !state.search.opts[b.dataset.opt]
  b.setAttribute('aria-pressed', on)
  scheduleSearch(0)
  $('#search-input').focus()
})
$('#search-results').addEventListener('click', e => {
  const group = e.target.closest('.sgroup')
  if (group) {
    state.search.focusKey = group.dataset.k
    const c = state.search.closed, p = group.dataset.path
    c.has(p) ? c.delete(p) : c.add(p)
    return renderSearch()
  }
  const row = e.target.closest('.srow')
  if (row) { state.search.focusKey = row.dataset.k; openFile(row.dataset.path, { line: Number(row.dataset.line), find: state.search.ran }) }
})
// Search groups and match rows are keyboard rows, as in the Changes rail: arrows move,
// Enter/Space activates exactly as a click does (open the file at the match, or fold the
// file's group). Results rerun on status changes, and renderSearch restores focus by key.
function focusSearchRow(idx) {
  const rows = [...$('#search-results').querySelectorAll('.sgroup, .srow')]
  if (!rows.length) return
  idx = Math.max(0, Math.min(rows.length - 1, idx))
  state.search.focusKey = rows[idx].dataset.k
  rows.forEach(el => el.tabIndex = el.dataset.k === state.search.focusKey ? 0 : -1)
  rows[idx].focus()
}
$('#search-results').addEventListener('keydown', e => {
  if (e.altKey || e.metaKey || e.ctrlKey) return
  const el = e.target.closest('.srow') || e.target.closest('.sgroup')
  if (!el) return
  const rows = [...$('#search-results').querySelectorAll('.sgroup, .srow')]
  const idx = rows.indexOf(el)
  if (idx < 0) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
    e.preventDefault(); e.stopPropagation()
    focusSearchRow(e.key === 'ArrowDown' ? idx + 1 : e.key === 'ArrowUp' ? idx - 1 : e.key === 'Home' ? 0 : rows.length - 1)
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault(); e.stopPropagation()
    if (el.classList.contains('sgroup')) {
      const c = state.search.closed, p = el.dataset.path
      c.has(p) ? c.delete(p) : c.add(p)
      renderSearch()
    } else openFile(el.dataset.path, { line: Number(el.dataset.line), find: state.search.ran })
  }
})
// ---------- file menu ----------
// Right-click a tree row: copy its name or path, or start a new file beside it. A folder creates inside itself.
function openFileMenu(row, x, y) {
  const isDir = row.classList.contains('dir'), path = isDir ? row.dataset.dir : row.dataset.path
  const dir = isDir ? path : path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  const copy = text => async () => { try { await copyText(text); setStatus('Copied ' + text) } catch (e) { setStatus(e.message, 'err') } }
  O.openMenu({ x, y }, [
    { label: `New file${isDir ? ' in folder' : ' here'}…`, kbd: '⌘⌥N', run: () => fileAction('create', dir) },
    { label: 'New folder…', run: () => FO.newFolder(dir) },
    { sep: true },
    !isDir && { label: 'Open to the side', run: () => FO.openSide(path) },
    !isDir && { label: 'Open in default app', run: () => FO.openDefault(path) },
    !isDir && { label: 'Open in editor…', run: () => FO.openExternal(path) },
    { label: 'Reveal in file manager', run: () => FO.reveal(path) },
    { sep: true },
    { label: 'Rename or move…', run: () => FO.rename(path) },
    !isDir && { label: 'Duplicate…', run: () => FO.duplicate(path) },
    { label: 'Add to .gitignore', run: () => G.ignorePaths([path]) },
    { sep: true },
    { label: 'Copy name', run: copy(basename(path)) },
    { label: 'Copy relative path', run: copy(path) },
    { label: 'Copy absolute path', run: copy((state.status?.root || '').replace(/\/$/, '') + '/' + path) },
    { sep: true },
    { label: isDir ? 'Delete folder…' : 'Delete…', danger: true, run: () => FO.remove(path, isDir) },
  ], { head: basename(path) })
}
$('#tree').addEventListener('contextmenu', e => {
  const row = e.target.closest('.tnode')
  if (!row) return
  e.preventDefault()
  openFileMenu(row, e.clientX, e.clientY)
})

$('#tree').addEventListener('mousedown', e => {
  const r = e.target.closest('.tnode')
  if (r) state.treeFocusKey = r.dataset.k // a drag start never reaches the click handler
})
$('#tree').addEventListener('click', e => {
  const dir = e.target.closest('.tnode.dir')
  if (dir) { state.treeFocusKey = dir.dataset.k; return toggleDir(dir.dataset.dir) }
  const row = e.target.closest('.tnode')
  if (row) { state.treeFocusKey = row.dataset.k; state.selected = row.dataset.path; openFile(row.dataset.path) }
})
// The tree is a keyboard surface, as it is a mouse one: arrows move between the visible rows
// (one roving Tab stop), Enter or Space activates the focused row exactly as a click does,
// Right expands a folder, Left folds it or moves to its parent folder. Focus survives the
// re-renders a status tick causes (renderTree restores it by row key).
$('#tree').addEventListener('keydown', e => {
  if (e.altKey || e.metaKey || e.ctrlKey) return
  const row = e.target.closest?.('.tnode')
  if (!row) return
  const idx = treeRowKeys.indexOf(row.dataset.k)
  if (idx < 0) return
  const handled = () => { e.preventDefault(); e.stopPropagation() }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
    handled()
    focusTreeRow(e.key === 'ArrowDown' ? idx + 1 : e.key === 'ArrowUp' ? idx - 1 : e.key === 'Home' ? 0 : treeRowKeys.length - 1)
  } else if (e.key === 'Enter' || e.key === ' ') {
    handled()
    if (row.dataset.dir) toggleDir(row.dataset.dir).then(() => focusTreeKey(state.treeFocusKey))
    else { state.selected = row.dataset.path; openFile(row.dataset.path) }
  } else if (e.key === 'ArrowRight' && row.dataset.dir) {
    handled()
    if (row.querySelector('.tw')?.textContent !== '▾') toggleDir(row.dataset.dir).then(() => focusTreeKey(state.treeFocusKey))
  } else if (e.key === 'ArrowLeft') {
    handled()
    if (row.dataset.dir && row.querySelector('.tw')?.textContent === '▾') toggleDir(row.dataset.dir).then(() => focusTreeKey(state.treeFocusKey))
    else {
      const path = row.dataset.dir || row.dataset.path || ''
      const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
      if (parent) focusTreeKey('d:' + parent)
    }
  }
})
$('#diff').addEventListener('click', e => {
  if (e.altKey) {
    const cell = e.target.closest('.tx[data-l]'), sec = cell?.closest('.dfile'), hunk = cell?.closest('.hunk')
    const f = sec && state.diffFiles[+sec.dataset.i]
    if (f && hunk) { e.preventDefault(); return R.noteAt(f, +hunk.dataset.h, f.hunks[+hunk.dataset.h].lines[+cell.dataset.l]) }
  }
  if (R.handleDiffClick(e)) return
  const sec = e.target.closest('.dfile')
  if (!sec) return
  const i = +sec.dataset.i, f = state.diffFiles[i]
  const act = e.target.closest('[data-act]')?.dataset.act
  if (act === 'open') openFile(f.path, { fromReview: true })
  else if (act === 'stage') { stage([f.path]); advanceFrom(i) }
  else if (act === 'unstage') unstage([f.path])
  else if (act === 'discard') discard([f.path], scope() === 'worktree')
  else if (act === 'more') fileMenu(i, e.target.closest('[data-act]'))
  else if (act === 'note') R.addFileNote(f.path)
  else if (act === 'unfold') toggleFold(i)
  else if (e.target.closest('.dfile-head')) toggleFold(i)
})
// What a file header keeps out of sight: opening it, its history, more context, and discarding.
function fileMenu(i, anchor) {
  const f = state.diffFiles[i]
  O.openMenu(anchor, [
    !f.isDeleted && { label: 'Open file', kbd: 'o', run: () => openFile(f.path, { fromReview: true }) },
    state.status?.git && { label: 'File history', run: () => openFileHistory(f.path) },
    R.canExpand(f) && { label: 'Expand all context', kbd: 'e', run: () => R.expandAll(f) },
    { label: 'Copy path', run: () => copyText(f.path) },
  ], { align: 'end', label: 'File actions' })
}
$('#diff').addEventListener('click', e => {
  const act = e.target.closest('[data-empty]')?.dataset.empty
  if (act === 'sync') gitAction({ action: upstream() ? 'sync' : 'publish' })
  else if (act === 'log') setMode('log')
  else if (act === 'clear') { clearDiffFilter(); $('#diff-filter').focus() }
  else if (act === 'commit') { $('.desk').classList.remove('no-tree'); setRail('changes'); $('#commit-message').focus() }
  else if (act === 'stage-all') stage([...state.changes].filter(([, c]) => c.work && !conflicted(c)).map(([p]) => p), e.target.closest('button'), 'stage-all')
})
$('#diff').addEventListener('dblclick', e => {
  const cell = e.target.closest('.tx[data-n]')
  const f = cell && state.diffFiles[+cell.closest('.dfile').dataset.i]
  if (!f || f.isDeleted) return
  window.getSelection()?.removeAllRanges()
  openAtLine(f.path, +cell.dataset.n)
})
let scrollFrame
$('#diff').addEventListener('scroll', () => { cancelAnimationFrame(scrollFrame); scrollFrame = requestAnimationFrame(() => { renderNear(); updateCurrent() }) })
$('#tabs').addEventListener('contextmenu', e => {
  const el = e.target.closest('.tab')
  if (!el) return
  e.preventDefault()
  const i = +el.dataset.i, t = state.tabs[i]
  popMenu([
    { label: 'Close', run: () => closeTab(i) },
    { label: 'Close others', run: async () => { for (let k = state.tabs.length - 1; k >= 0; k--) if (state.tabs[k] !== t) await closeTab(k) } },
    { sep: true },
    { label: 'Open to the side', run: () => FO.openSide(t.path) },
    { label: 'Open in editor…', run: () => FO.openExternal(t.path) },
    { label: 'Reveal in file manager', run: () => FO.reveal(t.path) },
    { label: 'Copy path', run: () => copyText(t.path) },
  ], e.clientX, e.clientY, basename(t.path))
})
$('#highlight').addEventListener('click', e => {
  const r = e.target.closest('[data-recent]')
  if (r) return openFile(r.dataset.recent)
  if (e.target.closest('[data-open-ext]') && activeTab()) FO.openDefault(activeTab().path)
})
const lineAtCaret = () => { const ed = $('#editor'); return ed.classList.contains('active') ? ed.value.slice(0, ed.selectionStart).split('\n').length : 0 }
$('#tabs').addEventListener('click', e => {
  const close = e.target.closest('[data-close]')
  if (close) return closeTab(+close.dataset.close)
  const tab = e.target.closest('.tab')
  if (tab) activateTab(+tab.dataset.i)
})
$('#tabs').addEventListener('auxclick', e => {
  const tab = e.target.closest('.tab')
  if (tab && e.button === 1) { e.preventDefault(); closeTab(+tab.dataset.i) }
})
$('#tabs').addEventListener('keydown', e => {
  const tab = e.target.closest('.tab')
  if (!tab || e.target !== tab || e.metaKey || e.altKey || e.ctrlKey) return
  const i = +tab.dataset.i, to = EC.nextTab(i, state.tabs.length, e.key)
  if (to >= 0) { e.preventDefault(); activateTab(to); $('#tabs .tab[tabindex="0"]')?.focus() }
  else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activateTab(i) }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); closeTab(i) }
})
document.querySelectorAll('#md-switch button').forEach(b => b.onclick = () => setPreview(b.dataset.md === 'preview'))
$('#md').addEventListener('click', e => {
  const a = e.target.closest('a[href]')
  if (!a) return
  e.preventDefault()
  const href = a.getAttribute('href'), tab = activeTab()
  if (href.startsWith('#')) return scrollToAnchor(href)
  if (/^(https?|mailto):/i.test(href)) return window.open(href, '_blank', 'noopener')
  const [p, hash] = href.split('#')
  let rel
  try { rel = resolvePath(tab.path, decodeURIComponent(p.split('?')[0])) } catch {}
  if (!rel) return setStatus(`Can't open ${href}`, 'err')
  openFile(rel).then(() => { if (hash && activeTab()?.path === rel) scrollToAnchor(hash) })
})
$('#md').addEventListener('scroll', () => { const t = activeTab(); if (t?.preview) t.mdScroll = $('#md').scrollTop })
$('#banner').addEventListener('click', async e => {
  const act = e.target.closest('[data-banner]')?.dataset.banner
  const tab = activeTab()
  if (!act || !tab) return
  if (act === 'close') closeTab(state.active)
  if (act === 'reload') { try { await reloadTab(tab); renderTabs(); renderEditor(); setStatus('took disk version of ' + tab.path) } catch (err) { setStatus(err.message, 'err') } }
  if (act === 'overwrite') saveFile(true)
})
document.querySelectorAll('.mode-switch button').forEach(b => b.onclick = () => setMode(b.dataset.mode))
document.querySelectorAll('.rail-switch button').forEach(b => b.onclick = () => setRail(b.dataset.rail))
document.querySelectorAll('.insp-switch button').forEach(b => b.onclick = () => setInspector(b.dataset.insp))
// The Sync tab's sections start open; each one then comes back the way it was last left.
const FOLD_KEY = storeKey('echo:folds')
const folds = (() => { try { return JSON.parse(localStorage.getItem(FOLD_KEY)) || {} } catch { return {} } })()
document.querySelectorAll('details[data-fold]').forEach(d => {
  d.open = folds[d.dataset.fold] ?? true
  d.addEventListener('toggle', () => {
    folds[d.dataset.fold] = d.open
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(folds)) } catch {}
  })
})
$('#search-open').onclick = () => openPalette()
$('#search-contents').onclick = () => { const q = $('#file-filter').value.trim(); setRail('search'); if (q) { $('#search-input').value = q; scheduleSearch(0) } $('#search-input').focus() }

// The "⋯" menu holds secondary controls and mobile overflow actions, keeping the top bar quiet.
$('#more-open').onclick = e => {
  e.stopPropagation()
  // Labels and shortcuts come from the command registry; a row here only chooses the words and the order.
  const cmd = (id, label) => { const c = commands({ surface: 'menu' }).find(x => x.id === id); return c && { label: label || c.title, kbd: c.kbd, run: c.run } }
  O.openMenu(e.currentTarget, [
    { heading: 'View' },
    cmd('view.theme', 'Theme…'), cmd('view.settings', 'Settings'), cmd('view.help', 'Keyboard shortcuts'),
    ...(compact.matches ? [cmd('view.git', 'Git panel'), { label: 'Branches…', run: () => toggleBranchPop(true) }] : []),
    { sep: true },
    { heading: 'Go' },
    cmd('nav.file', 'Go to file'), cmd('nav.commands', 'Command palette'), cmd('nav.repo', 'Switch repository'),
    { sep: true },
    { heading: 'Git' },
    cmd('git.fetch'),
    { sep: true },
    { label: 'Stop all echo processes…', danger: true, run: () => stopRepo(0, true) },
  ], { align: 'end', label: 'More' })
}

// View options: what the toolbar has no room for at this width, then whitespace, wrapping, word marks, renames,
// the change map and which files to show.
$('#view-open').onclick = e => {
  e.stopPropagation()
  const shown = sel => !!$(sel).offsetParent
  const cfg = (k, label) => ({ label, checked: state.config[k] !== false, run: () => { const was = state.config[k]; state.config[k] = was === false; post('/api/config', { [k]: state.config[k] }).catch(e => { state.config[k] = was; setStatus(e.message, 'err') }); for (const f of state.diffAll || []) for (const h of f.hunks) h.colored = false; loadDiff() } })
  const status = [['all', 'All files'], ['new', 'New'], ['modified', 'Modified'], ['deleted', 'Deleted'], ['renamed', 'Renamed'], ['noted', 'With notes']]
    .map(([v, label]) => ({ label, checked: $('#diff-status').value === v, radioGroup: 'status', run: () => { const sel = $('#diff-status'); sel.value = v; sel.dispatchEvent(new Event('change')) } }))
  O.openMenu(e.currentTarget, [
    !shown('#view-seg') && { heading: 'Review by' },
    !shown('#view-seg') && { label: 'Hunks', radioGroup: 'view', checked: !state.fileView, run: () => setFileView(false) },
    !shown('#view-seg') && { label: 'Whole files', radioGroup: 'view', checked: state.fileView, run: () => setFileView(true) },
    !shown('#view-seg') && { sep: true },
    !stackedOnly.matches && !shown('.layout-switch') && { heading: 'Layout' },
    !stackedOnly.matches && !shown('.layout-switch') && { label: 'Stacked', radioGroup: 'layout', checked: state.config.diffMode !== 'split', run: () => setDiffMode('unified') },
    !stackedOnly.matches && !shown('.layout-switch') && { label: 'Split', radioGroup: 'layout', checked: state.config.diffMode === 'split', run: () => setDiffMode('split') },
    !stackedOnly.matches && !shown('.layout-switch') && { sep: true },
    { heading: 'Diff' },
    { label: 'Hide whitespace changes', checked: !!$('#ignore-ws').checked, run: () => { $('#ignore-ws').checked = !$('#ignore-ws').checked; loadDiff() } },
    { label: 'Wrap long lines', checked: !!state.wrap, run: () => { const b = $('#word-wrap'); b.checked = !b.checked; b.dispatchEvent(new Event('change')) } },
    cfg('wordDiff', 'Mark changed words'),
    cfg('renames', 'Detect renames'),
    { label: 'Change map', checked: state.config.trace !== false, run: async () => { await saveSetting({ trace: state.config.trace === false }); renderTrace() } },
    { sep: true },
    { heading: 'Show' },
    ...status,
    !shown('#diff-collapse') && { sep: true },
    !shown('#diff-collapse') && { label: $('#diff-collapse').dataset.open ? 'Collapse all files' : 'Expand all files', run: () => $('#diff-collapse').click() },
    !shown('#file-nav') && { label: 'Previous file', kbd: 'p', run: () => stepFile(-1) },
    !shown('#file-nav') && { label: 'Next file', kbd: 'n', run: () => stepFile(1) },
  ], { align: 'end', label: 'View options' })
}
$('#theme-open').onclick = e => { e.stopPropagation(); toggleThemes() }
$('#theme-filter').oninput = () => { themeSel = 0; renderThemes() }
$('#theme-filter').addEventListener('keydown', e => {
  const rows = document.querySelectorAll('#theme-list .th-row')
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length) {
    e.preventDefault()
    themeSel = (themeSel + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length
    previewTheme()
  } else if (e.key === 'Enter' && rows[themeSel]) { e.preventDefault(); const id = rows[themeSel].dataset.themeId; setTheme(id); toggleThemes(false) }
})
$('#theme-list').addEventListener('mousemove', e => {
  const row = e.target.closest('.th-row'), rows = [...document.querySelectorAll('#theme-list .th-row')], i = rows.indexOf(row)
  if (i >= 0 && i !== themeSel) { themeSel = i; previewTheme() }
})
$('#theme-list').onclick = e => { const t = e.target.closest('[data-theme-id]'); if (t) { setTheme(t.dataset.themeId); toggleThemes(false) } }
osLight.addEventListener('change', () => { applyTheme(); if (themePopOpen()) renderThemes(); if (settingsOpen()) renderSettings() })
// Clicks inside commit details, shared by the History tab and the Log view. Returns false if unhandled.
// Soft reset backs the branch up and keeps the undone work staged, but it rewrites history, so it asks.
async function resetHere(hash) {
  let p
  try { p = await api('/api/reset/preview?hash=' + encodeURIComponent(hash)) } catch (e) { return setStatus(e.message, 'err') }
  const list = p.undone.map(l => `<li class="mono">${esc(l)}</li>`).join('') + (p.count > p.undone.length ? `<li class="faint">and ${p.count - p.undone.length} more</li>` : '')
  const pushed = p.pushed ? `<p class="note">${plural(p.pushed, 'of these commit')} already on the remote, so pushing the branch afterwards needs a force push.</p>` : ''
  const ok = await ask({
    title: `Move ${p.branch} back to ${hash.slice(0, 7)}?`, tone: 'warn', ok: 'Reset',
    html: `<p>${plural(p.count, 'commit')} will be undone. ${p.count === 1 ? 'Its' : 'Their'} changes stay staged, and the reflog keeps the old tip.</p><ul class="undone">${list}</ul>${pushed}`,
  })
  if (ok) await gitAction({ action: 'reset:soft', from: hash })
}

// A merge commit has no single "before", so ask which parent is the mainline to keep.
async function revertCommit(hash) {
  const body = { action: 'revert', from: hash }
  let d = state.details.get(hash)
  if (!d || d.error) {
    try { d = await api('/api/commit?hash=' + encodeURIComponent(hash)) } catch (e) { return setStatus(e.message, 'err') }
  }
  if (d.parents.length > 1) {
    const n = await ask({
      title: 'Revert a merge commit', ok: 'Revert',
      html: `<p>Choose the parent to keep as the mainline; the changes the merge brought in from the others are undone.</p><ul class="undone">${d.parents.map((p, i) => `<li class="mono">${i + 1} · ${esc(p.slice(0, 7))}${i === 0 ? ' <span class="faint">usually the branch you merged into</span>' : ''}</li>`).join('')}</ul>`,
      input: { label: 'Mainline parent', value: '1' },
    })
    if (!n) return
    body.parent = +n
  }
  await gitAction(body)
}

const commitAct = (act, hash) => ({
  reset: () => G.resetChoice(hash, resetHere), revert: () => revertCommit(hash), pick: () => G.cherryPick(hash),
  branch: () => G.newBranchAt(hash), irebase: () => ctx.rebaseUI?.(hash + '^'),
}[act]?.())

// Right-click a file in a commit: view it as it was, or put that version back in the working tree.
function commitFileContext(e, hash, inLog) {
  const row = e.target.closest('.tnode[data-cfile]')
  if (!row || !hash) return false
  e.preventDefault()
  const path = row.dataset.cfile
  popMenu([
    { label: 'Show this file in the diff', run: () => { state.fromLog = inLog; goCommitFile(hash, path).then(() => { state.fromLog = inLog; if (inLog) showInspLog() }) } },
    { label: 'View the file at this commit', run: () => viewAtCommit(hash, path) },
    { label: 'Show history of this file', run: () => openFileHistory(path) },
    { sep: true },
    { label: 'Restore it to the working tree…', danger: true, run: () => restoreFromCommit(hash, path) },
  ], e.clientX, e.clientY, basename(path))
  return true
}

async function viewAtCommit(hash, path) {
  try {
    const d = await api(`/api/file?path=${encodeURIComponent(path)}&rev=${encodeURIComponent(hash)}`)
    if (!d.exists) return setStatus(`${path} does not exist at ${hash.slice(0, 7)}`, 'err')
    const m = await import('./ui.js')
    m.openModal({ title: `${basename(path)} @ ${hash.slice(0, 7)}`, wide: true, body: `<pre class="diff-text">${d.binary ? 'Binary file' : esc(d.content)}</pre>`, actions: [{ label: 'Close' }] })
  } catch (e) { setStatus(e.message, 'err') }
}

async function restoreFromCommit(hash, path) {
  const ok = await ask({ title: `Restore ${basename(path)}`, tone: 'warn', ok: 'Restore', html: `<p>The working-tree copy of <b>${esc(path)}</b> becomes the version from <span class="mono">${esc(hash.slice(0, 7))}</span>. What is there now is snapshotted first, so ⌘⇧P → Restore the last discard can bring it back.</p>` })
  if (ok) gitAction({ action: 'restore:file', from: hash, paths: [path] })
}

function commitContext(e, hash, subject) {
  e.preventDefault()
  G.commitMenu(hash, subject, e.clientX, e.clientY, {
    isHead: hash === state.status?.head,
    diff: () => showCommitDiff(hash, hash.slice(0, 7)), revert: () => revertCommit(hash), soft: resetHere,
    irebase: () => ctx.rebaseUI?.(hash + '^'), compare: () => ctx.compareUI?.('HEAD', hash),
  })
}
$('#log-detail').addEventListener('contextmenu', e => commitFileContext(e, state.log.sel, true))
$('#log-rows').addEventListener('contextmenu', e => { const r = e.target.closest('.lrow'); if (r) commitContext(e, r.dataset.hash, r.querySelector('.ltext')?.textContent || '') })
$('#history').addEventListener('contextmenu', e => { if (commitFileContext(e, e.target.closest('.c-detail')?.previousElementSibling?.dataset.hash)) return; const r = e.target.closest('.commit-row'); if (r) commitContext(e, r.dataset.hash, r.title.split('\n')[0]) })

function detailClick(e, hash, inLog) {
  const t = e.target, hit = sel => t.closest(sel)
  if (hit('[data-act]')) {
    const b = hit('[data-act]')
    if (!b.disabled) commitAct(b.dataset.act, hash)
  } else if (hit('[data-copy]')) {
    const b = hit('[data-copy]')
    copyText(b.dataset.copy).then(() => {
      b.textContent = 'Copied'
      setTimeout(() => { b.textContent = 'Copy' }, 1200)
    }, err => setStatus('Could not copy the commit id: ' + err.message, 'err'))
  } else if (hit('[data-go]')) {
    const p = hit('[data-go]').dataset.go
    const list = inLog ? state.log.commits : state.hist.commits
    if (!list.some(c => c.hash === p)) showCommitDiff(p, p.slice(0, 7))
    else if (inLog) selectLog(p, true)
    else if (state.expanded !== p) selectCommit(p)
  } else if (hit('[data-cdir]')) {
    state.cfileFocusKey = hit('[data-cdir]').dataset.k
    const key = hash + ':' + hit('[data-cdir]').dataset.cdir
    state.cdirClosed.has(key) ? state.cdirClosed.delete(key) : state.cdirClosed.add(key)
    paintDetail(hash)
  } else if (hit('[data-cfile]')) {
    state.cfileFocusKey = hit('[data-cfile]').dataset.k
    document.querySelectorAll('.c-files .tnode.active').forEach(n => n.classList.remove('active'))
    hit('[data-cfile]').classList.add('active')
    state.cfileOpen = hash + ':' + hit('[data-cfile]').dataset.cfile
    state.fromLog = inLog
    goCommitFile(hash, hit('[data-cfile]').dataset.cfile).then(() => { state.fromLog = inLog; if (inLog) showInspLog() })
  } else if (hit('[data-diff]')) openLogDiff()
  else return false
  return true
}
// A commit detail's file rows are keyboard rows, as in the Files tree: arrows move between
// folders and files (one roving Tab stop per detail), and Enter/Space activates exactly as
// a click does by running the same detailClick — fold the folder, or open the file's diff.
// Focus is restored by key in paintDetail/paintLogDetail after the repaint a fold causes.
document.addEventListener('keydown', e => {
  if (e.altKey || e.metaKey || e.ctrlKey) return
  const row = e.target.closest?.('.c-files .tnode')
  if (!row) return
  const box = row.closest('.c-files')
  const rows = [...box.querySelectorAll('.tnode')]
  const idx = rows.indexOf(row)
  if (idx < 0) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
    e.preventDefault(); e.stopPropagation()
    const j = Math.max(0, Math.min(rows.length - 1, e.key === 'ArrowDown' ? idx + 1 : e.key === 'ArrowUp' ? idx - 1 : e.key === 'Home' ? 0 : rows.length - 1))
    state.cfileFocusKey = rows[j].dataset.k
    rows.forEach(el => el.tabIndex = el.dataset.k === state.cfileFocusKey ? 0 : -1)
    rows[j].focus()
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault(); e.stopPropagation()
    const hash = row.closest('.c-detail')?.previousElementSibling?.dataset.hash || state.log.sel
    detailClick(e, hash, !!row.closest('#insp-log, #log-detail'))
  }
})
$('#history').addEventListener('click', e => {
  const hash = e.target.closest('.c-detail')?.previousElementSibling?.dataset.hash
  if (hash && detailClick(e, hash, false)) return
  const row = e.target.closest('.commit-row')
  if (row) selectCommit(row.dataset.hash, row.dataset.short)
})
$('#log-detail').addEventListener('click', e => detailClick(e, state.log.sel, true))
$('#insp-log').addEventListener('click', e => {
  const hash = e.target.closest('.c-detail')?.previousElementSibling?.dataset.hash
  if (hash && detailClick(e, hash, true)) return
  const row = e.target.closest('.commit-row')
  if (!row || row.dataset.hash === state.log.sel) return
  selectLog(row.dataset.hash)
})
// Commit rows are keyboard rows: one Tab stop (roving tabindex), arrows move between rows,
// Enter or Space activates the focused row exactly as a click does. The full Log already had
// this through stepLog; the History tab and this side log had no keyboard path at all.
function commitRowKeys(e, activate) {
  const row = e.target.closest?.('.commit-row')
  if (!row || e.target !== row) return
  const rows = [...e.currentTarget.querySelectorAll('.commit-row')]
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); activate(row); return }
  const j = { ArrowDown: rows.indexOf(row) + 1, ArrowUp: rows.indexOf(row) - 1, Home: 0, End: rows.length - 1 }[e.key]
  if (j === undefined) return
  e.preventDefault(); e.stopPropagation()
  const t = rows[Math.max(0, Math.min(rows.length - 1, j))]
  rows.forEach(r => r.tabIndex = -1)
  t.tabIndex = 0
  t.focus()
}
$('#history').addEventListener('keydown', e => commitRowKeys(e, r => selectCommit(r.dataset.hash, r.dataset.short)))
$('#insp-log').addEventListener('keydown', e => commitRowKeys(e, r => { if (r.dataset.hash !== state.log.sel) selectLog(r.dataset.hash) }))
// A click only selects the commit and shows its details, as in History; a click on one of its files opens
// that file's diff, and Esc comes back to the Log.
$('#log-rows').addEventListener('click', e => {
  if (e.target.closest('[data-log-retry]')) return loadLog()
  const r = e.target.closest('.lrow'); if (r) selectLog(r.dataset.hash)
})
// On a narrow window the bar is one row (search, ref, Filters); Author and Path move into the Filters row.
{
  const mq = matchMedia('(max-width: 700px)')
  const place = () => {
    const extra = $('#log-extra'), more = $('#log-more')
    for (const id of ['#log-author', '#log-path']) {
      const el = $(id)
      if (mq.matches) { if (el.parentNode !== extra) extra.insertBefore(el, extra.firstChild) }
      else if (el.parentNode !== more.parentNode) more.parentNode.insertBefore(el, more)
    }
    if (mq.matches) extra.insertBefore($('#log-author'), $('#log-path'))
  }
  mq.addEventListener('change', () => { place(); if (state.log.loaded) renderLog() }); place()
}
$('#log-rows').addEventListener('scroll', () => {
  const v = $('#log-rows'), L = state.log
  if (L.more && !L.loading && v.scrollTop + v.clientHeight > v.scrollHeight - 600) loadLog(true)
})
$('#log-more').onclick = () => {
  const open = $('#log-more').getAttribute('aria-expanded') !== 'true'
  $('#log-more').setAttribute('aria-expanded', open)
  $('#log-extra').hidden = !open
}
// Clear filters resets every filter the bar and the Filters row hold (search, ref, author, path, dates, merges).
$('#log-clear').onclick = () => {
  for (const id of ['#log-q', '#log-author', '#log-path', '#log-since', '#log-until', '#log-merges']) $(id).value = ''
  $('#log-ref').value = 'all'
  loadLog(); renderBranches()
}
// The badge counts every active filter: search, ref, author, path, dates and merges.
const logFilterCount = () => ['#log-q', '#log-author', '#log-path', '#log-since', '#log-until', '#log-merges'].filter(id => $(id).value.trim()).length + ($('#log-ref').value && $('#log-ref').value !== 'all' ? 1 : 0)
let logTimer
for (const id of ['#log-q', '#log-author', '#log-path', '#log-since', '#log-until', '#log-merges']) $(id).addEventListener('input', () => { clearTimeout(logTimer); logTimer = setTimeout(() => loadLog(), 250) })
$('#log-ref').onchange = () => { loadLog(); renderBranches() }
$('#branches').addEventListener('click', e => {
  const cp = e.target.closest('[data-copyref]')
  if (cp) return copyRef(cp)
  const dir = e.target.closest('[data-bdir]')
  if (dir) {
    state.branchFocusKey = dir.dataset.k
    const k = dir.dataset.bdir
    state.bClosed.has(k) ? state.bClosed.delete(k) : state.bClosed.add(k)
    return renderBranches()
  }
  const row = e.target.closest('.bref')
  if (!row) return
  state.branchFocusKey = row.dataset.k
  if (e.target.closest('[data-more]')) return openRefMenu(row.dataset.ref, row.dataset.kind, e.target.closest('[data-more]'))
  if (state.mode !== 'log') setMode('log').then(() => setLogRef(row.dataset.ref))
  else setLogRef(row.dataset.ref)
})
// The Branches rail's rows are keyboard rows too, with the same roving Tab stop as the
// Files tree: arrows move, Enter/Space activates exactly as a click does (fold a section
// or folder, filter the Log by a ref). The copy and ⋯ buttons inside a row are real
// buttons and keep their native behavior.
function focusBranchRow(idx) {
  const rows = [...$('#branches').querySelectorAll('.tnode')]
  if (!rows.length) return
  idx = Math.max(0, Math.min(rows.length - 1, idx))
  state.branchFocusKey = rows[idx].dataset.k
  rows.forEach(el => el.tabIndex = el.dataset.k === state.branchFocusKey ? 0 : -1)
  rows[idx].focus()
}
$('#branches').addEventListener('keydown', e => {
  if (e.altKey || e.metaKey || e.ctrlKey) return
  const row = e.target.closest?.('.tnode')
  if (!row || e.target.closest('button')) return
  const rows = [...$('#branches').querySelectorAll('.tnode')]
  const idx = rows.indexOf(row)
  if (idx < 0) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
    e.preventDefault(); e.stopPropagation()
    focusBranchRow(e.key === 'ArrowDown' ? idx + 1 : e.key === 'ArrowUp' ? idx - 1 : e.key === 'Home' ? 0 : rows.length - 1)
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault(); e.stopPropagation()
    if (row.dataset.bdir) {
      const k = row.dataset.bdir
      state.bClosed.has(k) ? state.bClosed.delete(k) : state.bClosed.add(k)
      renderBranches()
    } else if (row.classList.contains('bref')) {
      if (state.mode !== 'log') setMode('log').then(() => setLogRef(row.dataset.ref))
      else setLogRef(row.dataset.ref)
    }
  }
})
$('#branches').addEventListener('contextmenu', e => {
  const row = e.target.closest('.bref')
  if (!row || row.dataset.kind === 'view') return
  e.preventDefault()
  openRefMenu(row.dataset.ref, row.dataset.kind, row)
})
$('#branch').onclick = e => { e.stopPropagation(); toggleBranchPop() }
$('#bp-copy').innerHTML = COPY_ICON
$('#bp-copy').onclick = e => { e.stopPropagation(); copyRef(e.currentTarget) }
$('#bp-acts').addEventListener('click', e => {
  const b = e.target.closest('.bp-act')
  if (b) gitAction({ action: b.id.slice(3) }, b)
})
$('#repo').onclick = e => { e.stopPropagation(); toggleRepoPop() }
$('#repo-filter').oninput = () => { repoSel = 0; renderRepoPop() }
$('#repo-filter').addEventListener('keydown', e => {
  const list = repoMatches()
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && list.length) {
    e.preventDefault()
    repoSel = (repoSel + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length
    renderRepoPop()
  } else if (e.key === 'Enter' && list[repoSel]) { e.preventDefault(); switchRepo(list[repoSel].key, mod(e)) }
  else if (e.key === 'Delete' && list[repoSel] && list[repoSel].key !== hereKey()) { e.preventDefault(); stopRepo(list[repoSel].port, false) }
})
$('#repo-list').addEventListener('mousemove', e => {
  const row = e.target.closest('.rs-row')
  if (row && +row.dataset.i !== repoSel) {
    repoSel = +row.dataset.i
    $('#repo-list .sel')?.classList.remove('sel')
    row.classList.add('sel')
    $('#repo-filter').setAttribute('aria-activedescendant', row.id)
  }
})
$('#repo-pop').addEventListener('click', e => {
  const stop = e.target.closest('[data-repo-stop]')
  if (stop) { e.stopPropagation(); e.preventDefault(); return stopRepo(+stop.dataset.repoStop, false) }
  const row = e.target.closest('.rs-row')
  if (row) switchRepo(row.dataset.key, mod(e))
})
$('#branch-filter').oninput = () => { branchSel = 0; renderBranchPop() }
$('#branch-filter').addEventListener('keydown', e => {
  // Combobox: the filter keeps focus, arrows move the highlight, Enter switches to the row, ⌘Enter opens its menu.
  const row = document.querySelectorAll('#branch-list .bp-row')[branchSel]
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setBranchSel(branchSel + (e.key === 'ArrowDown' ? 1 : -1)) }
  else if (e.key === 'Enter' && row) {
    e.preventDefault()
    if (mod(e)) openRefMenu(row.dataset.ref, row.dataset.kind, row.querySelector('.go'))
    else checkoutRef(row.dataset.ref, row.dataset.kind)
  }
})
$('#branch-list').addEventListener('mousemove', e => {
  const row = e.target.closest('.bp-row')
  if (row && +row.dataset.i !== branchSel) setBranchSel(+row.dataset.i)
})
$('#branch-list').addEventListener('click', e => {
  const cp = e.target.closest('[data-copyref]')
  if (cp) return copyRef(cp)
  const row = e.target.closest('.bp-row')
  if (!row) return
  if (e.target.closest('[data-more]')) openRefMenu(row.dataset.ref, row.dataset.kind, e.target.closest('[data-more]'))
  else checkoutRef(row.dataset.ref, row.dataset.kind)
})
$('#bp-new').onclick = newBranchHere
document.addEventListener('click', e => {
  if (!e.target.isConnected || e.target.closest('.menu')) return
  })
// Only these two stash verbs are reachable from a row, whatever data-act the markup carries.
// A Map, not an object, so a key like "constructor" cannot reach the prototype.
const STASH_ACT = new Map([['apply', 'stash:apply'], ['pop', 'stash:pop'], ['drop', 'stash:drop']])
$('#stashes').addEventListener('click', async e => {
  const b = e.target.closest('button[data-ref]')
  const stashDo = async (act, ref) => {
    if (act === 'show') return G.stashShow(ref)
    if (act === 'stbranch') return G.stashBranch(ref)
    const action = STASH_ACT.get(act)
    if (!action) return
    if (act === 'drop' && !await ask({ title: 'Drop this stash', tone: 'danger', ok: 'Drop', html: `<p><b>${esc(ref)}</b> is removed. Its changes can only be recovered from the reflog.</p>` })) return
    gitAction({ action, stashRef: ref })
  }
  if (b?.dataset.act === 'more') {
    const ref = b.dataset.ref
    return O.openMenu(b, [
      { label: 'Pop (apply and drop)', run: () => stashDo('pop', ref) },
      { label: 'New branch from stash…', run: () => stashDo('stbranch', ref) },
      { sep: true },
      { label: 'Drop…', danger: true, run: () => stashDo('drop', ref) },
    ], { align: 'end', label: `Actions for ${ref}` })
  }
  if (b) stashDo(b.dataset.act, b.dataset.ref)
})

$('#editor').addEventListener('input', () => {
  const t = activeTab()
  if (!t) return
  t.content = $('#editor').value
  const dirty = t.content !== t.saved
  $(`#tabs .tab[data-i="${state.active}"]`)?.classList.toggle('dirty', dirty)
  $('#save').disabled = !dirty
  $('#stage-count').textContent = `${lineCount(t)} lines${dirty ? ' · unsaved' : ''}`
  paintGutter()
  paintSyntax()
  paintFind()
  Ops.renderConflictBar()
  Ed.onInput()
  clearTimeout(marksTimer)
  marksTimer = setTimeout(() => { if (t === activeTab()) { computeMarks(t); paintGutter() } }, 120)
})
let marksTimer, gutterFrame
// Repaint the gutter and colors when the editor changes size (window resize, panels, a first paint
// made before layout settled); both draw only the rows that fit.
new ResizeObserver(() => { cancelAnimationFrame(gutterFrame); gutterFrame = requestAnimationFrame(() => { paintGutter(); paintSyntax(); paintFind(); Ed.onResize() }) }).observe($('#editor'))
$('#editor').addEventListener('scroll', () => { cancelAnimationFrame(gutterFrame); gutterFrame = requestAnimationFrame(() => { paintGutter(); paintSyntax(); paintFind(); paintBlameGhost() }) })
let ghostFrame, blameTimer
for (const ev of ['keyup', 'mouseup', 'focus']) $('#editor').addEventListener(ev, () => { cancelAnimationFrame(ghostFrame); ghostFrame = requestAnimationFrame(paintBlameGhost) })
$('#editor').addEventListener('input', () => {
  $('#blame-ghost').hidden = true
  clearTimeout(blameTimer)
  blameTimer = setTimeout(() => ensureBlame(activeTab()), 600)
})
$('#gutter').addEventListener('click', e => {
  const n = e.target.closest('.gn[data-nid]')
  if (n) return R.openNoteById(n.dataset.nid)
  const b = e.target.closest('.gbl[data-hash]'); if (b) showCommitInLog(b.dataset.hash)
})

// ---------- note icon over the line numbers ----------
// Pointing at a line number in the editor shows a small speech bubble there; clicking it writes a note
// for the agent on that line (or on the selection, when the line is part of it). Lines that already
// have a note show their own marker instead.
const noteHover = $('#note-hover')
let hoverLine = 0
const hideNoteHover = () => { noteHover.hidden = true }
function lineIndexAt(tab, y) {
  const [first, last] = visibleRange(tab)
  for (let i = first; i < last; i++) if (y < lineTop(i + 1)) return Math.max(i, first)
  return -1
}
let edHoverRaf = 0, edHoverEv = null
$('#editor').addEventListener('mousemove', e => {
  edHoverEv = e
  if (edHoverRaf) return
  // One hover computation per frame; the raw stream would rebuild the notes map per pixel.
  edHoverRaf = requestAnimationFrame(() => {
    edHoverRaf = 0
    const e = edHoverEv
    if (!e) return // the pointer left before this frame ran (mouseleave clears the event)
    const tab = activeTab(), ed = $('#editor')
    if (state.mode !== 'file' || !tab || tab.binary || !ed.classList.contains('active')) return hideNoteHover()
    const rect = ed.getBoundingClientRect(), gw = state.blameGutter ? 230 : 60
    if (e.clientX - rect.left > gw) return hideNoteHover()
    const i = lineIndexAt(tab, e.clientY - rect.top + ed.scrollTop)
    if (i < 0 || i >= lineCount(tab) || R.noteLinesFor(tab.path).has(i + 1)) return hideNoteHover()
    hoverLine = i + 1
    noteHover.style.left = gw - 56 + 'px'
    noteHover.style.top = lineTop(i) - ed.scrollTop + 2 + 'px'
    noteHover.hidden = false
  })
})
$('#editor').addEventListener('mouseleave', e => { edHoverEv = null; if (e.relatedTarget !== noteHover) hideNoteHover() })
noteHover.addEventListener('mouseleave', e => { if (e.relatedTarget !== $('#editor')) hideNoteHover() })
noteHover.addEventListener('mousedown', e => e.preventDefault())
noteHover.addEventListener('click', () => { hideNoteHover(); R.noteOnEditorLine(hoverLine) })
$('#editor').addEventListener('scroll', hideNoteHover)
$('#blame-toggle').onclick = () => { state.blameGutter = !state.blameGutter; renderEditor(); paintGutter() }
// Wrapping changes every line's width and height, so the measured offsets belong to the old mode and
// are dropped. The stacked diff reads the same class, so Review wraps too.
function setWrap(on) {
  state.wrap = on
  $('.stage').classList.toggle('wrap', on)
  $('#editor').wrap = on ? 'soft' : 'off'
  wrap = { tab: null, text: null, w: 0, n: 0, filled: 0, at: 0, h: [], top: [0] }
  if (state.mode === 'file') renderEditor()
  setStatus(on ? 'Word wrap on' : 'Word wrap off')
}
$('#word-wrap').onchange = e => setWrap(e.target.checked)
$('#range-dots').onclick = () => { setRangeDots(state.rangeDots === '..' ? '...' : '..'); loadDiff() }
$('#log-compare').addEventListener('click', e => {
  const act = e.target.closest('[data-cmp]')?.dataset.cmp, c = state.log.compare
  if (!act || !c) return
  if (act === 'swap') { state.log.compare = { a: c.b, b: c.a }; loadLog() }
  else if (act === 'diff') openCompareDiff()
  else { state.log.compare = null; loadLog() }
})
$('#inline-blame').onchange = async () => {
  const prev = state.config.blame
  state.config.blame = $('#inline-blame').checked ? 'line' : 'off'
  renderEditor()
  try { await post('/api/config', { blame: state.config.blame }); setStatus('Settings saved', 'ok') } catch (e) {
    state.config.blame = prev
    $('#inline-blame').checked = blameInline()
    renderEditor()
    setStatus(e.message, 'err')
  }
}
$('#new-file').onclick = () => fileAction('create')
$('#new-folder').onclick = () => { const p = state.selected || activeTab()?.path || ''; FO.newFolder(p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') }
// Rename and Delete act on the file selected in the tree (or the open tab); the footer names it.
function paintTreeActs() {
  const p = state.selected || activeTab()?.path || ''
  $('#tree-target').textContent = p ? `Selected: ${p}` : 'No file selected'
  $('#tree-target').title = p
  for (const [id, verb] of [['#rename-file', 'Rename'], ['#delete-file', 'Delete']]) {
    $(id).disabled = !p
    $(id).title = p ? `${verb} ${basename(p)}` : `${verb}: select a file first`
  }
}
$('#rename-file').onclick = () => fileAction('rename')
$('#delete-file').onclick = () => {
  const p = state.selected || activeTab()?.path
  if (p) FO.remove(p, false); else setStatus('Select a file first')
}
$('#save').onclick = () => saveFile()
// Every secondary file action lives in this one menu (EC.fileActions decides what is on it); in a Markdown
// preview the editing-only ones stay in, disabled, so nothing is lost to a mode.
$('#file-more').onclick = e => {
  const t = activeTab()
  if (!t) return
  const text = !t.binary && !t.tooLarge, editing = text && !(isMarkdown(t.path) && t.preview)
  const run = {
    note: () => R.addEditorNote(),
    open: () => FO.openExternal(t.path, lineAtCaret()),
    history: () => openFileHistory(t.path),
    blame: () => $('#blame-toggle').click(),
    json: () => Ed.formatJSON(false),
  }
  const items = EC.fileActions({ hasTab: true, text, editing, git: !!state.status?.git, blame: state.blameGutter, json: /\.(json|webmanifest)$/i.test(t.path) })
    .map(a => ({ ...a, run: run[a.id] }))
  O.openMenu(e.currentTarget, items, { align: 'end', label: 'File actions' })
}
// A compact window uses one pane at a time. Restore the desktop preference
// when it grows, without writing transient widths or pinning to config.
const touchRows = matchMedia('(pointer: coarse), (max-width: 520px)')
touchRows.addEventListener('change', () => paintTreeWindow(true))
const compact = matchMedia('(max-width: 700px)')
let desktopTreeHidden = false
// Docking (PLAN D14): the Git panel is a column while the review keeps 760px (480px when pinned), else it floats
// below the review toolbar with a click-away scrim. Measured from the panels, so dragging and toggling re-fit.
const DOCK_MIN = 760, DOCK_MIN_PINNED = 480
const gitDocked = () => $('.desk').classList.contains('docked')
function fitGit() {
  const desk = $('.desk')
  const tb = $('.review .toolbar').offsetHeight
  desk.style.setProperty('--tb-h', tb + 'px')
  let docks = false
  if (!compact.matches) {
    const tree = desk.classList.contains('no-tree') ? 0 : $('#tree-panel').offsetWidth
    const room = desk.clientWidth - tree - $('#git-rail').offsetWidth - ($('#git-panel').offsetWidth || state.widths.git)
    docks = room >= (gitPinned() ? DOCK_MIN_PINNED : DOCK_MIN)
  }
  desk.classList.toggle('docked', docks)
  syncGitScrim()
}
const syncGitScrim = () => { $('#git-scrim').hidden = !(gitOpen() && !gitDocked() && !compact.matches) }
new ResizeObserver(() => fitGit()).observe($('.desk'))
new ResizeObserver(() => fitGit()).observe($('.review .toolbar'))
$('#git-scrim').onclick = () => toggleGit(false)

// A phone shows the sidebar or the Git panel as a full-height sheet: the review behind is inert, Tab stays inside,
// and closing returns focus to whatever opened it.
let sheet = { name: null, opener: null }
function syncSheets(opener = null) {
  const desk = $('.desk')
  const want = !compact.matches ? null : !desk.classList.contains('no-tree') ? 'tree' : gitOpen() ? 'git' : null
  if (want === sheet.name) return
  const prev = sheet
  sheet = { name: want, opener: want ? (prev.name ? prev.opener : opener || document.activeElement) : null }
  $('.review').inert = !!want
  for (const [name, el] of [['tree', $('#tree-panel')], ['git', $('#git-panel')]]) {
    if (want === name) { el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true') }
    else { el.removeAttribute('role'); el.removeAttribute('aria-modal') }
  }
  if (want) {
    const el = want === 'tree' ? $('#tree-panel') : $('#git-panel')
    // Opened with a key: land on the first control (its ring shows). Opened by touch or pointer: focus the sheet
    // itself, so no ring is left around a control nobody chose.
    const viaKeys = O.lastInputWasKey()
    requestAnimationFrame(() => {
      if (viaKeys) (O.visibleFocusables(el).find(b => b.getAttribute('aria-selected') === 'true') || O.visibleFocusables(el)[0])?.focus({ preventScroll: true })
      else { el.tabIndex = -1; el.focus({ preventScroll: true }) }
    })
  } else if (prev.opener?.isConnected && (document.activeElement === document.body || prev.name && $(prev.name === 'tree' ? '#tree-panel' : '#git-panel').contains(document.activeElement))) {
    prev.opener.focus({ preventScroll: true })
  }
}
document.addEventListener('keydown', e => {
  if (e.key !== 'Tab' || !sheet.name) return
  const el = sheet.name === 'tree' ? $('#tree-panel') : $('#git-panel')
  if (O.topLayer()) return // a dialog above the sheet owns Tab
  const items = O.visibleFocusables(el)
  if (!items.length) return
  e.preventDefault()
  nextInDialog(items, document.activeElement, e.shiftKey)?.focus({ preventScroll: true })
}, true)

function syncDrawer() {
  const bd = $('#drawer-backdrop')
  if (bd) bd.hidden = !compact.matches || $('.desk').classList.contains('no-tree')
}
function fitPanes() {
  const desk = $('.desk')
  if (compact.matches) desktopTreeHidden = desk.classList.contains('no-tree')
  desk.classList.toggle('no-tree', compact.matches || desktopTreeHidden)
  syncDrawer()
  fitGit()
  syncSheets()
}
fitPanes()
compact.addEventListener('change', fitPanes)
const toggleTree = () => {
  const opener = document.activeElement
  if (compact.matches && gitOpen()) toggleGit(false)
  $('.desk').classList.toggle('no-tree')
  syncDrawer()
  fitGit()
  syncSheets(opener)
}
function revealCanvas() {
  if (compact.matches) $('.desk').classList.add('no-tree')
  syncDrawer()
  fitGit()
  syncSheets()
}

$('#drawer-backdrop').onclick = revealCanvas
$('#tree-toggle').onclick = toggleTree
$('#tree-close').onclick = revealCanvas
$('#git-toggle').onclick = () => toggleGit()
$('#git-close').onclick = () => toggleGit(false)
$('#git-pin').onclick = () => { saveSetting({ gitPinned: !gitPinned() }); applyLayout(true) }
$('#settings-open').onclick = openSettings
document.querySelector('[data-open-settings]').onclick = openSettings
$('#settings').addEventListener('click', e => {
  if (e.target.closest('[data-close]')) { closeSettings(); return }
  const t = e.target.closest('[data-theme-id]')
  if (t) { setTheme(t.dataset.themeId).then(renderSettings); renderSettings(); return }
  const nav = e.target.closest('.set-nav [data-pane]')
  if (nav) return showSettingsPane(nav.dataset.pane)
  const b = e.target.closest('[data-set]')
  if (!b) return
  const k = b.dataset.set, v = b.dataset.val
  if (k === 'diffMode') { setDiffMode(v); renderSettings(); return }
  saveSetting({ [k]: v === '1' })
  applyLayout(k === 'gitPinned')
})
$('#settings').addEventListener('change', async e => {
  const el = e.target.closest('[data-cfg]')
  if (!el) return
  const key = el.dataset.cfg
  let v = el.type === 'checkbox' ? el.checked : el.dataset.type === 'int' ? Math.round(Number(el.value) || 0) : el.value
  await saveSetting({ [key]: v })
  ctx.onConfig?.(key)
  if (key === 'trace') renderTrace()
  if (key === 'renames' || key === 'wordDiff') {
    for (const f of state.diffAll || []) for (const h of f.hunks) h.colored = false
    loadDiff()
  }
})
$('#git-rail').onclick = e => {
  const tab = e.target.closest('[data-open]')?.dataset.open
  if (tab === 'commit') { $('.desk').classList.remove('no-tree'); setRail('changes'); $('#commit-message').focus(); return }
  if (tab === 'branches') { e.stopPropagation(); toggleBranchPop() }
  else if (tab) toggleGit(!(gitOpen() && $('#insp').dataset.insp === tab), tab)
}
$('#trace').addEventListener('click', e => {
  const t = e.target.closest('.ctick')
  if (t) goHunk(+t.dataset.i, +t.dataset.h)
})
// The change map is one Tab stop: arrows move between ticks, Enter (or Space) jumps to the one in focus.
$('#trace').addEventListener('keydown', e => {
  const ticks = [...$('#trace').querySelectorAll('.ctick')], at = ticks.indexOf(document.activeElement)
  if (at < 0) return
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: ticks.length - 1 }[e.key]
  if (to !== undefined) {
    e.preventDefault()
    const t = ticks[Math.max(0, Math.min(ticks.length - 1, to))]
    ticks.forEach(x => x.tabIndex = x === t ? 0 : -1)
    t.focus()
  } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); ticks[at].click() }
})

// ---------- panel widths ----------
// The desk grid reads --tree-w and --git-w, so a drag is one property write per frame. The widths are
// global, like the theme, and the config keeps them. Double-click a grip to reset its width.
const PANEL_RANGE = { tree: [180, 560], git: [220, 640] }
// Whatever a panel is dragged to, the editor keeps this much room.
const CENTER_MIN = 360

const applyWidths = () => {
  const desk = $('.desk')
  for (const side of ['tree', 'git']) {
    const w = state.widths[side]
    desk.style.setProperty(`--${side}-w`, w + 'px')
    const grip = $(`#grip-${side}`)
    grip.setAttribute('aria-valuemin', PANEL_RANGE[side][0])
    grip.setAttribute('aria-valuemax', PANEL_RANGE[side][1])
    grip.setAttribute('aria-valuenow', w)
  }
  fitGit()
}
// A panel stops at its own range, and early rather than at that range if the editor needs the room.
// The Git panel floats over the review, so only the rail beside it takes width from the sidebar.
const clampWidth = (side, want) => {
  const [min, max] = PANEL_RANGE[side]
  const desk = $('.desk')
  const other = (state.config.showRail ? 46 : 0) + (side === 'git' ? (desk.classList.contains('no-tree') ? 0 : state.widths.tree) : (gitDocked() && gitOpen() ? state.widths.git : 0))
  const room = Math.max(min, $('.desk').clientWidth - other - CENTER_MIN)
  return Math.round(Math.max(min, Math.min(want, max, room)))
}
let widthSave
const scheduleWidthSave = () => {
  clearTimeout(widthSave)
  // Both keys go in every patch, since the server replaces the whole panelSizes map.
  widthSave = setTimeout(() => post('/api/config', { panelSizes: { ...state.widths } }).catch(e => setStatus(e.message, 'err')), 250)
}
// A panel on the left grows with the pointer, one on the right against it; Swap trades the sides.
const gripSign = side => (side === 'tree') === !state.config.swapPanels ? 1 : -1
const dragGrip = (side, e) => {
  if (e.button !== 0) return // a right-click's pointerup can be swallowed by the context menu, leaving the drag stuck
  const grip = $(`#grip-${side}`), sign = gripSign(side)
  const from = e.clientX, start = state.widths[side]
  const move = ev => { state.widths[side] = clampWidth(side, start + sign * (ev.clientX - from)); applyWidths() }
  const done = () => {
    grip.classList.remove('on')
    document.body.classList.remove('resizing')
    grip.removeEventListener('pointermove', move)
    grip.removeEventListener('pointerup', done)
    grip.removeEventListener('pointercancel', done)
    scheduleWidthSave()
  }
  grip.setPointerCapture(e.pointerId)
  grip.classList.add('on')
  document.body.classList.add('resizing')
  grip.addEventListener('pointermove', move)
  grip.addEventListener('pointerup', done)
  grip.addEventListener('pointercancel', done)
  e.preventDefault()
}
for (const side of ['tree', 'git']) {
  const grip = $(`#grip-${side}`)
  grip.onpointerdown = e => dragGrip(side, e)
  grip.ondblclick = () => { state.widths[side] = side === 'tree' ? 272 : 300; applyWidths(); scheduleWidthSave() } // back to the default width
  // A focused grip resizes with the arrow keys, so the panels are not mouse-only.
  grip.onkeydown = e => {
    const dir = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
    if (!dir) return
    e.preventDefault()
    state.widths[side] = clampWidth(side, state.widths[side] + dir * gripSign(side) * (e.shiftKey ? 40 : 12))
    applyWidths()
    scheduleWidthSave()
  }
}
initCommitBox({ onEdit: () => { if (state.commitErr) { state.commitErr = null; renderCommit() } } })
$('#commit').onclick = () => doCommit(!!state.config.commitAll && !changeTally().staged.length)
$('#commit-more').onclick = e => O.openMenu(e.currentTarget, commitMenuItems(), { align: 'end', label: 'Other ways to commit' })
$('#commit-all').onchange = async () => {
  state.config.commitAll = $('#commit-all').checked
  renderCommit()
  try { await post('/api/config', { commitAll: state.config.commitAll }); setStatus('Settings saved', 'ok') } catch (e) { setStatus(e.message, 'err') }
}
$('#switch-branch').onclick = () => {
  // git switch refuses a remote-tracking name; mirror the rail: switch to the local twin or track it.
  const v = $('#branch-select').value, s = state.status
  if (!(s.remote || []).includes(v) || (s.local || []).some(b => b.name === v)) return gitAction({ action: 'branch:switch', from: v })
  const short = v.slice(v.indexOf('/') + 1)
  return gitAction((s.local || []).some(b => b.name === short) ? { action: 'branch:switch', from: short } : { action: 'branch:track', from: v })
}
$('#create-branch').onclick = () => gitAction({ action: 'branch:create', from: $('#new-branch').value.trim() }).then(ok => { if (ok) $('#new-branch').value = '' })
const upstream = () => { const t = state.status?.tracking; return !!(t && t.upstream && !t.gone) }
$('#pull').onclick = () => gitAction({ action: upstream() || !(state.status?.remotes || []).length ? 'pull' : 'publish' }, $('#pull'))
$('#push').onclick = () => gitAction({ action: upstream() ? 'push' : 'publish' }, $('#push'))

// Force pushes rewrite the remote branch, so each asks first. The lease is the safer default: Git
// refuses it when the remote gained commits since the last fetch. A plain force does not look.
async function forcePush(lease) {
  const t = state.status?.tracking
  if (!upstream()) return setStatus('Force push needs a branch with an upstream; Publish it first', 'err')
  const behind = t.behind ? `<p class="note">${plural(t.behind, 'commit')} on ${esc(t.upstream)} ${t.behind === 1 ? 'is' : 'are'} not in your branch (as of the last fetch) and will be lost.</p>` : ''
  const ok = await ask(lease ? {
    title: `Force push ${t.name} to ${t.upstream}?`, tone: 'warn', ok: 'Force push',
    html: `<p>${esc(t.upstream)} is replaced with your branch. Git refuses if anyone pushed to it since your last fetch, so their commits are not lost by surprise.</p>${behind}`,
  } : {
    title: `Force push ${t.name} to ${t.upstream}?`, tone: 'danger', ok: 'Force push',
    html: `<p>${esc(t.upstream)} is replaced with your branch <strong>without checking</strong> what is there. Commits pushed by others since your last fetch are lost from the remote.</p>${behind}<p class="note">Prefer force with lease unless you know the remote is yours alone.</p>`,
  })
  if (ok) await gitAction({ action: lease ? 'push:lease' : 'push:force' }, $('#push'))
}
// Push options: setting an upstream and tags first; the force pushes last, after a separator, each behind a confirmation.
function pushMenuItems() {
  const rs = state.status?.remotes || [], push = o => () => gitAction({ action: 'push', ...o }, $('#push'))
  return [
    { id: 'tags', label: 'Push with tags', title: 'git push --tags', run: push({ tags: true }) },
    ...rs.map(r => ({ id: 'up:' + r, label: `Push to ${r} and set upstream`, title: `git push -u ${r} <branch>`, run: push({ setUpstream: true, remote: r }) })),
    { sep: true },
    { id: 'lease', label: 'Force push with lease…', title: 'git push --force-with-lease', danger: true, run: () => forcePush(true) },
    { id: 'force', label: 'Force push (no lease)…', title: 'git push --force', danger: true, run: () => forcePush(false) },
  ]
}
$('#push-more').onclick = e => O.openMenu(e.currentTarget, pushMenuItems(), { align: 'end', label: 'Push options' })
setInterval(renderTracking, 30000)
$('#merge').onclick = () => G.integrate($('#branch-select').value, 'merge')
$('#rebase').onclick = () => G.integrate($('#branch-select').value, 'rebase')
$('#stash-create').onclick = () => gitAction({ action: 'stash:create', message: $('#stash-message').value }).then(ok => { if (ok) $('#stash-message').value = '' })
$('#file-filter').oninput = () => { renderQueue(); renderTree(); renderBranches() }
$('#diff-scope').onchange = () => { syncScopeInputs(); $('#diff').scrollTop = 0; loadDiff() }
const setScope = v => { $('#diff-scope').value = v; $('#diff-scope').dispatchEvent(new Event('change')) }
$('#scope-seg').addEventListener('click', e => { const b = e.target.closest('[data-scope]'); if (b && b.dataset.scope !== scope()) setScope(b.dataset.scope) })
$('#scope-chip-x').onclick = exitScoped
$('#ignore-ws').onchange = loadDiff
let filterTimer
function syncDiffFilter() {
  const status = $('#diff-status')
  const reset = $('#diff-reset')
  const active = !!$('#diff-filter').value || status.value !== 'all'
  reset.hidden = !active
  reset.textContent = status.value === 'all' ? 'Clear' : status.selectedOptions[0].textContent + ' ×'
  $('#diff-filter-toggle')?.classList.toggle('active', active || $('.review .toolbar').classList.contains('tools-open'))
}
$('#diff-filter-toggle')?.addEventListener('click', () => {
  const tb = $('.review .toolbar')
  const open = tb.classList.toggle('tools-open')
  $('#diff-filter-toggle').setAttribute('aria-expanded', String(open))
  syncDiffFilter()
  if (open) $('#diff-filter').focus()
})
function clearDiffFilter() {
  clearTimeout(filterTimer)
  $('#diff-filter').value = ''
  $('#diff-status').value = 'all'
  $('#diff-status').dispatchEvent(new Event('change'))
}
$('#diff-reset').onclick = () => { clearDiffFilter(); $('#diff-filter').focus() }
$('#diff-filter').addEventListener('input', () => { syncDiffFilter(); clearTimeout(filterTimer); filterTimer = setTimeout(refilter, 150) })
$('#diff-status').onchange = () => {
  syncDiffFilter()
  const v = $('#diff-status').value, f = $('#diff-filter')
  f.classList.toggle('filtered', v !== 'all')
  f.placeholder = v === 'all' ? 'Filter files or text' : `Only ${v === 'noted' ? 'files with notes' : v + ' files'} — filter`
  refilter()
}
$('#diff-collapse').onclick = () => {
  const collapse = state.diffFiles.some(f => !isFolded(f))
  for (const f of state.diffFiles) state.folded.set(f.path, collapse)
  renderDiff()
}
document.querySelectorAll('.layout-switch button').forEach(b => b.onclick = () => setDiffMode(b.dataset.layout))
for (const id of ['#diff-from', '#diff-to', '#diff-commit']) $(id).addEventListener('keydown', e => { if (e.key === 'Enter') loadDiff() })
initTablists() // arrows move and activate, roving tabindex, aria-selected (web/tablist.js); the file tabs handle their own keys
let helpLayer = null
const helpOpen = () => !!helpLayer && !helpLayer.closed
const closeHelp = () => { O.closeLayer(helpLayer); helpLayer = null }
function openHelp() {
  if (helpOpen()) return
  $('#help-search').value = ''
  renderHelp()
  helpLayer = O.openLayer($('#help'), { focus: () => $('#help-search') })
}
// The sheet is the registry in group order, so it can only say what the commands say.
function renderHelp() {
  const groups = shortcutGroups($('#help-search').value)
  $('#help-body').innerHTML = groups.map(g => `<section class="help-group" aria-label="${esc(g.group)}"><h3>${esc(g.group)}</h3><dl class="keys">${g.rows.map(c => `<dt>${esc(c.title)}</dt><dd>${keycapsHTML(c.kbd)}</dd>`).join('')}</dl></section>`).join('')
    || `<p class="set-none" role="status">No shortcut matches “${esc($('#help-search').value.trim())}”.</p>`
}
$('#help-search').addEventListener('input', renderHelp)
// What the command registry calls: real functions, not clicks on hidden buttons.
Object.assign(ctx, {
  stepFile, stepHunk, setDiffMode, openSettings, openHelp, openCurrentHunk, expandCurrent: R.expandCurrent, showCommitDiff, fileAction,
  openThemes: () => toggleThemes(true), openRepoSwitcher: () => toggleRepoPop(true), stopAllRepos: () => stopRepo(0, true),
  foldAll: fold => { for (const f of state.diffFiles) state.folded.set(f.path, fold); renderDiff() },
})
$('#help-open').onclick = openHelp
statusbar.set('help', { text: '?', label: 'Keyboard shortcuts', title: 'Keyboard shortcuts (?)', side: 'right', order: 200, priority: 2, onClick: () => openHelp() })
$('#help').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeHelp() })
$('#gutter-base').onchange = () => {
  state.config.gutterBase = $('#gutter-base').value
  refreshGutter()
  post('/api/config', { gutterBase: state.config.gutterBase }).then(() => setStatus('Settings saved', 'ok'), e => setStatus(e.message, 'err'))
}
$('#vim-mode').onchange = async () => {
  state.config.vim = $('#vim-mode').checked
  ctx.onConfig?.('vim') // repaint the mode badge and caret now
  try { await post('/api/config', { vim: state.config.vim }); setStatus('Settings saved', 'ok') } catch (e) { setStatus(e.message, 'err') }
}
$('#palette').onclick = e => {
  if (e.target === $('#palette')) closePalette()
  const item = e.target.closest('.pitem')
  if (item) choosePalette(+item.dataset.i, mod(e))
}
$('#palette-input').oninput = () => renderPalette()
$('#palette-input').addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return // an IME's Enter confirms the candidate, not the row
  const p = state.palette
  if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) { e.preventDefault(); movePalette(1) }
  else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) { e.preventDefault(); movePalette(-1) }
  else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); movePalette(e.key === 'PageDown' ? 1 : -1, true) }
  else if (e.key === 'Backspace' && p.mode === 'commands' && !$('#palette-input').value) { e.preventDefault(); setPaletteMode('files') }
  else if (e.key === 'Enter') { e.preventDefault(); choosePalette(p.sel, mod(e)) }
  else if (e.key === 'Escape') { e.preventDefault(); closePalette() }
  // ⌘P and ⌘K are the palette's own shortcuts: keep them from reaching the browser (Print) and close it.
  else if (mod(e) && !e.altKey && !e.shiftKey && ['k', 'p'].includes(e.key.toLowerCase())) { e.preventDefault(); closePalette() }
  // The input is the palette's only control, so Tab has nowhere to go inside it and must not reach the page behind.
  else if (e.key === 'Tab') e.preventDefault()
})

document.addEventListener('keydown', e => {
  // An open layer (dialog, Settings, Help, the diagram, the palette) owns the keyboard: overlay.js already
  // handled Esc and Tab, and nothing else reaches the page behind it. Settings still takes the ⌘ shortcuts.
  const top = O.topLayer()
  if (top && !(top.el.id === 'settings' && mod(e))) return
  // e.code, because ⌥N is a dead key on macOS. ⌘N itself belongs to the browser.
  if (mod(e) && e.altKey && e.code === 'KeyN') { e.preventDefault(); const d = state.selected || activeTab()?.path || ''; fileAction('create', d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : ''); return }
  if (e.key === 'Escape' && state.qsel.size && !typing(e)) { e.preventDefault(); state.qsel.clear(); renderQueue(); return }
  if (mod(e)) {
    const k = e.key.toLowerCase()
    if (k === 'o' && e.shiftKey) { e.preventDefault(); toggleRepoPop() }
    else if (k === 'f' && e.shiftKey) {
      e.preventDefault()
      $('.desk').classList.remove('no-tree')
      const sel = editorSelection()
      setRail('search')
      if (sel) { $('#search-input').value = sel; scheduleSearch(0) }
      $('#search-input').select()
    }
    else if (e.altKey && e.code === 'KeyM') { if (inEditor()) { e.preventDefault(); R.addEditorNote() } }
    else if (e.altKey && e.code === 'KeyT') { e.preventDefault(); reopenClosedTab() }
    else if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab' && state.mode === 'file' && state.tabs.length > 1) { e.preventDefault(); activateTab(EC.nextTab(state.active, state.tabs.length, e.shiftKey ? 'prev' : 'next')) }
    else if (e.altKey && e.code === 'KeyF') { if (inEditor()) { e.preventDefault(); const sel = editorSelection(); showFind(sel || null, sel ? { ...find.opts, regex: false } : undefined); Rp.toggleReplace(true) } }
    else if (k === 'f' && !e.altKey) { if (inEditor()) { e.preventDefault(); const sel = editorSelection(); showFind(sel || null, sel ? { ...find.opts, regex: false } : undefined) } }
    else if (k === 'g' && find.open && inEditor()) { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1) }
    else if (k === 'p' && e.shiftKey) { e.preventDefault(); openPalette('>') }
    else if (k === 'k' || k === 'p') { e.preventDefault(); openPalette() }
    else if (k === 'b') { e.preventDefault(); toggleTree() }
    else if (k === 'j') { e.preventDefault(); toggleGit() }
    else if (e.key === ',') { e.preventDefault(); settingsOpen() ? closeSettings() : openSettings() }
    else if (k === 'd') { e.preventDefault(); setMode(state.mode === 'diff' ? 'file' : 'diff') }
    else if (k === 's') { e.preventDefault(); saveFile() }
    else if (k === 'v' && e.shiftKey && state.mode === 'file' && isMarkdown(activeTab()?.path || '')) { e.preventDefault(); setPreview(!activeTab().preview) }
    else if (e.key === 'Enter' && (e.target.id === 'commit-message' || e.target.id === 'commit-body')) {
      e.preventDefault()
      // ⌘↵ commits, ⌘⇧↵ commits and pushes; a blocked commit says why beside the message, whatever the button's state.
      if (e.shiftKey && !state.amending) return commitAndPush(commitInputs().takeAll)
      doCommit(commitInputs().takeAll)
    }
    return
  }
  if (e.key === 'Escape' && find.open && e.target.id === 'editor') { e.preventDefault(); closeFind(false); return }
  if (e.key === 'Escape' && e.target.id === 'editor' && state.returnTo && state.returnTo === activeTab()?.path) { e.preventDefault(); backToReview(); return }
  // Keys inside the branch popup belong to it (the overlay layer handles Esc and Tab).
  if (e.target.closest?.('#branch-pop')) return
  if (e.key === 'Escape' && compact.matches && !$('.desk').classList.contains('no-tree') && !typing(e)) {
    e.preventDefault()
    revealCanvas()
    $('#tree-toggle').focus()
    return
  }
  // Esc order: a floating Git panel sits over everything, so it closes first; then a scoped review (a commit or a
  // range) goes back to where it was opened from, as its chip's × does; then a docked panel closes unless pinned.
  const closesGit = e.key === 'Escape' && gitOpen() && !helpOpen() && (!typing(e) || e.target.closest('#git-panel'))
  if (closesGit && !gitDocked()) { e.preventDefault(); toggleGit(false); return }
  if (e.key === 'Escape' && state.mode === 'diff' && ['commit', 'range'].includes(scope()) && !typing(e) && !helpOpen()) { e.preventDefault(); exitScoped(); return }
  if (closesGit && !gitPinned()) { e.preventDefault(); toggleGit(false); return }
  if (e.key === 'Escape') {
    const inRepo = !!e.target.closest?.('#repo-pop')
    toggleThemes(false); toggleRepoPop(false)
    if (inRepo) $('#repo').focus() // the filter just hid; hand focus back to the button that opened it
    else if (typing(e)) e.target.blur()
    return
  }
  if (typing(e) || e.altKey) return
  if (state.mode === 'log') {
    const k = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key]
    if (k) { e.preventDefault(); stepLog(k) }
    else if (e.key === 'Enter' && !e.target.closest?.('button, a, [role=button]')) { e.preventDefault(); openLogDiff() }
    else if (e.key === '?') openHelp()
    return
  }
  const vimStep = dir => { if (state.config.vim && state.mode === 'file') $('#editor').scrollBy(0, dir * 60) }
  switch (e.key) {
    case '?': openHelp(); break
    case 'n': stepFile(1); break
    case 'p': stepFile(-1); break
    case 'j': state.mode === 'diff' ? stepHunk(1) : vimStep(1); break
    case 'k': state.mode === 'diff' ? stepHunk(-1) : vimStep(-1); break
    // s, u, d, e and c act on the current hunk (review.js). A file with no hunks, a binary or a rename, is staged whole.
    case 'e': case 'd': case 'c': if (R.handleKey(e)) break; return
    case 's': case 'u': {
      if (R.handleKey(e)) break
      // Only for live scopes: a commit or range diff shows nothing the working tree could stage.
      const sc = scope(), f = state.mode === 'diff' && LIVE.includes(sc) ? state.diffFiles[state.current] : null, c = f && state.changes.get(f.path)
      if (!c) break
      if (e.key === 's' && c.work && sc !== 'staged') { stage([f.path]); advanceFrom(state.current) }
      else if (e.key === 'u' && c.index && sc !== 'worktree') unstage([f.path])
      break
    }
    case 'o': { if (state.mode === 'diff' && currentPath()) openCurrentHunk(); break }
    default: return
  }
  e.preventDefault()
})
// Unsaved edits are kept with the session and come back on the next visit, so the browser only needs
// to ask when they could not be kept.
window.addEventListener('beforeunload', e => { persistSession(true); if (!sessionSaved && state.tabs.some(t => t.content !== t.saved)) e.preventDefault() })

async function loadConfig() {
  try { state.config = await api('/api/config'); $('#vim-mode').checked = !!state.config.vim; $('#commit-all').checked = !!state.config.commitAll; renderCommit() } catch {}
  if (state.config.diffMode !== 'split') state.config.diffMode = 'unified'
  // A hand-edited or older config can hold a width that no longer fits the range; keep the default.
  for (const side of ['tree', 'git']) {
    const w = Math.round(Number((state.config.panelSizes || {})[side]))
    if (w >= PANEL_RANGE[side][0] && w <= PANEL_RANGE[side][1]) state.widths[side] = w
  }
  applyWidths()
  applyLayout()
  $('#gutter-base').value = gutterBase()
  $('#inline-blame').checked = blameInline()
  syncLayoutSwitch(state.config.diffMode)
  if (state.diffFiles.length) renderDiff()
  applyTheme()
  Ed.applySettings()
}

// ---------- session ----------
// Every repository has its own origin (its own port), so localStorage is already one store per repository.
// Switching away navigates the tab and the page reloads, so what was on screen is saved on the way out and
// put back on the way in: the mode, rails and diff scope, open tabs with unsaved edits, caret and scroll,
// the diff position, and the commit message draft. The saved root guards against a port that later serves
// another repository; a file that changed on disk meanwhile comes back with the usual conflict banner.
const SESSION_KEY = storeKey('echo:session'), DRAFT_MAX = 1 << 20
let sessionReady = false, sessionSaved = true, sessionTimer = 0

// Where the review is, as a file and an offset inside it, so edits above it do not shift the place.
function diffPos() {
  const view = $('#diff'), f = state.diffFiles[state.current]
  const el = f && view.querySelector(`.dfile[data-i="${state.current}"]`)
  return el ? { path: f.path, off: Math.round(view.scrollTop - offsetIn(el, view)) } : null
}

function snapshotSession() {
  const ed = $('#editor'), editing = state.mode === 'file' && !!activeTab()
  let room = DRAFT_MAX, kept = true
  const tabs = state.tabs.map((t, i) => {
    // The textarea holds this tab's text only while it is showing it, not in Markdown preview.
    const live = editing && i === state.active && t === shownTab && ed.classList.contains('active')
    const content = live ? ed.value : t.content
    const o = { path: t.path, preview: !!t.preview, mdScroll: t.mdScroll || 0, caret: live ? ed.selectionStart : t.caret || 0, scroll: live ? ed.scrollTop : t.scroll || 0 }
    if (!t.binary && content !== t.saved) {
      if (content.length <= room) { room -= content.length; o.draft = { content, hash: t.hash } } else kept = false
    }
    return o
  })
  const L = state.log, sec = state.mode === 'log' && state.railBeforeLog ? state.railBeforeLog : state.rail
  return [kept, {
    v: 1, t: Date.now(), root: state.status?.root || '',
    mode: state.mode, rail: sec, insp: $('#insp').dataset.insp, drawer: false,
    scope: scope(), from: $('#diff-from').value, to: $('#diff-to').value, commit: $('#diff-commit').value, full: state.commit,
    ws: $('#ignore-ws').checked, dots: state.rangeDots,
    tabs, active: editing ? activeTab().path : state.tabs[state.active]?.path || '', selected: state.selected,
    diffPos: state.mode === 'diff' ? diffPos() : state.diffPos || null,
    filter: $('#file-filter').value, message: $('#commit-message').value,
    search: { q: $('#search-input').value, opts: state.search.opts },
    log: { ref: $('#log-ref').value, q: $('#log-q').value, author: $('#log-author').value, path: $('#log-path').value, sel: L.sel },
    folded: [...state.folded], dirOpen: [...state.dirOpen], qClosed: [...state.qClosed], bClosed: [...state.bClosed],
  }]
}

// The browser keeps the session per origin, which is per port: a repository that comes back on another
// port, a cleared site-data store or another browser would start from nothing. The server keeps a copy
// per repository (beside the config), and boot takes whichever is newer.
let mirrorTimer = 0
function mirrorSession(snap, final) {
  const body = JSON.stringify({ session: snap })
  clearTimeout(mirrorTimer)
  // A beacon over the browser's quota (about 64 KB) returns false; fall back to a keepalive fetch.
  if (final && navigator.sendBeacon && navigator.sendBeacon(withBase('/api/drafts'), new Blob([body], { type: 'application/json' }))) return
  if (final) return void fetch(withBase('/api/drafts'), { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: body.length < 60000 }).catch(() => {})
  mirrorTimer = setTimeout(() => fetch(withBase('/api/drafts'), { method: 'POST', headers: { 'content-type': 'application/json' }, body }).catch(() => {}), 1500)
}

function persistSession(final = false) {
  clearTimeout(sessionTimer)
  if (!sessionReady) return
  let snap
  try {
    let kept
    ;[kept, snap] = snapshotSession()
    sessionSaved = kept
  } catch { sessionSaved = false }
  if (!snap) return
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(snap)) } catch { sessionSaved = false }
  mirrorSession(snap, final)
}
const scheduleSession = () => { if (sessionReady) { clearTimeout(sessionTimer); sessionTimer = setTimeout(persistSession, 400) } }
for (const ev of ['input', 'change', 'click', 'keyup', 'scroll']) document.addEventListener(ev, scheduleSession, true)
window.addEventListener('pagehide', () => persistSession(true))
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persistSession(true) })

function readSession(root) {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY))
    return s?.v === 1 && s.root === root ? s : null
  } catch { return null }
}

// The inputs that the first render and the first diff read, put back before either runs.
function restoreInputs(s) {
  const pick = (id, v) => { if (typeof v === 'string') $(id).value = v }
  if ([...$('#diff-scope').options].some(o => o.value === s.scope)) $('#diff-scope').value = s.scope
  pick('#diff-from', s.from); pick('#diff-to', s.to); pick('#diff-commit', s.commit)
  $('#ignore-ws').checked = !!s.ws
  if (s.dots === '...') setRangeDots('...')
  syncScopeInputs()
  if (s.scope === 'commit' && typeof s.full === 'string') { state.commit = s.full; renderHistoryCurrent() }
  pick('#file-filter', s.filter); pick('#commit-message', s.message)
  state.folded = new Map(s.folded || []); state.dirOpen = new Map(s.dirOpen || [])
  state.qClosed = new Set(s.qClosed || []); state.bClosed = new Set(s.bClosed || [])
  const q = s.search || {}
  pick('#search-input', q.q)
  for (const k of Object.keys(state.search.opts)) state.search.opts[k] = !!q.opts?.[k]
  document.querySelectorAll('.search-opts button').forEach(b => b.setAttribute('aria-pressed', state.search.opts[b.dataset.opt]))
}

async function restoreTabs(s) {
  const got = await Promise.all((s.tabs || []).map(async t => { try { return [t, await fetchFile(t.path)] } catch (e) { return [t, null, e] } }))
  for (const [t, data, err] of got) {
    const d = t.draft
    if (!data && !d) continue
    // Only a missing file is a deletion; an unreadable one keeps the draft behind the changed-on-disk banner.
    const gone = err?.status === 404
    const tab = { path: t.path, seen: state.changes.get(t.path)?.hash ?? null, preview: isMarkdown(t.path) && !!t.preview, mdScroll: t.mdScroll, caret: t.caret, scroll: t.scroll }
    if (data) Object.assign(tab, fromDisk(data))
    else Object.assign(tab, { content: '', saved: null, eol: '\n', hash: d.hash, binary: false, conflict: gone ? 'deleted' : 'changed' })
    if (d && !tab.binary) {
      tab.content = d.content
      // The file moved on while away: keep the base the edit was made on, so saving asks before overwriting.
      if (data && data.hash !== d.hash) Object.assign(tab, { hash: d.hash, conflict: 'changed' })
    }
    state.tabs.push(tab)
  }
  state.active = state.tabs.findIndex(t => t.path === s.active)
  if (state.active < 0 && state.tabs.length) state.active = 0
  if (state.tabs.some(t => t.conflict)) notify({ kind: 'info', title: 'Restored your session', detail: 'Some files changed on disk while you were away.' })
}

async function restoreView(s) {
  const L = s.log || {}
  $('#log-q').value = L.q || ''; $('#log-author').value = L.author || ''; $('#log-path').value = L.path || ''
  const ref = $('#log-ref')
  if (L.ref) { if (![...ref.options].some(o => o.value === L.ref)) ref.add(new Option(L.ref, L.ref)); ref.value = L.ref }
  state.log.sel = L.sel || ''
  await restoreTabs(s)
  state.selected = s.selected || ''
  // The review is still the visible mode here, so its scroll position can be set before it is left.
  const at = s.diffPos, i = at ? state.diffFiles.findIndex(f => f.path === at.path) : -1
  if (i >= 0) {
    state.current = -1
    const view = $('#diff'), el = view.querySelector(`.dfile[data-i="${i}"]`)
    if (el) { view.scrollTop = offsetIn(el, view) + at.off; updateCurrent() }
  }
  setRail(document.querySelector(`.rail-switch [data-rail="${s.rail}"]`) && s.rail !== 'logside' ? s.rail : state.rail)
  if (document.querySelector(`.insp-switch [data-insp="${s.insp}"]`)) setInspector(s.insp)
  // The Git panel always starts collapsed; only an explicit open (rail, ⌘J, title bar) shows it.
  const mode = s.mode === 'file' && !activeTab() ? 'diff' : s.mode
  if (['file', 'log'].includes(mode)) await setMode(mode)
  renderTabs(); renderTree(); renderQueue()
  if ((s.search?.q || '').length >= 2) scheduleSearch(0)
}

// Status messages that arrive while booting wait, so they cannot render over a half-restored page.
let booting = true, pendingStatus = null
const retryBoot = () => { banner.clear('boot'); booting = true; return boot() }
async function boot() {
  $('#queue').innerHTML = skelRows(undefined, 'Loading changes')
  $('#diff').innerHTML = skelDiffHTML()
  try {
    const [, status, remote] = await Promise.all([
      loadConfig(), api('/api/git/status'), api('/api/drafts').then(d => d.session, () => null),
    ])
    let saved = readSession(status.root)
    if (remote?.v === 1 && remote.root === status.root && (!saved || (remote.t || 0) > (saved.t || 0))) saved = remote
    if (saved) restoreInputs(saved)
    applyStatus(status, false)
    await Promise.all([ensureTree().then(renderTree), loadDiff()])
    if (saved) await restoreView(saved)
    // The workspace overview links to a changed file as /r/<id>/#diff=<path>.
    const open = decodeURIComponent(location.hash).match(/^#diff=(.+)$/)
    if (open) {
      history.replaceState(null, '', location.pathname)
      booting = false
      await goTo(open[1])
    }
    banner.clear('boot')
  } catch (e) {
    // Skeletons would pulse forever: say what failed and offer Retry.
    $('#queue').innerHTML = errCardHTML('Couldn’t start echo', e.message)
    $('#diff').innerHTML = `<div class="diff-empty">${errCardHTML('Couldn’t start echo', e.message)}</div>`
    const b = SS.bootBanner(e.message)
    banner.set('boot', { ...b, actions: b.actions.map(a => ({ ...a, run: () => BANNER_RUN[a.id]?.() })) })
  }
  booting = false
  // A boot that failed before the status loaded has nothing true to save over the last session.
  if (state.status) sessionReady = true
  if (pendingStatus && JSON.stringify(pendingStatus) !== JSON.stringify(state.status)) applyStatus(pendingStatus)
  pendingStatus = null
  persistSession()
}
syncScopeInputs()
Object.assign(ctx, { notify, resetHere, noteLinesFor: R.noteLinesFor, currentPath, rerenderAll: () => { if (state.diffFiles.length) renderDiff() }, undoLastCommit, openPalette, reopenClosedTab, openFileHistory, closeTab, showFind, stepFind, renderTabs, openFile, searchRegex, revealMatch, closeFind, runSearch, visibleRange, lineTop, lineTopAt, tabLines, lineCount, find, hunkLabel, placeCaret, renderEditor, paintAll: () => { paintGutter(); paintSyntax(); paintFind(); paintPreviewNotes() }, resetMetrics: () => { charWidth = 0; edPadL = 0; edTabSize = 0; wrap.tab = null }, onConfig: () => { Ed.applySettings(); TD.applyTabOrder(); applyWsBar() }, rebaseUI, compareUI, showCommitDiff, startCompare, setRangeDots, setMode, setLogRef, setInspector, toggleGit, setRail, saveFile, setPreview, state, $, api, post, ask, setStatus, scope, gitAction, copyText, goHunk, goTo, rerenderFile, esc, plural, ago, basename, dirname, openFile, refreshAll, activeTab, loadDiff, renderDiff })
R.initReview()
Ops.initOps()
Pv.initPreview()
Lsp.initLsp()
FO.initFileOps()
Ed.initEditor()
Rp.initReplace()
T.initTools()
G.init()
TD.initTabDrag()
boot()
// Geist Mono can arrive after the first paint; the editor's measured character width and wrap
// heights belong to whichever font was showing, so they are measured again once it is in.
document.fonts?.ready.then(() => { charWidth = 0; edPadL = 0; edTabSize = 0; wrap.tab = null; if (state.mode === 'file') renderEditor() })
if (BASE) startWsBar()
// While the stream is down git actions would fail or look like they worked, so they are switched off
// (body.offline dims and blocks MUTATING controls) and a banner says why. Browsing and editing stay.
function setOffline(off) {
  document.body.classList.toggle('offline', off)
  if (off) {
    banner.set('offline', { kind: 'warn', text: 'Lost connection to echo. Reconnecting…', detail: 'Staging, committing and syncing are paused until it returns. Browsing still works.' })
    statusbar.set('conn', { text: 'Reconnecting…', title: 'Lost connection to echo', icon: 'warn', side: 'right', order: 100, priority: 1 })
  } else {
    banner.clear('offline'); statusbar.clear('conn')
    notify({ kind: 'info', title: 'Reconnected' })
  }
}
// A disabled-looking control must also be inert for the keyboard.
document.addEventListener('click', e => {
  if (!document.body.classList.contains('offline') || !e.target.closest?.(MUTATING)) return
  e.preventDefault(); e.stopImmediatePropagation()
  notify({ kind: 'info', title: 'echo is not reachable', detail: 'Nothing was changed. Try again once it reconnects.' })
}, true)
const events = new EventSource(withBase('/api/stream'))
// After a lost connection the server may have restarted with new history; forget the refs key so the
// first status after reconnecting reloads History and the Log.
events.onopen = () => {
  if (state.disconnected) { state.disconnected = false; state.refsKey = ''; setOffline(false) }
}
events.onmessage = e => { const st = JSON.parse(e.data); if (booting) pendingStatus = st; else applyStatus(st) }
events.onerror = () => { if (!state.disconnected) { state.disconnected = true; setOffline(true) } }
