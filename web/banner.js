// Banners: persistent state shown at the top of the centre pane (PLAN D8, decisions §12).
//
//   banner.set(id, { kind: 'info'|'warn'|'error', text, detail, order, actions: [{ label, run, primary, disabled, title }] })
//   banner.clear(id)
//
// A banner is a tinted strip with a full 1px border in the semantic colour, an icon, the text, and at
// most three buttons (disabled ones keep their reason in `detail`). `order` sorts banners (default 5, lower
// first). The container is #banners (inside section.pane.review, after the toolbar). Setting
// an id again updates it in place, so a banner can follow a changing state without flicker.

const IC = {
  info: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 7.2v3.6M8 5.2v.1"/></svg>',
  warn: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2 14.2 13H1.8z"/><path d="M8 6.6v3.2M8 11.6v.1"/></svg>',
  error: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 4.8v3.6M8 10.9v.1"/></svg>',
}

const els = new Map()
const host = () => document.getElementById('banners')

export const banner = {
  set(id, { kind = 'info', text = '', detail = '', actions = [], order = 5 } = {}) {
    const box = host()
    if (!box) return
    kind = IC[kind] ? kind : 'info'
    let el = els.get(id)
    if (!el) {
      el = document.createElement('div')
      el.className = 'fb-banner'
      el.dataset.banner = id
      els.set(id, el)
      box.append(el)
    }
    el.dataset.kind = kind
    el.dataset.order = String(order)
    el.setAttribute('role', kind === 'info' ? 'status' : 'alert')
    el.textContent = ''
    const ic = document.createElement('span'); ic.className = 'fb-ic'; ic.innerHTML = IC[kind]
    const body = document.createElement('div'); body.className = 'fb-body'
    const t = document.createElement('div'); t.className = 'fb-text'; t.textContent = text
    body.append(t)
    if (detail) { const d = document.createElement('div'); d.className = 'fb-detail'; d.textContent = detail; body.append(d) }
    el.append(ic, body)
    const list = actions.slice(0, 3)
    if (list.length) {
      const row = document.createElement('div'); row.className = 'fb-actions'
      for (const a of list) {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'btn sm' + (a.primary ? ' primary' : '')
        b.textContent = a.label
        if (a.disabled) b.disabled = true
        if (a.title) b.title = a.title
        b.onclick = () => a.run?.()
        row.append(b)
      }
      el.append(row)
    }
    // Stable sort by order, then by first appearance.
    const kids = [...box.children].sort((a, b) => (+a.dataset.order || 0) - (+b.dataset.order || 0))
    kids.forEach((k, i) => { if (box.children[i] !== k) box.insertBefore(k, box.children[i]) })
    box.hidden = false
  },
  clear(id) {
    const el = els.get(id)
    if (!el) return
    el.remove()
    els.delete(id)
    const box = host()
    if (box && !els.size) box.hidden = true
  },
  has: id => els.has(id),
}
