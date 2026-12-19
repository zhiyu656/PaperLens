// Rotation-invariant descriptors use a local intensity centroid. A candidate
// must also support one affine map and dense intensity and gradient checks.
function probeGray(im, x, y) {
  const i = Math.floor(x),
    j = Math.floor(y),
    q = i + j * im.w,
    a = x - i,
    b = y - j,
    g = im.gray
  return (1 - b) * ((1 - a) * g[q] + a * g[q + 1]) + b * ((1 - a) * g[q + im.w] + a * g[q + im.w + 1])
}
function describeTurns(im, scale) {
  im.oriented ??= new Map()
  if (im.oriented.has(scale)) return im.oriented.get(scale)
  const list = [],
    step = scale * 3
  for (const p of im.points) {
    const { x, y } = p
    if (Math.min(x, y, im.w - x, im.h - y) < 16 * scale + 2) continue
    let a = 0,
      b = 0
    for (let l = 1; l <= 3; l++)
      for (let k = 0; k < 16; k++) {
        const theta = (k * Math.PI) / 8,
          c = Math.cos(theta),
          s = Math.sin(theta)
        const v = probeGray(im, x + c * step * l, y + s * step * l)
        a += v * c * l
        b += v * s * l
      }
    const mag = Math.hypot(a, b)
    if (mag < 50) continue
    const c = a / mag,
      s = b / mag,
      vec = new Float32Array(64)
    let sum = 0,
      sq = 0
    for (let j = 0; j < 64; j++) {
      const u = ((j % 8) - 3.5) * step,
        v = ((j >> 3) - 3.5) * step
      const z = probeGray(im, x + c * u - s * v, y + s * u + c * v)
      vec[j] = z
      sum += z
      sq += z * z
    }
    const norm = Math.sqrt(sq - (sum * sum) / 64)
    if (!(norm > 48)) continue
    for (let j = 0; j < 64; j++) vec[j] = (vec[j] - sum / 64) / norm
    list.push({ x, y, vec, c, s })
  }
  im.oriented.set(scale, list)
  return list
}
function turnPairs(a, b, ratio) {
  const same = a === b
  const bins = new Map(),
    out = []
  const hash = (vec, k) => {
    let idx = k + 1
    for (let j = 0; j < 9; j++) {
      const i = (j * 19 + k * 7) % 64
      idx = idx * 2 + Number(vec[i] > vec[(i + k * 8 + 13) % 64])
    }
    return idx
  }
  for (const p of describeTurns(a, 1)) {
    for (let k = 0; k < 5; k++) {
      const key = hash(p.vec, k)
      if (!bins.has(key)) bins.set(key, [])
      if (bins.get(key).length < 32) bins.get(key).push(p)
    }
  }
  for (const q of describeTurns(b, ratio)) {
    let first = 0.72,
      pick,
      second = 0
    for (let k = 0; k < 5; k++) {
      const near = bins.get(hash(q.vec, k))
      if (!near) continue
      for (const p of near) {
        if (p === pick || (same && Math.hypot(q.x - p.x, q.y - p.y) < 38)) continue
        let score = 0
        for (let j = 0; j < 64; j++) score += p.vec[j] * q.vec[j]
        if (score > first) {
          if (pick) second = first
          first = score
          pick = p
        } else if (score > second) second = score
      }
    }
    if (!pick || first - second < 0.006) continue
    const p = pick
    out.push({
      x: p.x,
      y: p.y,
      u: q.x,
      v: q.y,
      c: q.c * p.c + q.s * p.s,
      s: q.s * p.c - q.c * p.s,
      score: first,
    })
  }
  return out
}
function fitWarp(pts) {
  let x = 0,
    y = 0,
    u = 0,
    v = 0
  const n = pts.length
  for (const p of pts) {
    x += p.x
    y += p.y
    u += p.u
    v += p.v
  }
  x /= n
  y /= n
  u /= n
  v /= n
  let xx = 0,
    yy = 0,
    xy = 0,
    xu = 0,
    xv = 0,
    yu = 0,
    yv = 0
  for (const p of pts) {
    const X = p.x - x,
      Y = p.y - y,
      U = p.u - u,
      V = p.v - v
    xx += X * X
    yy += Y * Y
    xy += X * Y
    xu += X * U
    xv += X * V
    yu += Y * U
    yv += Y * V
  }
  const d = xx * yy - xy * xy
  if (!(d > n * n * 2000)) return
  const A = (xu * yy - yu * xy) / d,
    B = (yu * xx - xu * xy) / d,
    C = (xv * yy - yv * xy) / d,
    D = (yv * xx - xv * xy) / d
  if (!(A * D - B * C > 0.24 && A * D - B * C < 4.1)) return
  const angle = (Math.atan2(C, A) * 180) / Math.PI
  const map = (i, j) => [u + A * (i - x) + B * (j - y), v + C * (i - x) + D * (j - y)]
  return { angle, x, y, map, A, B, C, D }
}
function denseWarp(a, b, model, pts) {
  const { x, y, angle, map, A, B, C, D } = model
  const norm = (im, u, v) => [(96 * u) / im.w, (96 * v) / im.h]
  for (const r of [56, 40, 28, 20, 15]) {
    const corners = [
      [-r, -r],
      [r, -r],
      [r, r],
      [-r, r],
    ].map(([i, j]) => [i + x, j + y])
    const other = corners.map((t) => map(...t))
    const safe = (img, cs) => cs.every(([x, y]) => x >= 2 && y >= 2 && x < img.w - 2 && y < img.h - 2)
    if (!safe(a, corners) || !safe(b, other)) continue
    if (
      a === b &&
      !(
        other.every(([u]) => u < x - r) ||
        other.every(([u]) => u > x + r) ||
        other.every(([, v]) => v < y - r) ||
        other.every(([, v]) => v > y + r)
      )
    )
      continue
    let l = 0,
      m = 0,
      ll = 0,
      mm = 0,
      lm = 0,
      n = 0,
      gl = 0,
      gm = 0,
      lg = 0,
      active = 0
    const support = pts.filter((p) => Math.abs(p.x - x) < r && Math.abs(p.y - y) < r).length
    if (support < 4) continue
    const textured = new Uint16Array(16)
    for (let j = -r; j < r; j++)
      for (let i = -r; i < r; i++) {
        const [u, v] = map(x + i, y + j)
        const left = probeGray(a, x + i, y + j),
          right = probeGray(b, u, v)
        l += left
        m += right
        ll += left * left
        mm += right * right
        lm += left * right
        n++
        active += left > 10 && left < 245
        if (i === r - 1 || j === r - 1) continue
        const hl = left - probeGray(a, x + i + 1, y + j),
          hr = right - probeGray(b, u + A, v + C)
        const vl = left - probeGray(a, x + i, y + j + 1),
          vr = right - probeGray(b, u + B, v + D)
        if (Math.abs(hl) + Math.abs(vl) > 5 && Math.abs(hr) + Math.abs(vr) > 5)
          textured[4 * Math.floor(((j + r) * 2) / r) + Math.floor(((i + r) * 2) / r)]++
        gl += hl * hl + vl * vl
        gm += hr * hr + vr * vr
        lg += hl * hr + vl * vr
      }
    const score = (lm - (l * m) / n) / Math.sqrt((ll - (l * l) / n) * (mm - (m * m) / n)),
      hp = lg / Math.sqrt(gl * gm)
    const stain = a.colorMode && b.colorMode
    if (
      !(
        score > (stain ? 0.94 : 0.91) &&
        hp > (stain ? 0.82 : 0.72) &&
        gl > n * 10 &&
        active > (stain ? 0.29 : 0.72) * n
      )
    )
      continue
    if (textured.filter((count) => count > n * 0.0125).length < (stain ? 9 : 11)) continue
    const regions = [corners.map((c) => norm(a, ...c)), other.map((c) => norm(b, ...c))].map((poly) => ({
      poly,
    }))
    return { score, hp, support, regions, angle }
  }
}
function rotatedMatch(a, b, ratios = [1]) {
  if (!a || !b || Math.min(a.points.length, b.points.length) < 6) return
  for (const ratio of ratios) {
    const pairs = turnPairs(a, b, ratio).sort((p, q) => q.score - p.score)
    if (pairs.length < 6) continue
    for (const seed of pairs.slice(0, 280)) {
      const c = seed.c * ratio,
        s = seed.s * ratio
      let pts = pairs.filter((p) => {
        if (p.c * seed.c + p.s * seed.s < 0.94) return false
        const dx = p.x - seed.x,
          dy = p.y - seed.y
        return (
          Math.abs(dx) < 95 &&
          Math.abs(dy) < 95 &&
          Math.hypot(p.u - seed.u - c * dx + s * dy, p.v - seed.v - s * dx - c * dy) < 11
        )
      })
      if (pts.length < 6) continue
      for (const tol of [3, 1.8, 1.4]) {
        const model = fitWarp(pts)
        if (!model) break
        pts = pts.filter((p) => {
          const [u, v] = model.map(p.x, p.y)
          return Math.hypot(p.u - u, p.v - v) < tol
        })
      }
      if (pts.length < 6) continue
      const model = fitWarp(pts)
      if (!model) continue
      const hit = denseWarp(a, b, model, pts)
      if (hit) return hit
    }
  }
}
// Compare adjacent lanes with a one-lane offset. Require agreement in
// row-centred texture as well as brightness to reject common band profiles.
function lanesMap(im) {
  if (im.lanes) return im.lanes
  const panels = []
  for (const box of blotPanels(im).slice(0, 14)) {
    if (box.width < 105 || box.width / box.height < 2.4) continue
    const raw = [],
      detrended = []
    for (let j = 0; j < 30; j++) {
      let sum = 0
      for (let i = 0; i < 120; i++) {
        const z = probeGray(
          im,
          box.x + (box.width * (i + 0.5)) / 120,
          box.y + (box.height * (j + 0.5)) / 30,
        )
        sum += z
        raw.push(z)
      }
      for (let i = 0; i < 120; i++) detrended.push(raw[120 * j + i] - sum / 120)
    }
    panels.push({ raw, detrended, box })
  }
  im.lanes = panels
  return panels
}
function laneScores(a, b) {
  const results = []
  function corr(A, B, ax, bx, w) {
    let l = 0,
      m = 0,
      ll = 0,
      mm = 0,
      lm = 0,
      n = 0
    for (let j = 4; j < 26; j++)
      for (let i = 0; i < w; i++) {
        const x = A[j * 120 + ax + i],
          y = B[j * 120 + bx + i]
        l += x
        m += y
        ll += x * x
        mm += y * y
        lm += x * y
        n++
      }
    if (Math.min(ll - (l * l) / n, mm - (m * m) / n) < n * 16) return 0
    return (lm - (l * m) / n) / Math.sqrt((ll - (l * l) / n) * (mm - (m * m) / n))
  }
  for (const p of lanesMap(a))
    for (const q of lanesMap(b)) {
      const aspect = (p.box.width * q.box.height) / (q.box.width * p.box.height)
      if (aspect < 0.65 || aspect > 1.55) continue
      const candidates = []
      for (const n of [3, 4, 5, 6]) {
        const lane = 120 / n
        for (const s of [-1, 1]) {
          const ax = 4 + Math.max(0, s * lane),
            bx = 4 + Math.max(0, -s * lane),
            w = 112 - lane
          const score = corr(p.raw, q.raw, ax, bx, w)
          if (score < 0.93) continue
          const hp = corr(p.detrended, q.detrended, ax, bx, w)
          const region = (m, box, start) => ({
            x: (96 * (box.x + (box.width * start) / 120)) / m.w,
            y: (96 * (box.y + (box.height * 4) / 30)) / m.h,
            width: (96 * box.width * w) / 120 / m.w,
            height: (96 * box.height * 22) / 30 / m.h,
          })
          candidates.push({ score, hp, n, s, regions: [region(a, p.box, ax), region(b, q.box, bx)] })
        }
      }
      const top = candidates.sort((x, y) => y.hp - x.hp)[0]
      if (top && top.hp > 0.65 && top.score > corr(p.raw, q.raw, 4, 4, 112) + 0.025) results.push(top)
    }
  return results.sort((x, y) => y.hp - x.hp)
}
function laneMatch(a, b, prior) {
  if (!a.texture || !b.texture) return
  const hit = laneScores(a.texture, b.texture)[0]
  if (!hit) return
  const { n, s, score, hp, regions } = hit
  const ranges = s === 1 ? ['2–' + n, '1–' + (n - 1)] : ['1–' + (n - 1), '2–' + n]
  const label = (prior ? prior.title + ' · ' : '') + b.name
  return {
    kind: 0,
    level: 1,
    historyId: prior?.id,
    lane: true,
    title: (prior ? '跨报告' : '跨图') + '相邻泳道形态相似',
    where: a.name + ' ↔ ' + label,
    images: [a.id, b.id],
    labels: [a.name, label],
    sources: imageSources([a, b]),
    regions,
    transform: 0,
    score,
    hp,
    detail:
      (prior ? '对照材料 SHA-256 为 ' + b.sourceHash + '。' : '') +
      '假设每个面板有 ' +
      n +
      ' 条等宽泳道，按一个泳道宽度平移。图 A 候选泳道 ' +
      ranges[0] +
      '，图 B 候选泳道 ' +
      ranges[1] +
      '。灰度相关 ' +
      score.toFixed(4) +
      '，扣除每行均值后相关 ' +
      hp.toFixed(4) +
      '。按左、上、宽、高计，A 为 ' +
      outlineCoordinates(regions[0]) +
      '，B 为 ' +
      outlineCoordinates(regions[1]) +
      '。',
    ask: '等宽泳道数是估计值。内参带的形状本来就可能相似，需要查看整膜、曝光记录与样品上样顺序，核对是否使用同一对照。',
  }
}

