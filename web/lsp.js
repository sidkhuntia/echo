// Language servers in the editor (decisions §8): go-to-definition, and semantic coloring laid over
// highlight.js. The server side is lsp.go; a file with no server installed keeps its hljs colors.
// Positions are UTF-16, which is what a JavaScript string offset is, so they pass through unchanged.
// The guided setup (Settings → Languages) lives at the end of this file: it shows which servers are
// installed, running or failed and offers install commands to copy. echo never runs them.
import { ctx } from './ctx.js'
import { overlay } from './highlight.js'
import { esc } from './base.js'

// ---------- positions ----------
// position turns a text offset into the line and character a language server asks for.
export function position(text, offset) {
  const before = text.slice(0, offset), line = before.split('\n').length - 1
  return { line, character: offset - (before.lastIndexOf('\n') + 1) }
}

// offsetOf is the inverse, clamped to the line so a stale position never lands on the next one.
export function offsetOf(text, line, character) {
  let at = 0
  for (let k = 0; k < line; k++) {
    const nl = text.indexOf('\n', at)
    if (nl < 0) return text.length
    at = nl + 1
  }
  const nl = text.indexOf('\n', at)
  return Math.min(at + character, nl < 0 ? text.length : nl)
}

// ---------- go to definition ----------
const jumps = []
let lookupSeq = 0
const ed = () => ctx.$('#editor')
const MESSAGES = {
  none: 'No language server for this kind of file',
  unsupported: 'This language server does not offer that',
}

// goToDefinition jumps to where the word at the caret is defined.
export async function goToDefinition() {
  const tab = ctx.activeTab(), e = ed()
  if (!tab || tab.binary || ctx.state.mode !== 'file' || !e.classList.contains('active')) return
  const text = e.value, here = e.selectionStart
  const { line, character } = position(text, here)
  const seq = ++lookupSeq
  ctx.setStatus('Looking up the definition…')
  let res
  try { res = await ctx.post('/api/lsp/definition', { path: tab.path, content: text, line, character }) } catch (err) { return seq === lookupSeq ? ctx.setStatus(err.message, 'err') : undefined }
  // A newer lookup supersedes this one, so a slow first answer cannot move the caret after the second.
  if (tab !== ctx.activeTab() || seq !== lookupSeq) return
  if (res.status === 'missing') return setupStatus(`${res.message} is not installed, so there is no definition lookup for this language. Click for setup steps`)
  if (res.status === 'error' && /did not start|exited/.test(res.message || '')) return setupStatus(`${res.message}. Click for help`)
  if (res.status !== 'ok') return ctx.setStatus(res.message || MESSAGES[res.status] || 'Definition lookup failed', res.status === 'error' ? 'err' : '')
  const locs = res.locations || []
  if (!locs.length) return ctx.setStatus('No definition found here')
  const loc = locs[0]
  if (!loc.path) return ctx.setStatus(`Defined outside this repository: ${loc.external}:${loc.line + 1}`)
  if (locs.length === 1 && loc.path === tab.path) {
    // The caret is already on the definition itself.
    const word = /[\w$]*$/.exec(text.slice(0, here))[0].length, wordEnd = /^[\w$]*/.exec(text.slice(here))[0].length
    const at = offsetOf(text, loc.line, loc.character)
    if (at >= here - word && at <= here + wordEnd) return ctx.setStatus('This is the definition')
  }
  const from = { path: tab.path, caret: here, scroll: e.scrollTop }
  await ctx.openFile(loc.path, { line: loc.line + 1 })
  // openFile reports a failed open on the status bar and stays put; do not jump within the wrong file.
  if (ctx.activeTab()?.path !== loc.path) return
  jumps.push(from)
  if (jumps.length > 50) jumps.shift()
  const e2 = ed(), off = offsetOf(e2.value, loc.line, loc.character)
  e2.setSelectionRange(off, off)
  e2.focus({ preventScroll: true })
  ctx.paintAll?.()
  ctx.setStatus(`${loc.path}:${loc.line + 1}${locs.length > 1 ? ` (1 of ${locs.length} definitions)` : ''} — ⌃- goes back`)
}

// goBack returns to where the last jump started.
export async function goBack() {
  const j = jumps.pop()
  if (!j) return ctx.setStatus('Nowhere to go back to')
  await ctx.openFile(j.path)
  if (ctx.activeTab()?.path !== j.path) return void jumps.push(j)
  const e = ed()
  const at = Math.min(j.caret, e.value.length)
  e.setSelectionRange(at, at)
  e.scrollTop = j.scroll
  e.focus({ preventScroll: true })
  ctx.paintAll?.()
}

