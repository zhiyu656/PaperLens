let workerReady
let sequenceQueue = Promise.resolve()
function sequenceSession() {
  if (!workerReady)
    workerReady = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'assets/references.js'
      script.onerror = () => reject(Error('序列参考库加载失败，请确认 assets 文件完整。'))
      script.onload = () => {
        const url = moduleURL('(' + sequenceWorker.toString() + ')()')
        const worker = new Worker(url)
        URL.revokeObjectURL(url)
        worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(worker))
        worker.onerror = (e) => reject(Error(e.message))
        worker.postMessage({ bank: referenceBank, lines: [] })
      }
      document.head.append(script)
    })
  return workerReady
}
function checkSeries(lines) {
  const run = async () => {
    const worker = await sequenceSession()
    return new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data))
      worker.onerror = (e) => reject(Error(e.message))
      worker.postMessage({ lines })
    })
  }
  const job = sequenceQueue.then(run)
  sequenceQueue = job.catch(() => {})
  return job
}
function collectSeries(rows, name, batch) {
  const part = partitionRows(rows, name)
  if (part) (batch.partitions ??= []).push(part)
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
  if (!width || !rows.length) return
  // Build numeric runs without joining gaps, heading rows or unrelated text cells.
  const cols = new Map()
  const columnEnd = new Map()
  function add(y, first, track, horizontal, delta = 0) {
    if (y.length < 5) return
    if (batch.points + y.length > 1500000 || batch.lines.length >= 16000) {
      batch.limited = true
      return
    }
    const header =
      horizontal || delta
        ? ''
        : String(rows[first - 1]?.[track] || '')
            .trim()
            .toLowerCase()
    const coordinate =
      /^(?:(?:start|end|stop)[ _-]?(?:position|pos|coordinate)?|起始位置|终止位置)$/.test(header)
    const unit = header.match(
      /(?:^|[\s(_/])((?:°|deg)?[cfk]|℃|℉|mg|kg|g|ml|l|mm|cm|m|s|min|h|%|celsius|fahrenheit)\)?$/i,
    )?.[1]
    batch.lines.push({ name, first, track, horizontal, y, delta, coordinate, unit, header: header.slice(0,100) })
    batch.points += y.length
  }
  const rowRuns = []
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    if (!row) continue
    let run = []
    for (let c = 0; c <= row.length; c++) {
      const raw = row[c]
      const val = raw != null && String(raw).trim() !== '' ? Number(raw) : NaN
      if (!Number.isFinite(val)) {
        if (run.length >= 5) rowRuns.push([run, c - run.length, r])
        run = []
        continue
      }
      run.push(val)
      if (!cols.has(c)) cols.set(c, [])
      let values = cols.get(c)
      const prev = columnEnd.get(c)
      if (values.length && r !== prev + 1) {
        add(values, prev + 1 - values.length, c, false)
        values = []
        cols.set(c, values)
      }
      values.push(val)
      columnEnd.set(c, r)
    }
  }
  for (const [c, y] of cols) add(y, columnEnd.get(c) + 1 - y.length, c, false)
  for (const [values, start, row] of rowRuns) add(values, start, row, true)
  for (const [c, y] of cols) {
    if (y.length < 20) continue
    for (const step of [1, 2]) {
      const other = cols.get(c - step)
      if (other?.length === y.length && columnEnd.get(c) === columnEnd.get(c - step)) {
        add(
          y.map((v, i) => v - other[i]),
          columnEnd.get(c) + 1 - y.length,
          c,
          false,
          step,
        )
      }
    }
  }
}
function pointChart(f) {
  if (!f.plot) return ''
  const { values, start, end } = f.plot
  const width = 604,
    left = 50
  const x = (i) => left + (width * i) / (values.length - 1)
  const y = (v) => 87 - 59 * Math.max(-1.3, Math.min(1.3, v))
  const d = values.map((v, i) => x(i).toFixed(2) + ',' + y(v).toFixed(2)).join(' ')
  const title =
    f.method === 'vector'
      ? '顶点'
      : f.method === 'subgroup'
        ? '按组内顺序显示，两端标原行号'
        : '片段内序号'
  return `<div style="margin:14px 0;padding:12px;background:#f5f8fe;border-radius:10px"><strong>逐点偏差</strong>　${f.good} / ${f.n} 点在容差内
    <svg viewBox="0 0 690 190" style="width:100%;display:block" role="img" aria-label="原值减复算值，按各点容差归一化">
    <rect x="50" y="28" width="604" height="118" fill="#e2f3ef"/>
    ${[1, 0, -1].map((k) => '<path stroke="#9ab5c5" d="M50 ' + y(k) + 'h604"/><text x="40" y="' + (y(k) + 5) + '" text-anchor="end" fill="#4d617e">' + k + '</text>').join('')}
    ${f.holdout ? '<path stroke="#8056b3" stroke-dasharray="4 4" d="M' + (left + (width * (f.n - f.holdout - 0.5)) / (f.n - 1)) + ' 7v154"/>' : ''}
    <polyline fill="none" stroke="#195aca" stroke-width="1.5" points="${d}"/>
    ${values.map((v, i) => (Math.abs(v) > 1 ? '<circle fill="#b74917" cx="' + x(i) + '" cy="' + y(v) + '" r="4"/>' : '')).join('')}
    <g fill="#4d617e"><text x="50" y="182">${start}</text><text text-anchor="middle" x="352" y="182">${title}</text><text text-anchor="end" x="654" y="182">${end}</text></g></svg>
    <small>纵轴为观测值减复算值后除以容差。绿色区域为 ±1，超出 ±1.3 的偏差按边界绘制。${f.holdout ? '紫线右侧为尾段复核。' : ''}${values.length < f.n ? '按区间展示绝对偏差最大的点。' : ''}</small></div>`
}
async function numericAudit(batch, report, name, pending) {
  const result = batch.lines.length
    ? await checkSeries(batch.lines)
    : { findings: [], checked: 0, matches: 0, structural: 0 }
  for (const f of result.findings) {
    f.detail = f.detail.replaceAll(' + -', ' − ')
    if (!f.points || !pending) continue
    const points = f.points
    delete f.points
    const values = [],
      csv = ['position,reference_z,observed,predicted,difference,tolerance,within_tolerance,phase,path_x']
    for (const [j, [i, z, v, p, t, x]] of points.entries()) {
      const phase = f.holdout ? (j < f.n - f.holdout ? 'fit' : 'check') : f.n < 20 ? 'short' : 'in_sample'
      csv.push([i, z, v, p, v - p, t, Number(Math.abs(v - p) <= t), phase, x ?? ''].join(','))
      const slot = Math.floor((j * Math.min(points.length, 600)) / points.length)
      if (values[slot] == null || Math.abs((v - p) / t) > Math.abs(values[slot]))
        values[slot] = +((v - p) / t).toPrecision(6)
    }
    f.plot = { values, start: points[0][0], end: points.at(-1)[0] }
    f.csvId = uid()
    pending.push([f.csvId, new Blob([csv.join('\r\n')], { type: 'text/csv;charset=utf-8' })])
  }
  report.findings.push(...result.findings)
  report.summary +=
    ' 检查 ' +
    result.checked +
    ' 段数值，随机序列匹配 ' +
    result.matches +
    ' 段，关联线索 ' +
    result.structural +
    ' 条。'
  if (result.matches > 12 || result.structural > 6)
    report.summary += ' 证据卡展示最长的 12 段匹配和最多 6 条关联，核验明细列出最多 500 段匹配。'
  if (batch.limited) report.summary += ' 达到扫描上限，部分数据未覆盖。'
  if (batch.omitted?.length) report.summary += ' 超出行范围的位置包括 ' + batch.omitted.join('、') + '。'
  return {
    name,
    version: 4,
    checked: result.checked,
    matches: result.matches,
    structural: result.structural,
    limited: batch.limited,
    index: result.index,
  }
}

