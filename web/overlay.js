// One overlay system: a layer stack for modals (confirm, prompt, panel and the static shells such as
// Settings and Help) and one anchored Menu. Pure helpers come first, so they run under node:test.
// The DOM part below uses only document/window and never imports app state.

import { nextInDialog } from './focus.js'

// ---------- pure logic ----------

// Stack bookkeeping: the top layer owns the keyboard and every layer under it is inert.
export const stackPush = (stack, layer) => [...stack.filter(l => l !== layer), layer]
export const stackRemove = (stack, layer) => stack.filter(l => l !== layer)
export const stackTop = stack => stack[stack.length - 1] || null

// Which elements of `items` ({ el, keep }) should be inert while `top` is the top layer: everything
// except the top layer itself and anything marked keep (live regions, the overlay root).
export function inertPlan(items, top) {
  return items.filter(it => !it.keep && it.el !== top).map(it => it.el)
}

// After a layer or menu closes, focus returns to its opener only when nobody else holds focus:
// nowhere (body) or inside the thing that just closed. A newer overlay that already took focus keeps it.
export function shouldRestoreFocus({ openerConnected, activeIsBody, activeInside }) {
  return !!openerConnected && (!!activeIsBody || !!activeInside)
}

// Enter inside a dialog: activate the primary unless focus is on another button; in a textarea only with ⌘/Ctrl.
export function enterActivates({ tag = '', role = '', mod = false }) {
  tag = tag.toUpperCase()
  if (tag === 'TEXTAREA') return mod
  if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || role === 'button') return false
  return true
}

// Next index among enabled items, wrapping. `from` of -1 starts from the edge for the direction.
export function nextIndex(disabled, from, dir) {
  const n = disabled.length
  if (!n || disabled.every(Boolean)) return -1
  let i = from < 0 ? (dir > 0 ? -1 : 0) : from
  for (let k = 0; k < n; k++) {
    i = (i + dir + n) % n
    if (!disabled[i]) return i
  }
  return -1
}
export const edgeIndex = (disabled, last) => nextIndex(disabled, last ? 0 : -1, last ? -1 : 1)

// Typeahead: the next enabled label starting with the buffer. Repeating one letter cycles that letter's items.
export function typeahead(labels, disabled, buffer, from) {
  const q = buffer.toLowerCase(), n = labels.length
  if (!q || !n) return -1
  const cycle = q.length > 1 && [...q].every(ch => ch === q[0])
  const needle = cycle ? q[0] : q
  for (let k = 1; k <= n; k++) {
    const i = (Math.max(from, -1) + k + n) % n
    if (!disabled[i] && labels[i].toLowerCase().startsWith(needle)) return i
  }
  return -1
}

export const menuWidth = anchorWidth => Math.min(360, Math.max(220, Math.round(anchorWidth || 0)))

// Anchored placement. anchor is a rect {left,right,top,bottom} or a point {x,y}; size is the menu's natural size.
// Opens below and flips above when there is no room; left-aligned and flips to right-aligned (or to the left of
// the anchor with side:'right'). maxHeight is what remains on the chosen side, so the menu scrolls inside.
export function placeMenu({ anchor, size, viewport, margin = 8, gap = 4, align = 'auto', side = 'bottom' }) {
  const point = anchor.x !== undefined
  const a = point ? { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y } : anchor
  const g = point ? 0 : gap
  const { w, h } = size, vw = viewport.w, vh = viewport.h
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)))
  if (side === 'right') {
    const fits = a.right + g + w <= vw - margin
    const left = clamp(fits ? a.right + g : a.left - g - w, margin, vw - margin - w)
    const maxHeight = vh - margin * 2, hh = Math.min(h, maxHeight)
    return { left, top: clamp(a.top, margin, vh - margin - hh), maxHeight, flipX: !fits, flipY: false }
  }
  let left = align === 'end' ? a.right - w : a.left
  if (align === 'auto' && left + w > vw - margin) left = a.right - w
  const flipX = left !== a.left
  left = clamp(left, margin, vw - margin - w)
  const below = vh - margin - (a.bottom + g), above = a.top - g - margin
  let top, maxHeight, flipY = false
  if (h <= below || (below >= above && h > above)) { top = a.bottom + g; maxHeight = below }
  else { top = a.top - g - Math.min(h, above); maxHeight = above; flipY = true }
  return { left, top: Math.max(margin, top), maxHeight: Math.max(0, maxHeight), flipX, flipY }
}

