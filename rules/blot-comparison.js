// Compare two independently detected rectangular panels. Do not infer which
// image is the original. A single blank lane without a companion is not enough.
// Normalize the panel rectangle, then estimate a small alignment on a coarse
// subgrid. Check the fit on the remaining samples and on both edge directions.
function wholeScore(p, q) {
  const a = p.gray,
    b = q.gray
  function quality(dx, dy, sx, sy, coarse) {
    let n = 0,
      l = 0,
      r = 0,
      ll = 0,
      rr = 0,
      lr = 0,
      xx = 0,
      xy = 0,
      yy = 0,
      tt = 0,
      uv = 0,
      vv = 0,
      tf = 0,
      fg = 0,
      gg = 0
    const step = coarse ? 4 : 1
    for (let j = 7; j < 41; j += step) {
      const v = Math.round((j - 24) * sy + 24 + dy)
      if (v < 5 || v >= 43) continue
      for (let i = 10; i < 150; i += step) {
        if (!coarse && (j - 7) % 4 === 0 && (i - 10) % 4 === 0) continue
        const u = Math.round((i - 80) * sx + 80 + dx)
        if (u < 6 || u >= 154) continue
        const k = 160 * j + i,
          z = 160 * v + u,
          x = a[k],
          y = b[z]
        n++
        l += x
        r += y
        ll += x * x
        rr += y * y
        lr += x * y
        if (!coarse) {
          const h1 = a[k + 4] - a[k - 4],
            h2 = b[z + 4] - b[z - 4]
          const v1 = a[k + 480] - a[k - 480],
            v2 = b[z + 480] - b[z - 480]
          const d1 = 4 * x - a[k - 4] - a[k + 4] - a[k - 480] - a[k + 480],
            d2 = 4 * y - b[z - 4] - b[z + 4] - b[z - 480] - b[z + 480]
          xx += h1 * h1
          xy += h1 * h2
          yy += h2 * h2
          tt += v1 * v1
          uv += v1 * v2
          vv += v2 * v2
          tf += d1 * d1
          fg += d1 * d2
          gg += d2 * d2
        }
      }
    }
    const vx = ll - (l * l) / n,
      vy = rr - (r * r) / n
    const score = Math.min(vx, vy) < n * 80 ? 0 : (lr - (l * r) / n) / Math.sqrt(vx * vy)
    if (coarse) return score
    return {
      score,
      horizontal: xy / Math.sqrt(xx * yy),
      vertical: uv / Math.sqrt(tt * vv),
      hp: fg / Math.sqrt(tf * gg),
      dx,
      dy,
      sx,
      sy,
    }
  }
  if (!(quality(0, 0, 1, 1, true) > 0.68)) return
  let best = 0.68,
    params
  for (const sy of [1, 0.85, 1.15])
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx += 2) {
        const score = quality(dx, dy, 1, sy, true)
        if (score > best) {
          best = score
          params = [dx, dy, 1, sy]
        }
      }
  if (!params) return
  const [x0, y0, , s0] = params
  for (const sx of [0.96, 1, 1.04])
    for (const sy of [s0 - 0.06, s0, s0 + 0.06])
      for (let dx = x0 - 1; dx <= x0 + 1; dx++)
        for (let dy = y0 - 1; dy <= y0 + 1; dy++) {
          const score = quality(dx, dy, sx, sy, true)
          if (score > best) {
            best = score
            params = [dx, dy, sx, sy]
          }
        }
  return quality(...params, false)
}
function heterogeneousPanel(p) {
  // Compare the intensity minima over several intervals to the background.
  const peaks = []
  for (let i = 12; i < 148; i++) {
    let lowest = 255
    for (let j = 9; j < 39; j++) lowest = Math.min(lowest, p.gray[j * 160 + i])
    peaks.push(lowest)
  }
  const lanes = []
  for (let k = 0; k < 3; k++) lanes.push(Math.min(...peaks.slice(k * 45, k * 45 + 45)))
  return Math.max(...lanes) - Math.min(...lanes)
}
function wholePanelMatch(a, b, prior) {
  if (!a.texture?.neutral || !b.texture?.neutral) return
  let top
  for (const p of panelSamples(a.texture))
    for (const q of panelSamples(b.texture)) {
      const aspect = (p.box.width * q.box.height) / (q.box.width * p.box.height)
      if (aspect < 0.62 || aspect > 1.62) continue
      const forward = wholeScore(p, q)
      if (!forward || forward.score < 0.97) continue
      const reverse = wholeScore(q, p)
      if (!reverse || reverse.score < 0.97 || Math.max(forward.score, reverse.score) < 0.98) continue
      const best = forward.hp > reverse.hp ? forward : reverse
      if (!(best.hp > 0.8 && best.horizontal > 0.9 && best.vertical > 0.9)) continue
      if (Math.min(heterogeneousPanel(p), heterogeneousPanel(q)) < 18 && best.hp < 0.95) continue
      if (top && top.best.hp >= best.hp) continue
      top = { p, q, forward, reverse, best }
    }
  if (!top) return
  const { p, q, forward, reverse, best } = top
  const region = (im, box, dx = 0, dy = 0, sx = 1, sy = 1) => ({
    x: (96 * (box.x + (box.width * (80 - 66 * sx + dx)) / 160)) / im.w,
    y: (96 * (box.y + (box.height * (24 - 13 * sy + dy)) / 48)) / im.h,
    width: (96 * box.width * 132 * sx) / 160 / im.w,
    height: (96 * box.height * 26 * sy) / 48 / im.h,
  })
  const { dx, dy, sx, sy } = best
  const regions =
    best === forward
      ? [region(a.texture, p.box), region(b.texture, q.box, dx, dy, sx, sy)]
      : [region(a.texture, p.box, dx, dy, sx, sy), region(b.texture, q.box)]
  const label = prior ? prior.title + ' · ' + b.name : b.name
  const row = (text, v) => [text, ...[v.score, v.horizontal, v.vertical, v.hp].map((z) => z.toFixed(4))]
  return {
    kind: 0,
    level: 1,
    wholePanel: true,
    title: (prior ? '跨报告' : '跨图') + '条带面板整体形态相似',
    historyId: prior?.id,
    images: [a.id, b.id],
    labels: [a.name, label],
    where: a.name + ' ↔ ' + label,
    regions,
    transform: 0,
    sources: imageSources([a, b]),
    aspect: Math.max(2, Math.min(9, p.box.width / p.box.height)),
    score: best.score,
    hp: best.hp,
    headers: ['对齐方向', '灰度相关', '水平梯度', '垂直梯度', '细节相关'],
    rows: [row('A → B', forward), row('B → A', reverse)],
    detail:
      (prior ? '对照材料 SHA-256 为 ' + b.sourceHash + '。' : '') +
      '在两个候选面板上分别估计平移和缩放。使用稀疏网格选择对齐参数，在其余采样点上核对灰度和边缘。框选共同中心区域，按左、上、宽、高列出。A 为 ' +
      outlineCoordinates(regions[0]) +
      '，B 为 ' +
      outlineCoordinates(regions[1]) +
      '。',
    ask: '检查蛋白标注、上样顺序、共用内参及图注。相似的峰形、曝光和制图模板均可引起匹配，请对照原始整膜和实验日志。',
  }
}
function panelSamples(im) {
  if (im.panelSets) return im.panelSets
  const samples = []
  for (const box of blotPanels(im).slice(0, 14)) {
    const gray = new Float32Array(160 * 48)
    for (let j = 0; j < 48; j++)
      for (let i = 0; i < 160; i++) {
        const x = box.x + ((box.width - 1) * (i + 0.5)) / 160,
          y = box.y + ((box.height - 1) * (j + 0.5)) / 48
        gray[j * 160 + i] = probeGray(im, Math.min(x, im.w - 1.01), Math.min(y, im.h - 1.01))
      }
    samples.push({ box, gray })
  }
  im.panelSets = samples
  return samples
}
function comparePanelPixels(p, q) {
  const aspect = (p.box.width * q.box.height) / (p.box.height * q.box.width)
  if (aspect < 0.78 || aspect > 1.29) return
  const a = p.gray,
    b = q.gray
  // Exclude outer frame and one candidate interval. Estimate brightness
  // normalization from the rest, without using the proposed changed strip.
  function fit(l, r, stride) {
    let x = 0,
      y = 0,
      xx = 0,
      yy = 0,
      xy = 0,
      n = 0
    for (let j = 4; j < 44; j += stride)
      for (let i = 5; i < 155; i += stride) {
        if (i >= l && i < r) continue
        const k = j * 160 + i,
          v = a[k],
          u = b[k]
        x += v
        y += u
        xx += v * v
        xy += v * u
        yy += u * u
        n++
      }
    const vx = xx - (x * x) / n,
      vy = yy - (y * y) / n,
      cov = xy - (x * y) / n
    if (Math.min(vx, vy) < n * 144) return
    const gain = cov / vx
    if (gain < 0.45 || gain > 2.2) return
    return {
      gain,
      bias: (y - gain * x) / n,
      corr: cov / Math.sqrt(vx * vy),
      noise: Math.sqrt(Math.max(0, (vy - gain * cov) / n)),
    }
  }
  let best
  for (let start = 4; start <= 116; start += 8) {
    const test = fit(start, start + 40, 4)
    if (!test || test.corr < 0.947 || (best && test.corr <= best.corr)) continue
    best = { ...test, start }
  }
  if (!best) return
  const l = best.start,
    r = l + 40
  const model = fit(l, r, 1)
  if (!model || model.corr < 0.97 || model.noise > 12) return
  let gx = 0,
    gy = 0,
    gg = 0,
    neg = 0,
    pos = 0,
    other = 0,
    sum = 0
  const threshold = Math.max(36, model.noise * 5)
  const mask = new Int8Array(a.length)
  for (let j = 4; j < 44; j++)
    for (let i = 5; i < 155; i++) {
      const k = j * 160 + i,
        delta = b[k] - a[k] * model.gain - model.bias
      if (i < l || i >= r) {
        if (Math.abs(delta) > threshold) other++
        const dx = a[k + 1] - a[k],
          dy = a[k + 160] - a[k],
          ux = b[k + 1] - b[k],
          uy = b[k + 160] - b[k]
        gx += dx * dx + dy * dy
        gy += ux * ux + uy * uy
        gg += dx * ux + dy * uy
      } else if (Math.abs(delta) > threshold) {
        mask[k] = Math.sign(delta)
        pos += delta > 0
        neg += delta < 0
        sum += Math.abs(delta)
      }
    }
  const gradient = gg / Math.sqrt(gx * gy)
  if (
    !(gradient > 0.8) ||
    Math.max(pos, neg) < 80 ||
    Math.min(pos, neg) > 0.15 * Math.max(pos, neg) ||
    other > 35
  )
    return
  const sign = pos > neg ? 1 : -1
  let largest = []
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== sign) continue
    const group = [i]
    mask[i] = 0
    for (const k of group)
      for (const next of [k - 160, k + 160, k - 1, k + 1]) {
        if (mask[next] !== sign) continue
        group.push(next)
        mask[next] = 0
      }
    if (group.length > largest.length) largest = group
  }
  if (largest.length < 80 || largest.length < 0.7 * Math.max(pos, neg)) return
  const xs = largest.map((k) => k % 160),
    ys = largest.map((k) => Math.floor(k / 160))
  const X = Math.min(...xs),
    Y = Math.min(...ys),
    W = Math.max(...xs) - X + 1,
    H = Math.max(...ys) - Y + 1
  if (W < 11 || H < 4 || H > 26 || W < 1.3 * H || largest.length < W * H * 0.45) return
  return {
    ...model,
    gradient,
    cells: largest.length,
    sign,
    threshold,
    start: l,
    end: r,
    box: { x: X / 160, y: Y / 48, width: W / 160, height: H / 48 },
  }
}
function panelDifference(a, b, prior) {
  if (!a.texture?.neutral || !b.texture?.neutral) return
  const region = (im, p) => ({
    x: (96 * p.x) / im.w,
    y: (96 * p.y) / im.h,
    width: (96 * p.width) / im.w,
    height: (96 * p.height) / im.h,
  })
  for (const p of panelSamples(a.texture))
    for (const q of panelSamples(b.texture)) {
      const hit = comparePanelPixels(p, q)
      if (!hit) continue
      const regions = [region(a.texture, p.box), region(b.texture, q.box)]
      const zones = regions.map((r) => ({
        x: r.x + hit.box.x * r.width,
        y: r.y + hit.box.y * r.height,
        width: r.width * hit.box.width,
        height: r.height * hit.box.height,
      }))
      const label = prior ? prior.title + ' · ' + b.name : b.name
      return {
        kind: 0,
        level: 1,
        title: '相似条带面板中存在局部明暗差异',
        panelDiff: true,
        aspect: p.box.width / p.box.height,
        historyId: prior?.id,
        images: [a.id, b.id],
        labels: [a.name, label],
        regions,
        zones,
        transform: 0,
        score: hit.corr,
        hp: hit.gradient,
        where: a.name + ' ↔ ' + label,
        sources: imageSources([a, b]),
        headers: ['面板', '差异框左、上、宽、高（整图百分比）', '局部表现'],
        rows: zones.map((v, i) => [
          i ? 'B' : 'A',
          outlineCoordinates(v),
          i === (hit.sign > 0 ? 0 : 1) ? '较暗' : '较亮',
        ]),
        detail:
          (prior ? '对照材料 SHA-256 为 ' + b.sourceHash + '。' : '') +
          '两面板归一至 160 × 48 后，排除外框及第 ' +
          (hit.start + 1) +
          ' 至 ' +
          hit.end +
          ' 列，剩余区域灰度相关 ' +
          hit.corr.toFixed(4) +
          '，梯度相关 ' +
          hit.gradient.toFixed(4) +
          '。校正整体明暗后，差异框内 ' +
          hit.cells +
          ' 个连通采样点同向偏离超过 ' +
          hit.threshold.toFixed(1) +
          ' 个灰度级。红框为差异区域，外框为面板。',
        ask: '逐一核对样品、曝光、裁切和上样顺序。不同实验、饱和或拼图均可能产生差异。无法据此判断哪张是原图或是否做过擦除。',
      }
    }
}