// ---------- semantic coloring ----------
// Each token type a server reports maps to a class; types highlight.js already colors well
// (keywords, strings, comments, numbers, operators) are left to it.
const CLASS = {
  function: 'sem-fn', method: 'sem-fn', macro: 'sem-fn',
  type: 'sem-type', class: 'sem-type', struct: 'sem-type', interface: 'sem-type', enum: 'sem-type', typeParameter: 'sem-type', namespace: 'sem-type',
  parameter: 'sem-param', enumMember: 'sem-const', property: 'sem-prop',
}
const DEBOUNCE = 600
const RETRY = 5000

// semClass picks a token's class from its type and modifiers (a readonly variable is a constant).
function semClass(type, mods) {
  if (type === 'variable') return mods.includes('readonly') ? 'sem-const' : ''
  return CLASS[type] || ''
}

// groupTokens turns the server's flat [line, char, length, type, modifiers] groups into sorted,
// non-overlapping ranges per line.
export function groupTokens(tokens, legend, modifiers) {
  const byLine = new Map()
  for (let i = 0; i + 4 < tokens.length; i += 5) {
    const [line, start, len, type, bits] = tokens.slice(i, i + 5)
    const mods = modifiers.filter((_, b) => bits & (1 << b))
    const cls = semClass(legend[type], mods)
    if (!cls) continue
    let row = byLine.get(line)
    if (!row) byLine.set(line, row = [])
    const prev = row[row.length - 1]
    if (!prev || prev.end <= start) row.push({ start, end: start + len, cls })
  }
  return byLine
}

// alignment measures the unchanged prefix and suffix of two texts and their length change.
function alignment(oldLines, newLines) {
  let p = 0
  const max = Math.min(oldLines.length, newLines.length)
  while (p < max && oldLines[p] === newLines[p]) p++
  let s = 0
  while (s < max - p && oldLines[oldLines.length - 1 - s] === newLines[newLines.length - 1 - s]) s++
  return { p, s, d: newLines.length - oldLines.length }
}

// alignLine says which line of the old text a line of the new text is, assuming one edit: lines
// before the first change keep their index, lines after the last shift by the change in length.
export function alignLine(oldLines, newLines, i) {
  const { p, s, d } = alignment(oldLines, newLines)
  if (i < p) return i
  if (i >= newLines.length - s) return i - d
  return -1
}

// decorate returns a row's highlight with the semantic ranges laid over it, but only while the line
// is the text the tokens were computed for, so typing never shows colors on the wrong characters.
export function decorate(tab, i, html) {
  const s = tab.sem
  if (!s) return html
  if (!s.lines) s.lines = s.text.split('\n')
  if (s.now !== tab.content) { s.now = tab.content; s.nowLines = tab.content.split('\n'); s.align = null }
  // The prefix/suffix lengths do not depend on the line, so measure them once per text pair
  // instead of rescanning both ends for every visible row on every paint. A fresh token
  // answer replaces tab.sem wholesale, which clears this with it.
  s.align ??= alignment(s.lines, s.nowLines)
  const { p, s: suf, d } = s.align
  const at = i < p ? i : i >= s.nowLines.length - suf ? i - d : -1
  if (at < 0 || s.lines[at] !== s.nowLines[i]) return html
  const r = s.byLine.get(at)
  return r ? overlay(html, r) : html
}

let timer, abort
const unsupported = new Set()
const extOf = path => path.slice(path.lastIndexOf('.')).toLowerCase()

// What the language server for each file extension last answered, for the status bar item:
// 'ok' (ready), 'starting', 'missing' (not installed); absent when the language has no server.
const answered = new Map()
export function langState(tab) {
  return tab ? { ok: 'ready', starting: 'starting…', missing: 'not installed' }[answered.get(extOf(tab.path))] || '' : ''
}
function note(tab, status) {
  const ext = extOf(tab.path)
  if (answered.get(ext) === status) return
  if (status) answered.set(ext, status); else answered.delete(ext)
  ctx.paintStatus?.()
}

// refresh asks for the active tab's tokens soon, unless they are already for this text.
export function refresh(delay = 150) {
  clearTimeout(timer)
  timer = setTimeout(() => request(ctx.activeTab(), 0), delay)
}