// Items arrive from many call sites. Drop falsy entries, collapse stray separators, and read the legacy
// "✓  " / four-space label prefix as a checked flag so old call sites keep working.
export function normalizeItems(items) {
  const out = []
  for (const raw of items || []) {
    if (!raw) continue
    let it = raw
    if (it.label && it.checked === undefined && (it.label.startsWith('✓  ') || it.label.startsWith('    '))) {
      it = { ...it, checked: it.label.startsWith('✓'), label: it.label.slice(3).trimStart() }
    }
    if (it.sep) { if (!out.length || out[out.length - 1].sep) continue }
    else if (it.heading && out.length && out[out.length - 1].heading) out.pop()
    out.push(it)
  }
  while (out.length && (out[out.length - 1].sep || out[out.length - 1].heading)) out.pop()
  return out
}

// ---------- DOM ----------

const FOCUSABLE = 'button, input, select, textarea, a[href], summary, [tabindex]:not([tabindex="-1"])'
const KEEP = '[data-overlay-keep], [aria-live], [role="status"], [role="alert"], [class*="toast"], [id*="toast"], script, style, link, template'
const EXIT_MS = 120
const ICON_CLOSE = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>'
const ICON_CHECK = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7"/></svg>'
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const isBody = el => !el || el === document.body || el === document.documentElement
let uid = 0

let rootEl = null
function root() {
  if (rootEl?.isConnected) return rootEl
  rootEl = document.createElement('div')
  rootEl.id = 'overlay-root'
  rootEl.dataset.overlayKeep = ''
  document.body.append(rootEl)
  return rootEl
}

// Input modality: whether the last thing the user did was press a key. Menus open with focus on the first
// item after a key, and on the menu itself after a pointer.
let byKeyboard = false
// Was the last input a key press? Callers that move focus on their own use it to show or skip the focus ring.
export const lastInputWasKey = () => byKeyboard

export function visibleFocusables(scope) {
  return [...scope.querySelectorAll(FOCUSABLE)].filter(el => !el.disabled && !el.hidden && !el.closest('[hidden], [inert]') && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
}

// ----- layers -----
let stack = []
const madeInert = new Set()
const exits = new WeakMap()

function applyInert() {
  const top = stackTop(stack)
  const cand = []
  for (const el of document.body.children) {
    if (el === rootEl) for (const c of el.children) cand.push({ el: c, keep: c.classList.contains('menu') })
    else cand.push({ el, keep: el.matches(KEEP) })
  }
  const want = new Set(top ? inertPlan(cand, top.el) : [])
  for (const el of madeInert) if (!want.has(el)) { el.inert = false; madeInert.delete(el) }
  for (const el of want) if (!el.inert) { el.inert = true; madeInert.add(el) }
}

export const topLayer = () => stackTop(stack)
export const layerCount = () => stack.length

// Show `el` (a .modal scrim) as the top layer. opener: where focus returns on close (default: the focused element).
// onClose runs once when the layer closes. requestClose is what Esc and the backdrop call (default: closeLayer).
export function openLayer(el, o = {}) {
  clearTimeout(exits.get(el))
  exits.delete(el)
  el.classList.remove('closing')
  el.inert = false
  const layer = {
    el, opener: o.opener === undefined ? document.activeElement : o.opener, closed: false,
    onClose: o.onClose, escape: o.escape !== false, dynamic: !!o.dynamic, id: ++uid,
    close: () => closeLayer(layer),
    requestClose: () => (o.requestClose ? o.requestClose(layer) : closeLayer(layer)),
  }
  if (isBody(layer.opener) || el.contains(layer.opener)) layer.opener = null
  stack = stackPush(stack.filter(l => l.el !== el), layer)
  el.style.zIndex = String(100 + stack.length * 10)
  el.hidden = false
  applyInert()
  if (o.backdrop !== false) {
    let down = null
    el.addEventListener('mousedown', e => { down = e.target })
    el.addEventListener('click', e => {
      // a drag that starts in the card and ends on the scrim must not close it
      if (e.target === el && down === el && !layer.closed && !o.dirty?.()) layer.requestClose()
    })
  }
  const focus = typeof o.focus === 'function' ? o.focus() : typeof o.focus === 'string' ? el.querySelector(o.focus) : o.focus
  const card = el.querySelector('[role="dialog"], [role="alertdialog"], .palette-card') || el
  const first = focus || visibleFocusables(card)[0]
  if (first) first.focus({ preventScroll: true })
  else { card.tabIndex = -1; card.focus({ preventScroll: true }) }
  return layer
}

export function closeLayer(layer, { restoreFocus = true } = {}) {
  if (!layer || layer.closed) return
  layer.closed = true
  const { el } = layer
  stack = stackRemove(stack, layer)
  applyInert()
  const act = document.activeElement
  const back = layer.opener
  el.inert = true
  el.classList.add('closing')
  const finish = () => {
    exits.delete(el)
    el.classList.remove('closing')
    el.inert = false
    el.style.zIndex = ''
    if (layer.dynamic) el.remove()
    else el.hidden = true
  }
  if (reduced()) finish()
  else exits.set(el, setTimeout(finish, EXIT_MS))
  if (restoreFocus && shouldRestoreFocus({ openerConnected: back?.isConnected, activeIsBody: isBody(act), activeInside: el.contains(act) })) {
    back.focus({ preventScroll: true })
  }
  layer.onClose?.()
}

function onKeydown(e) {
  if (e.isComposing || e.keyCode === 229) return
  if (menu && menuKey(e)) return
  const top = stackTop(stack)
  if (!top) return
  if (e.key === 'Escape' && top.escape) { e.preventDefault(); e.stopPropagation(); top.requestClose() }
  else if (e.key === 'Tab') {
    e.preventDefault()
    const card = top.el.querySelector('[role="dialog"], [role="alertdialog"], .palette-card') || top.el
    nextInDialog(visibleFocusables(card), document.activeElement, e.shiftKey)?.focus({ preventScroll: true })
  }
}

// ----- dialogs: confirm, prompt, panel -----
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }
const hintHTML = text => `<kbd>Esc</kbd> ${text}`

