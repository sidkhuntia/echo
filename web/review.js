// The review loop on top of the diff: stage, unstage or discard a hunk or some of its lines, and notes
// for an agent. A note belongs to a place in the working tree: a line, a run of lines, or a whole file.
// app.js calls the hooks below while it draws a diff and the editor.
import { ctx } from './ctx.js'
import { newId, noteRef, notesText, reviewPrompt, quoteFor } from './notes.js'
import { hunkPatch } from './patch.js'
import { openModal } from './ui.js'
import { esc } from './base.js'

export const review = { notes: [], kept: [], sel: null, editing: null, loaded: false, failed: false, focusKey: '' }

// ---------- storage ----------
export async function loadReview() {
  try {
    const doc = await ctx.api('/api/review')
    // Notes made on a commit or a comparison (an older version allowed them) point at code that is not in the working tree.
    // They are hidden, but kept in the file when the notes are saved.
    const all = Array.isArray(doc.notes) ? doc.notes : []
    review.notes = all.filter(n => !n.ref)
    review.kept = all.filter(n => n.ref)
    review.failed = false
  } catch (e) {
    // A repository with no notes yet answers with an empty document, so this is a real failure: saving now would replace the stored notes.
    review.failed = true
    ctx.setStatus('Could not load review notes: ' + e.message, 'err')
  }
  review.loaded = true
  renderNotesPane()
}

let saveTimer = 0
function saveReview(path) {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(async () => {
    try {
      if (review.failed) {
        // Try to load once more, and put what was written meanwhile on top of what is stored.
        const pending = review.notes
        await loadReview()
        if (review.failed) return ctx.setStatus('Review notes were not saved: they could not be loaded. Reload the page.', 'err')
        review.notes = review.notes.concat(pending.filter(n => !review.notes.some(x => x.id === n.id)))
        renderNotesPane()
        ctx.paintAll?.()
      }
      await ctx.post('/api/review', { notes: review.notes.concat(review.kept) })
    } catch (e) { ctx.setStatus('Could not save review notes: ' + e.message, 'err') }
  }, 500)
  renderNotesPane()
  ctx.paintAll?.()
  // The diff draws notes inline, so the file they are in is drawn again.
  if (path === true) ctx.rerenderAll?.()
  else if (path) repaintFileOf(path)
}

// Notes describe the working tree, so they can only be written while the diff shows it: all changes or
// unstaged. A commit or a comparison shows other versions of the file, whose line numbers mean something else.
export const notable = () => ['head', 'worktree'].includes(ctx.scope())
const lineSide = l => (l.t === 'del' ? 'old' : 'new')
const lineNo = l => (l.t === 'del' ? l.o : l.n)
const lastLine = n => n.end || n.line
const notesAt = (path, l) => review.notes.filter(n => n.path === path && n.line > 0 && n.side === lineSide(l) && lastLine(n) === lineNo(l))
const fileNotesOf = path => review.notes.filter(n => n.path === path && !n.line)

// ---------- what a hunk can do ----------
// The diff of "all changes" mixes the index and the working tree, so a hunk can only be staged or
// unstaged when its file has changes on one side only. The Unstaged and Staged views are always one side.
function sideOf(f) {
  const c = ctx.state.changes.get(f.path), sc = ctx.scope()
  if (sc === 'worktree') return 'work'
  if (sc === 'staged') return 'index'
  if (sc !== 'head' || !c || c.conflict) return ''
  if (c.work && !c.index) return 'work'
  if (c.index && !c.work) return 'index'
  return c.work && c.index ? 'both' : ''
}

const BTN = (act, label, title, cls = '', aria = '') => `<button class="hbtn ${cls}" data-hact="${act}" title="${esc(title)}"${aria ? ` aria-label="${esc(aria)}"` : ''}>${label}</button>`
const ICO = {
  note: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3.5h10v7H8.5L5.5 13v-2.5H3z"/></svg>',
  undo: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5 3 6l2.5 2.5"/><path d="M3 6h6.5a3.5 3.5 0 0 1 0 7H7"/></svg>',
}