// Digitize thin, continuous colored traces. Separate hue bands prevent crossing
// traces from being averaged together. Keep pixel coordinates for verification.
function extractTraces(image) {
  const scale = Math.min(1, 1500 / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(image.width * scale)
  canvas.height = Math.floor(image.height * scale)
  const { width, height } = canvas
  if (width < 100 || height < 60) return []
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0, width, height)
  const rgba = ctx.getImageData(0, 0, width, height).data
  const colors = ['红', '橙', '黄绿', '绿', '青', '蓝', '紫', '品红', '黑']
  const tracks = colors.map(() => ({ x: 0, y: [], best: [] }))
  let white = 0
  for (let i = 0; i < rgba.length; i += 16)
    if (rgba[i + 3] < 50 || Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) > 222) white++
  if (white < width * height * 0.1) return []
  for (let x = 0; x < width; x++) {
    const bounds = colors.map(() => [height, -1])
    for (let y = 0; y < height; y++) {
      const i = (y * width + x) * 4
      if (rgba[i + 3] < 80) continue
      const r = rgba[i],
        g = rgba[i + 1],
        b = rgba[i + 2],
        max = Math.max(r, g, b),
        d = max - Math.min(r, g, b)
      let band = 8
      if (d >= 56) {
        const hue = max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d
        band = Math.round(((hue + 6) * 8) / 6) % 8
      } else if (max > 95) continue
      const range = bounds[band]
      range[0] = Math.min(y, range[0])
      range[1] = y
    }
    for (const [k, [first, last]] of bounds.entries()) {
      const t = tracks[k],
        center = (first + last) / 2
      if (
        last < 0 ||
        last - first > Math.max(10, height * 0.04) ||
        Math.abs(center - t.y.at(-1)) > height * 0.35
      ) {
        t.y = []
        continue
      }
      if (!t.y.length) t.x = x
      t.y.push(center)
      if (t.y.length > t.best.length) {
        t.best = t.y
        t.start = t.x
      }
    }
  }
  return tracks
    .flatMap((t, k) => {
      if (t.best.length < Math.max(64, width * 0.25) || Math.max(...t.best) - Math.min(...t.best) < 5)
        return []
      return [{ color: colors[k], start: t.start, scale, width, height, y: t.best }]
    })
    .slice(0, 5)
}
function smoothTrace(y) {
  const radius = Math.max(3, Math.min(30, Math.floor(y.length / 25)))
  return y.map((_, i) => {
    const lo = Math.max(0, i - radius),
      hi = Math.min(y.length, i + radius + 1)
    let sum = 0
    for (let j = lo; j < hi; j++) sum += y[j]
    return sum / (hi - lo)
  })
}
async function inspectGraph(img, item, c, pending) {
  const traces = extractTraces(img)
  if (!traces.length) return
  const id = uid()
  const lines = traces.map((t) => ({
    name: item.name,
    color: t.color,
    horizontal: false,
    track: 0,
    pixels: true,
    first: t.start,
    y: t.y.slice(),
  }))
  const result = await checkSeries(lines)
  for (const f of result.findings) {
    if (f.seqType === 'shift') continue
    f.detail += ' 数据由图片像素轨迹估计。请先核对取线范围和坐标方向。'
    f.level = 1
    f.traceId = id
    if (item.parent) f.sources = [{ id: item.parent, page: item.page }]
    c.findings.push(f)
  }
  pending.push([id, new Blob([JSON.stringify(traces)], { type: 'application/json' })])
  c.traces ??= []
  c.traces.push({
    id,
    name: item.name,
    picture: item.id,
    count: traces.length,
    points: traces.reduce((n, t) => n + t.y.length, 0),
  })
}
async function viewTraces(id) {
  const meta = current.traces.find((t) => t.id === id)
  const traces = JSON.parse(await (await getFile(id)).text())
  const img = await loadPicture(await pictureURL(meta.picture))
  popup(
    '曲线取点 · ' + meta.name,
    `<p>上图覆盖识别出的取点位置，下图显示去除移动平均后的残差。坐标单位为缩放后的像素，原点在左上角。</p>
    <div class="traceGrid"><canvas></canvas><canvas></canvas></div>
    ${choice(
      '曲线颜色',
      'trace',
      traces.map((t) => t.color + '色 · ' + t.y.length + ' 点'),
    )}
    <button id="traceExport" class="primary">导出坐标与残差 CSV</button>`,
    true,
  )
  const [source, delta] = modal.querySelectorAll('canvas')
  const select = modal.querySelector('select')
  function draw() {
    const t = traces[+select.value],
      trend = smoothTrace(t.y)
    const noise = t.y.map((y, i) => y - trend[i])
    source.width = t.width
    source.height = t.height
    const ctx = source.getContext('2d')
    ctx.drawImage(img, 0, 0, t.width, t.height)
    ctx.fillStyle = '#ffd400'
    for (let i = 0; i < t.y.length; i += 3) ctx.fillRect(t.start + i - 1, t.y[i] - 2, 3, 4)
    delta.width = 850
    delta.height = 185
    const d = delta.getContext('2d')
    d.strokeStyle = '#d2d9ea'
    d.beginPath()
    d.moveTo(0, 92)
    d.lineTo(850, 92)
    d.stroke()
    const range = Math.max(1, ...noise.map(Math.abs))
    d.strokeStyle = '#215cef'
    d.beginPath()
    noise.forEach((v, i) => d.lineTo((850 * i) / (noise.length - 1), 92 + (v / range) * 80))
    d.stroke()
    $('#traceExport').onclick = () => {
      const csv = [
        'x_px,y_px,trend_y_px,residual_px,scale',
        ...t.y.map((y, i) => [t.start + i, y, trend[i], noise[i], t.scale].join(',')),
      ]
      download(new Blob([csv.join('\r\n')], { type: 'text/csv' }), 'curve.csv')
    }
  }
  select.onchange = draw
  draw()
}

