// A single in-flight read per generation. Only a successful, still-current
// read is remembered. Failed reads are retried by the next caller.
export function latestRead(read, apply) {
  let current
  return generation => {
    if (current?.generation === generation) return current.promise
    const entry = current = { generation }
    entry.promise = read().then(value => {
      if (current === entry) apply(value, generation)
    }).catch(error => {
      if (current !== entry) return
      current = null
      throw error
    })
    return entry.promise
  }
}

// Render-only properties (syntax spans, word highlights) can change freely.
// Patch coordinates, line order, content and comparison must still agree.
export function sameHunk(before, after) {
  return !!before && !!after && before.range === after.range &&
    before.context === after.context && before.lines.length === after.lines.length &&
    before.lines.every((line, i) => line.t === after.lines[i].t && line.text === after.lines[i].text)
}

export function reviewTarget(path, visible, all) {
  const index = visible.findIndex(f => f.path === path)
  return { index, hidden: index < 0 && !!all?.some(f => f.path === path) }
}
