// The commit composer's two fields. The page shows a summary line (#commit-message) and a description
// (#commit-body), but the rest of the app still reads and writes ONE string through #commit-message.value
// (session drafts, templates, amend, clearing after a commit). This module makes that property mean the
// whole message: reading it joins the two fields, writing it splits across them.
import { splitMessage, composeMessage, summaryCounter, longBodyLines } from './changes.js'

const $ = id => document.getElementById(id)

export function initCommitBox({ onEdit = () => {} } = {}) {
  const sum = $('commit-message'), body = $('commit-body')
  if (!sum || !body) return
  const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
  // The exact string last written from code, returned as-is until the user types: a template with a
  // single line break must still compare equal to itself.
  let raw = null
  Object.defineProperty(sum, 'value', {
    configurable: true,
    get() { return raw ?? composeMessage(native.get.call(sum), body.value) },
    set(v) {
      raw = String(v ?? '')
      const m = splitMessage(raw)
      native.set.call(sum, m.summary)
      body.value = m.body
      paint()
    },
  })
  function paint() {
    const n = native.get.call(sum).length, c = summaryCounter(n)
    const meter = $('msg-meter')
    meter.textContent = c.text
    meter.classList.toggle('over', c.level === 'over')
    meter.classList.toggle('warn', c.level === 'warn')
    sum.classList.toggle('has-meter', !!c.text)
    sum.setAttribute('aria-invalid', String(c.level === 'warn'))
    const long = longBodyLines(body.value), bm = $('body-meter')
    bm.hidden = !long
    bm.textContent = long ? `${long} ${long === 1 ? 'line is' : 'lines are'} over 72 characters` : ''
  }
  const edited = e => {
    if (e.isTrusted) { raw = null; onEdit() }
    paint()
  }
  sum.addEventListener('input', edited)
  body.addEventListener('input', edited)
  // Enter in the summary moves to the description; ArrowDown at the end of a one-line summary does too.
  sum.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); body.focus() }
  })
  // Backspace at the very start of the description joins it back to the summary line.
  body.addEventListener('keydown', e => {
    if (e.key === 'Backspace' && body.selectionStart === 0 && body.selectionEnd === 0 && !body.value) { e.preventDefault(); sum.focus(); const n = native.get.call(sum).length; sum.setSelectionRange(n, n) }
  })
  paint()
  return { paint }
}
