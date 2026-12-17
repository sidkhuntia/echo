// One keyboard behaviour for every [role=tablist]: the mode switch, the sidebar and Git panel switches, the scope and
// view segments, the settings sections. Roving tabindex (one Tab stop per list: the selected tab), ←/→ (↑/↓ when the
// list is aria-orientation="vertical") move and activate, Home/End jump to the ends, and aria-selected follows the
// `.on` class that the rest of the app toggles.
//
// The index maths is pure (nextTab) so web/tablist.test.mjs runs it without a DOM.

// Which tab a key moves to, or -1 when the key is not a tab-list key. i is the current index, n the tab count.
export function nextTab(key, i, n, vertical = false) {
  if (n < 1) return -1
  if (key === 'Home') return 0
  if (key === 'End') return n - 1
  const fwd = vertical ? 'ArrowDown' : 'ArrowRight', back = vertical ? 'ArrowUp' : 'ArrowLeft'
  if (key === fwd) return (i + 1) % n
  if (key === back) return (i - 1 + n) % n
  return -1
}

// Did a class change add or remove the `.on` marker? Returns the new state, or null when `.on` did not change.
// The app flips `.on` alone on most tab lists, so a removed marker must clear aria-selected too (it used to stay "true"
// forever, leaving every visited tab with the selected look).
export function onChange(oldClass, newClass) {
  const had = /(^|\s)on(\s|$)/.test(oldClass || ''), has = /(^|\s)on(\s|$)/.test(newClass || '')
  return had === has ? null : has
}

export const isSelected = tab => tab.getAttribute('aria-selected') === 'true' || tab.classList.contains('on')
const usable = tab => !tab.disabled && !tab.hidden && !tab.closest('[hidden]')
const tabsOf = list => [...list.querySelectorAll('[role="tab"]')].filter(t => t.closest('[role="tablist"]') === list)

// tabindex 0 on the selected tab (or the first usable one when none is selected), -1 on the rest.
function roving(list, focused = null) {
  const tabs = tabsOf(list)
  const live = tabs.filter(usable)
  const stop = focused || live.find(isSelected) || live[0]
  for (const t of tabs) {
    const sel = String(isSelected(t))
    if (t.getAttribute('aria-selected') !== sel) t.setAttribute('aria-selected', sel) // same value would re-trigger the observer
    const idx = t === stop ? 0 : -1
    if (t.tabIndex !== idx) t.tabIndex = idx
  }
}

const lists = () => document.querySelectorAll('[role="tablist"]')

export function syncTablists(root = document) {
  for (const l of root.querySelectorAll?.('[role="tablist"]') || []) roving(l)
  if (root.matches?.('[role="tablist"]')) roving(root)
}

export function initTablists() {
  syncTablists()
  document.addEventListener('keydown', e => {
    const tab = e.target.closest?.('[role="tab"]')
    if (!tab || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return // a strip with its own keys (the file tabs) already handled it
    const list = tab.closest('[role="tablist"]')
    if (!list) return
    const tabs = tabsOf(list).filter(usable)
    const j = nextTab(e.key, tabs.indexOf(tab), tabs.length, list.getAttribute('aria-orientation') === 'vertical')
    if (j < 0) return
    e.preventDefault()
    const to = tabs[j]
    if (!to) return
    roving(list, to)
    to.focus()
    if (to !== tab) to.click()
  })
  // The app marks the selected tab with .on; mirror that into aria-selected and the roving stop.
  const watch = new MutationObserver(ms => {
    const dirty = new Set()
    for (const m of ms) {
      const t = m.target
      if (m.attributeName === 'class' && t.getAttribute?.('role') === 'tab') {
        const on = onChange(m.oldValue, t.getAttribute('class'))
        if (on !== null && t.getAttribute('aria-selected') !== String(on)) t.setAttribute('aria-selected', String(on))
      }
      if (t.getAttribute?.('role') === 'tab') { const l = t.closest('[role="tablist"]'); if (l) dirty.add(l) }
      else if (m.attributeName === 'hidden') for (const l of t.querySelectorAll?.('[role="tablist"]') || []) dirty.add(l) // a panel or dialog that holds tab lists appeared
    }
    for (const l of dirty) roving(l, l.contains(document.activeElement) && document.activeElement.getAttribute('role') === 'tab' && isSelected(document.activeElement) ? document.activeElement : null)
  })
  watch.observe(document.body, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'aria-selected', 'hidden', 'disabled'] })
  // Tab lists built later (dialogs) get their roving stop when they appear.
  const late = new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) syncTablists(n) })
  late.observe(document.body, { childList: true })
  const rootEl = document.getElementById('overlay-root')
  if (rootEl) late.observe(rootEl, { childList: true })
  document.addEventListener('focusin', e => { const l = e.target.closest?.('[role="tablist"]'); if (l && e.target.getAttribute('role') === 'tab') roving(l, e.target) })
  return { lists }
}
