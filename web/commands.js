// The command registry: every action echo has, by name. It is the one list behind the command palette, the
// keyboard shortcuts sheet and the ⋯ menu, so a shortcut can only be written down once.
//   { id, title, group, kbd, keywords, when, run }
// Titles are sentence case, verb first, and never hold the shortcut (that is `kbd`). An entry without `run` is
// reference-only: it documents a key that is handled elsewhere (arrows in the Log, Esc, ⌘-click…) and shows
// on the shortcuts sheet only. `when()` hides a command that does not apply right now.
import { ctx } from './ctx.js'
import * as R from './review.js'
import * as FO from './fileops.js'
import * as G from './gitui.js'
import * as Rp from './replace.js'
import * as Ed from './editor.js'
import { compareUI } from './compare.js'
import { runOp } from './ops.js'
import { withRenamed } from './changes.js'
import * as Lsp from './lsp.js'

// Groups appear once, in this order, in the palette and on the shortcuts sheet.
export const GROUPS = ['Navigate', 'View', 'Review', 'Git', 'Editor', 'File', 'Conflicts', 'Settings', 'App']

const cfgToggle = (key, label) => async () => {
  const old = ctx.state.config[key], v = !old
  ctx.state.config[key] = v; ctx.onConfig?.(key)
  try { await ctx.post('/api/config', { [key]: v }); ctx.setStatus(`${label}: ${v ? 'on' : 'off'}`, 'ok') }
  catch (e) { ctx.state.config[key] = old; ctx.onConfig?.(key); ctx.setStatus(e.message, 'err') }
}
const file = () => ctx.activeTab()
const git = a => () => ctx.gitAction(a)
const inDiff = () => ctx.state.mode === 'diff'
const live = () => ['head', 'worktree', 'staged'].includes(ctx.scope())
// The buttons of the hunk the review is on: the registry acts through them so it can never disagree with the buttons.
const hunkBtn = act => () => document.querySelector(`#diff .dfile[data-i="${ctx.state.current}"] .hunk[data-h="${ctx.state.hunk}"] [data-hact="${act}"]`)
const hunkHas = act => () => inDiff() && live() && ctx.state.hunk >= 0 && !!hunkBtn(act)()
const conflictBtn = key => () => document.querySelector(`#conflict-bar [data-cf="${key}"]`)
const hasConflict = () => !!document.querySelector('#conflict-bar:not([hidden]) [data-cf]')

let all = null
const entry = (id, title, group, kbd, run, o = {}) => ({ id, title, group, kbd: kbd || '', run, keywords: '', ...o })
const key = (id, title, group, kbd) => entry(id, title, group, kbd, null)

