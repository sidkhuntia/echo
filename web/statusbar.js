// Status bar items (PLAN D6, decisions §12). The bar is 28px of buttons and text, 13px, tabular figures:
//
//   statusbar.set(id, { text, title, label (aria-label), onClick, side: 'left'|'right', order, modes: ['diff','file','log'] | null, priority, icon })
//   statusbar.clear(id)
//   statusbar.setMode('diff' | 'file' | 'log')
//
// An item with onClick is a real <button>, otherwise a <span>. `modes: null` shows it in every mode.
// Below 700px only priority 1 items stay (priority defaults to 2). `icon` is 'spinner', 'warn' or 'branch'.
// Which items are visible is pure (visibleItems), so web/statusbar.test.mjs needs no DOM.

export function normalize(id, spec = {}) {
  return {
    id,
    text: String(spec.text ?? ''),
    title: spec.title || '',
    label: spec.label || '',
    onClick: typeof spec.onClick === 'function' ? spec.onClick : null,
    side: spec.side === 'right' ? 'right' : 'left',
    order: Number.isFinite(spec.order) ? spec.order : 0,
    modes: Array.isArray(spec.modes) ? spec.modes.slice() : null,
    priority: spec.priority === 1 ? 1 : 2,
    icon: spec.icon || '',
  }
}

// Left and right lists in display order: by `order`, ties in the order they were first set.
export function visibleItems(items, { mode = null, narrow = false } = {}) {
  const out = { left: [], right: [] }
  for (const it of items) {
    if (it.modes && !it.modes.includes(mode)) continue
    if (narrow && it.priority !== 1) continue
    out[it.side].push(it)
  }
  for (const side of ['left', 'right']) out[side] = out[side].map((it, i) => [it, i]).sort((a, b) => a[0].order - b[0].order || a[1] - b[1]).map(x => x[0])
  return out
}

export function createStatusbar({ onChange = () => {} } = {}) {
  const items = new Map()
  let mode = null
  const state = () => ({ items: [...items.values()], mode })
  return {
    set(id, spec) {
      if (!spec || !String(spec.text ?? '').trim()) return this.clear(id)
      items.set(id, normalize(id, spec))
      onChange(state())
    },
    clear(id) { if (items.delete(id)) onChange(state()) },
    setMode(m) { if (m !== mode) { mode = m; onChange(state()) } },
    mode: () => mode,
    has: id => items.has(id),
    get: id => items.get(id),
    visible: opts => visibleItems([...items.values()], { mode, ...opts }),
  }
}

// ---------- the renderer (browser only) ----------
const IC = {
  spinner: '<span class="sb-spin" aria-hidden="true"></span>',
  warn: '<svg class="sb-svg" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2 14.2 13H1.8z"/><path d="M8 6.6v3.2M8 11.6v.1"/></svg>',
  branch: '<svg class="sb-svg" viewBox="0 0 16 16" aria-hidden="true"><circle cx="5" cy="3.5" r="1.5"/><circle cx="5" cy="12.5" r="1.5"/><circle cx="11" cy="5.5" r="1.5"/><path d="M5 5v6M11 7c0 2.5-6 2-6 4"/></svg>',
}

function mount(bar) {
  const els = new Map()
  const root = () => document.querySelector('.statusbar')
  function make(it) {
    const el = document.createElement(it.onClick ? 'button' : 'span')
    if (it.onClick) el.type = 'button'
    el.className = 'sb-item'
    el.dataset.sb = it.id
    return el
  }
  return function render({ items }) {
    const host = root()
    if (!host) return
    // Hiding priority 2 items below 700px is CSS (data-priority); the pure filter's `narrow` is for tests.
    const vis = visibleItems(items, { mode: bar.mode() })
    const want = new Set([...vis.left, ...vis.right].map(i => i.id))
    for (const [id, el] of els) if (!want.has(id)) { el.remove(); els.delete(id) }
    for (const side of ['left', 'right']) {
      const box = host.querySelector(side === 'left' ? '.sb-left' : '.sb-right')
      if (!box) continue
      let prev = null
      for (const it of vis[side]) {
        let el = els.get(it.id)
        if (el && (el.tagName === 'BUTTON') !== !!it.onClick) { el.remove(); el = null }
        if (!el) { el = make(it); els.set(it.id, el) }
        el.dataset.priority = it.priority
        el.dataset.icon = it.icon
        const key = it.icon + '|' + it.text
        if (el._key !== key) { el._key = key; el.innerHTML = `${IC[it.icon] ? `<span class="sb-ic">${IC[it.icon]}</span>` : ''}<span class="sb-txt"></span>`; el.querySelector('.sb-txt').textContent = it.text }
        if (it.title) el.title = it.title; else el.removeAttribute('title')
        if (it.label) el.setAttribute('aria-label', it.label); else el.removeAttribute('aria-label')
        el._click = it.onClick
        // Place after the previous item (or first), before the anchor, without re-inserting what is already in place.
        const at = prev ? prev.nextSibling : box.firstChild
        if (el !== at) box.insertBefore(el, at)
        prev = el
      }
    }
  }
}

const hasDOM = typeof document !== 'undefined'
let render = null
export const statusbar = createStatusbar({ onChange: s => { if (hasDOM) (render ||= mount(statusbar))(s) } })
if (hasDOM) document.addEventListener('click', e => { const el = e.target.closest?.('.statusbar [data-sb]'); if (el?._click) el._click(e) })