// openDialog builds the one modal anatomy: header (h2, optional description, ×), body, footer (hint left;
// Cancel then the primary on the right). Returns { el, card, body, buttons, input, close(result), result }.
//   kind: 'confirm' | 'prompt' | 'panel'     size: 'dialog' | 'panel' | 'wide'
//   body: trusted HTML string or a Node      tone: '' | 'danger' | 'warn' (colours --tone inside the body)
//   destructive: danger primary + alertdialog + focus on Cancel;  cautious: focus on Cancel only
//   input: { label, value, placeholder, end, validate(value) => message }   actions (panel): [{ label, primary, danger, run }]
export function openDialog(o) {
  const kind = o.kind || 'confirm'
  const destructive = !!o.destructive
  const size = o.size || (kind === 'panel' ? 'panel' : 'dialog')
  const id = 'ov' + ++uid
  const scrim = el('div', `modal is-${size === 'dialog' ? 'dialog' : 'panel'}${kind === 'panel' ? '' : ' is-confirm'}`)
  if (o.tone) scrim.dataset.tone = o.tone
  const card = el('div', `modal-card ov-${size}`)
  card.setAttribute('role', destructive ? 'alertdialog' : 'dialog')
  card.setAttribute('aria-modal', 'true')
  card.setAttribute('aria-labelledby', id + '-t')
  const head = el('header', 'modal-head')
  const titles = el('div', 'modal-titles')
  const h = el('h2', 'modal-title', o.title); h.id = id + '-t'
  titles.append(h)
  if (o.description) { const d = el('p', 'modal-desc', o.description); d.id = id + '-d'; titles.append(d); card.setAttribute('aria-describedby', d.id) }
  const x = el('button', 'btn quiet icon modal-x'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.title = 'Close'; x.innerHTML = ICON_CLOSE
  head.append(titles, x)
  const body = el('div', 'modal-body' + (kind === 'panel' ? ' xmodal-body' : ' is-dialog'))
  const msg = kind === 'panel' ? body : el('div', 'dialog-msg')
  if (typeof o.body === 'string') msg.innerHTML = o.body
  else if (o.body) msg.append(o.body)
  if (msg !== body) body.append(msg)
  if (kind !== 'panel' && !o.description && msg.childElementCount && !card.hasAttribute('aria-describedby')) { msg.id = id + '-d'; card.setAttribute('aria-describedby', msg.id) }

  let input = null, errEl = null
  if (kind === 'prompt') {
    const cfg = o.input || {}
    const label = el('label', 'dialog-field')
    label.append(el('span', '', cfg.label || ''))
    input = el('input', 'field'); input.autocomplete = 'off'; input.spellcheck = false
    input.value = cfg.value || ''; input.placeholder = cfg.placeholder || ''
    errEl = el('p', 'dialog-error'); errEl.id = id + '-e'; errEl.hidden = true
    label.append(input, errEl)
    body.append(label)
  }

  const foot = el('footer', 'modal-foot')
  const hint = el('span', 'modal-hint')
  const acts = el('span', 'modal-actions xmodal-actions')
  const buttons = {}
  let primary = null, cancel = null
  const layerRef = { layer: null }
  let settled = false
  const settle = v => { if (settled) return; settled = true; resolveFn(v); layerRef.layer && closeLayer(layerRef.layer) }
  let resolveFn
  const result = new Promise(r => { resolveFn = r })
  const api = { el: scrim, root: scrim, card, body, buttons, get input() { return input }, close: settle, result, get layer() { return layerRef.layer } }

  if (kind === 'panel') {
    for (const a of o.actions || []) {
      const b = el('button', 'btn' + (a.primary ? ' primary' : '') + (a.danger ? ' is-danger' : ''), a.label); b.type = 'button'
      b.onclick = async () => {
        if (b.disabled) return
        b.disabled = true
        let keep = false
        try { keep = (await a.run?.(api)) === false } catch (e) { keep = true; o.onError?.(e) }
        if (b.isConnected) b.disabled = false
        if (!keep && !settled) settle(a.label)
      }
      acts.append(b)
      buttons[a.label] = b
      if (a.primary) primary = b
      if (a.label === 'Cancel') cancel = b
    }
    if (o.footer) foot.append(o.footer)
    hint.innerHTML = o.hint ?? (cancel ? hintHTML('to cancel') : hintHTML('to close'))
  } else {
    cancel = el('button', 'btn', o.cancel || 'Cancel'); cancel.type = 'button'
    primary = el('button', 'btn primary' + (destructive ? ' is-danger' : ''), o.confirm || 'OK'); primary.type = 'button'
    cancel.onclick = () => settle(null)
    acts.append(cancel, primary)
    buttons.cancel = cancel; buttons.primary = primary
    hint.innerHTML = o.hint ?? hintHTML('to cancel')
    const act = () => {
      if (primary.disabled) return
      if (kind === 'confirm') return settle(true)
      settle(input.value.trim())
    }
    primary.onclick = act
    if (input) {
      const validate = o.input?.validate
      const check = () => {
        const v = input.value.trim()
        const m = v && validate ? validate(v) : ''
        errEl.hidden = !m
        errEl.textContent = m || ''
        input.setAttribute('aria-invalid', m ? 'true' : 'false')
        if (m) input.setAttribute('aria-describedby', errEl.id); else input.removeAttribute('aria-describedby')
        primary.disabled = !v || !!m
      }
      input.addEventListener('input', check)
      check()
    }
  }
  if (primary && !o.noEnter) {
    card.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing || e.defaultPrevented) return
      const t = e.target, mod = e.metaKey || e.ctrlKey
      if (!enterActivates({ tag: t.tagName, role: t.getAttribute?.('role') || '', mod })) return
      e.preventDefault()
      primary.click()
    })
  }
  if (!acts.childElementCount && !o.footer) foot.hidden = true
  foot.prepend(hint)
  foot.append(acts)
  x.onclick = () => settle(null)
  card.append(head, body, foot)
  scrim.append(card)
  root().append(scrim)

  const dirty = o.dirty || (input ? () => input.value !== (o.input?.value || '') : null)
  const first = o.focus
    ? (typeof o.focus === 'string' ? card.querySelector(o.focus) : o.focus)
    : input ? input
      : (destructive || o.cautious) && cancel ? cancel
        : kind === 'panel' ? (body.querySelector('input, textarea, select') || primary || acts.querySelector('button') || x)
          : primary
  layerRef.layer = openLayer(scrim, {
    opener: o.opener, dynamic: true, dirty, focus: first,
    requestClose: () => settle(null),
    onClose: () => { if (!settled) { settled = true; resolveFn(null) } o.onClose?.(api) },
  })
  if (input) { o.input?.end ? input.setSelectionRange(input.value.length, input.value.length) : input.select() }
  return api
}

