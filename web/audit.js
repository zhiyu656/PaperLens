// PDF images are decoded from the embedded objects. The original PDF remains available for page checks.
function rasterImage(image) {
  if (image.bitmap) return image.bitmap
  const { width, height, data } = image
  if (!data || width * height > 20000000) throw Error('图像尺寸或编码不支持')
  const pixels = width * height
  const channels = data.length / pixels
  if (![1, 3, 4].includes(channels)) throw Error('仅处理灰度、RGB 和 RGBA 图像')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  const dest = ctx.createImageData(width, height)
  for (let i = 0; i < pixels; i++) {
    dest.data[i * 4] = data[i * channels]
    dest.data[i * 4 + 1] = data[i * channels + (channels === 1 ? 0 : 1)]
    dest.data[i * 4 + 2] = data[i * channels + (channels === 1 ? 0 : 2)]
    dest.data[i * 4 + 3] = channels === 4 ? data[i * 4 + 3] : 255
  }
  ctx.putImageData(dest, 0, 0)
  return canvas
}
function pdfObject(page, key) {
  const pool = key.startsWith('g_') ? page.commonObjs : page.objs
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('图像读取超时')), 3000)
    pool.get(key, (value) => {
      clearTimeout(timeout)
      resolve(value)
    })
  })
}
function extractPaths(list, ops, info, page, paths) {
  // PDF.js emits local coordinates for simple strokes, with 0 = move, 1 = line.
  // Never flatten Bézier curves, text contours or disjoint subpaths into data.
  for (const [i, fn] of list.fnArray.entries()) {
    if (fn !== ops.constructPath) continue
    const [paint, parts] = list.argsArray[i]
    if (paint !== ops.stroke || parts?.length !== 1) continue
    const p = parts[0]
    if (!p || p[0] !== 0 || p.length < 96 || p.length % 3) continue
    if (p.length > 12288 || paths.points + p.length / 3 > 120000 || paths.lines.length >= 240) {
      paths.limited = true
      continue
    }
    const x = [],
      y = []
    for (let j = 0; j < p.length; j += 3) {
      if (
        (j && p[j] !== 1) ||
        !Number.isFinite(p[j + 1]) ||
        !Number.isFinite(p[j + 2]) ||
        (j && p[j + 1] <= x.at(-1))
      )
        break
      x.push(p[j + 1])
      y.push(p[j + 2])
    }
    if (x.length * 3 !== p.length || Math.max(...y) - Math.min(...y) < 1e-6) continue
    paths.lines.push({
      vector: true,
      page,
      name: info.name + ' · 第 ' + page + ' 页 · 绘图指令 ' + (i + 1),
      first: 0,
      track: i,
      y,
      x,
    })
    paths.points += y.length
  }
}
async function extractFigures(page, ops, info, pending, budget, paths) {
  const list = await page.getOperatorList()
  extractPaths(list, ops, info, page.pageNumber, paths)
  let ordinal = 0
  for (const [idx, fn] of list.fnArray.entries()) {
    if (fn !== ops.paintImageXObject && fn !== ops.paintInlineImageXObject) continue
    ordinal++
    if (budget.left <= 0) {
      info.skipped++
      continue
    }
    try {
      const item = list.argsArray[idx][0]
      const image = typeof item === 'string' ? await pdfObject(page, item) : item
      if (!image || Math.min(image.width, image.height) < 48 || image.width * image.height < 12000) {
        info.skipped++
        continue
      }
      const src = rasterImage(image)
      const scale = Math.min(1, 1200 / Math.max(src.width, src.height))
      const frame = document.createElement('canvas')
      frame.width = Math.round(src.width * scale)
      frame.height = Math.round(src.height * scale)
      const ctx = frame.getContext('2d')
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, frame.width, frame.height)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(src, 0, 0, frame.width, frame.height)
      const blob = await new Promise((resolve) => frame.toBlob(resolve, 'image/png'))
      if (!blob) throw Error('图片无法编码')
      const name = info.name + ' · 第 ' + page.pageNumber + ' 页 · 图像 ' + ordinal
      const id = uid()
      const fingerprint = await digest(new Uint8Array(await blob.arrayBuffer()))
      info.figures.push({ id, name, page: page.pageNumber, parent: info.id, fingerprint })
      pending.push([id, blob])
      budget.left--
    } catch {
      info.skipped++
    }
  }
}
function groupKey(text) {
  return text
    .toLowerCase()
    .replace(/[\s:：,，()（）_-]/g, '')
    .replace(/group$/, '')
    .replace(/组$/, '')
}
function supplementText(pages, report, file) {
  for (const sample of report.ns) {
    const before = sample.context.slice(0, sample.context.indexOf(sample.quote))
    const label = before.match(
      /(?:^|[^\w])((?:control|treatment|treated|placebo|experimental|vehicle|sham|intervention)(?:\s+group)?|group\s+[A-Z0-9]+|对照组|实验组|处理组|治疗组|安慰剂组|干预组)[\s:：,，(（]*(?:(?:included|contained|comprised|had|consisted of|enrolled|纳入|包括|共计|共|共有)[\s:：,，(（]*)?$/i,
    )
    if (label) sample.group = groupKey(label[1])
  }
  let refs = 0
  report.references = []
  const doiList = new Map()
  for (const [index, text] of pages.entries()) {
    for (const m of text.matchAll(
      /\[(\d{1,3})\]\s*([^\[\]]{10,380}?)\b(10\.\d{4,9}\/[a-z0-9._;()/-]+)/gi,
    )) {
      const doi = m[3].replace(/[.,;)]+$/, '').toLowerCase()
      refs++
      if (report.references.length < 80) {
        let context = ''
        const marker = '[' + m[1] + ']'
        for (let p = 0; p <= index; p++) {
          const pos = pages[p].indexOf(marker)
          if (pos >= 0 && (p < index || pos < m.index)) {
            context = pages[p].slice(Math.max(0, pos - 170), pos + marker.length + 70)
            break
          }
        }
        report.references.push({ doi, number: m[1], page: index + 1, entry: m[2].trim(), context })
      }
      const old = doiList.get(doi)
      if (old && old.number !== m[1]) {
        report.findings.push({
          kind: 4,
          level: 1,
          title: '不同引文编号指向同一 DOI',
          where: file + ' · [' + old.number + '] 与 [' + m[1] + ']',
          detail: old.quote + '\n\n' + m[0],
          url: 'https://doi.org/' + doi,
          page: index + 1,
          quote: m[3],
          relatedPage: old.page,
          ask: '核对两条参考文献的题名、版本与作者，确认是重复列出还是 DOI 录入错误。',
        })
      }
      doiList.set(doi, { number: m[1], page: index + 1, quote: m[0] })
    }
  }
  report.summary += ' 识别 ' + refs + ' 条带方括号编号和 DOI 的引文。'
  return report
}
function csvRows(text) {
  const rows = []
  let row = [],
    cell = '',
    quoted = false
  const sep = text.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ','
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (c === sep || c === '\r' || c === '\n')) {
      row.push(cell.trim())
      cell = ''
      if (c !== sep) {
        rows.push(row)
        row = []
        if (c === '\r' && text[i + 1] === '\n') i++
      }
    } else cell += c
    if (rows.length > 100000 || row.length > 2000) throw Error('表格超出 10 万行或 2000 列，需拆分复核。')
  }
  if (quoted) throw Error('CSV 引号未闭合')
  if (row.length || cell.length) rows.push([...row, cell.trim()])
  return rows
}
function metricHeader(v) {
  return String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-()%（）%％]/g, '')
}
function checkScores(rows, name, findings) {
  let total = 0
  for (let k = 0; k < Math.min(30, rows.length); k++) {
    const labels = rows[k] || [],
      h = Array.from(labels, metricHeader)
    const indices = (re) => h.flatMap((v, i) => (re.test(v) ? [i] : []))
    const F = indices(/^(?:f1|f1score|f1值)$/),
      P = indices(/^(?:precision|查准率|精确率)$/),
      R = indices(/^(?:recall|sensitivity|召回率|灵敏度|敏感度)$/)
    if (!F.length || F.length !== P.length || P.length !== R.length) continue
    for (const [g, c] of F.entries()) {
      const cols = [c, P[g], R[g]],
        bad = []
      let count = 0
      const calc = (a, b) => (a + b ? (2 * a * b) / (a + b) : 0)
      for (let r = k + 1; r < rows.length; r++) {
        const row = rows[r] || [],
          raw = cols.map((i) => String(row[i] ?? '').trim())
        if (raw.every((v) => !v) || raw.some((v) => /^(?:f1|f1score|f1值)$/.test(metricHeader(v)))) break
        if (!raw.every((v) => /^(?:\d+(?:\.\d+)?|\.\d+)\s*[%％]?$/.test(v))) continue
        const values = raw.map((v) => parseFloat(v))
        const pct = values.every((v) => v > 1 && v <= 100)
        const scale = raw.map((v, j) => (pct || /[%％]/.test(v + labels[cols[j]]) ? 100 : 1))
        // Excel stores fractional numeric percentages independently of the displayed percent sign.
        if (values.every((v) => v <= 1) && raw.every((v) => !/[％%]/.test(v))) scale.fill(1)
        const [f, p, s] = values.map((v, j) => v / scale[j])
        if ([f, p, s].some((v) => v > 1) || p + s === 0) continue
        total++
        const [df, dp, ds] = raw.map((v, j) => {
          const token = v.replace(/[\s％%]/g, '')
          return scale[j] === 1 && /^[01]$/.test(token) ? 0 : roundMargin(token) / scale[j]
        })
        if (
          f + df + 1e-9 >= calc(Math.max(0, p - dp), Math.max(0, s - ds)) &&
          f - df - 1e-9 <= calc(Math.min(1, p + dp), Math.min(1, s + ds))
        )
          continue
        count++
        if (bad.length < 15) bad.push([r + 1, f, p, s, +calc(p, s).toPrecision(8)])
      }
      if (count)
        findings.push({
          kind: 1,
          level: 1,
          title: 'F1 与精确率、召回率需核对',
          where: name + ' · F1、精确率、召回率分别在第 ' + cols.map((i) => i + 1).join('、') + ' 列',
          headers: ['行号', '报告 F1', '精确率', '召回率', '复算 F1'],
          rows: bad,
          detail:
            count +
            ' 行超出舍入区间。使用 F1 = 2PR / (P + R)，Sensitivity 按召回率处理。百分数换算为小数，按可读取的小数位估计区间，最多展示 15 行。',
          ask: '确认是否对应同一对象和阈值，逐类、逐折平均或 Excel 显示精度可能导致差异。',
        })
    }
  }
  return total
}
function checkSummaryStats(rows, name, findings) {
  const evidence = []
  let checked = 0
  for (let k = 0; k < Math.min(15, rows.length); k++) {
    const h = Array.from(rows[k] || [], metricHeader)
    const col = (re) => h.findIndex((v) => re.test(v))
    const mean = col(/^(mean|均值|平均值)$/),
      n = col(/^(n|样本量|samplesize)$/),
      sd = col(/^(std|sd|标准差|standarddeviation)$/),
      se = col(/^(sem?|标准误|standarderror)$/)
    const lower = col(/^(?:95)?(?:ci(?:lower|low|l)|lowerci|下限|置信区间下限)$/),
      upper = col(/^(?:95)?(?:ci(?:upper|high|u)|upperci|上限|置信区间上限)$/)
    const min = col(/^(min|minimum|最小值)$/),
      max = col(/^(max|maximum|最大值)$/)
    if (sd < 0 && (lower < 0 || upper < 0)) continue
    for (let i = k + 1; i < rows.length; i++) {
      const r = rows[i] || [],
        val = (j) => (String(r[j] ?? '').trim() !== '' ? Number(r[j]) : NaN)
      const m = val(mean),
        l = val(lower),
        u = val(upper),
        s = val(sd),
        e = val(se),
        size = val(n),
        a = val(min),
        b = val(max)
      const add = (test, observed, expected) => {
        if (evidence.length < 40) evidence.push([i + 1, test, observed, expected])
      }
      if (Number.isFinite(l + u)) {
        checked++
        if (l > u) add('置信区间', l + ' 至 ' + u, '下限 ≤ 上限')
        else if (Number.isFinite(m) && (m < l || m > u)) add('均值与置信区间', m, l + ' 至 ' + u)
      }
      if (!Number.isFinite(s)) continue
      checked++
      if (s < 0) add('标准差', s, '非负')
      if (!(size >= 2 && Number.isInteger(size))) continue
      if (
        Number.isFinite(e) &&
        Math.abs(s / Math.sqrt(size) - e) >
          roundMargin(r[sd]) / Math.sqrt(size) + roundMargin(r[se]) + 1e-10
      )
        add('SE = SD / √n', e, (s / Math.sqrt(size)).toPrecision(6))
      if (Number.isFinite(a + b) && a <= b) {
        const limit =
          (b - a + roundMargin(r[min]) + roundMargin(r[max])) * 0.5 * Math.sqrt(size / (size - 1))
        if (s - roundMargin(r[sd]) > limit) add('样本标准差上界', s, '≤ ' + limit.toPrecision(6))
      }
    }
    break
  }
  if (evidence.length)
    findings.push({
      kind: 1,
      level: 1,
      title: '汇总统计量之间存在差异',
      where: name + ' · 第 ' + evidence[0][0] + ' 行起',
      headers: ['行', '核查项', '表内值', '参考值'],
      rows: evidence,
      detail:
        '按同组、独立、等权观测复核。样本标准差上界由极差和样本量给出，考虑输入精度。最多列出 40 项。',
      ask: '核对区间对象和估计方法，排除不对称区间、加权或聚类标准误。',
    })
  return checked
}
function partitionRows(rows, name) {
  const inferred = /\btest\b|(?:^|_)test(?:_|\.|$)|测试集/i.test(name)
    ? 1
    : /\btrain(?:ing)?\b|(?:^|_)train(?:_|\.|$)|训练集/i.test(name)
      ? 0
      : -1
  for (let start = 0; start < Math.min(15, rows.length); start++) {
    const head = Array.from(rows[start] || [], metricHeader)
    const id = head.findIndex((v) =>
      /^(?:patientid|participantid|subjectid|sampleid|id|患者编号|受试者编号|样本编号)$/.test(v),
    )
    const split = head.findIndex((v) => /^(?:split|partition|dataset|集合|划分|数据集)$/.test(v))
    const fold = head.findIndex((v) => /^(?:fold|foldid|折次)$/.test(v))
    const cohort = head.findIndex((v) => /^(?:cohort|studyid|队列)$/.test(v))
    if (id < 0 || (split < 0 && inferred === -1)) continue
    const entries = []
    for (let j = start + 1; j < rows.length; j++) {
      const row = rows[j],
        token = String(row?.[id] ?? '').trim()
      if (!token || token.length > 256) continue
      const label = metricHeader(row[split])
      const role =
        split < 0
          ? inferred
          : /^(train|training|训练集)$/.test(label)
            ? 0
            : /^(test|testing|测试集)$/.test(label)
              ? 1
              : -1
      if (role < 0) continue
      entries.push([role, token, j + 1, String(row[fold] || ''), String(row[cohort] || '')])
    }
    if (entries.length) return { name, entries, inferred: split < 0 }
  }
}
async function comparePartitions(files, pending) {
  const byId = new Map(),
    pairs = new Map()
  for (const file of files) {
    if (!file.partitionId) continue
    const blob =
      pending.find(([key]) => key === file.partitionId)?.[1] || (await getFile(file.partitionId))
    if (!blob) continue
    for (const { name, entries, inferred } of JSON.parse(await blob.text())) {
      for (const [role, token, row, fold, cohort] of entries) {
        const key = JSON.stringify([token, fold, cohort])
        const seen = byId.get(key) || [new Map(), new Map()]
        if (seen[role].has(name)) continue
        const here = { name, row, inferred }
        seen[role].set(name, here)
        for (const other of seen[1 - role].values()) {
          if (other.name === name) continue
          const [train, test] = role ? [other, here] : [here, other]
          const pair = JSON.stringify([train.name, test.name])
          if (!pairs.has(pair) && pairs.size >= 60) continue
          const rec = pairs.get(pair) || { train, test, count: 0, rows: [] }
          rec.count++
          if (rec.rows.length < 30)
            rec.rows.push([train.row, test.row, fold || '未标明', cohort || '未标明'])
          pairs.set(pair, rec)
        }
        byId.set(key, seen)
      }
    }
  }
  return [...pairs.values()].map(({ train, test, count, rows }) => ({
    kind: 3,
    level: train.inferred || test.inferred ? 1 : 0,
    title: '跨文件或工作表的训练与测试 ID 重叠',
    where: train.name + ' ↔ ' + test.name,
    headers: ['训练行', '测试行', '折次', '队列'],
    rows,
    detail:
      count +
      ' 个 ID 与折次、队列组合重叠，展示前 30 对行号。' +
      (train.inferred || test.inferred ? '部分划分由材料名称推测。' : '划分来自表内标签。'),
    ask: '核对 ID 是否使用同一编码体系、是否为不同人群和交叉验证折次，确认相同受试者是否允许跨集合出现。',
  }))
}
function inspectRows(rows, name) {
  const header = (rows[0] || []).map((x) =>
    String(x)
      .replace(/^\ufeff/, '')
      .trim()
      .toLowerCase(),
  )
  const col = (names) => header.findIndex((x) => names.includes(x))
  const group = col(['组别', '组', 'group', 'arm', '分组'])
  const n = col(['n', '样本量', '样本数', '人数', 'count', 'sample_size'])
  const mean = col(['mean', '均值', '平均值'])
  const items = col(['items', '题数', '题目数'])
  const type = col(['type', 'data_type', '数据类型', '量表类型'])
  const split = col(['split', '集合', '划分', 'dataset', '数据集'])
  const id = col(['patient_id', '患者编号', 'subject_id', '受试者编号', '样本编号', 'sample_id', 'id'])
  const sets = [new Map(), new Map()]
  const foldColumn = col(['fold', 'fold_id', '折次']),
    cohortColumn = col(['cohort', 'study_id', '队列'])
  const findings = [],
    ns = [],
    mismatches = [],
    overlaps = []
  let checked = 0,
    sum = 0,
    parts = 0,
    complete = true,
    totals = 0
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] || []
    if (!r.some((x) => x)) continue
    if (id >= 0 && split >= 0 && r[id]) {
      const which = ['train', 'training', '训练集'].includes(r[split]?.toLowerCase())
        ? 0
        : ['test', 'testing', '测试集'].includes(r[split]?.toLowerCase())
          ? 1
          : -1
      if (which >= 0)
        sets[which].set(JSON.stringify([r[id], r[foldColumn] || '', r[cohortColumn] || '']), i + 1)
    }
    const total = /^(?:total|合计|总计)$/i.test(r[group])
    if (n >= 0 && group >= 0) {
      if (total) {
        if (complete && parts >= 2 && /^\d+$/.test(r[n])) {
          totals++
          if (+r[n] !== sum)
            findings.push({
              kind: 2,
              level: 1,
              title: '样本量合计与分组之和不同',
              where: name + ' · 第 ' + (i + 1) + ' 行',
              detail: parts + ' 个分组人数合计 ' + sum + '，表内总计为 ' + r[n] + '。',
              ask: '确认各组是否互斥、是否涵盖全部样本，以及合计是否按去重人数计算。',
            })
        }
        sum = 0
        parts = 0
        complete = true
      } else if (/^\d+$/.test(r[n]) && r[group]) {
        sum += +r[n]
        parts++
        if (ns.length < 100)
          ns.push({
            location: ' · 第 ' + (i + 1) + ' 行',
            context: r[group] + ' · n = ' + r[n],
            group: groupKey(r[group]),
            n: r[n],
          })
      } else complete = false
    }
    if (
      !total &&
      n >= 0 &&
      mean >= 0 &&
      type >= 0 &&
      /^(?:integer|整数|整数评分|likert)$/i.test(r[type])
    ) {
      const count = items < 0 ? 1 : Number(r[items])
      if (!Number.isInteger(count) || count < 1 || !r[n] || !r[mean]) continue
      try {
        const result = grim(+r[n], r[mean], count)
        checked++
        if (result.includes('不相容')) mismatches.push([i + 1, r[n], r[mean], count, result])
      } catch {
        continue
      }
    }
  }
  if (mismatches.length)
    findings.push({
      kind: 1,
      level: 0,
      title: '整数评分均值与总分粒度不相容',
      where: name + ' · 第 ' + mismatches[0][0] + ' 行起',
      headers: ['行', 'n', '均值', '题数', 'GRIM 复算'],
      rows: mismatches.slice(0, 40),
      detail:
        '共 ' +
        mismatches.length +
        ' 行需要复核，列出前 40 行。按非负整数评分、等权、无缺失、四舍五入计算。',
      ask: '核实有效样本数、题数、权重与报告精度。缺少题数列时按单题计算。',
    })
  for (const [value, line] of sets[0])
    if (sets[1].has(value)) overlaps.push([JSON.parse(value)[0], line, sets[1].get(value)])
  if (overlaps.length)
    findings.push({
      kind: 3,
      level: 0,
      title: '训练集与测试集含相同 ID',
      where: name + ' · ' + header[id],
      headers: ['ID', '训练集记录行', '测试集记录行'],
      rows: overlaps.slice(0, 50),
      detail: overlaps.length + ' 个唯一 ID 同时出现在两个集合，展示前 50 个及各自最后出现的行号。',
      ask: '请核对论文承诺的划分单位和交叉验证折次，确认这些 ID 是否应当相互独立。',
    })
  const scores = checkScores(rows, name, findings),
    stats = checkSummaryStats(rows, name, findings)
  return {
    findings,
    ns,
    summary:
      (scores ? '复算 F1 ' + scores + ' 行。' : '') +
      (stats ? '检查区间或标准差 ' + stats + ' 项。' : '') +
      '识别分组 ' +
      ns.length +
      ' 行，复算合计 ' +
      totals +
      ' 处、GRIM ' +
      checked +
      ' 行，训练 / 测试 ID 各 ' +
      sets[0].size +
      ' / ' +
      sets[1].size +
      ' 个。',
  }
}
function inspectPython(text, name) {
  const lines = text.split(/\r?\n/)
  const evidence = []
  // Mask comments and literals before following simple assignments. Never evaluate submitted code.
  const masked = text.replace(
    /'''[\s\S]*?(?:'''|$)|"""[\s\S]*?(?:"""|$)|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|#[^\n]*/g,
    (m) => m.replace(/[^\n]/g, ' '),
  )
  const scopes = [{ indent: -1, aliases: new Map() }]
  const isTest = (v) =>
    /^(?:x_test|y_test|test_x|test_y|test_data|test_set|xtest|ytest|test_features|test_labels|test)$/i.test(
      v,
    )
  let start = 0,
    buffer = '',
    depth = 0
  for (const [i, line] of masked.split(/\r?\n/).entries()) {
    if (!buffer) start = i
    buffer += line + ' '
    depth += (line.match(/[[({]/g) || []).length - (line.match(/[\])}]/g) || []).length
    if (depth > 0 || /\\\s*$/.test(line)) continue
    const indent = buffer.search(/\S/)
    if (indent < 0) {
      buffer = ''
      continue
    }
    while (scopes.length > 1 && indent <= scopes.at(-1).indent) scopes.pop()
    if (/^\s*(?:async\s+)?(?:def|class)\s/.test(buffer)) scopes.push({ indent, aliases: new Map() })
    const aliases = scopes.at(-1).aliases
    const source = (id) => (aliases.has(id) ? aliases.get(id) : isTest(id) ? id : '')
    for (const part of buffer.split(';')) {
      const assign = part.match(/^\s*([A-Za-z_]\w*)\s*=(?!=)\s*(.*)/)
      const split = part.match(/^\s*([\w,\s]+)\s*=\s*(?:\w+\.)?train_test_split\s*\(/)
      const call = part.match(/\.(?:fit|fit_transform|partial_fit)\s*\(\s*(?:[Xx]\s*=\s*)?([A-Za-z_]\w*)/)
      if (call && source(call[1]))
        evidence.push([
          start + 1,
          lines
            .slice(start, i + 1)
            .join(' ')
            .trim()
            .slice(0, 350),
          source(call[1]),
        ])
      if (split)
        split[1]
          .split(',')
          .map((s) => s.trim())
          .forEach((id, n) =>
            aliases.set(id, n % 2 ? 'train_test_split 第 ' + (start + 1) + ' 行 → ' + id : ''),
          )
      else if (assign) {
        const rhs = assign[2].match(/^([A-Za-z_]\w*)(?:\s*$|\s*\[|\.(?:copy|astype|values|to_numpy)\b)/)
        aliases.set(
          assign[1],
          rhs && source(rhs[1])
            ? (source(rhs[1]) + ' → ' + assign[1] + ' (行 ' + (start + 1) + ')').slice(-400)
            : '',
        )
      }
    }
    buffer = ''
  }
  const findings = evidence.length
    ? [
        {
          kind: 3,
          level: 1,
          title: '拟合输入可能来自测试集',
          where: name + ' · 第 ' + evidence[0][0] + ' 行',
          rows: evidence.slice(0, 50),
          headers: ['行号', '代码原文', '变量来源'],
          detail:
            '静态匹配 ' +
            evidence.length +
            ' 处调用。根据变量名、显式赋值或 train_test_split 返回顺序追踪，未执行代码。',
          ask: '核对变量实际来源、划分顺序及调用路径，确认是否影响独立测试结果。',
        },
      ]
    : []
  return {
    findings,
    summary:
      '静态扫描 ' +
      lines.length +
      ' 行 Python，匹配 ' +
      evidence.length +
      ' 处测试集拟合调用。未执行代码。',
  }
}