async function request(tab, attempt) {
  const e = ed()
  if (!tab || tab !== ctx.activeTab() || tab.binary || tab.tooLarge || ctx.state.mode !== 'file' || !e.classList.contains('active')) return
  if (!tab.path.includes('.') || unsupported.has(extOf(tab.path))) return
  const text = e.value
  if (tab.sem?.text === text) return
  abort?.abort()
  abort = new AbortController()
  let res
  try { res = await ctx.api('/api/lsp/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: tab.path, content: text }), signal: abort.signal }) } catch (err) {
    if (err.name === 'AbortError') return
    return retry(tab, attempt)
  }
  // A missing server is not remembered: installing it should not need a page reload.
  if (res.status === 'missing') return note(tab, 'missing')
  if (res.status === 'none' || res.status === 'unsupported') { note(tab, ''); return void unsupported.add(extOf(tab.path)) }
  if (res.status !== 'ok') { note(tab, 'starting'); return retry(tab, attempt) }
  // A server that is still indexing can answer with nothing; try again shortly.
  if (!res.tokens?.length && attempt < 3) { note(tab, 'starting'); return retry(tab, attempt) }
  note(tab, 'ok')
  tab.sem = { text, byLine: groupTokens(res.tokens || [], res.legend || [], res.modifiers || []) }
  if (tab === ctx.activeTab()) ctx.paintAll?.()
}

function retry(tab, attempt) {
  if (attempt >= 3) return
  clearTimeout(timer)
  timer = setTimeout(() => request(ctx.activeTab(), attempt + 1), RETRY)
}

// ---------- wiring ----------
export function initLsp() {
  mountSetup()
  const e = ed()
  e.addEventListener('input', () => refresh(DEBOUNCE))
  e.addEventListener('click', ev => { if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey) goToDefinition() })
  e.addEventListener('keydown', ev => {
    if (ev.key === 'F12' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) { ev.preventDefault(); goToDefinition() }
    else if (ev.key === '-' && ev.ctrlKey && !ev.metaKey && !ev.altKey) { ev.preventDefault(); goBack() }
  })
  // While ⌘ (or Ctrl) is down a click is a jump, so the pointer says so.
  const held = ev => e.classList.toggle('cmd-held', ev.metaKey || ev.ctrlKey)
  window.addEventListener('keydown', held)
  window.addEventListener('keyup', held)
  window.addEventListener('blur', () => e.classList.remove('cmd-held'))
  // The status bar's language item opens Settings → Languages.
  ctx.langState = langState
  ctx.openLangSetup = openSetup
}

// ---------- guided setup ----------
// Settings → Languages. The page lists every server echo can use, says whether each is installed,
// running or failed, and for the ones that are not working shows install commands to copy. Nothing
// here runs a command: the user pastes it into their own terminal and presses Recheck.
// stateView says what to show for one server: a tone (ok, warn, err, busy, idle), a short label, and
// a sentence. group is the server's language group, so an unneeded alternative reads as optional.
export function stateView(srv, group = [srv]) {
  const using = group.find(o => o !== srv && o.active)
  switch (srv.state) {
    case 'running': return { tone: 'ok', label: 'Running', detail: srv.colors ? 'Go to definition and semantic colors are on for this repository.' : 'Go to definition is on. This server offers no semantic colors.' }
    case 'starting': return { tone: 'busy', label: 'Starting…', detail: 'Waiting for the server to answer. A large repository can take a while.' }
    case 'ready': return { tone: 'ok', label: 'Available', detail: `Found at ${srv.path}. It starts the first time a file of this language needs it.` }
    case 'failed': return { tone: 'err', label: "Can't start", detail: srv.message || 'The server did not start.' }
    default:
      if (using) return { tone: 'idle', label: 'Not installed', detail: `Optional: ${using.title} already serves this language.` }
      return { tone: 'warn', label: 'Not installed', detail: `${srv.command} is not in a folder echo searches.` }
  }
}

// The button a row offers for its state: recheck what is missing, retry what failed, restart or start the rest.
const ACTION = { missing: 'Recheck', failed: 'Try again', running: 'Restart', ready: 'Start now', starting: 'Checking…' }

// groupServers collects servers by language, keeping catalog order.
export function groupServers(servers) {
  const out = []
  for (const s of servers) {
    let g = out.find(o => o.group === s.group)
    if (!g) out.push(g = { group: s.group, servers: [] })
    g.servers.push(s)
  }
  return out
}

// groupFor names the language group a file belongs to, or ''.
export function groupFor(servers, path) {
  const i = path ? path.lastIndexOf('.') : -1
  if (i < 0) return ''
  const ext = path.slice(i).toLowerCase()
  return servers.find(s => s.extensions.includes(ext))?.group || ''
}

