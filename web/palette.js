// Command palette logic, without any DOM: matching, ranking and grouping, so it can be tested.
// Files are matched on their basename first (prefix, then word boundary, then substring, then subsequence) and on
// the whole path after that. Commands are matched on their title, then on their keywords.

const SEP = '/-_. '
const isBoundary = (s, i) => i === 0 || SEP.includes(s[i - 1]) || (s[i - 1] >= 'a' && s[i - 1] <= 'z' && s[i] >= 'A' && s[i] <= 'Z')

// Best subsequence alignment of q in s (both compared lowercase): every start position of the first letter is
// tried and the alignment with the most consecutive letters and word starts wins.
export function subsequence(q, s) {
  const lower = s.toLowerCase()
  let best = null
  for (let start = lower.indexOf(q[0]); start >= 0; start = lower.indexOf(q[0], start + 1)) {
    const hits = [start]
    let score = 1 + (isBoundary(s, start) ? 3 : 0), prev = start, ok = true
    for (let k = 1; k < q.length; k++) {
      // Prefer the next letter right after the previous one, then a word start, then the first one found.
      let at = lower[prev + 1] === q[k] ? prev + 1 : -1
      if (at < 0) {
        for (let j = lower.indexOf(q[k], prev + 1); j >= 0; j = lower.indexOf(q[k], j + 1)) { if (isBoundary(s, j)) { at = j; break } if (at < 0) at = j }
      }
      if (at < 0) { ok = false; break }
      score += 1 + (at === prev + 1 ? 4 : 0) + (isBoundary(s, at) ? 3 : 0)
      hits.push(at); prev = at
    }
    if (ok && (!best || score > best.score)) best = { score, hits }
    if (start === lower.length - 1) break
  }
  return best
}

const range = (from, n) => Array.from({ length: n }, (_, i) => from + i)

// Score one text: prefix 100, word boundary 80, substring 60, subsequence 20+. Hits are indexes into text.
export function matchText(q, text) {
  if (!q) return { score: 0, hits: [] }
  const lower = text.toLowerCase()
  if (lower.startsWith(q)) return { score: 100 - Math.min(20, (text.length - q.length) * 0.2), hits: range(0, q.length), kind: 'prefix' }
  for (let at = lower.indexOf(q); at >= 0; at = lower.indexOf(q, at + 1)) {
    if (isBoundary(text, at)) return { score: 80 - at * 0.2, hits: range(at, q.length), kind: 'word' }
  }
  const at = lower.indexOf(q)
  if (at >= 0) return { score: 60 - at * 0.2, hits: range(at, q.length), kind: 'substring' }
  const m = subsequence(q, text)
  return m && { score: 20 + m.score, hits: m.hits, kind: 'subsequence' }
}

// A path: the basename wins over a match that only exists across the directory.
export function matchPath(q, path) {
  const cut = path.lastIndexOf('/') + 1
  const base = matchText(q, path.slice(cut))
  if (base) return { score: base.score + 40, hits: base.hits.map(h => h + cut), kind: base.kind, base: true }
  const full = matchText(q, path)
  return full && { score: full.score * 0.6, hits: full.hits, kind: full.kind }
}

// A command: title first, then its keywords and group (no highlight for those).
export function matchCommand(q, c) {
  const t = matchText(q, c.title)
  if (t) return { score: t.score, hits: t.hits, kind: t.kind }
  const words = `${c.keywords || ''} ${c.group}`.toLowerCase()
  const at = words.indexOf(q)
  return at >= 0 ? { score: 30, hits: [], kind: 'keyword' } : null
}

const norm = raw => raw.trim().toLowerCase().replace(/\s+/g, '')
export const FILE_CAP = 30
export const MAX_ROWS = 60

// What the palette lists for the files mode.
//   no query: Recent (max 5), Changed, then the first FILE_CAP other files, grouped.
//   a query: one ranked list. Changed and recent files are boosted; commands whose title matches are mixed in.
export function fileItems({ paths, changed, recent, raw, commands = [] }) {
  const q = norm(raw)
  const has = p => changed.has(p), rec = new Set(recent)
  if (!q) {
    const r = recent.filter(p => paths.includes(p)).slice(0, 5), seen = new Set(r)
    const ch = paths.filter(p => !seen.has(p) && has(p))
    const rest = paths.filter(p => !seen.has(p) && !has(p))
    const items = [
      ...r.map(p => ({ p, hits: [], sec: 'Recent' })),
      ...ch.map(p => ({ p, hits: [], sec: 'Changed' })),
      ...rest.slice(0, FILE_CAP).map(p => ({ p, hits: [], sec: 'Files' })),
    ]
    return { items, more: Math.max(0, rest.length - FILE_CAP), q }
  }
  const files = []
  for (const p of paths) {
    const m = matchPath(q, p)
    if (m) files.push({ p, hits: m.hits, score: m.score + (has(p) ? 8 : 0) + (rec.has(p) ? 5 : 0) - p.length * 0.02, kind: m.kind })
  }
  const cmds = []
  for (const c of commands) {
    const m = matchCommand(q, c)
    // Only a real word match on the title brings a command into a file search; a stray subsequence would be noise.
    if (m && (m.kind === 'prefix' || m.kind === 'word' || m.kind === 'substring')) cmds.push({ cmd: c, hits: m.hits, score: m.score + 4 })
  }
  const items = [...files, ...cmds.slice(0, 6)].sort((a, b) => b.score - a.score).slice(0, MAX_ROWS)
  return { items, more: 0, q }
}

// The commands mode: grouped in registry order with no query, ranked and flat with one.
export function commandItems({ commands, raw }) {
  const q = norm(raw)
  if (!q) return { items: commands.map(c => ({ cmd: c, hits: [], sec: c.group })), q }
  const items = []
  for (const c of commands) {
    const m = matchCommand(q, c)
    if (m) items.push({ cmd: c, hits: m.hits, score: m.score })
  }
  items.sort((a, b) => b.score - a.score)
  return { items: items.slice(0, MAX_ROWS), q }
}

// Selection moves wrap round the list.
export const wrapIndex = (sel, delta, n) => (n ? (((sel + delta) % n) + n) % n : 0)
// Page keys stop at the ends instead of wrapping.
export const pageIndex = (sel, dir, n, page = 8) => (n ? Math.max(0, Math.min(n - 1, sel + dir * page)) : 0)

export function emptyMessage({ mode, q, raw }) {
  const shown = raw.trim()
  if (mode === 'commands') return { title: shown ? `No commands match “${shown}”` : 'No commands available', hint: 'Clear the search to see every command.' }
  return { title: `No files match “${shown}”`, hint: 'Type > to search commands.' }
}