// Compare whole continuous measurement runs, preserving multiplicity and row provenance.
// Deliberately skip likely identifiers, regularly spaced axes, and all-integer or low-diversity runs.
function measurementRuns9(batch){
  const runs=[]
  let points=0,limited=false
  for(const line of batch.lines){
    const {name,first,track,y,header}=line
    if(line.horizontal||line.delta||line.coordinate||y.length<12)continue
    if(y.length>10000){limited=true;continue}
    if(/(?:^|[\s_-])(?:id|time|index|date|rank|position|timestamp)(?:$|[\s_-])|编号|序号|时间|日期/i.test(header))continue
    if(y.filter(v=>!Number.isInteger(v)).length<y.length/2 || new Set(y).size<Math.max(10,0.7*y.length))continue
    const sorted=[...y].sort((a,b)=>a-b)
    const step=(sorted.at(-1)-sorted[0])/(y.length-1)
    if(sorted.every((v,i)=>Math.abs(v-sorted[0]-i*step)<=1e-7*step))continue
    if(points+y.length>100000||runs.length>=200){limited=true;break}
    let col='',n=track+1
    while(n){col=String.fromCharCode(65+(n-1)%26)+col;n=Math.floor((n-1)/26)}
    runs.push({name,first,col,y})
    points+=y.length
  }
  return {runs,limited}
}
async function compareRuns9(c,pending){
  const seen=new Map(),cards=[]
  let pairs=0,count=0,points=0,missing=0,limited=false
  for(const file of c.files){
    if(!file.runKey)continue
    const blob=pending.find(([key])=>key===file.runKey)?.[1]||await getFile(file.runKey)
    if(!blob){missing++;continue}
    for(const b of JSON.parse(await blob.text())){
      if(points+b.y.length>400000){limited=true;break}
      count++
      points+=b.y.length
      const key=JSON.stringify([...b.y].sort((a,b)=>a-b))
      const a=seen.get(key)
      if(!a){seen.set(key,b);continue}
      pairs++
      if(cards.length>=12)continue
      const positions=new Map(),rows=[]
      for(let i=b.y.length-1;i>=0;i--){
        if(!positions.has(b.y[i]))positions.set(b.y[i],[])
        positions.get(b.y[i]).push(i)
      }
      let moved=0
      for(const [i,v] of a.y.entries()){
        const j=positions.get(v).pop()
        if(i!==j)moved++
        rows.push([a.col+(a.first+i+1),v,b.col+(b.first+j+1),b.y[j],i===j?'相同':'变化'])
      }
      const pos=x=>x.name+' · '+x.col+(x.first+1)+':'+x.col+(x.first+x.y.length)
      const where=pos(a)+' ↔ '+pos(b)
      const title=moved?'两列测量值完全相同，排列顺序有变化':'两列测量值逐行相同'
      if(c.findings.some(f=>f.runMatch&&f.where===where&&f.title===title))continue
      const csvId=uid()
      pending.push([csvId,new Blob([['cell_a,value_a,cell_b,value_b,moved',
        ...rows.map(([x,u,y,v,s])=>[x,u,y,v,Number(s==='变化')].join(','))].join('\r\n')],{type:'text/csv;charset=utf-8'})])
      cards.push({kind:2,level:1,runMatch:true,title,where,csvId,headers:['A 坐标','A 数值','B 坐标','B 数值','相对行序'],
        rows:rows.sort((x,y)=>Number(y[4]==='变化')-Number(x[4]==='变化')).slice(0,20),
        detail:'两段各 '+a.y.length+' 个读入的数值及其出现次数完全相同。相对位置发生变化的有 '+moved+' 个。重复值按出现次序配对，仅用于定位，不能推断样本身份。显示前 20 对，优先列出位置变化。逐点 CSV 保留全部。原文件中的显示精度可能不同。',
        ask:'核实两列是否被描述为独立采集。请排除公开数据复用、共享对照、重新排序及同一数据在不同表中的重复展示。'})
    }
    if(limited)break
  }
  if(c.files.some(f=>f.runKey))c.runSummary='测量列对照覆盖 '+count+' 段，发现 '+pairs+' 组与首次出现列数值相同的记录，最多新增 12 条。'+
    (limited?'达到本案 40 万个数值的上限。':'')+(missing?missing+' 份列记录缺失。':'')
  return cards
}