// Quiet icons first, the one action that moves the hunk last, so it sits where Stage sits in the file header.
export function hunkActsHTML(f, h, hi) {
  const side = sideOf(f)
  const picked = review.sel && review.sel.path === f.path && review.sel.hi === hi ? review.sel.lines.size : 0
  const lines = n => `${n} line${n === 1 ? '' : 's'}`
  let quiet = '', main = ''
  if (notable()) {
    const n = review.notes.filter(x => x.path === f.path && x.line > 0 && h.lines.some(l => l.i !== undefined && x.side === lineSide(l) && lastLine(x) === lineNo(l))).length
    quiet += BTN('note', ICO.note + (n ? `<span class="n">${n}</span>` : ''), picked ? `Add a note on the ${lines(picked)} selected (c)` : n ? `${n} note${n === 1 ? '' : 's'} on this hunk. Click to add another (c)` : 'Add a note to this hunk (c)', n ? 'has' : 'icon', n ? `${n} note${n === 1 ? '' : 's'} on this hunk` : '')
  }
  if (side === 'work') {
    quiet += picked ? BTN('discard', `Discard ${picked}`, 'Throw away only the selected lines', 'danger') : BTN('discard', ICO.undo, 'Discard this hunk', 'danger icon')
    main = BTN('stage', picked ? `Stage ${lines(picked)}` : 'Stage hunk', picked ? 'Stage only the selected lines' : 'Stage this hunk', 'main')
  } else if (side === 'index') {
    main = BTN('unstage', picked ? `Unstage ${lines(picked)}` : 'Unstage hunk', picked ? 'Unstage only the selected lines' : 'Unstage this hunk', 'main')
  } else if (side === 'both') {
    main = `<span class="hint-s" title="This file has staged and unstaged changes. Use the Unstaged or Staged view to stage single hunks.">partly staged</span>`
  }
  return `<span class="hacts">${quiet}${main}</span>`
}

export const lineAttr = l => (l.t === 'meta' ? '' : ` data-l="${l.i}"`)

// ---------- notes drawn in the diff ----------
const rangeLabel = n => (n.end && n.end !== n.line ? `<span class="lnote-range">lines ${n.line}–${n.end}</span>` : '')

const noteBlock = n => `<div class="lnote${n.done ? ' done' : ''}" data-note="${esc(n.id)}"><span class="lnote-ico">${ICO.note}</span><div class="lnote-text">${rangeLabel(n)}${esc(n.text)}</div><span class="lnote-acts"><button class="hbtn" data-nact="done" title="${n.done ? 'Reopen' : 'Mark as addressed'}">${n.done ? 'Reopen' : 'Done'}</button><button class="hbtn" data-nact="edit">Edit</button><button class="hbtn danger" data-nact="delete">Delete</button></span></div>`

export function noteRowsHTML(f, hi, l) {
  // Notes are drawn only where they can be written: a commit or a comparison has other line numbers.
  if (!notable()) return ''
  let h = ''
  const e = review.editing
  for (const n of notesAt(f.path, l)) h += e?.id === n.id ? editorHTML(e.text ?? n.text, n.id) : `<div class="lnote-row">${noteBlock(n)}</div>`
  if (e && !e.id && e.path === f.path && e.side === lineSide(l) && (e.end || e.line) === lineNo(l) && e.hi === hi) h += editorHTML(e.text ?? '', '')
  return h
}

// Notes on the whole file sit under its header.
export function fileNotesHTML(f) {
  if (!notable()) return ''
  return fileNotesOf(f.path).map(n => review.editing?.id === n.id ? editorHTML(review.editing.text ?? n.text, n.id) : `<div class="lnote-row file">${noteBlock(n)}</div>`).join('')
}

// A draft stashed by keepDraft() survives a re-render of the diff (a layout switch).
export function keepDraft() {
  const t = ctx.$('#diff .lnote-edit textarea')
  if (t && review.editing) review.editing.draft = t.value
}
const editorHTML = (text, id) => `<div class="lnote-row"><div class="lnote-edit"><textarea class="field" rows="3" placeholder="Note for the agent. ⌘↵ saves, Esc cancels." data-nid="${esc(id)}">${esc(review.editing?.draft ?? text)}</textarea><span class="lnote-acts"><button class="btn sm primary" data-nact="save">Save note</button><button class="btn sm quiet" data-nact="cancel">Cancel</button></span></div></div>`