// fileLine is the sentence about the file being edited: whether its language has a working server.
export function fileLine(servers, path) {
  const group = groupFor(servers, path)
  if (!group) return ''
  const mine = servers.filter(s => s.group === group)
  const name = path.slice(path.lastIndexOf('/') + 1)
  const live = mine.find(s => s.active && ['running', 'ready'].includes(s.state))
  if (mine.some(s => s.active && s.state === 'starting')) return `Starting language support for ${name}…`
  if (live) return `${name}: ${group} uses ${live.title}${live.state === 'running' ? '' : ', which starts when it is needed'}.`
  if (mine.some(s => s.state === 'failed')) return `${name}: a ${group} server is installed but can't start. See below.`
  return `${name}: no ${group} language server is installed, so basic highlighting is still in use.`
}

function optionHTML(o) {
  const needs = o.needs && !o.found ? `${esc(o.needs)} was not found on your PATH. ` : ''
  const note = needs + esc(o.note || '')
  return `<li class="lsp-opt"><span class="lsp-optname">${esc(o.label)}</span>` +
    (o.command ? `<code>${esc(o.command)}</code><button class="btn sm" data-lsp="copy" data-cmd="${esc(o.command)}" data-key="copy:${esc(o.command)}" aria-label="Copy command: ${esc(o.command)}">Copy</button>` : '') +
    (note ? `<small>${note}</small>` : '') + '</li>'
}

// serverHTML is one server's row. open says whether its install steps start expanded.
export function serverHTML(srv, group, { busy = false, open = false } = {}) {
  const v = stateView(srv, group)
  const exts = srv.extensions.join(' ')
  const action = busy ? 'Checking…' : ACTION[srv.state] || 'Recheck'
  const opts = srv.install?.length
    ? `<details class="lsp-how" data-id="${esc(srv.id)}"${open ? ' open' : ''}><summary>How to install</summary>` +
      `<p class="lsp-step">Copy a command, run it in your terminal, then press ${srv.state === 'failed' ? 'Try again' : 'Recheck'}.</p>` +
      `<ul class="lsp-opts">${srv.install.map(optionHTML).join('')}</ul></details>`
    : ''
  return `<div class="lsp-srv" data-id="${esc(srv.id)}" data-state="${esc(srv.state)}">` +
    `<div class="lsp-head"><span class="lsp-name"><b>${esc(srv.title)}</b><small>${esc(exts)}</small></span>` +
    `<span class="lsp-chip lsp-${v.tone}">${esc(v.label)}</span>` +
    `<button class="btn sm" data-lsp="recheck" data-id="${esc(srv.id)}" data-key="recheck:${esc(srv.id)}"${busy || srv.state === 'starting' ? ' disabled' : ''}>${esc(action)}</button></div>` +
    `<p class="lsp-msg">${esc(v.detail)}</p>` +
    (srv.hint ? `<p class="lsp-msg lsp-hint">${esc(srv.hint)}</p>` : '') + opts + '</div>'
}

// listHTML is every language group. current is the group of the file being edited, whose steps open first.
export function listHTML(servers, current = '', busy = new Set(), opened = new Map()) {
  return groupServers(servers).sort((a, b) => Number(b.group === current) - Number(a.group === current)).map(g => {
    const rows = g.servers.map(srv => {
      const dflt = srv.state === 'failed' || (g.group === current && srv.state === 'missing' && !g.servers.some(o => o !== srv && o.active))
      return serverHTML(srv, g.servers, { busy: busy.has(srv.id), open: opened.has(srv.id) ? opened.get(srv.id) : dflt })
    }).join('')
    return `<section class="lsp-group" aria-label="${esc(g.group)}"><h5>${esc(g.group)}</h5>${rows}</section>`
  }).join('')
}

// outcome is the sentence announced after a recheck.
export function outcome(srv, searched = []) {
  if (!srv) return { tone: 'idle', text: '' }
  switch (srv.state) {
    case 'running': return { tone: 'ok', text: `${srv.title} is running.` }
    case 'ready': return { tone: 'ok', text: `${srv.title} is installed at ${srv.path}.` }
    case 'failed': return { tone: 'err', text: srv.message?.includes(srv.title) ? srv.message : `${srv.title} can't start: ${srv.message || 'it did not say why'}` }
    case 'starting': return { tone: 'busy', text: `${srv.title} is still starting.` }
    default: return { tone: 'warn', text: `${srv.title} is still not installed. echo searched ${searched.length} folders, listed under Where echo looks.` }
  }
}

let setup = { status: null, error: '', busy: new Set(), opened: new Map(), pane: null, loading: false, poll: 0 }
const paneOf = () => setup.pane
const visible = () => { const p = paneOf(); return !!p && !p.hidden && !p.closest('.modal')?.hidden }
const $in = sel => paneOf()?.querySelector(sel)