function historyOptions() {
  const list = state.cases.filter(
    (p) => !p.demo && !p.sample && p.files.some((f) => f.picture || f.figures?.length),
  )
  return (
    '<label class="crossSetting">跨论文图片比对 <select name="compareHistory"><option value="auto">最近 3 份本地报告</option><option value="deep">全部本地报告 · 深度比对（较慢）</option><option value="off">只查本次材料</option>' +
    list
      .map(
        (p) =>
          '<option value="' + h(p.id) + '">' + h(p.title) + ' · ' + h(p.lastScan || p.date) + '</option>',
      )
      .join('') +
    '</select></label><small class="crossNote">比对在本机完成。若有匹配，导出的报告会包含对应历史图片和来源。</small>'
  )
}
function eligibleCases(c, selection) {
  if (selection === 'off' || c.sample || c.demo) return []
  const doi = (c.doi || c.possibleDOI || '').toLowerCase()
  return state.cases
    .filter((p) => {
      if (p.demo || p.sample || p.id === c.id || !p.files.some((f) => f.picture || f.figures?.length))
        return false
      if (selection !== 'auto' && selection !== 'deep') return selection === p.id
      if (doi && doi === (p.doi || p.possibleDOI || '').toLowerCase()) return false
      return !c.files.some((f) => f.ext === 'pdf' && p.files.some((g) => g.hash === f.hash))
    })
    .slice(0, selection === 'deep' ? undefined : 3)
}
function imageSources(items) {
  return items
    .filter((x) => x.parent)
    .map((x) => ({ id: x.parent, page: x.page, historyId: x.historyId }))
}
function outlineCoordinates(region) {
  const value = (v) => ((v * 100) / 96).toFixed(2) + '%'
  return region.poly
    ? region.poly.map((t) => t.map(value).join(', ')).join(' / ')
    : [region.x, region.y, region.width, region.height].map(value).join(' / ')
}
function matchCard(a, b, hit, prior) {
  const cross = !!prior
  const { angle, score, hp, support, regions } = hit
  const label = prior ? prior.title + ' · ' + b.name : b.name
  const title = cross
    ? '跨报告图片存在相似区域'
    : a === b
      ? '同一图中存在旋转或缩放复用线索'
      : '跨图发现旋转或缩放线索'
  const info = prior
    ? '对照报告《' +
      prior.title +
      '》' +
      (prior.doi
        ? '，DOI ' + prior.doi
        : prior.possibleDOI
          ? '，首页候选 DOI ' + prior.possibleDOI
          : '') +
      '。对照材料 SHA-256 为 ' +
      b.sourceHash +
      '。'
    : ''
  const points =
    angle != null
      ? '局部仿射拟合后，A 的横轴在 B 中朝向约 ' +
        angle.toFixed(1) +
        '°（顺时针为正）。四个对应角按原图宽高百分比列出。'
      : '以左、上、宽、高标示范围。'
  return {
    kind: 0,
    level: 1,
    historyId: prior?.id,
    title,
    where: a.name + ' ↔ ' + label,
    images: [a.id, b.id],
    labels: [a.name, label],
    transform: 0,
    regions,
    angle,
    score,
    hp,
    support,
    sources: imageSources([a, b]),
    detail:
      info +
      points +
      'A 为 ' +
      outlineCoordinates(regions[0]) +
      '。B 为 ' +
      outlineCoordinates(regions[1]) +
      '。框内 ' +
      support +
      ' 个对应点，灰度相关 ' +
      score.toFixed(4) +
      '，细节相关 ' +
      hp.toFixed(4) +
      '。',
    ask: '核对两幅图的实验条件、图注、原始视野及采集时间。排除同一论文的不同版本、共同对照、明确注明的引用或放大图。',
  }
}
async function historicImages(prior, limit, offset = 0) {
  const output = []
  let missing = 0,
    total = 0
  for (const file of prior.files) {
    const items = file.picture ? [file] : distinctFigures({ ...file })
    const repeated = new Map()
    for (const p of file.figures || [])
      if (p.fingerprint) repeated.set(p.fingerprint, (repeated.get(p.fingerprint) || 0) + 1)
    for (const item of items) {
      if ((repeated.get(item.fingerprint) || 0) >= 3) continue
      total++
      if (total <= offset || total > offset + limit) continue
      let url
      try {
        const blob = await getFile(item.id)
        if (!blob) throw Error('图片不存在')
        url = URL.createObjectURL(blob)
        const img = await loadPicture(url)
        output.push({
          ...item,
          historyId: prior.id,
          sourceHash: file.hash,
          texture: textureMap(img),
          views: transforms.map((_, i) => thumbnail(img, i)),
        })
      } catch {
        missing++
      } finally {
        if (url) URL.revokeObjectURL(url)
      }
    }
  }
  return { output, missing, total }
}
function stainMatch(a, b, prior, regular) {
  if (!a.texture?.stain || !b.texture?.stain || (regular && !regular.regions)) return
  const hit = rotatedMatch(a.texture.stain, b.texture.stain, [1, 0.8, 1.25])
  if (!hit) return
  if (regular?.regions) {
    const center = (r) =>
      r.poly
        ? [0, 1].map((j) => r.poly.reduce((s, p) => s + p[j] / 4, 0))
        : [r.x + r.width / 2, r.y + r.height / 2]
    if (
      regular.regions.every((r, i) => {
        const [x, y] = center(r),
          [u, v] = center(hit.regions[i])
        return Math.hypot(x - u, y - v) < 10
      })
    )
      return
  }
  const f = matchCard(a, b, hit, prior)
  f.title = prior ? '跨报告发现相似彩色纹理' : '彩色纹理存在局部相似'
  f.detail = '使用含彩色细节的局部特征点，允许浅色背景。' + f.detail
  return f
}
function compareSaved(a, b, prior) {
  let max = -1,
    t = 0
  b.views.forEach((v, i) => {
    const r = correlation(a.views[0], v)
    if (r > max) {
      max = r
      t = i
    }
  })
  if (max >= 0.96)
    return {
      kind: 0,
      level: 1,
      title: '跨报告整图相似',
      historyId: prior.id,
      transform: t,
      score: max,
      images: [a.id, b.id],
      labels: [a.name, prior.title + ' · ' + b.name],
      sources: imageSources([a, b]),
      where: a.name + ' ↔ ' + prior.title + ' · ' + b.name,
      detail:
        '对照报告《' +
        prior.title +
        '》' +
        (prior.doi ? '，DOI ' + prior.doi : '') +
        '。对照材料 SHA-256 为 ' +
        b.sourceHash +
        '。将 B 按「' +
        transforms[t] +
        '」对齐后，整图灰度相关 ' +
        max.toFixed(4) +
        '。',
      ask: '确认是否重复导入同一张图片或同一篇论文。检查图注、授权引用和原始数据。',
    }
  if (!a.texture || !b.texture) return
  const hit =
    rotatedMatch(a.texture, b.texture, [1, 0.8, 1.25]) || textureOverlap(a.texture, b.texture)[0]
  if (hit) return matchCard(a, b, hit, prior)
  const strip = narrowOverlap(a.texture, b.texture)
  if (strip) return stripCard(a, b, strip, prior)
}
async function compareArchive(c, images, progress, selection, pending) {
  if (!images.length) return []
  const prior = eligibleCases(c, selection)
  const findings = []
  c.crossLog = []
  c.crossCoverage = []
  if (!prior.length) {
    c.crossLog.push(selection === 'off' ? '本次关闭跨报告比对。' : '暂无可比对的其他本地报告。')
    return findings
  }
  const currentImages = images.filter(
    (item) =>
      !item.fingerprint ||
      !c.files
        .find((f) => f.id === item.parent)
        ?.figures?.filter((p) => p.fingerprint === item.fingerprint)
        .slice(2).length,
  )
  if (selection === 'deep' && currentImages.length)
    return deepArchive(c, currentImages, prior, progress, pending)
  const budget = selection === 'auto' ? Math.floor(24 / prior.length) : 100
  for (const other of prior) {
    progress('读取历史图像 · ' + other.title)
    const { output, missing, total } = await historicImages(other, selection === 'auto' ? 8 : 16)
    let n = 0,
      hits = 0
    // Diagonals give each paper coverage even when several PDF figures are present.
    outer: for (let d = 0; d < output.length + currentImages.length - 1; d++) {
      for (let y = 0; y < output.length; y++) {
        const a = currentImages[d - y],
          b = output[y]
        if (!a) continue
        if (n >= budget || hits >= 8) break outer
        n++
        progress(
          '跨报告图像比对 · ' +
            other.title +
            ' · ' +
            n +
            ' / ' +
            Math.min(budget, total * currentImages.length),
        )
        await new Promise((r) => setTimeout(r, 0))
        const matches = comparePair(a, b, other)
        for (const match of matches)
          if (match && hits < 8) {
            findings.push(match)
            hits++
          }
      }
    }
    c.crossLog.push(
      '《' +
        other.title +
        '》比对 ' +
        n +
        ' / ' +
        total * currentImages.length +
        ' 对图像，候选 ' +
        hits +
        ' 条。' +
        (missing ? missing + ' 张历史图片无法读取。' : '') +
        (n < total * currentImages.length ? '部分图对未覆盖。' : ''),
    )
  }
  return findings
}
async function extraChecks(c, images, progress, previous, selection, pending) {
  if (!images.length) return []
  const findings = []
  let turns = 0,
    blots = 0
  const pool = images.filter((a) => a.texture)
  c.blotPanels = []
  for (const [i, a] of pool.entries()) {
    progress('核对条带背景及旋转区域 · ' + (i + 1) + ' / ' + pool.length)
    await new Promise((r) => setTimeout(r, 0))
    const result = scanBlots(a)
    blots += result.panels
    for (const region of result.regions)
      c.blotPanels.push({ id: a.id, name: a.name, region, parent: a.parent, page: a.page })
    findings.push(...result.findings)
    for (let j = i; j >= 0; j--) {
      const b = pool[j]
      if (a !== b) {
        const difference = panelDifference(a, b)
        const whole = wholePanelMatch(a, b)
        if (whole && findings.filter((f) => f.wholePanel).length < 8) findings.push(whole)
        if (difference && findings.filter((f) => f.panelDiff).length < 8) findings.push(difference)
        const lane = laneMatch(a, b)
        if (lane && findings.filter((f) => f.lane).length < 8) findings.push(lane)
      }
      if (
        (i !== j && turns >= 24) ||
        previous.some(
          (f) =>
            f.images?.includes(a.id) &&
            f.images?.includes(b.id) &&
            (a !== b || f.images[0] === f.images[1]),
        )
      )
        continue
      if (Math.min(a.texture.points.length, b.texture.points.length) < 6) continue
      turns++
      const hit = rotatedMatch(a.texture, b.texture, i === j ? [1] : [1, 0.8, 1.25])
      if (hit) findings.push(matchCard(a, b, hit))
      const stain = stainMatch(a, b, null, hit)
      if (stain) findings.push(stain)
      if (!hit && !stain) {
        const strip = narrowOverlap(a.texture, b.texture)
        if (strip) findings.push(stripCard(a, b, strip))
      }
    }
  }
  c.imageSummary +=
    ' 在既有提示外，对 ' +
    turns +
    ' 个同图或跨图组合尝试角度与缩放估计，检查 ' +
    blots +
    ' 个条带候选面板。'
  findings.push(...(await compareArchive(c, images, progress, selection, pending)))
  c.imageSummary += ' ' + c.crossLog.join(' ')
  return findings
}
// Locate rectangular, near-monochrome strips. Test only background pixels,
// omitting strong bands and edges. A blank lane alone is not a positive.
function blotPanels(im) {
  const { w, h, gray: g } = im
  if (!im.neutral) return []
  const list = [],
    seen = new Uint8Array(w * h),
    q = new Int32Array(w * h)
  for (let i = 0; i < g.length; i++) {
    if (g[i] > 227 || seen[i]) continue
    let n = 1,
      l = w,
      t = h,
      r = 0,
      b = 0
    q[0] = i
    seen[i] = 1
    for (let j = 0; j < n; j++) {
      const k = q[j],
        x = k % w,
        y = (k / w) | 0
      l = Math.min(l, x)
      r = Math.max(r, x)
      t = Math.min(t, y)
      b = Math.max(b, y)
      for (const v of [k - w, k + w, k - 1, k + 1]) {
        if (v < 0 || v >= g.length || seen[v] || g[v] > 227 || Math.abs((v % w) - x) > 1) continue
        q[n++] = v
        seen[v] = 1
      }
    }
    const width = r - l + 1,
      height = b - t + 1
    if (
      height < 19 ||
      width < 68 ||
      width / height < 1.75 ||
      width / height > 14 ||
      n < width * height * 0.87
    )
      continue
    let mid = 0,
      low = 0
    for (let j = 0; j < n; j++) {
      mid += g[q[j]] > 92
      low += g[q[j]] < 92
    }
    if (mid < 0.5 * n || low < 0.006 * n) continue
    list.push({ x: l, y: t, width, height })
  }
  return list.slice(0, 80)
}
function blotBackground(im, box) {
  const { w, gray: g } = im,
    { x, y, width, height } = box
  const side = Math.max(7, Math.min(18, Math.floor((height - 6) / 3)))
  const patches = []
  for (let j = y + 3; j + side <= y + height - 3; j += side)
    for (let i = x + 3; i + side <= x + width - 3; i += side) {
      let sum = 0,
        n = 0,
        mean = 0
      for (let v = j; v < j + side; v++)
        for (let u = i; u < i + side; u++) {
          const z = v * w + u,
            p = g[z]
          if (
            p < 100 ||
            p > 225 ||
            Math.max(Math.abs(g[z - 1] - g[z + 1]), Math.abs(g[z - w] - g[z + w])) > 13
          )
            continue
          n++
          mean += p
          sum += Math.abs(4 * p - g[z - 1] - g[z + 1] - g[z - w] - g[z + w])
        }
      if (n >= 0.72 * side * side) patches.push({ x: i, y: j, f: sum / n, mean: mean / n })
    }
  if (patches.length < 8) return
  const levels = patches.map((p) => p.f).sort((a, b) => a - b),
    mid = levels[Math.floor(levels.length / 2)]
  if (mid < 1.55) return
  const flat = patches.filter((p) => p.f < mid * 0.28)
  if (flat.length < 2 || flat.length > patches.length * 0.45) return
  const near = (p, q) => Math.abs(p.x - q.x) + Math.abs(p.y - q.y) === side
  const rows = []
  // Keep connected low-noise blocks with normal background nearby. A cut
  // running through a grid square can leave one mixed block at the edge.
  const remaining = new Set(flat)
  for (const start of flat) {
    if (!remaining.delete(start)) continue
    const group = [start]
    for (const p of group)
      for (const q of remaining)
        if (near(p, q)) {
          remaining.delete(q)
          group.push(q)
        }
    if (group.length < 2) continue
    const adjacent = patches.filter(
      (q) =>
        q.f > mid * 0.73 &&
        group.some(
          (p) => Math.abs(q.mean - p.mean) < 32 && Math.abs(q.x - p.x) + Math.abs(q.y - p.y) <= side * 2,
        ),
    )
    if (adjacent.length >= 3) rows.push(...group)
  }
  if (!rows.length) return
  return { side, mid, rows }
}
function scanBlots(item) {
  const im = item.texture,
    boxes = blotPanels(im),
    findings = []
  for (const box of boxes) {
    const test = blotBackground(im, box)
    if (!test) continue
    const { side, mid, rows } = test
    const region = (x, y, w, h) => ({
      x: (96 * x) / im.w,
      y: (96 * y) / im.h,
      width: (96 * w) / im.w,
      height: (96 * h) / im.h,
    })
    const panel = region(box.x, box.y, box.width, box.height)
    const targets = rows.map((p) => region(p.x, p.y, side, side))
    findings.push({
      kind: 0,
      level: 1,
      blot: true,
      title: '条带候选区有局部背景过平',
      where: item.name + ' · ' + outlineCoordinates(panel),
      images: [item.id, item.id],
      labels: [item.name, '局部高频残差 · 亮处细节较多'],
      sources: imageSources([item]),
      regions: [panel, panel],
      targets,
      transform: 0,
      headers: ['左上角 x / y', '局部残差均值', '面板中位数', '局部 / 中位数'],
      rows: rows
        .slice(0, 10)
        .map((p) => [
          ((p.x / im.w) * 100).toFixed(2) + '% / ' + ((p.y / im.h) * 100).toFixed(2) + '%',
          p.f.toFixed(3),
          mid.toFixed(3),
          (p.f / mid).toFixed(3),
        ]),
      detail:
        '候选面板的位置按左、上、宽、高给出。排除深色和强边缘后，对 ' +
        side +
        ' × ' +
        side +
        ' 像素块计算四邻域拉普拉斯绝对值均值。' +
        rows.length +
        ' 个相邻背景块低于面板中位数的 28%，且与邻近背景存在落差。计算尺寸 ' +
        im.w +
        ' × ' +
        im.h +
        '。仅提示背景差异，压缩或降噪也会造成类似结果。',
      ask: '请索取未裁剪、未调对比度的整膜原图、曝光序列、泳道顺序及图像处理记录。单凭空白或局部平滑无法判定擦除。',
    })
    if (findings.length >= 3) break
  }
  return {
    findings,
    panels: boxes.length,
    regions: boxes.map((p) => ({
      x: (p.x * 96) / im.w,
      y: (p.y * 96) / im.h,
      width: (p.width * 96) / im.w,
      height: (p.height * 96) / im.h,
    })),
  }
}
function paintResidual(img, f) {
  const im = textureMap(img),
    p = f.regions[0],
    canvas = document.createElement('canvas')
  const x = Math.round((p.x * im.w) / 96),
    y = Math.round((p.y * im.h) / 96)
  canvas.width = Math.round((p.width * im.w) / 96)
  canvas.height = Math.round((p.height * im.h) / 96)
  const ctx = canvas.getContext('2d'),
    data = ctx.createImageData(canvas.width, canvas.height),
    g = im.gray
  for (let j = 0; j < canvas.height; j++)
    for (let i = 0; i < canvas.width; i++) {
      const a = (y + j) * im.w + x + i,
        k = 4 * (j * canvas.width + i)
      const z = 16 * Math.abs(4 * g[a] - g[a - 1] - g[a + 1] - g[a - im.w] - g[a + im.w])
      data.data[k] = data.data[k + 1] = data.data[k + 2] = z
      data.data[k + 3] = 255
    }
  ctx.putImageData(data, 0, 0)
  ctx.strokeStyle = '#ff9918'
  for (const box of f.targets)
    ctx.strokeRect(
      (box.x * im.w) / 96 - x + 0.5,
      (box.y * im.h) / 96 - y + 0.5,
      (box.width * im.w) / 96 - 1,
      (box.height * im.h) / 96 - 1,
    )
  return canvas
}
function warpView(ctx, pic, poly) {
  const [o, p, , q] = poly.map(([x, y]) => [(x * pic.width) / 96, (y * pic.height) / 96])
  const transform = new DOMMatrix([
    (p[0] - o[0]) / ctx.canvas.width,
    (p[1] - o[1]) / ctx.canvas.width,
    (q[0] - o[0]) / ctx.canvas.height,
    (q[1] - o[1]) / ctx.canvas.height,
    ...o,
  ])
  ctx.setTransform(transform.inverse())
  ctx.drawImage(pic, 0, 0)
}
async function inspectPanels() {
  const c = current
  popup(
    '条带面板复核',
    '<p>按轮廓选出的矩形可能含图例。下面的残差增强图显示局部细节，空白梯度和条带强弱均不能证明擦除。</p><label>选择面板<select id="panelChoice">' +
      c.blotPanels
        .map(
          ({ name, region }, i) =>
            '<option value="' +
            i +
            '">' +
            (i + 1) +
            ' · ' +
            h(name) +
            ' · 左 ' +
            ((region.x / 96) * 100).toFixed(1) +
            '%　上 ' +
            ((region.y / 96) * 100).toFixed(1) +
            '%</option>',
        )
        .join('') +
      '</select></label><div class="panelReview"><div>图中位置<div id="stripImage"></div></div><div>面板原图<div id="stripRaw"></div>高频残差 × 16<div id="stripHeat"></div></div></div><p id="stripCaption"></p><label>待核内容<input id="stripQuestion" maxlength="240" placeholder="例如，核对左侧泳道及完整曝光图"></label>' +
      button('blotNote', '加入待补材料清单', '', 'primary'),
    true,
  )
  const select = $('#panelChoice')
  select.onchange = async () => {
    const index = +select.value,
      { id, region } = c.blotPanels[index]
    $('#stripQuestion').value = ''
    try {
      const img = await loadPicture(await pictureURL(id))
      if (!select.isConnected || +select.value !== index) return
      const full = document.createElement('canvas'),
        raw = document.createElement('canvas')
      const scale = Math.min(1, 1200 / Math.max(img.width, img.height))
      full.width = Math.round(img.width * scale)
      full.height = Math.round(img.height * scale)
      const pen = full.getContext('2d')
      pen.drawImage(img, 0, 0, full.width, full.height)
      const x = region.x / 96,
        y = region.y / 96,
        w = region.width / 96,
        h = region.height / 96
      pen.strokeStyle = '#ff7510'
      pen.lineWidth = Math.max(2, full.width / 240)
      pen.strokeRect(x * full.width, y * full.height, w * full.width, h * full.height)
      raw.width = Math.round(w * img.width)
      raw.height = Math.round(h * img.height)
      raw
        .getContext('2d')
        .drawImage(
          img,
          x * img.width,
          y * img.height,
          w * img.width,
          h * img.height,
          0,
          0,
          raw.width,
          raw.height,
        )
      $('#stripImage').replaceChildren(full)
      $('#stripRaw').replaceChildren(raw)
      $('#stripHeat').replaceChildren(paintResidual(img, { regions: [region], targets: [] }))
      $('#stripCaption').textContent = '左、上、宽、高　' + outlineCoordinates(region)
    } catch (error) {
      if (select.isConnected) message('面板读取失败，请重新导入。')
    }
  }
  await select.onchange()
}
async function flagPanel() {
  const index = +$('#panelChoice').value,
    p = current.blotPanels[index]
  const key = p.id + '|' + outlineCoordinates(p.region)
  let at = current.findings.findIndex((f) => f.panelKey === key)
  if (at < 0) {
    const note = $('#stripQuestion').value.trim()
    current.findings.push({
      panelKey: key,
      status: 3,
      level: 1,
      kind: 0,
      blot: true,
      title: '人工标记 · 条带需要原始记录',
      images: [p.id, p.id],
      regions: [p.region, p.region],
      targets: [],
      labels: [p.name, '局部高频残差'],
      sources: imageSources([p]),
      where: p.name + ' · ' + outlineCoordinates(p.region),
      detail: '人工选择复核面板，位置依次为左、上、宽、高。尚未核实原始条带。',
      note,
      ask: '核对未裁剪整膜、完整曝光序列及泳道编号。' + note,
    })
    at = current.findings.length - 1
    save()
  }
  modal.close()
  selected = at
  filter = 'all'
  mode = 0
  render()
  $('#evidence').scrollIntoView({ block: 'start' })
}
function sourceChecklist(c) {
  const list = []
  if (c.files.some((f) => f.picture || f.figures?.length)) {
    list.push(
      '图像复核需保存原始采集文件、完整视野、时间戳及裁剪与调整记录。条带图另需未裁剪的整膜、曝光序列和泳道对应表。',
    )
    if (c.findings.some((f) => f.historyId))
      list.push(
        '跨报告匹配需核对论文版本、图注、共用对照说明和首次发表出处。转交报告前检查另一份报告的图片和来源是否可以共享。',
      )
  }
  if (c.files.some((f) => f.numeric))
    list.push('数值复核需逐样本仪器导出、原始记录编号、缺失值说明、预处理脚本、随机种子及运行环境。')
  if (!list.length) return ''
  return (
    '<details class="rawChecklist"><summary>原始记录核查清单</summary><p>平台只能核对已提交的文件。SHA-256 可用于比较文件版本，无法证明采集过程。</p>' +
    list.map((x) => '<p>' + x + '</p>').join('') +
    '</details>'
  )
}