export function noteAt(f, hi, l) { if (l) openEditor(f.path, hi, l) }

function openEditor(path, hi, l, range) {
  if (!notable()) return ctx.setStatus('Notes are written on All changes or Unstaged: they point at your working tree, not at a commit or a comparison.')
  const h = ctx.state.diffFiles.find(f => f.path === path)?.hunks[hi]
  // With lines picked in this hunk, the note covers them (as a run on the new side).
  const picked = range && h ? h.lines.filter(x => range.has(x.i)) : []
  const news = picked.filter(x => x.n != null)
  const first = news[0], last = news.at(-1)
  // One note is one range, so picks with a gap would claim the lines between them.
  if (news.some((x, k) => k > 0 && x.n !== news[k - 1].n + 1)) return ctx.setStatus('Picked lines are not contiguous: note one run at a time')
  const prev = review.editing?.path
  // A selection of one added line (next to a removed one) is a note on that added line.
  review.editing = news.length > 1
    ? { id: '', path, hi, side: 'new', line: first.n, end: last.n, code: quoteLines(news.map(x => x.text)) }
    : news.length === 1
      ? { id: '', path, hi, side: 'new', line: first.n, code: quoteFor(first.text) }
      : { id: '', path, hi, side: lineSide(l), line: lineNo(l), code: quoteFor(l.text) }
  repaintFileOf(path)
  // Only one editor is open: the one in another file is drawn again without it.
  if (prev && prev !== path) repaintFileOf(prev)
  ctx.$('#diff .lnote-edit textarea')?.focus()
}

const quoteLines = lines => {
  const shown = lines.filter(t => t.trim()).slice(0, 3).map(t => quoteFor(t, 120))
  return shown.join('\n') + (lines.length > 3 ? '\n…' : '')
}

function repaintFileOf(path) {
  // A redrawn hunk no longer shows its selected lines, and its indexes may mean other lines now.
  if (review.sel?.path === path) review.sel = null
  const i = ctx.state.diffFiles.findIndex(f => f.path === path)
  if (i >= 0) ctx.rerenderFile(i)
}

// ---------- clicks in the diff ----------
// Returns true when the click was a review action, so app.js does not also treat it as a fold or a jump.
export function handleDiffClick(e) {
  const sec = e.target.closest('.dfile')
  if (!sec) return false
  const i = +sec.dataset.i, f = ctx.state.diffFiles[i]
  const nact = e.target.closest('[data-nact]')
  if (nact) { noteAction(nact, f); return true }
  const hb = e.target.closest('[data-hact]')
  const hunkEl = e.target.closest('.hunk')
  const hi = hunkEl ? +hunkEl.dataset.h : -1
  if (hb && f && hi >= 0) { hunkAction(hb.dataset.hact, f, hi); return true }
  const no = e.target.closest('.no[data-l], .tx[data-l], .sg[data-l]')
  if (no && hunkEl && f) {
    const l = f.hunks[hi].lines[+no.dataset.l]
    if (!l) return false
    // The speech bubble in the number cell adds a note; the number itself still selects the line.
    if (e.target.closest('.cm')) { openEditor(f.path, hi, l); return true }
    // The sign column adds a note; the line-number column selects the line for staging and for a note.
    if (no.classList.contains('sg')) { openEditor(f.path, hi, l); return true }
    if (no.classList.contains('no') && (l.t === 'add' || l.t === 'del')) { toggleLine(f, hi, l, e.shiftKey); return true }
  }
  return false
}

function toggleLine(f, hi, l, range) {
  const h = f.hunks[hi]
  const prev = review.sel
  if (!prev || prev.path !== f.path || prev.hi !== hi) review.sel = { path: f.path, hi, key: ctx.state.renderedKey, source: h, lines: new Set(), anchor: null }
  // The hunk the selection leaves is drawn without it.
  const left = prev && review.sel !== prev ? ctx.state.diffFiles.find(x => x.path === prev.path) : null
  const s = review.sel
  if (range && s.anchor != null) {
    const [a, b] = [Math.min(s.anchor, l.i), Math.max(s.anchor, l.i)]
    for (const x of h.lines) if (x.i >= a && x.i <= b && (x.t === 'add' || x.t === 'del')) s.lines.add(x.i)
  } else s.lines.has(l.i) ? s.lines.delete(l.i) : s.lines.add(l.i)
  s.anchor = l.i
  if (!s.lines.size) review.sel = null
  if (left) paintSelection(left, prev.hi)
  paintSelection(f, hi)
}

