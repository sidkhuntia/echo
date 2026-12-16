// Editor chrome helpers (PLAN D6): tab labels and keys, status-bar texts and the file-actions menu.
// Everything here is pure so web/editor-chrome.test.mjs needs no DOM; editor.js and app.js do the wiring.

// ---------- tabs ----------
// tabLabels names each open file by its basename; when two share one, a muted parent folder says which
// is which (adding path segments until the labels differ).
export function tabLabels(paths) {
  const parts = paths.map(p => p.split('/'))
  const base = parts.map(s => s.at(-1))
  return paths.map((p, i) => {
    const name = base[i]
    if (base.filter(b => b === name).length < 2) return { name, dir: '' }
    const same = parts.filter((s, j) => j !== i && s.at(-1) === name)
    let depth = 1
    while (depth < parts[i].length - 1 && same.some(s => s.slice(-1 - depth, -1).join('/') === parts[i].slice(-1 - depth, -1).join('/'))) depth++
    return { name, dir: parts[i].slice(-1 - depth, -1).join('/') }
  })
}

// nextTab: which tab a key moves to (arrow keys wrap, Home/End jump), or -1 for a key that is not ours.
export function nextTab(i, n, key) {
  if (!n) return -1
  switch (key) {
    case 'ArrowRight': case 'next': return (i + 1) % n
    case 'ArrowLeft': case 'prev': return (i - 1 + n) % n
    case 'Home': return 0
    case 'End': return n - 1
    default: return -1
  }
}

// ---------- status bar texts ----------
// cursorInfo: 1-based line and column of the caret, and how many characters are selected.
export function cursorInfo(text, start, end = start) {
  const before = text.slice(0, start)
  const line = before.split('\n').length
  return { line, col: start - (before.lastIndexOf('\n') + 1) + 1, sel: Math.abs(end - start) }
}
export function posText({ line, col, sel }) {
  return `Ln ${line}, Col ${col}${sel ? ` · ${sel.toLocaleString()} selected` : ''}`
}
// indentText: "Spaces: 2" or "Tabs: 4" from the unit the editor indents with and the tab width.
export function indentText(unit, tabSize) {
  return unit === '\t' ? `Tabs: ${tabSize}` : `Spaces: ${unit.length}`
}

const LANGS = {
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  go: 'Go', py: 'Python', rs: 'Rust', rb: 'Ruby', java: 'Java', kt: 'Kotlin', swift: 'Swift', c: 'C', h: 'C', cc: 'C++', cpp: 'C++', hpp: 'C++', cs: 'C#',
  php: 'PHP', lua: 'Lua', zig: 'Zig', sh: 'Shell', bash: 'Shell', zsh: 'Shell', json: 'JSON', yml: 'YAML', yaml: 'YAML', toml: 'TOML',
  md: 'Markdown', markdown: 'Markdown', html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'SCSS', sql: 'SQL', xml: 'XML', svg: 'SVG', csv: 'CSV', vue: 'Vue', svelte: 'Svelte',
}
export function langName(path) {
  const base = path.slice(path.lastIndexOf('/') + 1)
  if (/^Dockerfile/i.test(base)) return 'Dockerfile'
  if (/^Makefile$/i.test(base)) return 'Makefile'
  const i = base.lastIndexOf('.')
  return (i > 0 && LANGS[base.slice(i + 1).toLowerCase()]) || 'Plain text'
}
// langText: the language, plus what its language server is doing when it has one.
export function langText(name, state) {
  return state ? `${name} · ${state}` : name
}
// lspLabel maps what the token request answered to the words the bar shows.
export function lspLabel(status) {
  return { ok: 'ready', starting: 'starting…', missing: 'not installed' }[status] || ''
}

// Editor font sizes below the 13px floor are clamped (settings used to offer 11 and 12).
export const clampFont = n => Math.max(13, Math.min(32, Math.round(Number(n)) || 13))

// ---------- file actions ----------
// fileActions is the one list behind the ⋯ menu. Nothing is hidden for lack of a mode: a Markdown preview
// still offers history and "open in", and the edit-only items stay in the menu, disabled, with the reason.
export function fileActions({ hasTab, text, editing, git, blame, json }) {
  if (!hasTab) return []
  const noEdit = text && !editing ? 'Switch to Edit to use this' : ''
  const items = [
    text && { id: 'note', label: 'Add a note for the agent…', kbd: '⌘⌥M', disabled: !editing, title: noEdit },
    { id: 'open', label: 'Open in another app…' },
    git && { id: 'history', label: 'File history' },
    text && git && { id: 'blame', label: 'Blame', checked: !!blame, disabled: !editing, title: noEdit },
    text && json && { id: 'json', label: 'Format JSON', disabled: !editing, title: noEdit },
  ]
  return items.filter(Boolean)
}