function mountSetup() {
  const modal = document.getElementById('settings')
  const pane = modal?.querySelector('section[data-pane="languages"]')
  if (!pane || setup.pane) return
  setup.pane = pane
  pane.addEventListener('click', onSetupClick)
  // toggle does not bubble, so catch it on the way down to remember which steps the user opened.
  pane.addEventListener('toggle', ev => { const d = ev.target.closest?.('.lsp-how'); if (d) setup.opened.set(d.dataset.id, d.open) }, true)
  // Look again whenever the pane comes into view: through its nav button, or Settings opening on it.
  const observer = new MutationObserver(() => {
    if (visible()) load()
    else clearTimeout(setup.poll)
  })
  for (const el of [modal, pane]) observer.observe(el, { attributes: true, attributeFilter: ['hidden'] })
}

// openSetup shows Settings on the Languages page.
export function openSetup() {
  mountSetup()
  const modal = document.getElementById('settings')
  if (!setup.pane || !modal) return
  if (modal.hidden) ctx.$('#settings-open')?.click()
  document.querySelector('#settings .set-nav [data-pane="languages"]')?.click()
}

// setupStatus is an error toast with a button that opens the setup page.
function setupStatus(msg) {
  ctx.notify({ kind: 'error', title: msg, action: { label: 'Open language setup', run: openSetup } })
}

function setNotice(tone, text) {
  const n = $in('#lsp-notice')
  if (!n) return
  n.className = `lsp-notice lsp-${tone}`
  n.textContent = text
}

function render() {
  const list = $in('#lsp-list')
  if (!list) return
  const focus = document.activeElement?.dataset?.key
  const st = setup.status
  list.setAttribute('aria-busy', String(setup.loading))
  if (!st) {
    list.innerHTML = setup.error ? '' : '<p class="lsp-msg">Looking for language servers…</p>'
    setNotice(setup.error ? 'err' : 'idle', setup.error ? `Could not read the language servers: ${setup.error}` : '')
  } else {
    if (setup.error) setNotice('err', 'Could not refresh language servers. ' + setup.error)
    const path = ctx.activeTab?.()?.path || ''
    const file = $in('#lsp-file')
    if (file) file.textContent = fileLine(st.servers, path)
    list.innerHTML = listHTML(st.servers, groupFor(st.servers, path), setup.busy, setup.opened)
    const dirs = $in('#lsp-dirs')
    if (dirs) dirs.innerHTML = (st.searched || []).map(d => `<li><code>${esc(d)}</code></li>`).join('')
  }
  if (focus) paneOf().querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true })
  clearTimeout(setup.poll)
  // A server that is still starting settles soon; look again until it has.
  if (st?.servers.some(s => s.state === 'starting') && visible()) setup.poll = setTimeout(load, 2000)
}

async function load() {
  if (setup.loading) return
  setup.loading = true
  render()
  try { setup.status = await ctx.api('/api/lsp/servers'); setup.error = '' } catch (err) { setup.error = err.message }
  setup.loading = false
  render()
}

async function recheck(id) {
  if (setup.busy.has(id)) return
  setup.busy.add(id)
  setNotice('busy', `Checking ${setup.status?.servers.find(s => s.id === id)?.title || id}…`)
  render()
  try {
    setup.status = await ctx.post('/api/lsp/servers', { id })
    setup.error = ''
    const srv = setup.status.servers.find(s => s.id === id), o = outcome(srv, setup.status.searched)
    setNotice(o.tone, o.text)
    // The editor should not wait for its next request to use a server that now works.
    if (srv?.state === 'running' || srv?.state === 'ready') { unsupported.clear(); refresh(0) }
  } catch (err) { setNotice('err', err.message) }
  setup.busy.delete(id)
  render()
}

async function copy(btn) {
  const was = btn.textContent
  try {
    await ctx.copyText(btn.dataset.cmd)
    btn.textContent = 'Copied'
    setNotice('ok', 'Copied. Paste it into your terminal.')
  } catch (err) {
    setNotice('err', `Could not copy (${err.message}). Select the command and press ⌘C.`)
  }
  setTimeout(() => { btn.textContent = was }, 1600)
}

function onSetupClick(ev) {
  const b = ev.target.closest('[data-lsp]')
  if (!b || b.disabled) return
  const act = b.dataset.lsp
  if (act === 'refresh') { setNotice('idle', ''); load() }
  else if (act === 'recheck') recheck(b.dataset.id)
  else if (act === 'copy') copy(b)
}