function paintSelection(f, hi) {
  const hunkEl = ctx.$(`#diff .dfile[data-i="${ctx.state.diffFiles.indexOf(f)}"] .hunk[data-h="${hi}"]`)
  if (!hunkEl) return
  const sel = review.sel && review.sel.path === f.path && review.sel.hi === hi ? review.sel.lines : new Set()
  hunkEl.querySelectorAll('[data-l]').forEach(el => el.classList.toggle('lsel', sel.has(+el.dataset.l)))
  const head = hunkEl.querySelector('.hacts')
  if (head) head.outerHTML = hunkActsHTML(f, f.hunks[hi], hi)
}

async function hunkAction(act, f, hi) {
  const h = f.hunks[hi]
  const picked = review.sel && review.sel.path === f.path && review.sel.hi === hi ? review.sel.lines : null
  if (act === 'note') {
    const l = (picked && h.lines.find(x => picked.has(x.i))) || h.lines.find(x => x.t === 'add' || x.t === 'del') || h.lines[0]
    return l && openEditor(f.path, hi, l, picked)
  }
  const reverse = act !== 'stage'
  const patch = hunkPatch(f, hi, { lines: picked, reverse })
  if (!patch) return ctx.setStatus('Nothing selected to apply', 'err')
  if (act === 'discard') {
    const what = picked ? `${picked.size} selected line${picked.size === 1 ? '' : 's'}` : 'this hunk'
    const ok = await ctx.ask({ title: `Discard ${what}`, kicker: 'restorable', tone: 'danger', ok: 'Discard', html: `<p class="say">${esc(f.path)} — ${esc(h.range)}</p><p class="note">A snapshot is kept, so ⌘⇧P → Restore the last discard brings it back.</p>` })
    if (!ok) return
  }
  review.sel = null
  // The diff is drawn again after Git answers; app.js focuses the hunk that takes this one's place.
  ctx.state.focusAfter = { path: f.path, hi, before: f.hunks.length }
  await ctx.gitAction({ action: 'apply', patch, target: act === 'discard' ? 'worktree' : 'index', reverse })
}

function noteAction(btn, f) {
  const act = btn.dataset.nact
  const row = btn.closest('.lnote, .lnote-edit')
  if (act === 'cancel') { review.editing = null; return repaintFileOf(f.path) }
  if (act === 'save') {
    const text = row.querySelector('textarea').value.trim()
    if (!text) { review.editing = null; return repaintFileOf(f.path) }
    const e = review.editing
    if (e?.id) { const n = review.notes.find(x => x.id === e.id); if (n) n.text = text }
    else if (e) review.notes.push({ id: newId(), path: e.path, side: e.side, line: e.line, end: e.end, code: e.code, text, ts: Date.now(), done: false })
    review.editing = null
    saveReview()
    return repaintFileOf(f.path)
  }
  const n = review.notes.find(x => x.id === row.dataset.note)
  if (!n) return
  if (act === 'done') { n.done = !n.done; saveReview(); repaintFileOf(f.path) }
  else if (act === 'edit') {
    const prev = review.editing?.path
    review.editing = { id: n.id, path: f.path }
    repaintFileOf(f.path)
    if (prev && prev !== f.path) repaintFileOf(prev)
    ctx.$('#diff .lnote-edit textarea')?.focus()
  }
  else if (act === 'delete') { review.notes = review.notes.filter(x => x.id !== n.id); saveReview(); repaintFileOf(f.path) }
}

// What is typed is kept in the editing state, so drawing the diff again does not lose it.
document.addEventListener('input', e => {
  if (review.editing && e.target.matches?.('.lnote-edit textarea')) review.editing.text = e.target.value
})

// After the diff is drawn again, the note being written gets its focus back.
export function refocusEditor() {
  const ta = review.editing && document.activeElement === document.body && ctx.$('#diff .lnote-edit textarea')
  if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length) }
}