// The full registry, built on first use. `when` is evaluated per call, never cached.
export function registry() {
  if (all) return all
  const s = ctx.state
  all = [
    // Navigate
    entry('nav.file', 'Go to file', 'Navigate', '⌘K', () => ctx.openPalette(''), { keywords: 'open find quick' }),
    entry('nav.commands', 'Show all commands', 'Navigate', '⌘⇧P', () => ctx.openPalette('>'), { keywords: 'palette actions run', menu: false, palette: false }),
    entry('nav.repo', 'Switch repository', 'Navigate', '⌘⇧O', () => ctx.openRepoSwitcher(), { keywords: 'project workspace open' }),
    entry('nav.review', 'Show review', 'Navigate', '', () => ctx.setMode('diff'), { keywords: 'diff changes mode' }),
    entry('nav.editor', 'Show editor', 'Navigate', '', () => ctx.setMode('file'), { keywords: 'file mode' }),
    entry('nav.log', 'Show log', 'Navigate', '', () => ctx.setMode('log'), { keywords: 'history commits mode' }),
    entry('nav.toggle', 'Switch between review and editor', 'Navigate', '⌘D', () => ctx.setMode(s.mode === 'diff' ? 'file' : 'diff')),
    entry('nav.next-file', 'Go to next file', 'Navigate', 'n', () => ctx.stepFile(1), { when: inDiff, keywords: 'changed' }),
    entry('nav.prev-file', 'Go to previous file', 'Navigate', 'p', () => ctx.stepFile(-1), { when: inDiff, keywords: 'changed' }),
    entry('nav.next-hunk', 'Go to next hunk', 'Navigate', 'j', () => ctx.stepHunk(1), { when: inDiff, keywords: 'change' }),
    entry('nav.prev-hunk', 'Go to previous hunk', 'Navigate', 'k', () => ctx.stepHunk(-1), { when: inDiff, keywords: 'change' }),
    entry('nav.commit', 'Go to commit…', 'Navigate', '', async () => {
      const h = await ctx.ask({ title: 'Go to commit', ok: 'Open', html: '<p class="note">Shows what that commit changed.</p>', input: { label: 'Commit hash or ref', placeholder: 'a1b2c3d' } })
      if (h?.trim()) ctx.showCommitDiff(h.trim(), h.trim().slice(0, 7))
    }, { keywords: 'sha hash revision' }),
    entry('nav.back', 'Go back from a definition', 'Navigate', '⌃-', () => Lsp.goBack(), { when: () => s.mode === 'file' }),
    entry('nav.reopen', 'Reopen closed tab', 'Navigate', '⌘⌥T', () => ctx.reopenClosedTab()),

    // View
    entry('view.sidebar', 'Toggle sidebar', 'View', '⌘B', () => document.querySelector('#tree-toggle').click()),
    entry('view.git', 'Toggle Git panel', 'View', '⌘J', () => ctx.toggleGit(), { keywords: 'drawer history commit' }),
    entry('view.tools', 'Open Git tools', 'View', '', () => ctx.toggleGit(true, 'tools'), { keywords: 'remotes worktrees reflog' }),
    entry('view.notes', 'Show review notes', 'View', '', () => { ctx.$('.desk').classList.remove('no-tree'); ctx.setRail('notes') }),
    entry('view.search', 'Search file contents', 'View', '⌘⇧F', () => { ctx.$('.desk').classList.remove('no-tree'); ctx.setRail('search') }, { keywords: 'grep find in files' }),
    entry('view.theme', 'Choose theme…', 'View', '', () => ctx.openThemes(), { keywords: 'colour color dark light appearance' }),
    entry('view.settings', 'Open settings', 'View', '⌘,', () => ctx.openSettings(), { keywords: 'preferences options' }),
    entry('view.help', 'Show keyboard shortcuts', 'View', '?', () => ctx.openHelp(), { keywords: 'keys help' }),

    // Review
    entry('review.stage-hunk', 'Stage hunk', 'Review', 's', () => hunkBtn('stage')()?.click(), { when: hunkHas('stage'), keywords: 'add' }),
    entry('review.unstage-hunk', 'Unstage hunk', 'Review', 'u', () => hunkBtn('unstage')()?.click(), { when: hunkHas('unstage'), keywords: 'remove' }),
    entry('review.discard-hunk', 'Discard hunk', 'Review', 'd', () => hunkBtn('discard')()?.click(), { when: hunkHas('discard'), keywords: 'revert throw away undo' }),
    entry('review.note', 'Add note on hunk', 'Review', 'c', () => hunkBtn('note')()?.click(), { when: () => inDiff() && s.hunk >= 0 && !!hunkBtn('note')(), keywords: 'comment' }),
    entry('review.edit-hunk', 'Open hunk in editor', 'Review', 'o', () => ctx.openCurrentHunk(), { when: inDiff, keywords: 'edit file' }),
    entry('review.expand-context', 'Expand context around hunk', 'Review', 'e', () => ctx.expandCurrent(), { when: () => inDiff() && s.hunk >= 0, keywords: 'more lines unchanged' }),
    entry('review.open-file', 'Open current file in editor', 'Review', '', () => { const p = ctx.currentPath(); if (p) ctx.openFile(p, { fromReview: true }) }, { when: inDiff }),
    entry('review.unified', 'Show stacked diff', 'Review', '', () => ctx.setDiffMode('unified'), { keywords: 'unified layout' }),
    entry('review.split', 'Show split diff', 'Review', '', () => ctx.setDiffMode('split'), { keywords: 'side by side layout' }),
    entry('review.toggle-split', 'Toggle split diff', 'Review', '', () => ctx.setDiffMode(s.config.diffMode === 'split' ? 'unified' : 'split'), { keywords: 'side by side layout stacked unified' }),
    entry('review.expand', 'Expand all files', 'Review', '', () => ctx.foldAll(false), { when: inDiff, keywords: 'unfold open' }),
    entry('review.collapse', 'Collapse all files', 'Review', '', () => ctx.foldAll(true), { when: inDiff, keywords: 'fold close' }),
    entry('review.note-lines', 'Add note on selected lines', 'Review', '⌘⌥M', () => R.addEditorNote(), { when: () => s.mode === 'file', keywords: 'comment' }),
    entry('review.note-file', 'Add note on this file', 'Review', '', () => R.addFileNote(ctx.currentPath()), { when: () => !!ctx.currentPath(), keywords: 'comment' }),
    entry('review.copy-agent', 'Copy notes for agent', 'Review', '', () => ctx.copyText(R.promptText()).then(() => ctx.notify({ kind: 'success', title: 'Copied the notes for the agent' }), e => ctx.notify({ kind: 'error', title: 'Could not copy', detail: e.message })), { keywords: 'prompt review clipboard' }),

    // Git
    entry('git.commit', 'Write commit message', 'Git', '', () => { ctx.setRail('changes'); ctx.$('.desk').classList.remove('no-tree'); setTimeout(() => ctx.$('#commit-message').focus(), 50) }, { keywords: 'commit' }),
    entry('git.commit-now', 'Commit staged files', 'Git', '⌘↵', () => ctx.$('#commit').click(), { when: () => !ctx.$('#commit').disabled, menu: false }),
    entry('git.fetch', 'Fetch all remotes', 'Git', '', git({ action: 'fetch' })),
    entry('git.pull', 'Pull', 'Git', '', git({ action: 'pull' })),
    entry('git.push', 'Push', 'Git', '', git({ action: 'push' })),
    entry('git.compare', 'Compare branches…', 'Git', '', () => compareUI(), { keywords: 'diff range' }),
    entry('git.restore-discard', 'Restore the last discard', 'Git', '', git({ action: 'discard:restore' }), { keywords: 'undo' }),
    entry('git.undo-commit', 'Undo the last commit', 'Git', '', () => ctx.undoLastCommit(), { keywords: 'reset soft' }),
    entry('git.stash', 'Stash all changes', 'Git', '', () => G.stashFiles(withRenamed([...s.changes.keys()], s.changes))),
    entry('git.reload', 'Reload', 'Git', '', () => ctx.refreshAll(), { keywords: 'refresh' }),
    entry('git.continue', 'Continue the operation in progress', 'Git', '', () => runOp('continue'), { when: () => !!s.status?.operation }),
    entry('git.abort', 'Abort the operation in progress', 'Git', '', () => runOp('abort'), { when: () => !!s.status?.operation }),

    // Editor
    entry('ed.save', 'Save file', 'Editor', '⌘S', () => ctx.saveFile()),
    entry('ed.find', 'Find in file', 'Editor', '⌘F', () => ctx.showFind(null), { keywords: 'search' }),
    entry('ed.replace', 'Replace in file', 'Editor', '⌘⌥F', () => { if (ctx.showFind(null)) Rp.toggleReplace(true) }, { keywords: 'find' }),
    entry('ed.new-file', 'Create file…', 'Editor', '⌘⌥N', () => { const d = s.selected || file()?.path || ''; ctx.fileAction('create', d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : '') }, { keywords: 'new' }),
    entry('ed.definition', 'Go to definition', 'Editor', 'F12', () => Lsp.goToDefinition(), { when: () => s.mode === 'file', keywords: '⌘-click lsp' }),
    entry('ed.lsp', 'Set up language servers…', 'Editor', '', () => Lsp.openSetup(), { keywords: 'lsp' }),
    entry('ed.json', 'Format JSON', 'Editor', '', () => Ed.formatJSON(), { when: () => s.mode === 'file' }),
    entry('ed.json-min', 'Minify JSON', 'Editor', '', () => Ed.formatJSON(true), { when: () => s.mode === 'file' }),
    entry('ed.eol', 'Convert line endings…', 'Editor', '', () => Ed.convertEol(), { when: () => s.mode === 'file', keywords: 'crlf lf' }),
    entry('ed.wrap', 'Toggle word wrap', 'Editor', '', () => { const b = ctx.$('#word-wrap'); b.checked = !b.checked; b.dispatchEvent(new Event('change')) }),
    entry('ed.blame', 'Toggle blame column', 'Editor', '', () => ctx.$('#blame-toggle').click()),
    entry('ed.preview', 'Switch markdown preview and edit', 'Editor', '⌘⇧V', () => { const t = file(); if (t) ctx.setPreview(!t.preview) }, { when: () => s.mode === 'file' && /\.(md|markdown)$/i.test(file()?.path || '') }),
    key('ed.k.comment', 'Toggle comment', 'Editor', '⌘/'),
    key('ed.k.move', 'Move line up or down', 'Editor', '⌥↑ ⌥↓'),
    key('ed.k.dup', 'Duplicate line up or down', 'Editor', '⇧⌥↑ ⇧⌥↓'),
    key('ed.k.delete', 'Delete line', 'Editor', '⌘⇧K'),
    key('ed.k.bracket', 'Jump to matching bracket', 'Editor', '⌘⇧\\'),
    key('ed.k.cursor', 'Add next match as cursor', 'Editor', '⌘⌥D'),
    key('ed.k.cursor-all', 'Select every match', 'Editor', '⌘⇧L'),
    key('ed.k.cursor-line', 'Add cursor above or below', 'Editor', '⌘⌥↑ ⌘⌥↓'),
    key('ed.k.indent', 'Indent or outdent', 'Editor', 'Tab ⇧Tab'),
    key('ed.k.back', 'Back to the review line you came from', 'Editor', 'Esc'),

    // File (the open file)
    entry('file.side', 'Open file to the side', 'File', '', () => FO.openSide(file().path), { when: () => !!file() }),
    entry('file.external', 'Open file in your editor…', 'File', '', () => FO.openExternal(file().path), { when: () => !!file() }),
    entry('file.default', 'Open file in default app', 'File', '', () => FO.openDefault(file().path), { when: () => !!file() }),
    entry('file.reveal', 'Reveal file in file manager', 'File', '', () => FO.reveal(file().path), { when: () => !!file(), keywords: 'finder' }),
    entry('file.rename', 'Rename or move file…', 'File', '', () => FO.rename(file().path), { when: () => !!file() }),
    entry('file.duplicate', 'Duplicate file…', 'File', '', () => FO.duplicate(file().path), { when: () => !!file() }),
    entry('file.delete', 'Delete file…', 'File', '', () => FO.remove(file().path, false), { when: () => !!file() }),
    entry('file.ignore', 'Add file to .gitignore', 'File', '', () => G.ignorePaths([file().path]), { when: () => !!file() }),
    entry('file.history', 'Show history of this file', 'File', '', () => ctx.openFileHistory(file().path), { when: () => !!file() }),
    entry('file.close-side', 'Close side view', 'File', '', () => FO.closeSide()),

    // Conflicts: only while a conflicted file is open
    entry('cf.next', 'Go to next conflict', 'Conflicts', 'F7', () => conflictBtn('next')()?.click(), { when: hasConflict }),
    entry('cf.prev', 'Go to previous conflict', 'Conflicts', '⇧F7', () => conflictBtn('prev')()?.click(), { when: hasConflict }),
    entry('cf.ours', 'Accept current side', 'Conflicts', '⌘⌥1', () => conflictBtn('ours')()?.click(), { when: hasConflict }),
    entry('cf.theirs', 'Accept incoming side', 'Conflicts', '⌘⌥2', () => conflictBtn('theirs')()?.click(), { when: hasConflict }),
    entry('cf.both', 'Accept both sides', 'Conflicts', '⌘⌥3', () => conflictBtn('both')()?.click(), { when: hasConflict }),
    entry('cf.resolve', 'Mark file resolved', 'Conflicts', '', () => document.querySelector('#conflict-bar [data-cf="stage"], #conflict-bar [data-cf="keep"]')?.click(), { when: hasConflict, keywords: 'stage' }),

    // Settings that flip in place
    entry('set.minimap', 'Toggle minimap', 'Settings', '', cfgToggle('minimap', 'Minimap'), { keywords: 'editor overview' }),
    entry('set.whitespace', 'Toggle whitespace', 'Settings', '', cfgToggle('whitespace', 'Whitespace'), { keywords: 'show editor tabs spaces' }),
    entry('set.guides', 'Toggle indent guides', 'Settings', '', cfgToggle('indentGuides', 'Indent guides'), { keywords: 'editor' }),
    entry('set.sticky', 'Toggle sticky scroll', 'Settings', '', cfgToggle('sticky', 'Sticky scroll'), { keywords: 'editor' }),
    entry('set.vim', 'Toggle Vim mode', 'Settings', '', cfgToggle('vim', 'Vim mode'), { keywords: 'editor modal' }),

    // App
    entry('app.quit', 'Stop all echo processes', 'App', '', () => ctx.stopAllRepos(), { keywords: 'quit exit shutdown' }),

    // Keys with no command of their own
    key('k.log', 'Previous or next commit in the Log', 'Navigate', '↑ ↓ j k'),
    key('k.log-open', 'Show the commit’s diff', 'Navigate', '↵'),
    key('k.esc', 'Close overlays and menus', 'App', 'Esc'),
    key('k.palette-cmd', 'Search commands from the file palette', 'App', '>'),
  ]
  return all
}

