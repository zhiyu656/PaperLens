// A narrow overlap can be lost inside a much larger square. First vote on
// displacement, then require three consecutive blocks with real 2-D detail.
function stripStats(a, b, x, y, w, h, dx, dy) {
  if (
    x < 1 ||
    y < 1 ||
    x + w >= a.w ||
    y + h >= a.h ||
    x + dx < 1 ||
    y + dy < 1 ||
    x + w + dx >= b.w - 1 ||
    y + h + dy >= b.h - 1
  )
    return
  let sx = 0,
    sy = 0,
    xx = 0,
    yy = 0,
    xy = 0,
    gg = 0,
    hh = 0,
    gh = 0,
    gx = 0,
    gy = 0,
    moving = 0,
    shade = 0
  const n = w * h
  for (let v = y; v < y + h; v++)
    for (let u = x; u < x + w; u++) {
      const i = v * a.w + u,
        p = a.gray[i],
        q = probeGray(b, u + dx, v + dy)
      const lx = p - a.gray[i + 1],
        ly = p - a.gray[i + a.w],
        rx = q - probeGray(b, u + dx + 1, v + dy),
        ry = q - probeGray(b, u + dx, v + dy + 1)
      sx += p
      sy += q
      xx += p * p
      yy += q * q
      xy += p * q
      gx += lx * lx
      gy += ly * ly
      gg += lx * lx + ly * ly
      hh += rx * rx + ry * ry
      gh += lx * rx + ly * ry
      if (Math.abs(lx) + Math.abs(ly) > 5 && Math.abs(rx) + Math.abs(ry) > 5) moving++
      shade += p > 16 && p < 243 && q > 16 && q < 243
    }
  const score = (xy - (sx * sy) / n) / Math.sqrt((xx - (sx * sx) / n) * (yy - (sy * sy) / n))
  const hp = gh / Math.sqrt(gg * hh)
  return {
    score,
    hp,
    motion: moving / n,
    shade: shade / n,
    shape: Math.min(gx, gy) / Math.max(gx, gy),
    sd: Math.sqrt(Math.min(xx - (sx * sx) / n, yy - (sy * sy) / n) / n),
  }
}
function narrowOverlap(a, b) {
  if (!a || !b || a.points.length < 5 || b.points.length < 5) return
  const candidates = turnPairs(a, b, 1).filter(
    (p) => p.c > 0.96 && (a !== b || Math.hypot(p.x - p.u, p.y - p.v) > 42),
  )
  for (const p of candidates) {
    p.dx = p.u - p.x
    p.dy = p.v - p.y
  }
  const median = (z) => z.sort((a, b) => a - b)[z.length >> 1]
  let trials = 0
  const done = new Set()
  for (const p of candidates) {
    const aligned = candidates.filter(
      (q) =>
        Math.abs(p.dx - q.dx) <= 2 &&
        Math.abs(p.dy - q.dy) <= 2 &&
        Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y)) < 96,
    )
    if (aligned.length < 5) continue
    for (const vertical of [true, false]) {
      const near = aligned.filter((q) => Math.abs(vertical ? p.x - q.x : p.y - q.y) < 20)
      if (near.length < 5) continue
      const xs = near.map((q) => q.x),
        ys = near.map((q) => q.y)
      const span = vertical ? ys : xs
      if (Math.max(...span) - Math.min(...span) < 30) continue
      const cx = median(xs),
        cy = median(ys),
        dx = median(near.map((q) => q.dx)),
        dy = median(near.map((q) => q.dy))
      const key = [cx, cy, dx, dy, vertical].join('/')
      if (done.has(key)) continue
      done.add(key)
      if (++trials > 24) return
      let best
      for (const unit of [24, 18, 14]) {
        const w = vertical ? unit : unit * 3,
          h = vertical ? unit * 3 : unit
        const x = cx - w / 2,
          y = cy - h / 2
        if (a === b && Math.abs(dx) < w + 1 && Math.abs(dy) < h + 1) continue
        const support = near.filter((q) => q.x >= x && q.y >= y && q.x < x + w && q.y < y + h).length
        if (support < 4) continue
        for (const ox of [0, -0.5, 0.5])
          for (const oy of [0, -0.5, 0.5]) {
            const d = dx + ox,
              e = dy + oy
            const parts = Array.from({ length: 3 }, (_, j) =>
              stripStats(
                a,
                b,
                x + (vertical ? 0 : j * unit),
                y + (vertical ? j * unit : 0),
                unit,
                unit,
                d,
                e,
              ),
            )
            if (
              !parts.every(
                (z) =>
                  z &&
                  z.score > 0.84 &&
                  z.hp > 0.62 &&
                  z.motion > 0.22 &&
                  z.shade > 0.53 &&
                  z.shape > 0.23 &&
                  z.sd > 7,
              )
            )
              continue
            const r = stripStats(a, b, x, y, w, h, d, e)
            if (!(r.score > 0.91 && r.hp > 0.74)) continue
            const rank = unit * (r.score + r.hp)
            if (best && best.rank >= rank) continue
            const box = (img, x, y) => ({
              x: (x * 96) / img.w,
              y: (y * 96) / img.h,
              width: (w * 96) / img.w,
              height: (h * 96) / img.h,
            })
            best = {
              rank,
              parts,
              support,
              score: r.score,
              hp: r.hp,
              regions: [box(a, x, y), box(b, x + d, y + e)],
              strip: true,
              aspect: w / h,
            }
          }
      }
      if (best) return best
    }
  }
}
function stripCard(a, b, hit, prior) {
  const f = matchCard(a, b, hit, prior)
  f.strip = true
  f.aspect = hit.aspect
  f.title = (prior ? '跨报告' : a === b ? '同图' : '跨图') + '狭长区域的灰度纹理匹配'
  f.detail = '在灰度图中按对应点估算位移，沿长边分三段复核。彩色转灰度或修改亮度后仍可能相似。' + f.detail
  f.headers = ['沿长边分段', '灰度相关', '梯度相关', '两图都有细节的像素比例']
  f.rows = hit.parts.map((v, j) => [
    (hit.aspect < 1 ? '从上到下' : '从左到右') + ' ' + (j + 1),
    v.score.toFixed(4),
    v.hp.toFixed(4),
    (v.motion * 100).toFixed(1) + '%',
  ])
  return f
}
function comparePair(a, b, prior) {
  const regular = compareSaved(a, b, prior)
  return [
    panelDifference(a, b, prior),
    !regular || regular.regions ? wholePanelMatch(a, b, prior) : null,
    regular,
    stainMatch(a, b, prior, regular),
    laneMatch(a, b, prior),
  ].filter(Boolean)
}
// Work in small batches so a large archive does not retain every decoded figure.
async function deepArchive(c, items, prior, progress, pending) {
  const findings = [],
    rows = []
  let tested = 0,
    possible = 0,
    hits = 0,
    unavailable = 0,
    onlyWhole = 0
  for (const [i, other] of prior.entries()) {
    let offset = 0,
      total = 0,
      missing = 0,
      n = 0,
      found = 0,
      whole = 0
    do {
      progress('深度比对 · 报告 ' + (i + 1) + ' / ' + prior.length + ' · 读取 ' + other.title)
      const block = await historicImages(other, 4, offset)
      total = block.total
      missing += block.missing
      offset += 4
      for (const original of items) {
        const a = { ...original }
        if (!a.texture) {
          const blob = pending.find(([id]) => id === a.id)?.[1] || (await getFile(a.id))
          if (blob) {
            const url = URL.createObjectURL(blob)
            try {
              a.texture = textureMap(await loadPicture(url))
            } catch {
              a.texture = null
            } finally {
              URL.revokeObjectURL(url)
            }
          }
        }
        for (const b of block.output) {
          progress(
            '深度比对 · 报告 ' +
              (i + 1) +
              ' / ' +
              prior.length +
              ' · 本篇 ' +
              (n + 1) +
              ' / ' +
              items.length * total +
              ' 对',
          )
          await new Promise((r) => setTimeout(r, 0))
          n++
          if (!a.texture || !b.texture) whole++
          for (const f of comparePair(a, b, other)) {
            found++
            if (findings.length < 60) findings.push(f)
          }
        }
      }
    } while (offset < total)
    rows.push([other.title, n, items.length * total, whole, missing, found])
    tested += n
    possible += total * items.length
    hits += found
    unavailable += missing
    onlyWhole += whole
  }
  c.crossCoverage = rows
  c.crossLog.push(
    '全部历史深度比对 · ' +
      prior.length +
      ' 份符合条件的报告，已比较 ' +
      tested +
      ' / ' +
      possible +
      ' 对，发现 ' +
      hits +
      ' 条候选。' +
      (onlyWhole ? onlyWhole + ' 对只比较了整图。' : '') +
      (unavailable ? unavailable + ' 张历史图片未能读取。' : '') +
      (hits > 60 ? '仅保留前 60 条证据。' : ''),
  )
  return findings
}
function coverageTable(c) {
  if (!c.crossCoverage?.length) return ''
  return (
    '<details class="rawChecklist"><summary>逐篇比对范围（' +
    c.crossCoverage.length +
    ' 份）</summary>' +
    table({
      headers: ['对照报告', '已比对', '可选图对', '仅整图', '未读取图片', '候选'],
      rows: c.crossCoverage,
    }) +
    '<p>按本机当前浏览器中的历史报告比较。排除了演示、同一 DOI、相同 PDF 和跨页重复背景图。图对数量不等于论文数。</p></details>'
  )
}