// ⌘↵ saves and Esc cancels the note being written.
document.addEventListener('keydown', e => {
  const ta = e.target.closest?.('.lnote-edit textarea')
  if (!ta) return
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ta.closest('.lnote-edit').querySelector('[data-nact="cancel"]').click() }
  else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); ta.closest('.lnote-edit').querySelector('[data-nact="save"]').click() }
}, true)

// ---------- notes from the editor, and on whole files ----------
// A dialog is used wherever a note is not drawn inline: on a file, in the editor, and when editing from the list.
function noteDialog({ title, kicker, quote = '', text = '', onSave, onDelete }) {
  const body = document.createElement('div')
  body.innerHTML = `${quote ? `<pre class="note-quote">${esc(quote)}</pre>` : ''}<textarea class="field note-ta" rows="5" placeholder="Note for the agent. ⌘↵ saves."></textarea>`
  const ta = body.querySelector('textarea')
  ta.value = text
  const m = openModal({
    title, kicker, body,
    actions: [{ label: 'Cancel' }, ...(onDelete ? [{ label: 'Delete', danger: true, run: () => { onDelete() } }] : []),
      { label: 'Save note', primary: true, run: () => { const v = ta.value.trim(); if (!v) return false; onSave(v) } }],
  })
  ta.focus()
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); m.buttons['Save note'].click() } })
}

// A note on the whole file: a to-do the agent should know about.
export function addFileNote(path) {
  if (!path) return ctx.setStatus('Open a file first')
  noteDialog({ title: `Note on ${path.split('/').pop()}`, kicker: 'whole file', onSave: text => { review.notes.push({ id: newId(), path, side: 'new', line: 0, text, ts: Date.now(), done: false }); saveReview(path) } })
}

// One whole-file note on each of several files (the Changes selection bar).
export function addFileNotes(paths) {
  if (!paths.length) return
  noteDialog({ title: `Note on ${paths.length} files`, kicker: 'whole file', onSave: text => { for (const path of paths) review.notes.push({ id: newId(), path, side: 'new', line: 0, text, ts: Date.now(), done: false }); saveReview(paths[0]) } })
}

// A note on lines a..b (1-based, inclusive) of a file's text. Every place that can write a note on
// lines ends up here: the editor, its line-number icon, and the Markdown preview.
export function noteOnLines(path, a, b, text) {
  // Notes point at the file on disk (like the diff), so unsaved edits would shift the line numbers.
  const tab = ctx.state.tabs.find(t => t.path === path)
  if (tab && tab.content !== tab.saved) return ctx.setStatus('Save the file (⌘S) before adding a note, so its line numbers match the diff')
  const lines = text.split('\n').slice(a - 1, b)
  noteDialog({
    title: a === b ? `Note on line ${a}` : `Note on lines ${a}–${b}`, kicker: path.split('/').pop(), quote: quoteLines(lines),
    onSave: body => { review.notes.push({ id: newId(), path, side: 'new', line: a, end: b > a ? b : undefined, code: quoteLines(lines), text: body, ts: Date.now(), done: false }); saveReview(path) },
  })
}

// A note on the lines selected in the editor, or the caret's line.
export function addEditorNote() {
  const t = ctx.activeTab(), ed = ctx.$('#editor')
  if (!t || t.binary || ctx.state.mode !== 'file') return ctx.setStatus('Open a text file in the editor first')
  const text = ed.value, s = ed.selectionStart, e = ed.selectionEnd
  const lineAt = off => text.slice(0, off).split('\n').length
  noteOnLines(t.path, lineAt(s), lineAt(e > s && text[e - 1] === '\n' ? e - 1 : e), text)
}

// The line-number icon in the editor: a note on that line, or on the selection when the line is part of it.
export function noteOnEditorLine(line) {
  const t = ctx.activeTab(), ed = ctx.$('#editor')
  if (!t || t.binary) return
  const text = ed.value, s = ed.selectionStart, e = ed.selectionEnd
  const lineAt = off => text.slice(0, off).split('\n').length
  const a = lineAt(s), b = lineAt(e > s && text[e - 1] === '\n' ? e - 1 : e)
  if (b > a && line >= a && line <= b) noteOnLines(t.path, a, b, text)
  else noteOnLines(t.path, line, line, text)
}

