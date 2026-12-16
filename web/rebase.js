// Interactive rebase: the plan editor. The server turns the plan into a todo file for `git rebase -i`.
import { ctx } from './ctx.js'
import { openModal } from './ui.js'

const CMDS = [['pick', 'Pick'], ['reword', 'Reword'], ['squash', 'Squash'], ['fixup', 'Fixup'], ['drop', 'Drop']]

// Friendly wording for the reasons the plan endpoint refuses a range, so the
// modal can show them where the action was, instead of a transient status line.
export const rebaseBlockText = msg => /merge commit/i.test(msg || '')
  ? 'This range contains a merge commit, which an interactive rebase would flatten. Rebase from a commit above the merge instead.'
  : (msg || 'Nothing to rebase')

export async function rebaseUI(onto) {
  const c = ctx
  const body = document.createElement('div')
  body.innerHTML = '<p class="note">Checking…</p>'
  const m = openModal({
    title: 'Interactive rebase', wide: true, body,
    actions: [{ label: 'Cancel' }, { label: 'Start rebase', primary: true, run: async () => {
      if (!items) return false
      const first = items.find(x => x.cmd !== 'drop')
      if (first && (first.cmd === 'squash' || first.cmd === 'fixup')) { errMsg = 'The oldest remaining commit cannot be squashed or fixed up.'; draw(); return false }
      if (items.some(x => x.cmd === 'reword' && !x.message.trim())) { errMsg = 'A reworded commit needs a message.'; draw(); return false }
      // Stay open on failure so the reordered plan and typed messages survive a refused start.
      const ok = await c.gitAction({ action: 'rebase:interactive', from: onto, todo: items.map(x => ({ cmd: x.cmd, hash: x.hash, message: x.cmd === 'reword' ? x.message : '' })) })
      if (!ok) { errMsg = 'Git refused to start this rebase. The details are in the notification above.'; draw(); return false }
    } }],
  })
  m.buttons['Start rebase'].disabled = true
  let items = null, errMsg = ''
  const fail = msg => {
    items = null
    body.innerHTML = `<p class="rb-err" role="alert">${c.esc(rebaseBlockText(msg))}</p><p class="note">Start rebase is unavailable for this range.</p>`
    m.buttons['Start rebase'].disabled = true
  }
  let plan
  try { plan = await c.api('/api/rebase/plan?onto=' + encodeURIComponent(onto)) } catch (e) { return fail(e.message) }
  if (!plan.length) return fail('no commits between there and HEAD')
  items = plan.map(p => ({ cmd: 'pick', hash: p.hash, short: p.short, subject: p.subject, message: p.message || p.subject, unpushed: !!p.unpushed }))
  const hasRemote = (c.state.status?.remotes || []).length > 0
  // Redrawing replaces the controls, so put focus back on the one the user was using.
  const draw = (focus) => {
    const kept = items.filter(it => it.cmd !== 'drop')
    const dropped = items.length - kept.length
    const pushed = hasRemote ? kept.filter(it => !it.unpushed).length : 0
    const sum = `Rewriting ${kept.length} commit${kept.length === 1 ? '' : 's'} onto ${onto.slice(0, 12)}${dropped ? `, dropping ${dropped}` : ''}.`
      + (hasRemote ? (pushed ? ` ${pushed} of them are already on a remote, so pushing afterwards needs a force push.` : ' None of them are on a remote yet.') : '')
    body.innerHTML = `<p class="note rb-sum">${c.esc(sum)}</p>`
      + (errMsg ? `<p class="rb-err" role="alert">${c.esc(errMsg)}</p>` : '')
      + `<p class="note">Oldest first. Move commits with the arrows; change what happens to each. The first commit cannot be squashed or fixed up.</p>`
      + items.map((it, i) => `<div class="rb-row${it.cmd === 'drop' ? ' dropped' : ''}" data-i="${i}">
        <select class="field" data-cmd aria-label="Action for ${c.esc(it.short)}">${CMDS.map(([v, l]) => `<option value="${v}"${v === it.cmd ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <span class="mono">${c.esc(it.short)}</span><span class="msg">${c.esc(it.subject)}</span>
        <span><button class="btn quiet sm" data-mv="-1" title="Move up" aria-label="Move ${c.esc(it.short)} up"${i === 0 ? ' disabled' : ''}>↑</button><button class="btn quiet sm" data-mv="1" title="Move down" aria-label="Move ${c.esc(it.short)} down"${i === items.length - 1 ? ' disabled' : ''}>↓</button></span>
        ${it.cmd === 'reword' ? `<textarea class="field rb-msg" data-msg rows="4" aria-label="New message for ${c.esc(it.short)}">${c.esc(it.message)}</textarea>` : ''}</div>`).join('')
    if (focus) (body.querySelector(`.rb-row[data-i="${focus[0]}"] ${focus[1]}`) || body.querySelector(`.rb-row[data-i="${focus[0]}"] [data-mv]:not([disabled])`))?.focus()
  }
  draw()
  m.buttons['Start rebase'].disabled = false
  body.addEventListener('change', e => {
    const row = e.target.closest('.rb-row'), it = row && items[+row.dataset.i]
    if (e.target.matches('[data-cmd]')) { it.cmd = e.target.value; errMsg = ''; draw([+row.dataset.i, '[data-cmd]']) }
  })
  body.addEventListener('input', e => { if (e.target.matches('[data-msg]')) items[+e.target.closest('.rb-row').dataset.i].message = e.target.value })
  body.addEventListener('click', e => {
    const b = e.target.closest('[data-mv]')
    if (!b) return
    const i = +b.closest('.rb-row').dataset.i, j = i + +b.dataset.mv
    if (j < 0 || j >= items.length) return
    ;[items[i], items[j]] = [items[j], items[i]]
    errMsg = ''; draw([j, `[data-mv="${b.dataset.mv}"]:not([disabled])`])
  })
}
