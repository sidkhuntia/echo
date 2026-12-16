import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const themes = readFileSync(new URL('./themes.css', import.meta.url), 'utf8')
// Every stylesheet the page loads after themes.css, in load order, read as one sheet.
const sheets = [...readFileSync(new URL('./index.html', import.meta.url), 'utf8').matchAll(/<link rel="stylesheet" href="\/([\w-]+\.css)">/g)]
  .map(m => m[1]).filter(n => n !== 'themes.css')
const style = sheets.map(n => readFileSync(new URL('./' + n, import.meta.url), 'utf8')).join('\n')

// ---- colour maths: sRGB, oklab mixing, WCAG contrast ----
// tokens.css mixes the chrome in oklch; oklab is the same for these near-neutral colours, so the numbers
// here are within a hundredth of what the browser paints.
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const gam = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
function toOklab(rgb) {
  const [r, g, b] = rgb.map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
function fromOklab([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(c => Math.min(1, Math.max(0, gam(c))))
}
const mix = (a, p, b) => { const A = toOklab(a), B = toOklab(b); return fromOklab(A.map((v, i) => v * p + B[i] * (1 - p))) }
const over = (c, alpha, bg) => c.map((v, i) => v * alpha + bg[i] * (1 - alpha))
const luminance = rgb => { const [r, g, b] = rgb.map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }

const parsed = {}
for (const line of themes.split('\n')) {
  const m = line.match(/^(?::root, )?\[data-theme="([^"]+)"\]\s*\{(.*)\}/)
  if (!m) continue
  parsed[m[1]] = Object.fromEntries([...m[2].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map(d => [d[1], hex(d[2])]))
}

// Every surface a line of small text can sit on: the canvas, the chrome (at its heaviest, 9%), cards,
// added and deleted rows and their gutters (up to 18%), noted lines (22%) and a hovered row.
function surfaces(t) {
  const canvas = t.sunk, chrome = mix(t.fg, 0.09, canvas)
  return {
    canvas, chrome, surface: t.surface, 'surface-2': t['surface-2'],
    add: over(t.add, 0.18, canvas), del: over(t.del, 0.18, canvas), noted: over(t.accent, 0.22, canvas),
    'add on chrome': over(t.add, 0.12, chrome), hover: over(t.fg, 0.05, chrome),
  }
}
const worst = (color, list) => Math.min(...Object.values(list).map(s => contrast(color, s)))

test('every theme is parsed', () => {
  assert.ok(Object.keys(parsed).length >= 30)
  for (const [name, t] of Object.entries(parsed)) for (const k of ['sunk', 'surface', 'fg', 'muted', 'meta', 'faint', 'accent']) assert.ok(t[k], `${name} lacks --${k}`)
})

test('metadata text (--meta) reads at 4.5:1 on every surface in every theme', () => {
  for (const [name, t] of Object.entries(parsed)) {
    const w = worst(t.meta, surfaces(t))
    assert.ok(w >= 4.5, `${name}: --meta is ${w.toFixed(2)}:1`)
  }
})

test('secondary text (--muted) reads at 4.5:1 on the canvas, chrome and cards', () => {
  for (const [name, t] of Object.entries(parsed)) {
    const s = surfaces(t)
    const w = worst(t.muted, { canvas: s.canvas, chrome: s.chrome, surface: s.surface })
    assert.ok(w >= 4.5, `${name}: --muted is ${w.toFixed(2)}:1`)
  }
})

test('--meta is never fainter than --muted, so the hierarchy runs fg, fg-2, meta, muted', () => {
  for (const [name, t] of Object.entries(parsed)) {
    const s = surfaces(t)
    assert.ok(contrast(t.meta, s.canvas) >= contrast(t.muted, s.canvas) - 0.01, `${name}: --meta is fainter than --muted`)
  }
})

test('Ink and Paper: accent, primary, brand, and the diff colours read as text', () => {
  for (const name of ['echo-ink', 'echo-paper']) {
    const t = parsed[name], s = surfaces(t)
    assert.ok(contrast(t['on-accent'], t.accent) >= 4.5, `${name}: accent text`)
    assert.ok(contrast(t['on-primary'], t.primary) >= 4.5, `${name}: primary button text`)
    assert.ok(contrast(t['on-brand'], t.brand) >= 4.5, `${name}: brand mark contrast`)
    assert.ok(contrast(t.accent, s.canvas) >= 4.5, `${name}: accent on the canvas`)
    assert.ok(contrast(t.add, over(t.add, 0.12, s.canvas)) >= 4.5, `${name}: added text`)
    assert.ok(contrast(t.del, over(t.del, 0.12, s.canvas)) >= 4.5, `${name}: deleted text`)
    assert.ok(worst(t["fg-2"], s) >= 6, `${name}: --fg-2`)
  }
})

test('every theme defines its own --primary/--primary-fg at 4.5:1, and --syn-keyword departs from the accent in echo', () => {
  assert.equal(Object.keys(parsed).length, 32)
  for (const [name, t] of Object.entries(parsed)) {
    assert.ok(t.primary, `${name} lacks --primary`)
    assert.ok(t['primary-fg'], `${name} lacks --primary-fg`)
    assert.ok(contrast(t['primary-fg'], t.primary) >= 4.5, `${name}: --primary-fg on --primary is ${contrast(t['primary-fg'], t.primary).toFixed(2)}:1`)
    assert.ok(t['syn-keyword'], `${name} lacks --syn-keyword`)
  }
  for (const name of ['echo-ink', 'echo-paper']) {
    const t = parsed[name]
    assert.notDeepEqual(t['syn-keyword'], t.accent, `${name}: --syn-keyword must differ from the blue focus accent`)
    assert.ok(contrast(t['syn-keyword'], t.sunk) >= 4.5, `${name}: --syn-keyword on the canvas is ${contrast(t['syn-keyword'], t.sunk).toFixed(2)}:1`)
  }
  // Chevrons, disclosure triangles and separators use --faint on the chrome: non-text UI needs 3:1 in every theme,
  // but faint must stay quieter than --muted text so the hierarchy holds.
  for (const [name, t] of Object.entries(parsed)) {
    const chrome = mix(t.fg, 0.055, t.sunk)
    assert.ok(contrast(t.faint, chrome) >= 3, `${name}: --faint chevrons on chrome are ${contrast(t.faint, chrome).toFixed(2)}:1`)
    assert.ok(contrast(t.faint, chrome) <= contrast(t.muted, chrome) + 0.01, `${name}: --faint is louder than --muted`)
  }
})

test('type scale uses only --fs-1, --fs-2, --fs-3 and --ed-fs across all stylesheets', () => {
  for (const name of sheets) {
    const css = readFileSync(new URL('./' + name, import.meta.url), 'utf8')
    const badSize = [...css.matchAll(/font-size:\s*([^;}\n]+)/g)]
      .map(m => m[1].trim())
      .filter(v => !/^var\(--fs-[123]\)$/.test(v) && !/^var\(--ed-fs/.test(v) && v !== 'inherit')
    assert.deepEqual(badSize, [], `${name}: unexpected font-size values`)
    const badShort = [...css.matchAll(/\bfont:\s*([^;}\n]+)/g)]
      .map(m => m[1].trim())
      .filter(v => v !== 'inherit' && /\b\d+(?:\.\d+)?(?:px|rem|em)\b/.test(v.replace(/var\(--ed-fs,\s*13px\)/g, '').replace(/\/(?:20px|18px|26px|1\.?\d*)\b/g, '')))
    assert.deepEqual(badShort, [], `${name}: literal size in font shorthand`)
    assert.doesNotMatch(css, /transition:\s*all/, `${name}: transition: all`)
  }
})

test('faint stays decorative: no text rule in any stylesheet uses it', () => {
  const offenders = style.split('\n').filter(l => /(^|[;{ ])color:\s*var\(--faint\)/.test(l)).map(l => l.trim().split('{')[0].trim())
  const allowed = /^(\.sep|\.bp-row \.go|\.qgroup \.tw|\.tnode \.tw|\.tnode \.ic|\.fold|\.fold-sec > summary::before)\b/
  assert.deepEqual(offenders.filter(o => !allowed.test(o)), [])
})

test('hunk code follows --ed-fs on the 20px row grid', () => {
  assert.match(style, /\.hunk \{[^}]*font:\s*var\(--ed-fs, 13px\)\/20px var\(--mono\)/)
  assert.match(style, /\.code-view, \.editor \{[^}]*font:\s*var\(--ed-fs, 13px\)\/20px/)
  assert.doesNotMatch(style, /font:\s*12\.5px\/20px/)
})

test('no side-stripe accents and no transition: all', () => {
  assert.doesNotMatch(style, /\.(qrow|tnode)\.(current|active) \{[^}]*inset 2px 0 0/)
  assert.doesNotMatch(style, /\.md-alert[^{]*\{[^}]*border-left/)
  assert.doesNotMatch(style, /transition:\s*all/)
})

test('motion honours prefers-reduced-motion', () => {
  assert.match(style, /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*animation: none !important; transition: none !important/)
})

test('the amber app mark stays the brand in every theme (§27)', () => {
  // Themes without their own --brand inherit it from :root, so the fallback block must carry it.
  assert.match(themes, /:root \{[^}]*--brand:#e89b3c;[^}]*--on-brand:/)
})
