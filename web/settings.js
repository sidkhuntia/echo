// Settings search: filters the rows of every pane at once. Pure text matching plus one DOM pass.

// Every word typed must appear somewhere in the row's text (label, description, control labels).
export function rowMatches(text, q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const hay = text.toLowerCase()
  return words.every(w => hay.includes(w))
}

// Show only the matching rows, with their pane heading, across all panes. Returns the number of matching rows.
// An empty query puts every row back and leaves pane visibility to the caller.
export function applyFilter(root, q) {
  const rows = [...root.querySelectorAll('.set-row, .set-block')]
  let n = 0
  for (const sec of root.querySelectorAll('.set-sec')) {
    let any = 0
    for (const row of sec.querySelectorAll('.set-row, .set-block')) {
      const hit = !q || rowMatches(`${row.textContent} ${row.dataset.kw || ''} ${row.querySelector('[aria-label]')?.getAttribute('aria-label') || ''}`, q)
      row.hidden = !hit
      if (hit) any++
    }
    for (const g of sec.querySelectorAll('.set-group')) {
      // a group heading stays only while a row after it (up to the next heading) is visible
      let el = g.nextElementSibling, vis = false
      while (el && !el.classList.contains('set-group')) { if (!el.hidden && el.matches('.set-row, .set-block')) vis = true; el = el.nextElementSibling }
      g.hidden = !!q && !vis
    }
    if (q) sec.hidden = !any
    n += any
  }
  root.classList.toggle('searching', !!q)
  return q ? n : rows.length
}