// The open notes that touch lines a..b of a file, for marking them in the Markdown preview.
export const notesIn = (path, a, b) => review.notes.filter(n => n.path === path && n.line > 0 && !n.done && n.side !== 'old' && n.line <= b && lastLine(n) >= a)

// Whether a diff line has a note on it, to mark it.
export const hasNoteAt = (f, l) => !!f && notable() && l.t !== 'meta' && notesAt(f.path, l).length > 0

export const noteLinesFor = path => {
  const set = new Map()
  for (const n of review.notes) if (n.path === path && n.line > 0 && !n.done && n.side !== 'old') for (let k = n.line; k <= lastLine(n); k++) set.set(k, n.id)
  return set
}

// Clicking a note's marker in the editor edits it.
export function openNoteById(id) {
  const n = review.notes.find(x => x.id === id)
  if (!n) return
  noteDialog({
    title: 'Note', kicker: `${n.path.split('/').pop()}${n.line ? `:${n.line}${n.end && n.end !== n.line ? `–${n.end}` : ''}` : ''}`, quote: n.code || '', text: n.text,
    onSave: text => { n.text = text; saveReview(n.path) },
    onDelete: () => { review.notes = review.notes.filter(x => x.id !== n.id); saveReview(n.path) },
  })
}

// ---------- keys in the review ----------
export function handleKey(e) {
  if (e.key !== 'c' || ctx.state.mode !== 'diff' || !notable()) return false
  const s = ctx.state, f = s.diffFiles[s.current]
  if (!f || s.hunk < 0) return false
  hunkAction('note', f, s.hunk)
  return true
}

// ---------- the Notes rail ----------
export const hasNotes = f => review.notes.some(n => n.path === f.path && !n.done)

export function promptText() {
  const st = ctx.state.status || {}
  return reviewPrompt({ repo: st.root ? st.root.split('/').pop() : '', branch: st.branch || '', notes: review.notes })
}

const rowRange = n => (!n.line ? 'file' : n.end && n.end !== n.line ? `${n.line}–${n.end}` : `${n.side === 'old' ? '−' : ''}${n.line}`)

export function renderNotesPane() {
  const box = ctx.$('#notes')
  const open = review.notes.filter(n => !n.done), done = review.notes.length - open.length
  const badge = ctx.$('#note-count')
  if (badge) badge.textContent = open.length || ''
  if (!box) return
  const byFile = new Map()
  for (const n of [...review.notes].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line)) byFile.has(n.path) ? byFile.get(n.path).push(n) : byFile.set(n.path, [n])
  let h = `<div class="notes-head"><b>${open.length}</b> open · ${done} addressed</div>`
  h += `<div class="notes-acts"><button class="btn sm primary grow" data-notes="prompt" ${open.length ? '' : 'disabled'} title="Copy the open notes with instructions an agent can follow">Copy for agent</button><button class="btn sm" data-notes="plain" ${review.notes.length ? '' : 'disabled'} title="Copy only the file, line and note of each">Copy notes</button><button class="btn sm quiet" data-notes="file" title="Add a note to the file you are looking at">Add file note</button></div>`
  if (review.notes.length) h += `<div class="notes-acts notes-tidy"><button class="btn sm quiet" data-notes="clear" ${done ? '' : 'disabled'} title="Remove the notes marked Done">Clear done</button><span class="grow"></span><button class="btn sm quiet danger-text" data-notes="clear-all" title="Delete every note">Clear all…</button></div>`
  if (!review.notes.length) h += `<div class="empty"><b>No notes yet</b>Click the sign column of a diff line, or select lines in the editor and press <kbd>⌥⌘M</kbd>. Notes you leave here can be copied for your agent.</div>`
  for (const [path, ns] of byFile) {
    h += `<div class="group-label qgroup"><span class="gname">${esc(path.split('/').pop())} <i>${esc(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')}</i></span><span class="count">${ns.length}</span></div>`
    h += ns.map(n => `<div class="nrow${n.done ? ' done' : ''}" tabindex="-1" data-nid="${esc(n.id)}" title="${esc(noteRef(n))}"><span class="nline">${rowRange(n)}</span><span class="ntext">${esc(n.text)}</span><span class="nacts"><button class="hbtn icon" data-nedit title="Edit" aria-label="Edit note">✎</button><button class="hbtn icon" data-ndel title="Delete" aria-label="Delete note">✕</button></span></div>`).join('')
  }
  // One roving Tab stop over the note rows (the Edit/Delete buttons keep their own stops);
  // focus returns to the remembered note after a repaint.
  const hadFocus = box.contains(document.activeElement) && !!document.activeElement?.dataset?.nid
  box.innerHTML = h
  const rows = [...box.querySelectorAll('.nrow')]
  if (!rows.some(el => el.dataset.nid === review.focusKey)) review.focusKey = rows[0]?.dataset.nid || ''
  rows.forEach(el => el.tabIndex = el.dataset.nid === review.focusKey ? 0 : -1)
  if (hadFocus) box.querySelector(`.nrow[data-nid="${CSS.escape(review.focusKey)}"]`)?.focus({ preventScroll: true })
}

