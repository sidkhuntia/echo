// Compare two refs the way a pull request does: how far apart they are, the commits, and the files.
import { ctx } from './ctx.js'
import { openModal } from './ui.js'

export async function compareUI(from, to) {
  const c = ctx, st = c.state.status || {}
  const names = [...new Set([...(st.branches || []), ...(st.tags || [])])]
  const body = document.createElement('div')
  body.innerHTML = `<datalist id="cmp-refs">${names.map(n => `<option value="${c.esc(n)}">`).join('')}</datalist>
    <div class="tool-form"><input id="cmp-from" class="field" list="cmp-refs" placeholder="base (from)" value="${c.esc(from || st.branch || '')}" spellcheck="false">
    <button id="cmp-swap" class="btn quiet sm" title="Swap the two sides" aria-label="Swap the two sides">⇄</button>
    <span class="faint">…</span><input id="cmp-to" class="field" list="cmp-refs" placeholder="compare (to)" value="${c.esc(to || '')}" spellcheck="false">
    <label class="check" title="Compare from the merge base, like a pull request"><input id="cmp-pr" type="checkbox" checked> from merge base</label>
    <button id="cmp-go" class="btn primary sm">Compare</button></div><div id="cmp-out"></div>`
  const out = body.querySelector('#cmp-out')
  let seq = 0, last = null // seq drops stale responses; last is the compare currently shown
  const run = async () => {
    const f = body.querySelector('#cmp-from').value.trim(), t = body.querySelector('#cmp-to').value.trim()
    const mine = ++seq
    last = null; m.buttons['Open diff in Review'].disabled = true
    m.buttons['Open diff in Review'].classList.add('primary'); m.buttons['Show commits in Log'].classList.remove('primary')
    if (!f || !t) return void (out.innerHTML = '<p class="faint">Choose two refs.</p>')
    out.innerHTML = '<p class="faint">Comparing…</p>'
    const dots = body.querySelector('#cmp-pr').checked ? '...' : '..'
    try {
      const d = await c.api(`/api/compare?from=${encodeURIComponent(f)}&to=${encodeURIComponent(t)}&dots=${dots === '...' ? 3 : 2}`)
      if (mine !== seq) return
      last = { f, t, dots }
      const add = d.files.reduce((s, x) => s + x.added, 0), del = d.files.reduce((s, x) => s + x.deleted, 0)
      const contained = !d.ahead && !d.files.length
      const sum = contained
        ? `<span><b>${c.esc(t)}</b> is fully contained in <b>${c.esc(f)}</b> — nothing to compare${d.behind ? ` (${c.plural(d.behind, 'commit')} on ${c.esc(f)} that ${c.esc(t)} lacks)` : ''}.</span>`
        : `<span><b>${c.esc(t)}</b> is <b class="add">${d.ahead} ahead</b>, <b class="del">${d.behind} behind</b> ${c.esc(f)}</span>`
      out.innerHTML = `<div class="cmp-sum">${sum}<span>${d.files.length} files <span class="add">+${add}</span> <span class="del">−${del}</span></span></div>
        <div class="cmp-grid"><div><h5 class="faint">Commits (${d.commits.length}${d.truncated ? '+, newest shown' : ''})</h5>${d.commits.map(x => `<div class="tool-row"><button class="tool-rowlink" data-hash="${c.esc(x.hash)}" title="Show ${c.esc(x.short)} in the Log"><span class="sub">${c.esc(x.short)}</span><span class="nm" title="${c.esc(x.subject)}">${c.esc(x.subject)}</span></button></div>`).join('') || '<div class="faint">None</div>'}</div>
        <div><h5 class="faint">Files (${d.files.length})</h5>${d.files.map(x => `<div class="tool-row"><span class="st ${c.esc(x.code[0])}">${c.esc(x.code[0])}</span><span class="nm" title="${c.esc(x.path)}">${c.esc(x.path)}</span><span class="sub"><span class="add">+${x.added}</span> <span class="del">−${x.deleted}</span></span></div>`).join('') || '<div class="faint">None</div>'}</div></div>`
      m.buttons['Open diff in Review'].disabled = !d.files.length
      m.buttons['Open diff in Review'].classList.toggle('primary', !contained)
      m.buttons['Show commits in Log'].classList.toggle('primary', contained)
    } catch (e) { if (mine === seq) out.innerHTML = `<p class="err">${c.esc(e.message)}</p>` }
  }
  body.querySelector('#cmp-go').onclick = run
  body.querySelector('#cmp-swap').onclick = () => {
    const a = body.querySelector('#cmp-from'), b = body.querySelector('#cmp-to')
    ;[a.value, b.value] = [b.value, a.value]
    last = null; m.buttons['Open diff in Review'].disabled = true
    m.buttons['Open diff in Review'].classList.add('primary'); m.buttons['Show commits in Log'].classList.remove('primary')
    if (a.value && b.value) run()
  }
  out.addEventListener('click', e => {
    const b = e.target.closest('[data-hash]')
    if (b) c.showCommitInLog?.(b.dataset.hash)
  })
  body.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) run() })
  const m = openModal({
    title: 'Compare', wide: true, body,
    actions: [{ label: 'Close' },
      { label: 'Show commits in Log', run: async () => { const l = last || { f: body.querySelector('#cmp-from').value.trim(), t: body.querySelector('#cmp-to').value.trim() }; await c.startCompare(l.f, l.t) } },
      { label: 'Open diff in Review', primary: true, run: async () => {
        if (!last) return
        c.$('#diff-scope').value = 'range'; c.$('#diff-from').value = last.f; c.$('#diff-to').value = last.t
        c.setRangeDots(last.dots)
        await c.setMode('diff')
        c.$('#diff-scope').dispatchEvent(new Event('change'))
      } }],
  })
  m.buttons['Open diff in Review'].disabled = true
  body.addEventListener('input', () => { last = null; m.buttons['Open diff in Review'].disabled = true })
  if (from && to) run()
}
