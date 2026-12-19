// Sparse translation matching for textured areas inside composite figures.
// Pixel data only. No case labels, figure IDs, or publication metadata are used.
function distinctFigures(file) {
  const figures = file.figures || [],
    groups = new Map()
  for (const item of figures) {
    if (!item.fingerprint) continue
    if (!groups.has(item.fingerprint)) groups.set(item.fingerprint, [])
    groups.get(item.fingerprint).push(item)
  }
  file.repeatedFigures = []
  const skipped = new Set()
  for (const group of groups.values()) {
    const pages = [...new Set(group.map((g) => g.page))]
    if (pages.length < 3) continue
    file.repeatedFigures.push(group[0].name + ' 也见于第 ' + pages.slice(1).join('、') + ' 页')
    for (const item of group.slice(1)) skipped.add(item.id)
  }
  return figures.filter((g) => !skipped.has(g.id))
}
function textureMap(img) {
  const scale = Math.min(1, 1200 / Math.max(img.width, img.height))
  const w = Math.round(img.width * scale),
    h = Math.round(img.height * scale)
  if (Math.min(w, h) < 80) return null
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, w, h)
  const rgb = ctx.getImageData(0, 0, w, h).data
  const raw = new Uint8Array(w * h),
    tmp = new Uint8Array(w * h),
    gray = new Uint8Array(w * h)
  for (let i = 0; i < raw.length; i++) raw[i] = (rgb[i * 4] + 2 * rgb[i * 4 + 1] + rgb[i * 4 + 2]) >> 2
  for (let i = 1; i < w * h - 1; i++) tmp[i] = (raw[i - 1] + 2 * raw[i] + raw[i + 1] + 2) >> 2
  for (let i = w; i < w * h - w; i++) gray[i] = (tmp[i - w] + 2 * tmp[i] + tmp[i + w] + 2) >> 2
  // Locate dark and bright extrema with local contrast, excluding text on empty backgrounds.
  const points = [],
    stains = [],
    cells = new Uint8Array(w * h)
  for (let y = 16; y < h - 16; y++)
    for (let x = 16; x < w - 16; x++) {
      const i = y * w + x,
        v = gray[i]
      const sign = v > gray[i - 1] ? 1 : -1
      if (sign * (v - gray[i + 1]) < 0 || sign * (v - gray[i - w]) <= 0 || sign * (v - gray[i + w]) < 0)
        continue
      let peak = true
      for (let j = -2; j <= 2 && peak; j++)
        for (let k = -2; k <= 2; k++)
          if (sign * (v - gray[i + j * w + k]) < 0) {
            peak = false
            break
          }
      if (!peak) continue
      let d = 0
      for (let j = -4; j <= 4; j += 4)
        for (let k = -4; k <= 4; k += 4) d += sign * (v - gray[i + j * w + k])
      if (d < 44) continue
      let chroma = 0
      const vec = new Int16Array(64)
      let sum = 0,
        ss = 0,
        white = 0,
        dark = 0,
        bins = 0
      for (let j = 0; j < 64; j++) {
        const at = i + ((j >> 3) * 3 - 10) * w + (j % 8) * 3 - 10
        const z = gray[at],
          f = at * 4
        chroma += Math.max(rgb[f], rgb[f + 1], rgb[f + 2]) - Math.min(rgb[f], rgb[f + 1], rgb[f + 2]) > 22
        vec[j] = z
        sum += z
        ss += z * z
        white += z > 245
        dark += z < 10
        bins |= 1 << (z >> 3)
      }
      if (white > 52 || dark > 18 || (white > 18 && chroma < 6)) continue
      let levels = 0
      for (let k = bins; k; k &= k - 1) levels++
      const sd = Math.sqrt(ss / 64 - (sum / 64) ** 2)
      if (sd < 6 || levels < 6) continue
      for (let j = 0; j < 64; j++) vec[j] = Math.round((64 * (vec[j] - sum / 64)) / sd)
      const feature = { x, y, vec, weight: d / sd }
      if (chroma >= 6) stains.push(feature)
      if (white <= 18) points.push(feature)
    }
  function select(points) {
    cells.fill(0)
    points.sort((a, b) => b.weight - a.weight)
    const chosen = []
    for (const p of points) {
      if (cells[p.y * w + p.x]) continue
      chosen.push(p)
      for (let j = -4; j <= 4; j++) cells.fill(1, (p.y + j) * w + p.x - 4, (p.y + j) * w + p.x + 5)
      if (chosen.length >= 3500) break
    }
    return chosen
  }
  const chosen = select(points)
  let chromatic = 0
  for (let i = 0; i < rgb.length; i += 16)
    if (Math.max(rgb[i], rgb[i + 1], rgb[i + 2]) - Math.min(rgb[i], rgb[i + 1], rgb[i + 2]) > 25)
      chromatic++
  const stain = stains.length >= 6 ? { w, h, gray, points: select(stains), colorMode: true } : null
  return { w, h, gray, points: chosen, stain, neutral: chromatic < (0.07 * w * h) / 4 }
}
function texturePairs(a, b) {
  const same = a === b
  const buckets = new Map(),
    hits = []
  function hash(vec, k) {
    let m = k + 1
    for (let t = 0; t < 9; t++) {
      const j = (k * 13 + t * 17) % 64
      m = m * 2 + Number(vec[j] > vec[(j + 21 + k * 6) % 64])
    }
    return m
  }
  function add(p) {
    for (let k = 0; k < 5; k++) {
      const h = hash(p.vec, k)
      if (!buckets.has(h)) buckets.set(h, [])
      const bucket = buckets.get(h)
      if (bucket.length < 40) bucket.push(p)
    }
  }
  if (!same) for (const p of a.points) add(p)
  for (const q of b.points) {
    let best = 0.77,
      from
    for (let k = 0; k < 5; k++) {
      const bucket = buckets.get(hash(q.vec, k))
      if (!bucket) continue
      for (const p of bucket) {
        if (same && Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)) < 42) continue
        let r = 0
        for (let j = 0; j < 64; j++) r += p.vec[j] * q.vec[j]
        r /= 262144
        if (r > best) {
          best = r
          from = p
        }
      }
    }
    if (from) {
      let p = from,
        v = q
      if (same && (Math.abs(p.x - q.x) > Math.abs(p.y - q.y) ? p.x > q.x : p.y > q.y)) [p, v] = [v, p]
      hits.push({ x: p.x, y: p.y, u: v.x, v: v.y, dx: v.x - p.x, dy: v.y - p.y, r: best })
    }
    if (same) add(q)
  }
  return hits
}
function textureOverlap(a, b) {
  const matches = texturePairs(a, b)
  const results = []
  // Fit a local shift and independent horizontal/vertical resize, then verify on dense pixels.
  function fit(pts, x, y) {
    let sx = 0,
      sy = 0,
      sxx = 0,
      sxy = 0,
      n = pts.length
    for (const p of pts) {
      sx += p[x]
      sy += p[y]
      sxx += p[x] * p[x]
      sxy += p[x] * p[y]
    }
    const slope = (sxy - (sx * sy) / n) / (sxx - (sx * sx) / n)
    return [slope, (sy - slope * sx) / n]
  }
  function verify(cx, cy, radius, sx, tx, sy, ty) {
    let s = 0,
      t = 0,
      ss = 0,
      tt = 0,
      st = 0,
      n = 0,
      active = 0
    const x0 = cx - radius,
      y0 = cy - radius,
      x1 = cx + radius,
      y1 = cy + radius
    if (
      x0 < 1 ||
      y0 < 1 ||
      x1 >= a.w ||
      y1 >= a.h ||
      sx * x0 + tx < 1 ||
      sy * y0 + ty < 1 ||
      sx * x1 + tx >= b.w - 1 ||
      sy * y1 + ty >= b.h - 1
    )
      return
    if (a === b && x1 > sx * x0 + tx && x0 < sx * x1 + tx && y1 > sy * y0 + ty && y0 < sy * y1 + ty)
      return
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const u = sx * x + tx,
          v = sy * y + ty,
          ix = Math.floor(u),
          iy = Math.floor(v),
          p = iy * b.w + ix
        const l = a.gray[y * a.w + x],
          dx = u - ix,
          dy = v - iy
        const r =
          (1 - dy) * ((1 - dx) * b.gray[p] + dx * b.gray[p + 1]) +
          dy * ((1 - dx) * b.gray[p + b.w] + dx * b.gray[p + b.w + 1])
        s += l
        t += r
        ss += l * l
        tt += r * r
        st += l * r
        n++
        active += l > 10 && l < 246
      }
    if (active < n * 0.75 || Math.min(ss - (s * s) / n, tt - (t * t) / n) < 36 * n) return
    const score = (st - (s * t) / n) / Math.sqrt((ss - (s * s) / n) * (tt - (t * t) / n))
    if (!(score >= 0.87)) return
    let gx = 0,
      gy = 0,
      hg = 0,
      hf = 0,
      hh = 0,
      activeCells = 0
    // Reject matches explained by a few characters, broad bands or a repeated frame.
    for (let y = y0 + 3; y < y1 - 3; y += 2)
      for (let x = x0 + 3; x < x1 - 3; x += 2) {
        const i = y * a.w + x,
          j = Math.round(sy * y + ty) * b.w + Math.round(sx * x + tx)
        const l =
          4 * a.gray[i] - a.gray[i - 2] - a.gray[i + 2] - a.gray[i - a.w * 2] - a.gray[i + a.w * 2]
        const r =
          4 * b.gray[j] - b.gray[j - 2] - b.gray[j + 2] - b.gray[j - b.w * 2] - b.gray[j + b.w * 2]
        gx += Math.abs(a.gray[i + 2] - a.gray[i - 2])
        gy += Math.abs(a.gray[i + 2 * a.w] - a.gray[i - 2 * a.w])
        hg += l * l
        hf += r * r
        hh += l * r
        activeCells += Math.abs(l) > 8
      }
    const hp = hh / Math.sqrt(hg * hf)
    if (Math.min(gx, gy) < 0.57 * Math.max(gx, gy) || !(hp > 0.66) || activeCells < n * 0.045) return
    function box(img, x, y, w, h) {
      return {
        x: (96 * x) / img.w,
        y: (96 * y) / img.h,
        width: (96 * w) / img.w,
        height: (96 * h) / img.h,
      }
    }
    return {
      score,
      hp,
      regions: [
        box(a, x0, y0, 2 * radius, 2 * radius),
        box(b, x0 * sx + tx, y0 * sy + ty, 2 * radius * sx, 2 * radius * sy),
      ],
    }
  }
  const near = (l, r) =>
    Math.abs(l.x - r.x) < 88 &&
    Math.abs(l.y - r.y) < 88 &&
    Math.abs(l.dx - r.dx) <= 7 &&
    Math.abs(l.dy - r.dy) <= 7
  let iterations = 0
  for (const seed of matches) {
    if (seed.used) continue
    let pts = matches.filter((p) => !p.used && near(seed, p))
    if (pts.length < 6) continue
    let sx, tx, sy, ty
    for (const tol of [3, 1.8, 1.35]) {
      ;[sx, tx] = fit(pts, 'x', 'u')
      ;[sy, ty] = fit(pts, 'y', 'v')
      pts = pts.filter((p) => Math.hypot(p.x * sx + tx - p.u, p.y * sy + ty - p.v) < tol)
      if (pts.length < 6) break
    }
    if (pts.length < 6 || !(sx > 0.84 && sx < 1.18 && sy > 0.84 && sy < 1.18)) continue
    const xs = pts.map((p) => p.x),
      ys = pts.map((p) => p.y)
    if (Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < 18) continue
    const cx = Math.round(xs.reduce((a, b) => a + b) / pts.length),
      cy = Math.round(ys.reduce((a, b) => a + b) / pts.length)
    if (++iterations > 100) break
    let hit
    for (const rad of [58, 46, 36, 28]) {
      const v = verify(cx, cy, rad, sx, tx, sy, ty)
      if (!v) continue
      const support = pts.filter((p) => Math.abs(p.x - cx) < rad && Math.abs(p.y - cy) < rad).length
      if (support < 5) continue
      hit = { ...v, support }
      break
    }
    if (!hit) continue
    for (const p of matches)
      if (
        Math.abs(p.dx - seed.dx) < 15 &&
        Math.abs(p.dy - seed.dy) < 15 &&
        Math.abs(p.x - cx) < 135 &&
        Math.abs(p.y - cy) < 135
      )
        p.used = true
    results.push(hit)
    if (results.length === 5) break
  }
  return results
}
async function compareTextures(images, progress, c) {
  const findings = []
  let paired = 0,
    analyzed = 0,
    eligible = 0
  const label = (r) =>
    [r.x, r.y, r.width, r.height].map((v) => ((v * 100) / 96).toFixed(2) + '%').join(' / ')
  for (let i = 0; i < images.length; i++) {
    const b = images[i]
    if (!b.texture) continue
    analyzed++
    for (let j = i; j >= 0; j--) {
      const a = images[j]
      if (!a.texture) continue
      if (i !== j) {
        eligible++
        if (paired >= 66 || Math.min(a.texture.points.length, b.texture.points.length) < 6) continue
        paired++
      }
      progress('定位错位重叠区域 · ' + (i + 1) + ' / ' + images.length)
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (findings.length >= 30) break
      for (const hit of textureOverlap(a.texture, b.texture)) {
        const { regions, score, hp, support } = hit
        if (findings.length >= 30) break
        findings.push({
          kind: 0,
          level: 1,
          title: a === b ? '同图不同位置存在重叠纹理' : '跨图发现重叠纹理',
          images: [a.id, b.id],
          labels: [a.name, b.name],
          transform: 0,
          regions,
          score,
          hp,
          support,
          where: a.name + ' ↔ ' + b.name + ' · ' + support + ' 个对应点',
          sources: [a, b]
            .filter((item) => item.parent)
            .map((item) => ({ id: item.parent, page: item.page })),
          detail:
            '按局部特征估计平移与小幅缩放，在框内复核灰度和细节。灰度相关 ' +
            score.toFixed(4) +
            '，细节相关 ' +
            hp.toFixed(4) +
            '。以各自原图左上角为起点，按左、上、宽、高列出位置。A 为 ' +
            label(regions[0]) +
            '，B 为 ' +
            label(regions[1]) +
            '。框内为验证窗口，未判定全部重叠边界。',
          ask: '查看原始视野与图注，确认两处是否声称是独立实验。排除共用对照、不同放大倍数和标注过的局部放大图。相关系数不能解释为造假概率。',
        })
      }
    }
    if (findings.length >= 30) break
  }
  if (images.length)
    c.imageSummary +=
      ' 额外检查错位纹理 ' +
      analyzed +
      ' 张，跨图复核 ' +
      paired +
      ' 对。' +
      (analyzed < images.length ? '小图或超出预算的图未做错位匹配。' : '') +
      (eligible > paired ? '部分图对因特征不足或比较上限而跳过。' : '') +
      (findings.length >= 30 ? '错位匹配达到 30 条上限。' : '')
  return findings
}