const order = g => { const i = GROUPS.indexOf(g); return i < 0 ? GROUPS.length : i }

// Commands that apply right now and can run: the palette's command list. Stable by group order, then registry order.
export function commands({ surface = 'palette' } = {}) {
  return registry()
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => c.run && c[surface] !== false && (!c.when || c.when()))
    .sort((a, b) => order(a.c.group) - order(b.c.group) || a.i - b.i)
    .map(({ c }) => c)
}

// Everything with a key, grouped, for the shortcuts sheet. Reference-only keys included; `when` is ignored
// because the sheet documents keys, not the current moment.
export function shortcutGroups(filter = '') {
  const q = filter.trim().toLowerCase()
  const by = new Map()
  for (const c of registry()) {
    if (!c.kbd) continue
    if (q && !`${c.title} ${c.kbd} ${c.group} ${c.keywords}`.toLowerCase().includes(q)) continue
    if (!by.has(c.group)) by.set(c.group, [])
    by.get(c.group).push(c)
  }
  return [...by].sort((a, b) => order(a[0]) - order(b[0])).map(([group, rows]) => ({ group, rows }))
}

// The shortcut for a command id, so a menu shows what the registry says.
export const kbdFor = id => registry().find(c => c.id === id)?.kbd || ''

// Split a kbd string into keycaps: "⌘⇧P" is three caps in one chord, "⌘⌥↑ ⌘⌥↓" two chords, "Tab ⇧Tab" two.
export function keycaps(kbd) {
  return kbd.split(' ').filter(Boolean).map(chord => (/^[⌘⌥⌃⇧]+/.test(chord) ? [...chord.match(/^[⌘⌥⌃⇧]+/)[0], chord.replace(/^[⌘⌥⌃⇧]+/, '')].filter(Boolean) : [chord]))
}
