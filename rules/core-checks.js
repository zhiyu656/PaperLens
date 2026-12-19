// Materials stay in this browser. Keep file bytes separate from review metadata.
const materialDB = new Promise((resolve, reject) => {
  const req = indexedDB.open('paperlens-materials', 1)
  req.onupgradeneeded = () => req.result.createObjectStore('files')
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})
async function storeFiles(entries) {
  const db = await materialDB
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readwrite')
    for (const [id, file] of entries) tx.objectStore('files').put(file, id)
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error)
  })
}
async function getFile(id) {
  const db = await materialDB
  return new Promise((resolve, reject) => {
    const req = db.transaction('files').objectStore('files').get(id)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function digest(data) {
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

let pdfReady
function moduleURL(code) {
  return URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
}
async function openPDF(bytes) {
  if (!pdfReady)
    pdfReady = import(moduleURL(pdfBundle)).then((pdf) => {
      pdf.GlobalWorkerOptions.workerSrc = moduleURL(workerBundle)
      return pdf
    })
  const pdf = await pdfReady
  return pdf.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: true }).promise
}
async function readPDF(bytes, info, pending, progress, budget, paths) {
  const doc = await openPDF(bytes)
  const { OPS } = await pdfReady
  const pages = []
  info.figures = []
  info.skipped = 0
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      progress('解析 ' + info.name + ' · 第 ' + i + ' / ' + doc.numPages + ' 页')
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      pages.push(
        content.items
          .map((item) => item.str)
          .join(' ')
          .replace(/\s+/g, ' '),
      )
      try {
        await extractFigures(page, OPS, info, pending, budget, paths)
      } catch {
        info.skipped++
      }
      page.cleanup()
    }
    return pages
  } finally {
    await doc.destroy()
  }
}
function inspectWorkbook(data, name, batch) {
  let total = 0
  const entries = fflate.unzipSync(data, {
    filter(file) {
      if (
        !/^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(
          file.name,
        )
      )
        return false
      total += file.originalSize
      if (total > 64 * 1024 * 1024) throw Error('解压后工作表超过 64 MB')
      return true
    },
  })
  function xml(path) {
    if (!entries[path]) throw Error('缺少工作表结构')
    const doc = new DOMParser().parseFromString(fflate.strFromU8(entries[path]), 'application/xml')
    if (doc.querySelector('parsererror')) throw Error('表格 XML 无法解析')
    return doc
  }
  const rels = new Map(
    [...xml('xl/_rels/workbook.xml.rels').getElementsByTagNameNS('*', 'Relationship')].map((rel) => [
      rel.getAttribute('Id'),
      rel.getAttribute('Target'),
    ]),
  )
  const findings = []
  const sharedStrings = entries['xl/sharedStrings.xml']
    ? [...xml('xl/sharedStrings.xml').getElementsByTagNameNS('*', 'si')].map((node) => node.textContent)
    : []
  const ns = [],
    coverage = []
  let count = 0,
    shared = 0
  for (const sheet of xml('xl/workbook.xml').getElementsByTagNameNS('*', 'sheet')) {
    const title = sheet.getAttribute('name')
    const path = rels.get(sheet.getAttribute('r:id'))
    if (!path?.includes('worksheets/')) continue
    const doc = xml(path.startsWith('/') ? path.slice(1) : 'xl/' + path)
    const rows = []
    for (const cell of doc.getElementsByTagNameNS('*', 'c')) {
      if (!cell.childElementCount) continue
      const ref = cell.getAttribute('r')?.match(/^([A-Z]+)(\d+)$/)
      if (!ref || +ref[2] > 150000) {
        if (batch) {
          batch.limited = true
          batch.omitted ??= []
          if (ref && batch.omitted.length < 8) batch.omitted.push(title + '!' + ref[0])
        }
        continue
      }
      const column = [...ref[1]].reduce((acc, letter) => acc * 26 + letter.charCodeAt(0) - 64, 0)
      if (column > 2000) {
        if (batch) batch.limited = true
        continue
      }
      const row = (rows[+ref[2] - 1] ??= [])
      const type = cell.getAttribute('t')
      const raw = cell.getElementsByTagNameNS('*', 'v')[0]?.textContent || ''
      row[column - 1] =
        type === 's' ? sharedStrings[+raw] || '' : type === 'inlineStr' ? cell.textContent : raw
    }
    if (batch) collectSeries(rows, name + ' · ' + title, batch)
    const result = inspectRows(rows, name + ' · ' + title)
    ns.push(...result.ns.map((sample) => ({ ...sample, location: ' · ' + title + sample.location })))
    coverage.push(title + ' · ' + result.summary)
    findings.push(...result.findings)
    const groups = new Map()
    for (const f of doc.getElementsByTagNameNS('*', 'f')) {
      count++
      const formula = f.textContent.trim()
      if (!formula) {
        shared++
        continue
      }
      const match = formula.match(
        /^=?\s*(\$?[A-Z]{1,3}\$?\d+)\s*([+-])\s*((?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?)$/i,
      )
      if (!match || Number(match[3]) === 0) continue
      const key = match[2] + match[3]
      if (!groups.has(key)) groups.set(key, [])
      const cell = f.parentElement
      groups
        .get(key)
        .push([
          cell.getAttribute('r'),
          '=' + formula.replace(/^=/, ''),
          cell.getElementsByTagNameNS('*', 'v')[0]?.textContent || '未缓存',
        ])
    }
    for (const [key, rows] of groups) {
      findings.push({
        kind: 2,
        title: '单元格引用固定偏移 ' + key,
        where: title + ' · ' + rows[0][0],
        level: 1,
        detail:
          name +
          ' 的工作表「' +
          title +
          '」中有 ' +
          rows.length +
          ' 个单元格直接引用另一单元格并加减同一常数。下表最多列出前 100 项，缓存值取自文件。',
        rows: rows.slice(0, 100),
        headers: ['单元格', '原始公式', '缓存值'],
        ask: '请核对该列是原始读数还是校准结果，并对照方法说明、仪器输出及文件来源。',
      })
    }
  }
  return {
    findings,
    ns,
    summary:
      '共 ' +
      count +
      ' 个公式单元格，匹配 ' +
      findings.filter((f) => f.title.startsWith('单元格引用')).length +
      ' 组固定偏移。' +
      coverage.join(' ') +
      (shared ? '有 ' + shared + ' 个空公式节点未展开。' : ''),
  }
}
// Positive-argument log gamma, incomplete beta and upper incomplete gamma.
// The survival probabilities avoid subtracting near-one CDFs in the small-p tail.
function logGamma(x) {
  if (x < 0.5) return logGamma(x + 1) - Math.log(x)
  const p = [
    676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406, 12.507343278686905,
    -0.1385710952657201, 9.984369578019572e-6, 1.5056327351493116e-7,
  ]
  let y = 0.99999999999980993
  for (let j = 0; j < p.length; j++) y += p[j] / (x + j)
  return 0.9189385332046727 + (x - 0.5) * Math.log(x + 6.5) - (x + 6.5) + Math.log(y)
}
function betaTail(x, a, b, reflected = false) {
  if (x <= 0 || x >= 1) return x <= 0 ? 0 : 1
  if (!reflected && x > (a + 1) / (a + b + 2)) return 1 - betaTail(1 - x, b, a, true)
  const safe = (v) => (Math.abs(v) < 1e-290 ? 1e-290 : v)
  let d = 1 / safe(1 - ((a + b) * x) / (a + 1)),
    c = 1,
    r = d
  for (let k = 1; k <= 800; k++) {
    const s = a + 2 * k
    let mult
    for (const term of [
      (k * (b - k) * x) / ((s - 1) * s),
      (-(a + k) * (a + b + k) * x) / (s * (s + 1)),
    ]) {
      d = 1 / safe(1 + term * d)
      c = safe(1 + term / c)
      mult = c * d
      r *= mult
    }
    if (Math.abs(mult - 1) < 2e-14)
      return (
        (Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x)) *
          r) /
        a
      )
  }
  return NaN
}
function chiTail(chi, df) {
  if (chi <= 0) return 1
  const x = chi / 2,
    a = df / 2,
    factor = Math.exp(a * Math.log(x) - x - logGamma(a))
  if (x < a + 1) {
    let term = 1 / a,
      sum = term
    for (let k = 1; k <= 6000; k++) {
      term *= x / (a + k)
      sum += term
      if (term < sum * 1e-14) return Math.max(0, 1 - factor * sum)
    }
  } else {
    let b = x + 1 - a,
      c = 1e290,
      d = 1 / b,
      h = d
    for (let i = 1; i <= 2000; i++) {
      const term = i * (a - i)
      b += 2
      d = 1 / (b + term * d || 1e-290)
      c = b + term / c || 1e-290
      h *= d * c
      if (Math.abs(d * c - 1) < 1e-14) return factor * h
    }
  }
  return NaN
}
function tProbability(t, df) {
  return betaTail(df / (df + t * t), df / 2, 0.5)
}
function roundMargin(raw) {
  const [m, e] = String(raw).toLowerCase().split('e')
  return 0.5 * 10 ** (Number(e || 0) - (m.split('.')[1]?.length || 0))
}
function checkTextTests(pages, file) {
  const findings = [],
    tests = []
  let checked = 0,
    skipped = 0
  const pattern =
    /(?:\b(t|f|r|chi[- ]?square(?:d)?|chi[²2])|(χ\s*[²2]))\s*\(\s*(\d+(?:\.\d+)?)\s*(?:[,，]\s*(\d+(?:\.\d+)?))?\s*\)\s*=\s*([−+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*[,;，；]\s*p\s*(<=|>=|[=<>≤≥])\s*((?:\d+(?:\.\d+)?|\.\d+)(?:e[+−-]?\d+)?)(?![\dEe])/gi
  pages.forEach((text, index) => {
    const pCount = (text.match(/\bp\s*(?:<=|>=|[=<>≤≥])\s*[\d.]/gi) || []).length
    let used = 0
    for (const m of text.matchAll(pattern)) {
      const type = (m[1] || 'χ').toLowerCase(),
        a = +m[3],
        b = +m[4],
        signed = Number(m[5].replace('−', '-')),
        value = Math.abs(signed),
        op = m[6],
        p = Number(m[7].replace('−', '-'))
      if (
        !(a > 0 && a <= 100000) ||
        !Number.isFinite(value) ||
        !Number.isFinite(p) ||
        p > 1 ||
        p < 0 ||
        checked >= 2000
      )
        continue
      if (type === 'f' ? !(b > 0 && b <= 100000) : !!m[4]) continue
      if (type === 'r' ? value > 1 : type !== 't' && signed < 0) continue
      const tail = (x) =>
        type === 't'
          ? tProbability(x, a)
          : type === 'f'
            ? betaTail(b / (b + a * x), b / 2, a / 2)
            : type === 'r'
              ? betaTail(1 - Math.min(x, 1) ** 2, a / 2, 0.5)
              : chiTail(x, a)
      const calc = tail(value),
        lo = tail(value + roundMargin(m[5])),
        hi = tail(Math.max(0, value - roundMargin(m[5])))
      if (![calc, lo, hi].every(Number.isFinite)) continue
      used++
      checked++
      const margin = roundMargin(m[7].replace('−', '-'))
      const ok =
        op === '='
          ? p + margin >= lo && p - margin <= hi
          : op === '<'
            ? lo < p
            : op === '>'
              ? hi > p
              : ['≤', '<='].includes(op)
                ? lo <= p
                : hi >= p
      const label =
        type === 't'
          ? '双侧 t 检验'
          : type === 'f'
            ? 'F 检验'
            : type === 'r'
              ? '双侧 Pearson 相关检验'
              : '卡方检验'
      if (tests.length < 80)
        tests.push([index + 1, m[0], calc.toPrecision(6), ok ? '与舍入范围相容' : '待复核'])
      if (!ok)
        findings.push({
          kind: 1,
          page: index + 1,
          quote: m[0],
          level: 1,
          title: label + '复算值存在差异',
          where: file + ' · 第 ' + (index + 1) + ' 页',
          detail:
            '原文「' +
            m[0] +
            '」。按' +
            label +
            '复算 p ≈ ' +
            calc.toPrecision(6) +
            '。固定给定自由度，考虑统计量舍入后范围约为 ' +
            lo.toPrecision(5) +
            ' 至 ' +
            hi.toPrecision(5) +
            '。',
          ask: '核对方向、校正、权重、自由度和提取文本。相关检验按括号内数字为自由度处理。',
        })
    }
    skipped += Math.max(0, pCount - used)
  })
  return { findings, tests, checked, skipped }
}
function grim(n, mean, items) {
  if (
    !/^\d+(\.\d{1,6})?$/.test(mean) ||
    !Number.isInteger(n) ||
    !Number.isInteger(items) ||
    n < 1 ||
    n > 1000000 ||
    items < 1 ||
    items > 10000 ||
    Number(mean) > 100000
  )
    throw Error('请填写有效的样本数、题数和非负均值，保留原有的小数位（最多 6 位）。')
  const scale = 10n ** BigInt(mean.split('.')[1]?.length || 0)
  const value = BigInt(mean.replace('.', ''))
  const denom = BigInt(n) * BigInt(items)
  const min = ((2n * value - 1n) * denom + 2n * scale - 1n) / (2n * scale)
  const max = ((2n * value + 1n) * denom - 1n) / (2n * scale)
  return min <= max
    ? '均值可实现。一个可能的整数总分为 ' + min + '，分母为 ' + denom + '。'
    : '均值与给定口径不相容。相邻整数总分 ' +
        max +
        ' 和 ' +
        min +
        ' 分别对应均值 ' +
        (Number(max) / Number(denom)).toFixed(8) +
        ' 和 ' +
        (Number(min) / Number(denom)).toFixed(8) +
        '。'
}
function inspectText(pages, file) {
  const { findings: reports, tests, checked, skipped } = checkTextTests(pages, file)
  const ns = []
  pages.forEach((text, page) => {
    for (const m of text.matchAll(/\bn\s*=\s*(\d{1,7})(?!\d|\.\d)/gi)) {
      if (ns.length >= 30) break
      ns.push({
        page: page + 1,
        n: m[1],
        context: text.slice(Math.max(0, m.index - 45), m.index + m[0].length + 40),
        quote: m[0],
      })
    }
  })
  return {
    findings: reports,
    tests,
    ns,
    summary:
      pages.length +
      ' 页，匹配 ' +
      checked +
      ' 处检验统计量与 p 值，另有 ' +
      skipped +
      ' 处候选 p 值未复算，提取 ' +
      ns.length +
      ' 处样本量（最多 30 处）。' +
      (pages.every((p) => !p.trim()) ? '未提取到正文，需要可复制文字的 PDF。' : ''),
  }
}

async function loadPicture(src) {
  const img = new Image()
  img.src = src
  await img.decode()
  return img
}
function thumbnail(img, transform, size = 96) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.translate(size / 2, size / 2)
  ctx.rotate(((transform % 4) * Math.PI) / 2)
  if (transform >= 4) ctx.scale(-1, 1)
  ctx.drawImage(img, -size / 2, -size / 2, size, size)
  return ctx.getImageData(0, 0, size, size).data
}
function correlation(a, b) {
  let sumA = 0,
    sumB = 0,
    sumAA = 0,
    sumBB = 0,
    sumAB = 0
  const n = a.length / 4
  for (let i = 0; i < a.length; i += 4) {
    const x = (a[i] + a[i + 1] + a[i + 2]) / 3,
      y = (b[i] + b[i + 1] + b[i + 2]) / 3
    sumA += x
    sumB += y
    sumAA += x * x
    sumBB += y * y
    sumAB += x * y
  }
  const varA = sumAA - (sumA * sumA) / n,
    varB = sumBB - (sumB * sumB) / n
  if (Math.min(varA, varB) < n * 25) return 0
  return (sumAB - (sumA * sumB) / n) / Math.sqrt(varA * varB)
}
const transforms = [
  '原方向',
  '顺时针 90°',
  '旋转 180°',
  '顺时针 270°',
  '水平镜像',
  '水平镜像后顺时针 90°',
  '垂直镜像',
  '水平镜像后顺时针 270°',
]
// Grid search on normalized 96 px images. Filter blank or low-texture tiles,
// then verify candidates by dense correlation, not the descriptor alone.
function tileIndex(view) {
  const map = new Map()
  for (const size of [48, 32, 24]) {
    const stride = size / 4
    for (let y = 0; y <= 96 - size; y += stride)
      for (let x = 0; x <= 96 - size; x += stride) {
        let sum = 0,
          sq = 0,
          bins = 0
        const samples = []
        for (let r = 0; r < 8; r++)
          for (let c = 0; c < 8; c++) {
            const i =
              4 * ((y + Math.floor(((r + 0.5) * size) / 8)) * 96 + x + Math.floor(((c + 0.5) * size) / 8))
            const v = (view[i] + view[i + 1] + view[i + 2]) / 3
            sum += v
            sq += v * v
            bins |= 1 << (v >> 3)
            samples.push(v)
          }
        if (sq / 64 - (sum / 64) ** 2 < 120) continue
        let distinct = 0
        for (let u = bins; u; u &= u - 1) distinct++
        if (distinct < 7) continue
        for (let q = 0; q < 2; q++) {
          let key = q + 1
          for (let j = q; j < 64; j += 4) key = 2 * key + Number(samples[j] > samples[j + 2])
          if (!map.has(key)) map.set(key, [])
          if (map.get(key).length < 16) map.get(key).push({ x, y, size })
        }
      }
  }
  return map
}
function revertedTile(tile, t) {
  let { x, y, size } = tile
  for (let k = 0; k < t % 4; k++) [x, y] = [y, 96 - x - size]
  if (t >= 4) x = 96 - x - size
  return { x, y, size }
}
function tileScore(a, b, u, v) {
  let x = 0,
    y = 0,
    xx = 0,
    yy = 0,
    xy = 0
  const n = Math.min(u.size, v.size)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const p =
        4 *
        ((u.y + Math.floor(((j + 0.5) * u.size) / n)) * 96 + u.x + Math.floor(((i + 0.5) * u.size) / n))
      const q =
        4 *
        ((v.y + Math.floor(((j + 0.5) * v.size) / n)) * 96 + v.x + Math.floor(((i + 0.5) * v.size) / n))
      const l = (a[p] + a[p + 1] + a[p + 2]) / 3,
        r = (b[q] + b[q + 1] + b[q + 2]) / 3
      x += l
      y += r
      xx += l * l
      yy += r * r
      xy += l * r
    }
  const count = n * n
  return (xy - (x * y) / count) / Math.sqrt((xx - (x * x) / count) * (yy - (y * y) / count))
}
function matchTiles(a, b) {
  const main = a.tiles[0]
  let best
  for (const [t, map] of b.tiles.entries()) {
    for (const [key, arr] of main) {
      const candidates = map.get(key)
      if (!candidates) continue
      for (const u of arr)
        for (const v of candidates) {
          const target = revertedTile(v, t)
          if (
            a === b &&
            u.x < target.x + target.size &&
            target.x < u.x + u.size &&
            u.y < target.y + target.size &&
            target.y < u.y + u.size
          )
            continue
          const score = tileScore(a.views[0], b.views[t], u, v)
          if (!(score >= 0.985)) continue
          const rank = score * Math.min(u.size, v.size)
          if (!best || rank > best.rank) best = { score, rank, transform: t, regions: [u, target] }
          if (rank > 47.9999) break
        }
    }
    if (best?.rank > 47.9999) break
  }
  if (!best) return
  const box = ({ x, y, size }) =>
    [x, y, size, size].map((n) => ((n * 100) / 96).toFixed(1) + '%').join(' / ')
  return {
    kind: 0,
    level: 1,
    title: a === b ? '同一图中两个区域高度相似' : '两图局部区域高度相似',
    where: a.name + ' ↔ ' + b.name,
    images: [a.id, b.id],
    labels: [a.name, b.name],
    transform: best.transform,
    regions: best.regions,
    sources: [a, b].filter((x) => x.parent).map((x) => ({ id: x.parent, page: x.page })),
    detail:
      '彩框标出候选区域。按左、上、宽、高占原图比例，图 A 为 ' +
      box(best.regions[0]) +
      '，图 B 为 ' +
      box(best.regions[1]) +
      '。图 B 按「' +
      transforms[best.transform] +
      '」变换后，区域灰度相关系数为 ' +
      best.score.toFixed(5) +
      '。每对图展示一处。',
    ask: '核对原始图像、公共对照、相同标尺、面板裁切与图注。局部相似无法确定拼接或数据来源。',
  }
}
async function compareImages(images, progress, topPairs) {
  const pairs = []
  for (const [i, img] of images.entries()) {
    if (i % 4 === 0) {
      progress('检查局部纹理 · ' + (i + 1) + ' / ' + images.length)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    img.tiles = img.views.map(tileIndex)
    const within = matchTiles(img, img)
    if (within) pairs.push(within)
  }
  for (let i = 1; i < images.length; i++) {
    if (i % 4 === 1) {
      progress('核对图像旋转、缩放与镜像 · ' + (i + 1) + ' / ' + images.length)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    for (let j = 0; j < i; j++) {
      let best = 0,
        transform = 0
      const a = images[j],
        b = images[i]
      b.views.forEach((view, t) => {
        const score = correlation(a.views[0], view)
        if (score > best) {
          best = score
          transform = t
        }
      })
      if (best > 0 && (topPairs.length < 5 || best > topPairs.at(-1).score)) {
        topPairs.push({ score: best, left: a.name, right: b.name, alignment: transforms[transform] })
        topPairs.sort((x, y) => y.score - x.score)
        if (topPairs.length > 5) topPairs.pop()
      }
      if (best < 0.94) {
        const local = matchTiles(a, b)
        if (local) pairs.push(local)
        continue
      }
      pairs.push({
        kind: 0,
        level: 0,
        title: '两张图像的整体结构高度相似',
        where: a.name + ' ↔ ' + b.name,
        images: [a.id, b.id],
        sources: [a, b]
          .filter((item) => item.parent)
          .map((item) => ({ id: item.parent, page: item.page })),
        labels: [a.name, b.name],
        transform,
        score: best,
        detail:
          '将图 B 按「' +
          transforms[transform] +
          '」对齐，96 × 96 灰度缩略图的像素相关系数为 ' +
          best.toFixed(4) +
          '。筛选阈值为 0.94。',
        ask: '请查看原图、比例尺和图注，确认是否为已说明的共用对照或同一视野。',
      })
    }
  }
  for (const item of images) delete item.tiles
  return pairs
}
function compareSamples(files) {
  const items = files.flatMap((f) => (f.ns || []).map((v) => ({ ...v, file: f.name, id: f.id })))
  const matches = []
  for (let i = 0; i < items.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = items[j],
        b = items[i]
      if (a.file === b.file || Number(a.n) === Number(b.n)) continue
      const normalize = (x) =>
        x.context
          .toLowerCase()
          .replace(/\bn\s*=\s*\d+/gi, '')
          .replace(/[\s\p{P}]/gu, '')
      const x = normalize(a),
        y = normalize(b)
      const sameGroup = a.group && b.group && a.group === b.group
      if (!sameGroup && (x.length < 10 || x !== y)) continue
      matches.push({
        kind: 2,
        level: 1,
        title: sameGroup ? '同名分组的样本量不同' : '相同上下文中样本量不同',
        sources: [a, b].filter((item) => item.page).map(({ id, page, quote }) => ({ id, page, quote })),
        where: 'n = ' + a.n + ' ↔ n = ' + b.n,
        detail: [a, b]
          .map((v) => v.file + (v.location || ' 第 ' + v.page + ' 页') + '\n' + v.context)
          .join('\n\n'),
        ask: '请核对分析人群、时间点和失访情况。',
      })
      if (matches.length === 60) return matches
    }
  }
  return matches
}
