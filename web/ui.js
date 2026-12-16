// Small shared pieces for the feature modules: a modal that holds interactive content, and a context menu.
// Both are thin adapters over overlay.js, which owns stacking, focus, inert and the menu keyboard model.
import { ctx } from './ctx.js'
import { openDialog, openMenu, closeMenu as closeOverlayMenu } from './overlay.js'

let current = null

// openModal shows a card with a body and action buttons. `body` is an element or trusted HTML.
// It returns { el, root, close, buttons }; Esc closes it, Tab stays inside, and closing returns focus
// to the control that opened it. `kicker` is accepted for old call sites and ignored.
export function openModal({ title, body = '', wide = false, actions = [] }) {
  closeModal()
  const m = openDialog({
    kind: 'panel', title, body, size: wide ? 'wide' : 'panel', actions,
    // A stray click on the backdrop must not throw away typed text (Esc and Cancel still close).
    dirty: () => [...(m?.body.querySelectorAll('textarea') || [])].some(t => t.value.trim()),
    onError: e => ctx.setStatus?.(String(e?.message || e), 'err'),
    onClose: api => { if (current === api) current = null },
  })
  current = m
  return m
}

export function closeModal() { current?.close() }

// popMenu shows a context menu at a point. items: { label, run, danger?, kbd?, sep?, checked?, disabled? }.
export function popMenu(items, x, y, head = '') {
  openMenu({ x, y }, items, { head })
}

export const closeMenu = () => closeOverlayMenu('api')
