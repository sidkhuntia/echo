// Notifications: a small toast stack, bottom-right above the status bar (decisions §12, PLAN D7).
//
//   notify({ kind: 'info' | 'success' | 'error', title, detail, action: { label, run }, timeout })
//
// returns a handle with dismiss(). info and success go away after 4s (paused while hovered or
// focused); an error stays until dismissed and keeps git's own output in `detail`. At most three are
// visible, the oldest leaves first, and an identical toast posted within 2s restarts the timer of
// the one on screen instead of stacking a copy.
//
// The queue, dedupe and timer logic (createNotifier) is pure so web/notify.test.mjs runs it with fake
// timers and no DOM; the renderer below only runs where a document exists.

export const AUTO_MS = 4000
export const DEDUPE_MS = 2000
export const MAX_VISIBLE = 3

export function createNotifier({ now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, max = MAX_VISIBLE, dedupeMs = DEDUPE_MS, autoMs = AUTO_MS, onChange = () => {} } = {}) {
  let items = [], seq = 0

  const find = id => items.find(i => i.id === id)
  function arm(it) {
    clearTimer(it.timer)
    it.timer = 0
    if (!(it.timeout > 0) || it.paused) return
    it.deadline = now() + it.remaining
    it.timer = setTimer(() => dismiss(it.id), it.remaining)
  }
  function dismiss(id) {
    const it = find(id)
    if (!it) return false
    clearTimer(it.timer)
    items = items.filter(i => i !== it)
    onChange(items.slice(), it)
    return true
  }
  function push(opts = {}) {
    const kind = ['info', 'success', 'error'].includes(opts.kind) ? opts.kind : 'info'
    const title = String(opts.title ?? '').trim()
    const detail = String(opts.detail ?? '').trim()
    const dup = items.find(i => i.kind === kind && i.title === title && i.detail === detail && now() - i.pushedAt <= dedupeMs)
    if (dup) {
      dup.pushedAt = now()
      dup.remaining = dup.timeout
      arm(dup)
      return dup.handle
    }
    const timeout = opts.timeout != null ? Math.max(0, +opts.timeout || 0) : kind === 'error' ? 0 : autoMs
    const it = { id: ++seq, kind, title, detail, action: opts.action || null, timeout, remaining: timeout, paused: false, timer: 0, deadline: 0, pushedAt: now() }
    it.handle = { id: it.id, dismiss: () => dismiss(it.id) }
    items.push(it)
    arm(it)
    while (items.length > max) dismiss(items[0].id)
    onChange(items.slice(), null)
    return it.handle
  }
  // Hovering or focusing a toast holds its timer; leaving gives it back what was left.
  function pause(id) {
    const it = find(id)
    if (!it || it.paused) return
    if (it.timer) it.remaining = Math.max(0, it.deadline - now())
    clearTimer(it.timer)
    it.timer = 0
    it.paused = true
  }
  function resume(id) {
    const it = find(id)
    if (!it || !it.paused) return
    it.paused = false
    arm(it)
  }
  return { push, dismiss, pause, resume, list: () => items.slice() }
}

// ---------- the renderer (browser only) ----------
const IC = {
  info: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 7.2v3.6M8 5.2v.1"/></svg>',
  success: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="m5.4 8.2 1.9 1.9 3.4-3.8"/></svg>',
  error: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 4.8v3.6M8 10.9v.1"/></svg>',
  close: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/></svg>',
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true } catch { /* fall through to the textarea route */ }
  const t = document.createElement('textarea')
  t.value = text
  t.style.cssText = 'position:fixed;opacity:0'
  document.body.append(t)
  t.select()
  let ok = false
  try { ok = document.execCommand('copy') } catch { /* denied */ }
  t.remove()
  return ok
}

function mountRenderer(n) {
  const els = new Map()
  let stack = null
  const ensure = () => {
    if (stack?.isConnected) return stack
    stack = document.createElement('div')
    stack.className = 'nt-stack'
    stack.id = 'notify-stack'
    stack.setAttribute('aria-label', 'Notifications')
    // Toasts stay reachable above any open dialog: the overlay layer never makes this region inert.
    stack.dataset.overlayKeep = ''
    document.body.append(stack)
    return stack
  }
  function build(it) {
    const el = document.createElement('div')
    el.className = 'nt-item'
    el.dataset.kind = it.kind
    el.dataset.id = it.id
    el.setAttribute('role', it.kind === 'error' ? 'alert' : 'status')
    const ic = document.createElement('span'); ic.className = 'nt-ic'; ic.innerHTML = IC[it.kind]
    const body = document.createElement('div'); body.className = 'nt-body'
    const title = document.createElement('div'); title.className = 'nt-title'; title.textContent = it.title
    body.append(title)
    if (it.detail) {
      const d = document.createElement(it.kind === 'error' ? 'pre' : 'div')
      d.className = 'nt-detail'
      d.textContent = it.detail
      if (it.kind === 'error') { d.tabIndex = 0; d.setAttribute('aria-label', 'Details') }
      body.append(d)
    }
    const acts = []
    if (it.kind === 'error' && it.detail) {
      const b = document.createElement('button')
      b.type = 'button'; b.className = 'nt-btn'; b.textContent = 'Copy details'
      b.onclick = async () => { const ok = await copy(`${it.title}\n${it.detail}`); b.textContent = ok ? 'Copied' : 'Could not copy'; setTimeout(() => { b.textContent = 'Copy details' }, 1600) }
      acts.push(b)
    }
    if (it.action?.label) {
      const b = document.createElement('button')
      b.type = 'button'; b.className = 'nt-btn nt-act'; b.textContent = it.action.label
      b.onclick = () => { it.handle.dismiss(); try { it.action.run?.() } catch (e) { console.error(e) } }
      acts.push(b)
    }
    if (acts.length) { const row = document.createElement('div'); row.className = 'nt-actions'; row.append(...acts); body.append(row) }
    const x = document.createElement('button')
    x.type = 'button'; x.className = 'nt-x'; x.setAttribute('aria-label', 'Dismiss notification'); x.title = 'Dismiss'; x.innerHTML = IC.close
    x.onclick = () => it.handle.dismiss()
    el.append(ic, body, x)
    el.addEventListener('mouseenter', () => n.pause(it.id))
    el.addEventListener('mouseleave', () => { if (!el.contains(document.activeElement)) n.resume(it.id) })
    el.addEventListener('focusin', () => n.pause(it.id))
    el.addEventListener('focusout', e => { if (!el.contains(e.relatedTarget) && !el.matches(':hover')) n.resume(it.id) })
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); it.handle.dismiss() } })
    return el
  }
  return function render(list) {
    const host = ensure()
    const live = new Set(list.map(i => i.id))
    for (const [id, el] of els) {
      if (live.has(id)) continue
      els.delete(id)
      el.classList.add('leaving')
      el.setAttribute('aria-hidden', 'true')
      setTimeout(() => el.remove(), 200)
    }
    for (const it of list) if (!els.has(it.id)) { const el = build(it); els.set(it.id, el); host.append(el) }
  }
}

const hasDOM = typeof document !== 'undefined'
let render = null
const notifier = createNotifier({ onChange: list => { if (hasDOM) (render ||= mountRenderer(notifier))(list) } })

export const notify = opts => notifier.push(opts)