export function initReview() {
  ctx.$('#notes')?.addEventListener('click', async e => {
    const b = e.target.closest('[data-notes]')
    if (b) {
      const k = b.dataset.notes
      if (k === 'clear') { review.notes = review.notes.filter(n => !n.done); return saveReview(true) }
      if (k === 'file') return addFileNote(ctx.currentPath?.())
      if (k === 'clear-all') {
        const ok = await ctx.ask({ title: `Delete ${review.notes.length} note${review.notes.length === 1 ? '' : 's'}`, kicker: 'no undo', tone: 'danger', ok: 'Delete all', html: '<p>Every note for this repository is removed, including the ones not yet addressed.</p>' })
        if (!ok) return
        review.notes = []; review.editing = null; return saveReview(true)
      }
      const text = k === 'prompt' ? promptText() : notesText(review.notes)
      try { await ctx.copyText(text); ctx.setStatus(k === 'prompt' ? 'Copied the review prompt for your agent' : 'Copied the notes', 'ok') } catch (err) { ctx.setStatus(err.message, 'err') }
      return
    }
    const row = e.target.closest('.nrow')
    if (!row) return
    review.focusKey = row.dataset.nid
    const n = review.notes.find(x => x.id === row.dataset.nid)
    if (!n) return
    if (e.target.closest('[data-nedit]')) return openNoteById(n.id)
    if (e.target.closest('[data-ndel]')) { review.notes = review.notes.filter(x => x.id !== n.id); return saveReview(n.path) }
    jumpToNote(n)
  })
  // Note rows are keyboard rows: arrows move between them (one roving Tab stop), and
  // Enter/Space jumps to the note exactly as a plain click does. The Edit and Delete
  // buttons keep their native behavior.
  ctx.$('#notes')?.addEventListener('keydown', e => {
    if (e.altKey || e.metaKey || e.ctrlKey) return
    if (e.target.closest('button, textarea, input')) return
    const row = e.target.closest('.nrow')
    if (!row) return
    const rows = [...ctx.$('#notes').querySelectorAll('.nrow')]
    const idx = rows.indexOf(row)
    if (idx < 0) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault(); e.stopPropagation()
      const j = Math.max(0, Math.min(rows.length - 1, e.key === 'ArrowDown' ? idx + 1 : e.key === 'ArrowUp' ? idx - 1 : e.key === 'Home' ? 0 : rows.length - 1))
      review.focusKey = rows[j].dataset.nid
      rows.forEach(el => el.tabIndex = el.dataset.nid === review.focusKey ? 0 : -1)
      rows[j].focus()
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault(); e.stopPropagation()
      const n = review.notes.find(x => x.id === row.dataset.nid)
      if (n) jumpToNote(n)
    }
  })
  loadReview()
}

// Takes you to the note: where the diff draws it, else in the editor at its line.
async function jumpToNote(n) {
  if (ctx.state.mode === 'diff') {
    const el = ctx.$(`#diff [data-note="${CSS.escape(n.id)}"]`)
    if (el) return el.scrollIntoView({ block: 'center' })
  }
  await ctx.openFile(n.path, n.line ? { line: n.line } : {})
}