// The legacy ask() signature: resolves true (or the typed text with `input`) when confirmed, null when cancelled.
// `kicker` is ignored (overlays audit F21); tone 'danger' = destructive primary, any tone focuses Cancel.
let current = null
export function ask({ title, html = '', tone = '', ok = 'OK', input = null, description = '', validate, opener } = {}) {
  current?.close(null)
  const d = openDialog({
    kind: input ? 'prompt' : 'confirm', title, description, body: html, confirm: ok, tone,
    destructive: tone === 'danger', cautious: !!tone && !input, opener,
    input: input && { ...input, validate: input.validate || validate },
    onClose: api => { if (current === api) current = null },
  })
  current = d
  return d.result
}
export const confirmDialog = o => openDialog({ ...o, kind: 'confirm' }).result
export const promptDialog = o => openDialog({ ...o, kind: 'prompt' }).result
export const openPanel = o => openDialog({ ...o, kind: 'panel' })

// ----- menu -----
let menu = null

const menuItems = () => (menu ? [...menu.el.querySelectorAll('.menu-item')] : [])

function setActive(i) {
  const items = menuItems()
  if (items[i]) items[i].focus({ preventScroll: true })
}
function menuKey(e) {
  const m = menu
  const items = menuItems(), dis = items.map(b => b.disabled)
  const at = items.indexOf(document.activeElement)
  const key = e.key
  const inMenu = m.el.contains(document.activeElement)
  if (key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu('escape'); return true }
  if (key === 'Tab') { e.preventDefault(); e.stopPropagation(); closeMenu('tab'); return true }
  if (!inMenu && !isBody(document.activeElement)) return false
  if (key === 'ArrowDown' || key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setActive(nextIndex(dis, at, key === 'ArrowDown' ? 1 : -1)); return true }
  if (key === 'Home' || key === 'End') { e.preventDefault(); e.stopPropagation(); setActive(edgeIndex(dis, key === 'End')); return true }
  if ((key === 'Enter' || key === ' ') && at >= 0) { e.preventDefault(); e.stopPropagation(); items[at].click(); return true }
  if (key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && key !== ' ') {
    e.preventDefault(); e.stopPropagation()
    clearTimeout(m.typeTimer)
    m.buffer += key
    m.typeTimer = setTimeout(() => { m.buffer = '' }, 700)
    const i = typeahead(items.map(b => b.dataset.label), dis, m.buffer, at)
    if (i >= 0) setActive(i)
    return true
  }
  if (key === 'ArrowLeft' || key === 'ArrowRight') { e.preventDefault(); return true }
  return false
}

