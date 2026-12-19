// One worker per review. The same code also runs from a file:// launch.
function sequenceWorker() {
  const streams = []
  const heads = new Int32Array(362880).fill(-1) // 9! ordinal patterns
  const shortHeads = new Int32Array(262144).fill(-1)
  let next, owner, offset, shortNext
  function shortKey(y, i) {
    const a = y[i + 1] - y[i],
      b = y[i + 2] - y[i],
      c = y[i + 3] - y[i]
    const norm = Math.hypot(a, b, c)
    if (!norm) return -1
    return (Math.round((255 * a) / norm) + 255) * 512 + Math.round((255 * b) / norm) + 255
  }
  const groups = new Map()
  const groupPairs = new Set()
  const format = (n) => Number(n.toPrecision(8))
  function signature(x, i) {
    let key = 0,
      changes = 0
    for (let a = 1; a < 9; a++) {
      const value = x[i + a]
      let rank = 0
      for (let b = 0; b < a; b++) if (x[i + b] > value) rank++
      key = key * (a + 1) + rank
      if (a > 1 && (value - x[i + a - 1]) * (x[i + a - 1] - x[i + a - 2]) < 0) changes++
    }
    return changes < 2 ? -1 : key
  }
  function initialize(bank) {
    let total = 0
    for (const [name, seed, encoded] of bank) {
      const raw = atob(encoded)
      const bytes = new Uint8Array(raw.length)
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
      const z = new Float64Array(bytes.buffer)
      streams.push({ name, seed, z })
      total += z.length
    }
    next = new Int32Array(total)
    shortNext = new Int32Array(total)
    owner = new Uint16Array(total)
    offset = new Uint16Array(total)
    let idx = 0
    for (const [id, { z }] of streams.entries()) {
      for (let j = 0; j <= z.length - 5; j++) {
        const key = j <= z.length - 9 ? signature(z, j) : -1
        owner[idx] = id
        offset[idx] = j
        const tiny = shortKey(z, j)
        if (tiny >= 0) {
          shortNext[idx] = shortHeads[tiny]
          shortHeads[tiny] = idx
        }
        if (key >= 0) {
          next[idx] = heads[key]
          heads[key] = idx
        }
        idx++
      }
    }
  }
  function column(n) {
    let s = ''
    for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
    return s
  }
  function location(line, from, end) {
    if (line.pixels)
      return (
        line.name +
        ' · ' +
        line.color +
        '色横坐标 ' +
        (line.first + from) +
        '–' +
        (line.first + end - 1) +
        ' px'
      )
    const address = (pos, track) =>
      line.horizontal ? column(line.first + pos) + (track + 1) : column(track) + (line.first + pos + 1)
    const range = (track) => address(from, track) + ':' + address(end - 1, track)
    return (
      line.name + ' · ' + range(line.track) + (line.delta ? ' − ' + range(line.track - line.delta) : '')
    )
  }
  function fit(z, start, y, at, n, skipLow = -Infinity, skipHigh = Infinity) {
    let count = 0,
      mx = 0,
      my = 0,
      xx = 0,
      yy = 0,
      xy = 0
    for (let i = 0; i < n; i++) {
      const x = z[start + i],
        v = y[at + i]
      if (v <= skipLow || v >= skipHigh) continue
      count++
      const dx = x - mx,
        dy = v - my
      mx += dx / count
      my += dy / count
      xx += dx * (x - mx)
      yy += dy * (v - my)
      xy += dx * (v - my)
    }
    if (count < 5 || xx <= 0 || yy <= 0) return null
    const a = xy / xx
    return { a, b: my - a * mx, r: xy / Math.sqrt(xx * yy) }
  }
  function precision(values) {
    for (let d = 0; d <= 8; d++) {
      const factor = 10 ** d
      if (values.every((y) => Math.abs(y * factor - Math.round(y * factor)) < 1e-6)) return 1 / factor
    }
    return 0
  }
  // Locate an interior point in the set of coefficients consistent with rounding.
  function roundedFit(z, start, y, at, n, step, model, low, high) {
    if (!step || n < 6 || n > 50000) return model
    let left = model.a * 0.7,
      right = model.a * 1.3
    for (let pass = 0; pass < 44; pass++) {
      const a = (left + right) / 2
      let lower = -Infinity,
        upper = Infinity,
        u = 0,
        v = 0
      for (let i = 0; i < n; i++) {
        const x = z[start + i],
          actual = y[at + i],
          b = actual - a * x
        if (actual !== low && b > lower) {
          lower = b
          u = x
        }
        if (actual !== high && b < upper) {
          upper = b
          v = x
        }
      }
      if (lower - upper < step - 1e-12) return { a, b: (lower + upper) / 2 }
      if (u > v) left = a
      else right = a
    }
    return model
  }
  function assess(line, i, stream, skip) {
    const y = line.y,
      { z } = stream
    const n = Math.min(9, y.length - i, z.length - skip)
    let m = fit(z, skip, y, i, n)
    if (!m || m.r < 0.991 || m.a < 1e-13) return null
    if (line.original) {
      if (skip < i || i - skip + z.length < y.length) return null
      const x = z.subarray(skip - i, skip - i + y.length)
      const a = fitIndex(x),
        b = fitIndex(line.original)
      const ref = detrend(x)
      const corrected = fit(ref, 0, y, 0, y.length)
      if (!corrected || corrected.r < 0.99999) return null
      const slope = b - a * corrected.a
      const adjusted = line.original.map((v, k) => v - slope * k)
      return assess({ ...line, original: null, y: adjusted, slope }, i, stream, skip)
    }
    const step = precision(y.slice(i, i + n))
    const tolerance = Math.max((step ? 0.005 : 0.00001) * m.a, Math.min(step * 1.35, 0.19 * m.a))
    for (let j = 0; j < n; j++) if (Math.abs(y[i + j] - m.a * z[skip + j] - m.b) > tolerance) return null
    let low = Infinity,
      high = -Infinity,
      minCount = 0,
      maxCount = 0
    for (const v of y) {
      if (v < low) {
        low = v
        minCount = 0
      }
      if (v > high) {
        high = v
        maxCount = 0
      }
      if (v === low) minCount++
      if (v === high) maxCount++
    }
    if (minCount < 2) low = -Infinity
    if (maxCount < 2) high = Infinity
    if (y.length >= 40 && (low === -Infinity || high === Infinity)) {
      const sorted = y.slice().sort((a, b) => a - b)
      const edge = Math.floor(y.length * 0.02)
      if (low === -Infinity && sorted[edge] === sorted[edge + 2]) low = sorted[edge]
      if (high === Infinity && sorted.at(-1 - edge) === sorted.at(-3 - edge)) high = sorted.at(-1 - edge)
    }
    const predict = (k) => Math.min(high, Math.max(low, m.a * z[skip + k - i] + m.b))
    function extend(dir) {
      let last = dir === 1 ? i + n - 1 : i,
        miss = 0
      for (
        let k = last + dir;
        k >= (line.cursor || 0) && k < y.length && skip + k - i >= 0 && skip + k - i < z.length;
        k += dir
      ) {
        if (Math.abs(predict(k) - y[k]) > tolerance) {
          if (++miss >= 2) break
        } else {
          last = k
          miss = 0
        }
      }
      return last
    }
    const from = extend(-1),
      end = extend(1) + 1
    const count = end - from,
      start = skip + from - i
    if (count < 9 && count !== y.length) return null
    const values = y.slice(from, end)
    if (!values.includes(low)) low = -Infinity
    if (!values.includes(high)) high = Infinity
    const unit = precision(values)
    const initial = m
    let trial = fit(z, start, y, from, count, low, high)
    if (!trial || trial.r < 0.999) trial = initial
    const cleanX = [],
      cleanY = []
    for (let j = 0; j < count; j++) {
      if (Math.abs(predict(from + j) - values[j]) <= tolerance) {
        cleanX.push(z[start + j])
        cleanY.push(values[j])
      }
    }
    if (cleanX.length < count && cleanX.length >= 20) {
      trial = fit(cleanX, 0, cleanY, 0, cleanX.length, low, high) || initial
      m = roundedFit(cleanX, 0, cleanY, 0, cleanX.length, unit, trial, low, high)
    } else m = roundedFit(z, start, y, from, count, unit, trial, low, high)
    const quantize = (v) => (unit ? Math.round(v / unit) * unit : v)
    let good = 0,
      maxError = 0,
      exact = 0,
      clamped = 0
    const edited = [],
      examples = []
    const allowed = Math.max(
      Math.abs(m.a) * (unit ? 0.005 : 0.00001),
      Math.min(unit * 1.1, Math.abs(m.a) * 0.16),
    )
    for (let j = 0; j < count; j++) {
      const expected = predict(from + j)
      if (expected === low || expected === high) clamped++
      const difference = Math.abs(expected - values[j])
      const gap = Math.abs(quantize(expected) - values[j])
      if (difference <= allowed) good++
      else if (edited.length < 6) edited.push(location(line, from + j, from + j + 1))
      if (gap <= Math.max(1e-10 * Math.abs(m.a), unit * 1e-6)) exact++
      maxError = Math.max(maxError, difference)
      if (j < 3 || j === count - 1)
        examples.push([
          location(line, from + j, from + j + 1)
            .split(' · ')
            .at(-1),
          format(values[j]),
          format(quantize(expected)),
          format(gap),
        ])
    }
    if (good < count * 0.94 || clamped > count * 0.25) return null
    if (count < 9 && (clamped || maxError > m.a * 1e-8)) return null
    if (
      count < 20 &&
      unit > m.a * 0.005 &&
      (unit >= 1 || line.delta || clamped || stream.name.includes('uniform'))
    )
      return null
    if (
      count < 20 &&
      (good !== count ||
        (maxError > m.a * 1e-6 &&
          !(exact === count && unit > 0 && unit <= m.a * (count >= 10 ? 0.12 : 0.01))))
    )
      return null
    const limits = [
      Number.isFinite(low) ? '下限 ' + low : '',
      Number.isFinite(high) ? '上限 ' + high : '',
    ].filter(Boolean)
    const note = limits.length
      ? '，候选边界为' + limits.join('，') + '（按边界限制了 ' + clamped + ' 点）'
      : ''
    const name =
      stream.name === 'MT19937 uniform'
        ? 'NumPy RandomState.random_sample' +
          (stream.seed === 5489 ? '（与 MATLAB 默认 rand 序列等价）' : '')
        : stream.name
    const title = line.residual
      ? '去趋势后匹配随机序列'
      : count < 20
        ? '短序列与生成器相符'
        : '数据与伪随机序列匹配'
    const where = location(line, from, end)
    const detail =
      name +
      '，种子 ' +
      stream.seed +
      '，跳过 ' +
      start +
      ' 个数。将后续输出 z 代入 y = ' +
      m.a.toPrecision(14) +
      ' × z ' +
      (m.b < 0 ? '− ' : '+ ') +
      Math.abs(m.b).toPrecision(14) +
      note +
      '。' +
      (unit ? '按步长 ' + unit + ' 舍入。' : '未推断出统一的舍入步长。') +
      '共 ' +
      count +
      ' 点，容差内 ' +
      good +
      ' 点，' +
      (unit ? '舍入后相符 ' : '严格数值比较相符 ') +
      exact +
      ' 点。拟合最大绝对偏差（未舍入）' +
      format(maxError) +
      '，判定容差 ' +
      format(allowed) +
      '。' +
      (edited.length ? '偏离位置包括 ' + edited.join('、') + '。' : '') +
      (line.residual
        ? '先减去线性趋势 ' + line.slope.toPrecision(14) + ' × i，片段起点 i = ' + from + '。'
        : '') +
      (count < 9
        ? '短段要求逐点高精度拟合，同表同种子至少两段才提示。'
        : '先按 9 点的相对次序定位，再在整段估计参数。')
    return {
      kind: 6,
      level: count >= 20 && !line.residual ? 0 : 1,
      title,
      where,
      detail,
      seqType: 'rng',
      n: count,
      good,
      exact,
      seed: stream.seed,
      skip: start,
      algorithm: stream.name,
      end,
      group: line.name,
      points: values.map((v, j) => [
        j + 1,
        z[start + j],
        v,
        predict(from + j),
        count < 9 ? Math.abs(m.a) * 1e-8 : allowed,
      ]),
      headers: ['位置', line.residual ? '去趋势值' : line.delta ? '差值' : '原值', '拟合值', '绝对差'],
      rows: examples,
      ask: '核查模拟、插补、抖动或脱敏规则，对照原始记录及分析代码。匹配无法确定使用的软件或作者意图。',
    }
  }
  // A short run with a local edit can lose its nine-point ordering.
  // Use a clean five-point anchor, and require additional matching observations.
  function partial(line) {
    const y = line.y,
      n = y.length
    if (n < 9 || n > 19 || line.delta || line.residual || line.cursor || precision(y) > 0.01) return
    for (let i = 0; i <= n - 5; i++) {
      const key = shortKey(y, i)
      for (let idx = key < 0 ? -1 : shortHeads[key]; idx !== -1; idx = shortNext[idx]) {
        const stream = streams[owner[idx]],
          z = stream.z,
          start = offset[idx] - i
        if (start < 0 || start + n > z.length) continue
        const model = fit(z, offset[idx], y, i, 5)
        if (!model || model.r < 0.99999999 || model.a < 1e-9) continue
        const { a, b } = model
        const tolerance = 0.0002 * a
        const bad = [],
          examples = []
        for (let j = 0; j < n; j++) {
          const gap = y[j] - (a * z[start + j] + b)
          const cell = location(line, j, j + 1)
          if (Math.abs(gap) > tolerance) bad.push(cell + ' 差 ' + format(gap))
          if (j < 2 || Math.abs(gap) > tolerance)
            examples.push([cell, format(y[j]), format(a * z[start + j] + b), format(gap)])
        }
        const good = n - bad.length
        if (good < Math.max(8, Math.ceil(n * 0.75))) continue
        return {
          kind: 6,
          level: 1,
          title: '短段与参考序列部分吻合',
          points: y.map((v, j) => [j + 1, z[start + j], v, a * z[start + j] + b, tolerance]),
          where: location(line, 0, n),
          seqType: 'rng',
          algorithm: stream.name,
          seed: stream.seed,
          skip: start,
          n,
          good,
          exact: null,
          end: n,
          group: line.name,
          detail:
            stream.name +
            '，种子 ' +
            stream.seed +
            '，跳过 ' +
            start +
            ' 个数。从第 ' +
            (i + 1) +
            ' 点起用 5 点估计 y = ' +
            a.toPrecision(14) +
            ' × z + ' +
            b.toPrecision(14) +
            '。共 ' +
            n +
            ' 点，绝对误差不超过 ' +
            format(tolerance) +
            ' 的有 ' +
            good +
            ' 点。未做逐点舍入验证。' +
            (bad.length ? '偏离位置包括 ' + bad.join('、') + '。' : ''),
          headers: ['位置', '原值', '拟合值', '原值减拟合值'],
          rows: examples,
          ask: '短序列搜索可能出现偶合。先核对记录的精度、单位、公式和原始版本。',
        }
      }
    }
  }
  function search(line) {
    const y = line.y
    if (y.length < 9) {
      const key = shortKey(y, 0)
      for (let idx = key < 0 ? -1 : shortHeads[key]; idx !== -1; idx = shortNext[idx]) {
        const hit = assess(line, 0, streams[owner[idx]], offset[idx])
        if (hit) return hit
      }
      return
    }
    for (let i = line.cursor || 0; i <= y.length - 9; i++) {
      const key = signature(y, i)
      for (let idx = key < 0 ? -1 : heads[key]; idx !== -1; idx = next[idx]) {
        const hit = assess(line, i, streams[owner[idx]], offset[idx])
        if (hit) return hit
      }
    }
  }
  function detrend(y) {
    const slope = fitIndex(y)
    const center = (y.length - 1) / 2
    const mean = y.reduce((sum, v) => sum + v, 0) / y.length
    return y.map((v, i) => v - mean - slope * (i - center))
  }
  function fitIndex(y) {
    let xy = 0
    const mid = (y.length - 1) / 2
    for (let i = 0; i < y.length; i++) xy += (i - mid) * y[i]
    return (12 * xy) / (y.length * (y.length * y.length - 1))
  }
  // Convert both labels to the same base unit before suppressing a relationship.
  const units = {
    c: ['temp', 1, 0],
    f: ['temp', 5 / 9, -160 / 9],
    k: ['temp', 1, -273.15],
    mg: ['mass', 0.001, 0],
    g: ['mass', 1, 0],
    kg: ['mass', 1000, 0],
    mm: ['length', 0.001, 0],
    cm: ['length', 0.01, 0],
    m: ['length', 1, 0],
    ml: ['volume', 0.001, 0],
    l: ['volume', 1, 0],
    s: ['time', 1, 0],
    min: ['time', 60, 0],
    h: ['time', 3600, 0],
  }
  function converted(source, target, model) {
    if (!source || !target) return false
    const lookup = (v) =>
      units[
        v
          .replace(/^(°|deg)/, '')
          .replace(/^(℃|celsius)$/, 'c')
          .replace(/^(℉|fahrenheit)$/, 'f')
      ]
    const from = lookup(source),
      to = lookup(target)
    if (!from || !to || from === to || from[0] !== to[0]) return false
    const a = from[1] / to[1],
      b = (from[2] - to[2]) / to[1]
    return Math.abs(model.a - a) < 1e-7 * a && Math.abs(model.b - b) < 1e-6
  }
  function related(line, findings) {
    const { y } = line
    if (y.length < 20 || line.delta || line.residual) return
    const key = line.name + '|' + line.horizontal + '|' + line.first
    const peers = groups.get(key) || []
    const diff = y.slice(1).map((v, i) => v - y[i])
    const varying = new Set(diff.map((v) => format(v))).size
    if (varying < 8) return
    for (const other of peers) {
      const size = Math.min(y.length, other.y.length)
      if (size < 0.4 * Math.max(y.length, other.y.length)) continue
      const model = fit(other.y, 0, y, 0, size)
      if (!model) continue
      const residual = fit(other.diff, 0, diff, 0, size - 1)
      const linear = Math.abs(model.r) > 0.99999999 && Math.abs(residual?.r) > 0.99999
      if (line.coordinate && other.coordinate) continue
      if (linear && converted(other.unit, line.unit, model)) continue
      let lagged
      if (size >= 500 && Math.abs(residual?.r) > 0.95 && !linear) {
        const band = (arr) =>
          Array.from({ length: size - 20 }, (_, i) => 2 * arr[i + 10] - arr[i] - arr[i + 20])
        lagged = fit(band(other.y), 0, band(y), 0, size - 20)
      }
      const noise =
        (size >= 100 && Math.abs(residual?.r) > 0.995 && signature(diff, 0) >= 0) ||
        Math.abs(lagged?.r) > 0.98
      if (!linear && !noise) continue
      const tag = key + '|' + linear
      if (groupPairs.has(tag)) break
      groupPairs.add(tag)
      const where = location(other, 0, size) + ' ↔ ' + location(line, 0, size)
      findings.push({
        kind: 6,
        level: 1,
        seqType: linear ? 'related' : 'noise',
        title: linear ? '两组数据存在线性关系' : '两条曲线的变化同步',
        where,
        detail:
          '对齐 ' +
          size +
          ' 个位置。原序列相关系数 ' +
          model.r.toPrecision(9) +
          '，相邻差分相关系数 ' +
          residual.r.toPrecision(9) +
          '。' +
          (lagged ? '间隔 10 个位置的二阶差分相关系数 ' + lagged.r.toPrecision(9) + '。' : '') +
          (linear
            ? '第二组约等于第一组 × ' + format(model.a) + ' + ' + format(model.b) + '。'
            : '差分用于削弱缓慢变化的基线，仍可能包含共同信号。'),
        ask: '先排除单位换算、共有基线、派生指标及同步采集。同一组相似关系只展示一对。',
      })
      break
    }
    if (peers.length < 10 && groups.size < 300 && y.length <= 120000) {
      peers.push({ ...line, diff })
      groups.set(key, peers)
    }
  }
  function shifted(line) {
    const { y } = line
    if (y.length < 80) return
    const seen = new Map()
    for (let i = 0; i < y.length - 16; i++) {
      const first = y[i + 1] - y[i]
      if (Math.abs(first) < 1e-10 || Math.abs(y[i + 2] - y[i + 1] - first) < 1e-10) continue
      const key = [first, y[i + 2] - y[i], y[i + 3] - y[i]].map((v) => v.toPrecision(6)).join('/')
      const j = seen.get(key)
      if (j === undefined) {
        seen.set(key, i)
        continue
      }
      if (i - j < 20) continue
      const shift = y[i] - y[j]
      if (Math.abs(shift) < 1e-9) continue
      let end = i
      const changes = new Set()
      while (end < y.length && end - i < i - j && Math.abs(y[end] - y[end - i + j] - shift) < 1e-8) {
        if (end > i && changes.size < 10) changes.add(format(y[end] - y[end - 1]))
        end++
        if (end - i >= 64 && changes.size < 10) break
      }
      if (end - i < 20 || changes.size < 10) continue
      return {
        kind: 6,
        level: 1,
        seqType: 'shift',
        title: '同列两段数据存在固定平移',
        where: location(line, j, j + end - i) + ' ↔ ' + location(line, i, end),
        detail: end - i + ' 个连续位置逐一相差 ' + format(shift) + '，绝对误差小于 10⁻⁸。',
        ask: '核对时间轴、温标、仪器校准与复制记录，判断该偏移是否有明确说明。',
      }
    }
  }
  // Discovery uses early observations. The tail is checked with coefficients frozen.
  const normalStream = (s) => /normal$|randn$|rnorm$/.test(s.name)
  const median = (arr) => arr.sort((a, b) => a - b)[Math.floor(arr.length / 2)]
  function evidence(line, stream, skip, stride, from, split, expected, tol, title, formula, method) {
    const n = expected.length,
      rows = [],
      bad = []
    let good = 0,
      held = 0,
      err = 0
    for (let j = 0; j < n; j++) {
      const val = line.y[from + j],
        gap = Math.abs(val - expected[j])
      if (!Number.isFinite(gap)) return
      if (gap <= tol(val)) {
        good++
        if (j >= split) held++
      } else bad.push(j)
      err = Math.max(err, gap)
    }
    if (good < 0.91 * n || held < 0.88 * (n - split)) return
    const place = (j) =>
      line.vector
        ? '顶点 ' + (from + j + 1)
        : location(line, from + (line.indices?.[j] ?? j), from + (line.indices?.[j] ?? j) + 1)
            .split(' · ')
            .at(-1)
    for (const j of new Set([0, 1, split, n - 1, ...bad.slice(0, 4)])) {
      rows.push([
        place(j),
        format(line.y[from + j]),
        format(expected[j]),
        format(Math.abs(line.y[from + j] - expected[j])),
      ])
    }
    const algorithm = stream.name + (stride > 1 ? '（步长 ' + stride + '）' : '')
    const where = line.vector
      ? line.name + ' · 顶点 ' + (from + 1) + '–' + line.y.length
      : location(line, from, from + n)
    return {
      kind: 6,
      level: line.vector || good < n * 0.99 ? 1 : 0,
      seqType: 'rng',
      method,
      where,
      group: line.name,
      title,
      n,
      good,
      exact: null,
      seed: stream.seed,
      algorithm,
      skip,
      stride,
      held,
      holdout: n - split,
      page: line.page,
      points: expected.map((v, j) => [
        line.vector ? from + j + 1 : j + 1,
        stream.z[skip + j * stride],
        line.y[from + j],
        v,
        tol(line.y[from + j]),
        line.x?.[from + j],
      ]),
      headers: ['位置', line.vector ? '路径纵坐标' : '观测值', '复算值', '绝对差'],
      rows,
      detail:
        algorithm +
        '，种子 ' +
        stream.seed +
        '，跳过 ' +
        skip +
        ' 个输出。' +
        formula +
        ' 前 ' +
        split +
        ' 点估计参数，后 ' +
        (n - split) +
        ' 点有 ' +
        held +
        ' 点通过固定参数复核。共 ' +
        good +
        '/' +
        n +
        ' 点在容差内，最大绝对偏差 ' +
        format(err) +
        '。' +
        (bad.length ? '偏离位置包括 ' + bad.slice(0, 6).map(place).join('、') + '。' : '') +
        '模型经多次搜索筛选，尾段复核不代表独立验证。',
      ask: line.vector
        ? '核对原始制图文件、坐标变换、平滑和绘图抖动。路径坐标不等于实验读数。'
        : '核对原始记录、测量下限、模拟与插补代码，确认是否披露数据变换。',
    }
  }

  // Separate ordinal index for interleaved columns. Each entry records a start and a step.
  let lanes
  function buildLanes() {
    const heads = new Int32Array(362880).fill(-1)
    const size = streams.reduce((n, s) => n + (normalStream(s) ? Math.min(s.z.length, 2048) * 5 : 0), 0)
    const next = new Int32Array(size),
      ids = new Uint16Array(size),
      codes = new Uint16Array(size)
    let pos = 0
    const block = new Float64Array(9)
    for (const [id, s] of streams.entries()) {
      if (!normalStream(s)) continue
      for (let step = 2; step <= 6; step++) {
        for (let j = 0; j < Math.min(s.z.length - 8 * step, 2048); j++) {
          for (let k = 0; k < 9; k++) block[k] = s.z[j + k * step]
          const key = signature(block, 0)
          if (key < 0) continue
          ids[pos] = id
          codes[pos] = j * 8 + step
          next[pos] = heads[key]
          heads[key] = pos++
        }
      }
    }
    lanes = { heads, next, ids, codes }
  }
  function interleave(line) {
    const y = line.y,
      n = y.length
    if (n < 30 || n > 4096 || line.delta || line.pixels) return
    const split = Math.floor(n * 0.7)
    for (let i = 0; i <= Math.min(12, split - 9); i += 3) {
      const key = signature(y, i)
      if (key < 0) continue
      if (!lanes) buildLanes()
      for (let p = lanes.heads[key]; p >= 0; p = lanes.next[p]) {
        const s = streams[lanes.ids[p]],
          step = lanes.codes[p] % 8,
          start = (lanes.codes[p] >> 3) - i * step
        if (start < 0 || start + (n - 1) * step >= s.z.length) continue
        const x = Array.from({ length: 9 }, (_, j) => s.z[start + (i + j) * step])
        const initial = fit(x, 0, y, i, 9)
        if (!initial || initial.r < 0.9997) continue
        const z = Array.from({ length: n }, (_, j) => s.z[start + j * step])
        const m = fit(z, 0, y, 0, split)
        if (!m || m.r < 0.9999 || m.a <= 1e-10) continue
        const tol = 0.01 * m.a
        const f = evidence(
          line,
          s,
          start,
          step,
          0,
          split,
          z.map((v) => m.a * v + m.b),
          () => tol,
          '交错取数与参考序列匹配',
          '每隔 ' +
            step +
            ' 个输出取一个值 z，y = ' +
            m.a.toPrecision(12) +
            ' × z + ' +
            m.b.toPrecision(12) +
            '。绝对容差 ' +
            format(tol) +
            '。',
          'stride',
        )
        if (f) return f
      }
    }
  }
  function skewed(line) {
    const { y } = line,
      n = y.length
    if (line.delta || line.pixels || n < 60 || n > 4096 || y.some((v) => v <= 0)) return
    const split = Math.floor(n * 0.7),
      first = y.slice(0, split),
      floor = Math.min(...first)
    const atFloor = first.filter((v) => v === floor).length
    if (atFloor < 3 || atFloor > split * 0.6 || Math.max(...first) < floor * 3) return
    const active = []
    for (let i = 0; i < split; i++) if (y[i] > floor) active.push(i)
    const anchors = active.slice(0, 40)
    const base = anchors.map((i) => Math.log(y[i]))
    for (const s of streams) {
      if (!normalStream(s) || s.z.length < n) continue
      const z = s.z
      const lead = fit(
        anchors.map((i) => z[i]),
        0,
        base,
        0,
        anchors.length,
      )
      if (!lead || lead.r < 0.96) continue
      // Robust log-linear fit with an optional additive offset, excluding the observed floor.
      function model(c) {
        let ids = active,
          m
        for (let pass = 0; pass < 4; pass++) {
          m = fit(
            ids.map((i) => z[i]),
            0,
            ids.map((i) => Math.log(y[i] - c)),
            0,
            ids.length,
          )
          if (!m || m.a <= 0) return { loss: Infinity }
          const dev = active.map((i) => Math.abs(Math.log(y[i] - c) - m.a * z[i] - m.b))
          const loss = median(dev.slice())
          if (pass === 3) return { ...m, c, loss }
          ids = active.filter((i, j) => dev[j] <= Math.max(4 * loss, 1e-9))
        }
      }
      let best = model(0)
      if (best.loss > 1e-5) {
        let center = 0,
          w = floor
        for (let k = 0; k < 6; k++) {
          for (let j = -6; j <= 6; j++) {
            const c = center + (w * j) / 6
            if (c >= floor || c < -floor * 2) continue
            const test = model(c)
            if (test.loss < best.loss) best = test
          }
          if (!Number.isFinite(best.loss)) break
          center = best.c
          w /= 4
        }
      }
      if (best.loss > 0.00015) continue
      const { a, b, c } = best
      const pred = y.map((_, i) => Math.max(floor, c + Math.exp(a * z[i] + b)))
      const tol = (v) => Math.max(1e-5, 0.0002 * v)
      const check = y
        .slice(split)
        .map((v, k) => [v, pred[k + split]])
        .filter(([v]) => v > floor)
      if (
        check.length < 12 ||
        check.filter(([v, p]) => Math.abs(v - p) <= tol(v)).length < 0.9 * check.length
      )
        continue
      const f = evidence(
        line,
        s,
        0,
        1,
        0,
        split,
        pred,
        tol,
        '带下限的偏态数据匹配参考序列',
        'y = max(' +
          floor +
          ', ' +
          format(c) +
          ' + exp(' +
          a.toPrecision(12) +
          ' × z + ' +
          b.toPrecision(12) +
          '))。绝对容差取 0.00001 和观测值的 0.02% 中较大者。拟合时排除触底点，后段另查未触底值。',
        'skew',
      )
      if (f) return f
    }
  }

  function vectorMatch(line) {
    const y = line.y,
      n = y.length
    if (n < 32) return
    for (const from of new Set([
      0,
      Math.floor(n / 2),
      Math.floor(n / 4),
      Math.floor(0.75 * n),
      n - 50,
      n - 32,
    ])) {
      const len = n - from,
        split = Math.floor(len * 0.65)
      if (from < 0 || len < 32) continue
      for (let i = 0; i <= split - 9; i += 2) {
        const key = signature(y, from + i)
        for (let p = key < 0 ? -1 : heads[key]; p >= 0; p = next[p]) {
          const stream = streams[owner[p]],
            start = offset[p] - i
          if (start < 0 || start + len > stream.z.length) continue
          const m = fit(stream.z, start, y, from, split)
          if (!m || m.r < 0.9995 || m.a <= 1e-7) continue
          const pred = Array.from({ length: len }, (_, j) => m.a * stream.z[start + j] + m.b)
          const f = evidence(
            line,
            stream,
            start,
            1,
            from,
            split,
            pred,
            () => 0.018 * m.a,
            'PDF 矢量曲线与参考序列匹配',
            '路径局部纵坐标 y = ' +
              m.a.toPrecision(12) +
              ' × z + ' +
              m.b.toPrecision(12) +
              '，绝对容差 ' +
              format(0.018 * m.a) +
              '。横坐标按顶点顺序读取，不做等距插值。',
            'vector',
          )
          if (f) return f
        }
      }
    }
  }
  // Infer a missing short block only when at least three neighboring columns
  // independently agree on the same seed progression.
  // Round a pair of contiguous blocks from a single scientific simulation stream.
  // At least one block must fit in full before testing one possible deviation in its neighbor.
  function roundedNeighbors(group, hits, findings) {
    if (group.size < 2) return
    function solve(line, s, skip, omit = -1) {
      const n = line.y.length,
        step = precision(line.y)
      if (!step || step > 0.01 || skip < 0 || skip + n > s.z.length) return
      const x = [],
        v = []
      for (let i = 0; i < n; i++)
        if (i !== omit) {
          x.push(s.z[skip + i])
          v.push(line.y[i])
        }
      const m = fit(x, 0, v, 0, x.length)
      if (!m || m.r < 0.99995 || m.a < step * 50) return
      const { a, b } = roundedFit(x, 0, v, 0, x.length, step, m, -Infinity, Infinity)
      const points = line.y.map((val, i) => [i + 1, s.z[skip + i], val, a * s.z[skip + i] + b, step / 2])
      const bad = points.filter((p) => Math.abs(p[2] - p[3]) > p[4])
      if (bad.length > (omit < 0 ? 0 : 1)) return
      const where = location(line, 0, n)
      return {
        kind: 6,
        level: 1,
        title: '相邻短组匹配连续输出',
        method: 'roundedBlocks',
        seqType: 'rng',
        where,
        group: line.name,
        seed: s.seed,
        skip,
        algorithm: s.name,
        n,
        good: n - bad.length,
        exact: n - bad.length,
        points,
        headers: ['位置', '表内值', '复算舍入值', '舍入前绝对差'],
        rows: points.map(([i, z, val, p]) => [
          location(line, i - 1, i)
            .split(' · ')
            .at(-1),
          val,
          format(Math.round(p / step) * step),
          format(Math.abs(p - val)),
        ]),
        detail:
          s.name +
          '，种子 ' +
          s.seed +
          '，跳过 ' +
          skip +
          ' 个输出。拟合 y = ' +
          a.toPrecision(13) +
          ' × z + ' +
          b.toPrecision(13) +
          '，按 ' +
          step +
          ' 舍入，' +
          (n - bad.length) +
          '/' +
          n +
          ' 点符合。' +
          (bad.length ? '偏离位置为 ' + location(line, bad[0][0] - 1, bad[0][0]) + '。' : '') +
          '与相邻组使用同一参考序列的连续片段，分别估计系数。允许其中一组排除一个位置。',
        ask: '小样本经过多次筛选，需核对测量精度、分组顺序、模拟和数据清理记录。',
      }
    }
    for (const [track, line] of group) {
      const n = line.y.length
      if (n < 7 || hits.has(location(line, 0, n)) || (!group.has(track + 1) && !group.has(track - 1)))
        continue
      const step = precision(line.y)
      if (!step || step > 0.01 || new Set(line.y).size < n - 1) continue
      const key = shortKey(line.y, 0)
      if (key < 0) continue
      searchPair: for (let dx = -3; dx <= 3; dx++)
        for (let dy = -3; dy <= 3; dy++) {
          const p = key + dx * 512 + dy
          if (p < 0 || p >= shortHeads.length) continue
          for (let j = shortHeads[p]; j >= 0; j = shortNext[j]) {
            const s = streams[owner[j]],
              skip = offset[j]
            if (skip > 1024 || !normalStream(s)) continue
            const first = solve(line, s, skip)
            if (!first) continue
            for (const direction of [-1, 1]) {
              const other = group.get(track + direction)
              if (!other || hits.has(location(other, 0, n))) continue
              for (let omit = -1; omit < n; omit++) {
                const second = solve(other, s, skip + direction * n, omit)
                if (!second) continue
                for (const [a, b] of [
                  [first, second],
                  [second, first],
                ]) {
                  a.detail += ' 对照组位置为 ' + b.where + '。'
                  hits.set(a.where, a)
                  findings.push(a)
                }
                break searchPair
              }
            }
          }
        }
    }
  }
  function shortGroups(lines, findings) {
    const byPosition = new Map()
    for (const line of lines) {
      if (line.y.length < 5 || line.y.length > 8 || line.delta || line.pixels || line.vector) continue
      const block = [line.name, line.horizontal, line.first, line.y.length].join('|')
      if (!byPosition.has(block)) byPosition.set(block, new Map())
      byPosition.get(block).set(line.track, line)
    }
    const hits = new Map(findings.filter((f) => f.seqType === 'rng' && f.n < 9).map((f) => [f.where, f]))
    for (const group of byPosition.values()) {
      roundedNeighbors(group, hits, findings)
      const chains = new Map()
      for (const [track, line] of group) {
        const f = hits.get(location(line, 0, line.y.length))
        if (!f || f.method === 'roundedBlocks') continue
        const k = [f.algorithm, f.seed - track, f.skip].join('|')
        if (!chains.has(k)) chains.set(k, [])
        chains.get(k).push({ track, f })
      }
      for (const chain of chains.values()) {
        if (chain.length < 3) continue
        chain.sort((a, b) => a.track - b.track)
        const { track, f } = chain[0],
          last = chain.at(-1).track
        if (last - track + 1 > chain.length + 1) continue
        for (const it of chain) {
          it.f.method = 'adjacent'
          it.f.detail = it.f.detail.replace(
            '同表同种子至少两段才提示。',
            '同一位置对齐的相邻组中，有 ' + chain.length + ' 组独立匹配连续递增的种子规律。',
          )
        }
        for (let k = track + 1; k < last; k++) {
          const line = group.get(k)
          if (!line || hits.has(location(line, 0, line.y.length))) continue
          const s = streams.find((s) => s.name === f.algorithm && s.seed === f.seed + k - track),
            n = line.y.length
          if (!s || s.z.length < f.skip + n) continue
          const x = s.z.slice(f.skip, f.skip + n)
          for (let omit = 0; omit < n; omit++) {
            const pair = [0, 1, 2].filter((j) => j !== omit)
            const [i, j] = pair,
              a = (line.y[i] - line.y[j]) / (x[i] - x[j]),
              b = line.y[i] - a * x[i]
            if (!Number.isFinite(a) || a <= 1e-10) continue
            const pred = Array.from(x, (v) => a * v + b)
            const gap = pred.map((v, i) => Math.abs(line.y[i] - v))
            if (gap.some((v, i) => i !== omit && v > a * 1e-8)) continue
            findings.push({
              kind: 6,
              level: 1,
              seqType: 'rng',
              method: 'adjacent',
              n,
              good: n - 1,
              exact: null,
              algorithm: s.name,
              seed: s.seed,
              skip: f.skip,
              group: line.name,
              title: '相邻短组的种子规律与单点偏离',
              where: location(line, 0, n),
              points: pred.map((v, i) => [i + 1, x[i], line.y[i], v, a * 1e-8]),
              detail:
                '由相邻 ' +
                chain.length +
                ' 组的种子递增规律推测 ' +
                s.name +
                ' 种子 ' +
                s.seed +
                '，跳过 ' +
                f.skip +
                ' 个数。排除第 ' +
                (omit + 1) +
                ' 点后，y = ' +
                a.toPrecision(14) +
                ' × z + ' +
                b.toPrecision(14) +
                '。其余 ' +
                (n - 1) +
                ' 点偏差不超过 ' +
                format(a * 1e-8) +
                '。此组仅作辅助线索。',
              headers: ['位置', '观测值', '推算值', '绝对差'],
              rows: pred.map((v, i) => [
                location(line, i, i + 1)
                  .split(' · ')
                  .at(-1),
                format(line.y[i]),
                format(v),
                format(gap[i]),
              ]),
              ask: '检查同行或同列是否来自相同的评估流程，并复核该点有无录入或校正记录。',
            })
            break
          }
        }
      }
    }
  }
  function subgroup(line, flag, value) {
    const indices = []
    flag.y.forEach((v, i) => {
      if (v === value) indices.push(i)
    })
    const n = indices.length
    if (n < 24) return
    const y = indices.map((i) => line.y[i]),
      split = Math.floor(0.7 * n),
      unit = precision(y.slice(0, split))
    for (let i = 0; i < Math.min(84, split - 8); i++) {
      const key = signature(y, i)
      if (key < 0) continue
      for (let p = heads[key]; p >= 0; p = next[p]) {
        const s = streams[owner[p]],
          base = offset[p],
          lead = fit(s.z, base, y, i, 9)
        if (!lead || lead.r < 0.999) continue
        for (const compact of [true, false]) {
          if (!compact && indices[i + 8] - indices[i] !== 8) continue
          const at = (j) => (compact ? j : indices[j]),
            skip = base - at(i)
          if (skip < 0 || skip + at(n - 1) >= s.z.length) continue
          const z = indices.map((_, j) => s.z[skip + at(j)])
          const xs = [],
            ys = []
          for (let j = 0; j < split; j++)
            if (Math.abs(y[j] - lead.a * z[j] - lead.b) < Math.max(0.025 * lead.a, unit * 2)) {
              xs.push(z[j])
              ys.push(y[j])
            }
          if (xs.length < split * 0.87) continue
          const model = fit(xs, 0, ys, 0, xs.length)
          if (!model || model.r < 0.9995) continue
          const { a, b } = roundedFit(xs, 0, ys, 0, xs.length, unit, model, -Infinity, Infinity)
          const tol = Math.max(1e-6 * a, Math.min(0.025 * a, unit * 0.65))
          const f = evidence(
            { ...line, y, indices },
            s,
            skip,
            1,
            0,
            split,
            z.map((x) => x * a + b),
            () => tol,
            '二元分组内出现序列匹配',
            '按 ' +
              column(flag.track) +
              ' 列 = ' +
              value +
              ' 筛选。' +
              (compact ? '仅组内顺序取数。' : '按原始行序取数，跳过其余组对应位置。') +
              ' y = ' +
              a.toPrecision(13) +
              ' × z + ' +
              b.toPrecision(13) +
              '，绝对容差 ' +
              format(tol) +
              '。CSV 首列为原表行号。',
            'subgroup',
          )
          if (!f || f.good < n * 0.94) continue
          f.where = location(line, 0, line.y.length) + '（仅 ' + column(flag.track) + '=' + value + '）'
          f.algorithm += compact ? '（组内顺序）' : '（原行顺序）'
          f.level = 1
          f.points.forEach((row, j) => {
            row[0] = line.first + indices[j] + 1
            row[1] = z[j]
          })
          return f
        }
      }
    }
  }
  function binaryGroups(lines, findings) {
    const blocks = new Map()
    for (const line of lines) {
      if (
        line.delta ||
        line.vector ||
        line.horizontal ||
        line.pixels ||
        line.y.length < 48 ||
        line.y.length > 4096
      )
        continue
      const k = JSON.stringify([line.name, line.first, line.y.length])
      if (!blocks.has(k)) blocks.set(k, [])
      blocks.get(k).push(line)
    }
    for (const group of blocks.values()) {
      const flags = group
        .filter((l) => l.y.includes(1) && l.y.includes(0) && l.y.every((v) => v === 1 || v === 0))
        .slice(0, 3)
      if (!flags.length) continue
      for (const line of group.slice(0, 48)) {
        if (flags.includes(line) || new Set(line.y).size < 12) continue
        for (const flag of flags) {
          const a = subgroup(line, flag, 0)
          if (!a) continue
          const b = subgroup(line, flag, 1)
          if (!b || (a.algorithm === b.algorithm && a.skip === b.skip && a.seed === b.seed)) continue
          findings.push(a, b)
          break
        }
      }
    }
  }
  function scan(lines) {
    const findings = []
    groups.clear()
    groupPairs.clear()
    let checked = 0,
      points = 0
    for (const line of lines) {
      if (line.y.length < 5) continue
      checked++
      points += line.y.length
      if (line.vector) {
        const match = vectorMatch(line)
        if (match) findings.push(match)
        continue
      }
      const result = search(line) || partial(line) || skewed(line) || interleave(line)
      if (result) {
        findings.push(result)
        let cursor = result.end
        while (cursor + 9 <= line.y.length) {
          const more = search({ ...line, cursor })
          if (!more) break
          findings.push(more)
          cursor = more.end
        }
      }
      if (!line.delta) {
        const copied = shifted(line)
        if (copied) findings.push(copied)
        related(line, findings)
        if (!result && line.y.length >= 24) {
          const residual = detrend(line.y)
          if (residual.some((v) => Math.abs(v) > 1e-9)) {
            const match = search({ ...line, y: residual, residual: true, original: line.y })
            if (match) findings.push(match)
          }
        }
      }
    }
    shortGroups(lines, findings)
    binaryGroups(lines, findings)
    findings.sort((a, b) => (b.n || 0) - (a.n || 0))
    const matches = findings.filter((f) => f.seqType === 'rng')
    const key = (f) => JSON.stringify([f.group, f.algorithm, f.seed])
    const counts = new Map()
    for (const f of matches) counts.set(key(f), (counts.get(key(f)) || 0) + 1)
    const rng = matches.filter((f) => f.n >= 9 || f.method === 'adjacent' || counts.get(key(f)) >= 2)
    const structural = findings.filter((f) => f.seqType !== 'rng')
    const reuse = new Map()
    for (const f of rng) {
      if (f.where.includes(' − ') || f.n < 9 || f.method === 'subgroup') continue
      const id = JSON.stringify([key(f), f.skip, f.n])
      if (!reuse.has(id)) reuse.set(id, [])
      reuse.get(id).push(f)
    }
    for (const set of reuse.values()) {
      if (set.length < 2) continue
      const first = set[0]
      structural.unshift({
        kind: 6,
        level: first.n >= 20 ? 0 : 1,
        title: '多组数据匹配同一段参考序列',
        seqType: 'reuse',
        where: first.group + ' · ' + set.length + ' 组',
        detail:
          set.length +
          ' 段数据均匹配 ' +
          first.algorithm +
          ' 的同一段输出，种子 ' +
          first.seed +
          '，跳过 ' +
          first.skip +
          ' 点，各段长度 ' +
          first.n +
          '。每段分别估计缩放和平移。下表最多列出 50 段。',
        headers: ['数据位置', '总点数', '容差内'],
        rows: set.slice(0, 50).map((f) => [f.where, f.n, f.good]),
        ask: '检查各组是否有共同的对照、模拟输入、归一化基准或重复发布的数据，确认是否宣称独立采集。',
      })
    }
    const index = rng
      .slice(0, 500)
      .map((f) => [f.where, f.algorithm, f.seed, f.skip, f.n, f.good, f.exact ?? '未测'])
    return {
      findings: [
        ...structural.filter((f) => f.seqType === 'reuse').slice(0, 6),
        ...rng.slice(0, 12),
        ...structural.slice(0, 6).filter((f) => f.seqType !== 'reuse'),
      ],
      index,
      matches: rng.length,
      structural: structural.length,
      checked,
      points,
    }
  }
  self.onmessage = ({ data }) => {
    try {
      if (data.bank) initialize(data.bank)
      self.postMessage(scan(data.lines))
    } catch (error) {
      self.postMessage({ error: error.message })
    }
  }
}
