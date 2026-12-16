// The commit graph: lane assignment and the per-row SVG.
export const LANE = 12, HUES = 8, LOG_H = 26, HIST_H = 44
// Lanes past this many are not drawn as lanes: they converge on one overflow
// gutter column, drawn dashed with an ellipsis, so the graph degrades visibly
// instead of silently pretending clamped lanes are one lane.
export const MAX_LANES = 16

export function layoutGraph(commits) {
  const lanes = [], rows = []
  let color = 0
  const free = () => { const i = lanes.findIndex(l => !l); return i < 0 ? lanes.length : i }
  for (const c of commits) {
    const before = lanes.slice()
    let col = lanes.findIndex(l => l && l.hash === c.hash)
    if (col < 0) { col = free(); lanes[col] = { hash: c.hash, color: color++ } }
    const own = lanes[col].color
    const into = []
    lanes.forEach((l, j) => { if (l && j !== col && l.hash === c.hash) { into.push(j); lanes[j] = null } })
    const out = c.parents.map((p, k) => {
      if (k === 0) { lanes[col] = { hash: p, color: own }; return col }
      let j = lanes.findIndex(l => l && l.hash === p)
      if (j < 0) { j = free(); lanes[j] = { hash: p, color: color++ } }
      return j
    })
    if (!c.parents.length) lanes[col] = null
    while (lanes.length && !lanes[lanes.length - 1]) lanes.pop()
    rows.push({ col, color: own, before, after: lanes.slice(), into, out, merge: c.parents.length > 1 })
  }
  return rows
}

const maxLanesOf = rows => Math.max(1, ...rows.map(r => Math.max(r.before.length, r.after.length, r.col + 1)))
export const graphOverflow = rows => !!rows.length && maxLanesOf(rows) > MAX_LANES
// Width covers the visible lanes plus, when lanes overflow, one gutter column.
export const graphWidth = rows => LANE * (Math.min(MAX_LANES, maxLanesOf(rows)) + (graphOverflow(rows) ? 1 : 0))
export const laneX = j => LANE / 2 + j * LANE

// Where lane j is drawn inside a viewBox w wide. With an overflow gutter
// (wider than the visible lanes), lanes past the cap share the gutter column.
const laneIn = (j, w, overflow) => {
  if (overflow && j >= MAX_LANES) return laneX(MAX_LANES)
  return laneX(Math.min(j, MAX_LANES - 1))
}
const rowOverflow = r => Math.max(r.before.length, r.after.length, r.col + 1) > MAX_LANES

export function graphSVG(r, h, w) {
  const overflow = rowOverflow(r), over = j => overflow && j >= MAX_LANES
  const at = j => laneIn(j, w, overflow), m = h / 2, cx = at(r.col)
  const seg = (d, color, isOver) => `<path d="${d}" class="g${color % HUES}${isOver ? ' over' : ''}"/>`
  const curve = (x1, y1, x2, y2) => `M${x1} ${y1}C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`
  let p = ''
  r.before.forEach((l, j) => {
    if (!l) return
    if (j === r.col) p += seg(`M${cx} 0V${m}`, l.color, over(j))
    else if (r.into.includes(j)) p += seg(curve(at(j), 0, cx, m), l.color, over(j))
    else p += seg(`M${at(j)} 0V${h}`, l.color, over(j))
  })
  r.out.forEach(j => { p += seg(j === r.col ? `M${cx} ${m}V${h}` : curve(cx, m, at(j), h), r.after[j].color, over(j)) })
  if (overflow) p += `<text x="${w - 7}" y="${m + 3}" class="g-over" text-anchor="middle">…</text>`
  return `<svg class="graph" preserveAspectRatio="none" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${p}<circle cx="${cx}" cy="${m}" r="3.5" class="g${r.color % HUES}${r.merge ? ' m' : ''}"/></svg>`
}

// railSVG carries the lanes below a row through a block of any height (the expanded History detail).
export function railSVG(lanes, w) {
  const overflow = lanes.length > MAX_LANES
  const p = lanes.map((l, j) => l ? `<path d="M${laneIn(j, w, overflow)} 0V10" class="g${l.color % HUES}${overflow && j >= MAX_LANES ? ' over' : ''}" vector-effect="non-scaling-stroke"/>` : '').join('')
  return `<svg class="graph rail" width="${w}" viewBox="0 0 ${w} 10" preserveAspectRatio="none" aria-hidden="true">${p}</svg>`
}

// ---------- ref chips ----------
// Decorations from %D, parsed once so rows can cap them: "HEAD -> main",
// "origin/main", "tag: v1", a bare "HEAD" when detached, "origin/HEAD" (dropped).
// Returns {label, cls} items; `cls` is the existing chip kind (loc/rem/tag/head).
export function parseRefs(refs, localNames) {
  const local = localNames instanceof Set ? localNames : new Set(localNames || [])
  const out = []
  for (const r of refs || []) {
    if (r.startsWith('HEAD -> ')) out.push({ label: r.slice(8), cls: 'loc head', title: 'Current branch' })
    else if (r === 'HEAD') out.push({ label: 'HEAD', cls: 'head', title: 'Detached HEAD' })
    else if (r.startsWith('tag: ')) out.push({ label: r.slice(5), cls: 'tag' })
    else if (r.endsWith('/HEAD')) continue
    else out.push({ label: r, cls: local.has(r) ? 'loc' : 'rem' })
  }
  return out
}

// Cap a row's chips at `cap`, keeping the full list for the tooltip: the caller
// renders `shown`, then a "+n" chip titled with every ref, when `extra` > 0.
export function capRefs(refs, localNames, cap = 2) {
  const items = parseRefs(refs, localNames)
  return { shown: items.slice(0, cap), extra: Math.max(0, items.length - cap), all: items.map(i => i.label) }
}