// openMenu(anchorOrPoint, items, { onClose, head, align, side, label, keyboard, focus })
// anchorOrPoint: an Element (the trigger: gets aria-expanded) or { x, y }.
// items: { id, label, kbd, icon, checked, radioGroup, danger, disabled, run } | { sep: true } | { heading: '…' }
export function openMenu(target, items, o = {}) {
  const isEl = target instanceof Element
  if (menu && isEl && menu.trigger === target) { closeMenu('toggle'); return null }
  closeMenu('replace')
  const list = normalizeItems(items)
  if (!list.some(it => !it.sep && !it.heading)) return null
  const opener = isEl ? target : (isBody(document.activeElement) ? null : document.activeElement)
  const keyOpen = o.keyboard ?? byKeyboard
  const el_ = el('div', 'menu')
  const mid = 'mn' + ++uid
  el_.id = mid
  el_.setAttribute('role', 'menu')
  el_.tabIndex = -1
  const label = o.label || (isEl ? (target.getAttribute('aria-label') || target.title || '') : '')
  if (label) el_.setAttribute('aria-label', label)
  const marked = list.some(it => it.checked !== undefined)
  if (marked) el_.classList.add('has-marks')
  if (o.head) { const hd = el('div', 'menu-head'); hd.append(el('span', '', o.head)); hd.title = o.head; el_.append(hd) }
  const runs = new Map()
  for (const it of list) {
    if (it.sep) { const s = el('div', 'menu-sep'); s.setAttribute('role', 'separator'); el_.append(s); continue }
    if (it.heading) { const hd = el('div', 'menu-heading', it.heading); hd.setAttribute('role', 'presentation'); el_.append(hd); continue }
    const b = el('button', 'menu-item' + (it.danger ? ' danger' : '')); b.type = 'button'; b.tabIndex = -1
    const checkable = it.checked !== undefined
    b.setAttribute('role', checkable ? (it.radioGroup ? 'menuitemradio' : 'menuitemcheckbox') : 'menuitem')
    if (checkable) b.setAttribute('aria-checked', String(!!it.checked))
    if (it.id) b.dataset.id = it.id
    b.dataset.label = it.label
    if (it.title) b.title = it.title
    if (it.disabled) b.disabled = true
    if (marked) { const mk = el('span', 'mi-mark'); mk.setAttribute('aria-hidden', 'true'); mk.innerHTML = checkable ? ICON_CHECK : ''; b.append(mk) }
    if (it.icon) { const ic = el('span', 'mi-icon'); ic.setAttribute('aria-hidden', 'true'); ic.innerHTML = it.icon; b.append(ic) }
    b.append(el('span', 'mi-label', it.label))
    if (it.kbd) b.append(el('kbd', 'mi-kbd', it.kbd))
    runs.set(b, it)
    el_.append(b)
  }
  if (isEl) { if (!target.hasAttribute('aria-haspopup')) target.setAttribute('aria-haspopup', 'menu'); target.setAttribute('aria-expanded', 'true') }
  const anchor = isEl ? target.getBoundingClientRect() : { x: target.x, y: target.y }
  const w = menuWidth(isEl ? anchor.width : 0)
  el_.style.minWidth = w + 'px'
  el_.style.visibility = 'hidden'
  root().append(el_)
  const size = { w: el_.offsetWidth, h: el_.offsetHeight }
  const p = placeMenu({ anchor, size, viewport: { w: innerWidth, h: innerHeight }, align: o.align || 'auto', side: o.side || 'bottom' })
  el_.style.left = p.left + 'px'
  el_.style.top = p.top + 'px'
  el_.style.maxHeight = p.maxHeight + 'px'
  el_.classList.toggle('flip-y', p.flipY)
  el_.style.visibility = ''
  if (isEl) target.setAttribute('aria-controls', mid)
  menu = { el: el_, trigger: isEl ? target : null, opener, onClose: o.onClose, buffer: '', typeTimer: 0 }
  el_.addEventListener('click', e => {
    const b = e.target.closest('.menu-item')
    const it = b && runs.get(b)
    if (!it || b.disabled) return
    closeMenu('select')
    // After this click has finished bubbling, so a popover the action opens is not closed by the same click.
    setTimeout(() => it.run?.(it), 0)
  })
  const items_ = menuItems()
  const first = o.focus ? items_.find(b => b.dataset.id === o.focus) : items_.find(b => !b.disabled)
  if (keyOpen) (first || el_).focus({ preventScroll: true })
  else el_.focus({ preventScroll: true })
  return { el: el_, close: () => closeMenu('api') }
}

export function closeMenu(reason = 'api') {
  const m = menu
  if (!m) return
  menu = null
  clearTimeout(m.typeTimer)
  const act = document.activeElement
  m.el.remove()
  if (m.trigger) { m.trigger.setAttribute('aria-expanded', 'false'); m.trigger.removeAttribute('aria-controls') }
  const pointerAway = reason === 'outside' || reason === 'blur'
  if (!pointerAway && shouldRestoreFocus({ openerConnected: m.opener?.isConnected, activeIsBody: isBody(act), activeInside: m.el.contains(act) })) {
    m.opener.focus({ preventScroll: true })
  }
  m.onClose?.(reason)
}
export const menuIsOpen = () => !!menu

function installListeners() {
  document.addEventListener('keydown', e => { byKeyboard = true; onKeydown(e) }, true)
  document.addEventListener('pointerdown', () => { byKeyboard = false }, true)
  document.addEventListener('pointerdown', e => {
    if (!menu || menu.el.contains(e.target) || menu.trigger?.contains(e.target)) return
    closeMenu('outside')
  }, true)
  document.addEventListener('contextmenu', e => { if (menu && !menu.el.contains(e.target)) closeMenu('outside') }, true)
  document.addEventListener('focusin', e => {
    if (menu && !menu.el.contains(e.target) && !menu.trigger?.contains(e.target)) closeMenu('blur')
  })
  window.addEventListener('blur', () => closeMenu('blur'))
  window.addEventListener('resize', () => closeMenu('resize'))
  document.addEventListener('scroll', e => { if (menu && !menu.el.contains(e.target)) closeMenu('scroll') }, true)
}
if (typeof document !== 'undefined') installListeners()
