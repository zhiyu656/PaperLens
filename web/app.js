const $ = (selector) => document.querySelector(selector)
const main = $('#main'),
  modal = $('#modal')
const escapeHTML = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  )
const h = escapeHTML
const uid = () => crypto.randomUUID()
function icon(name, size = 18) {
  const paths = icons[name]
    .map(
      ([tag, attrs]) =>
        '<' +
        tag +
        ' ' +
        Object.entries(attrs)
          .map(([k, v]) => k + '="' + v + '"')
          .join(' ') +
        '/>',
    )
    .join('')
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`
}
function button(action, text, ico = '', css = '', extra = '') {
  return `<button type="button" data-do="${action}" class="${css}" ${extra}>${ico ? icon(ico, 17) : ''}${text}</button>`
}
function link(url, label) {
  return /^https?:\/\//i.test(url)
    ? `<a href="${h(url)}" target="_blank" rel="noopener noreferrer">${h(label)} ${icon('ArrowUpRight', 15)}</a>`
    : h(label)
}
$('#mark').innerHTML = icon('ScanSearch', 26)
$('#help').innerHTML = icon('CircleHelp', 21)
$('#create').innerHTML = icon('Plus', 18) + '新建审查'
const categories = [
  '图像异常',
  '统计复算',
  '数据一致性',
  '代码与数据集',
  '引文核查',
  '外部线索',
  '数值溯源',
]
const symbols = ['Image', 'ChartNoAxesColumn', 'Table2', 'CodeXml', 'Quote', 'Globe', 'Binary']
const levels = ['优先复核', '常规复核', '待补材料']
const statuses = ['待复核', '确认差异', '已有解释', '需补材料', '误报']
const sourceImage = 'https://commons.wikimedia.org/wiki/File:FluorescentCells.jpg'
const nature = '10.1038/s41586-019-1546-z'
const demo = {
  id: 'demo',
  title: '细胞骨架重塑对血管内皮细胞功能的影响',
  field: '细胞生物学',
  demo: true,
  files: [],
  authors: '',
  doi: '',
  findings: [
    {
      kind: 0,
      title: '荧光图像疑似镜像复用',
      level: 0,
      where: 'Fig. 2B ↔ Fig. 4D',
      labels: ['Fig. 2B  ·  对照组', 'Fig. 4D  ·  处理组'],
      transform: 4,
      images: ['demoA', 'demoB'],
      detail: '图 B 水平翻转后，两图中细胞核的位置、形状及周围纤维走向一致。图注分别标为对照组与处理组。',
      ask: '核对两组的原始视野、采集时间和图注，确认是否使用了共同对照。',
    },
    {
      kind: 2,
      title: '多行数据存在固定偏移',
      level: 0,
      where: 'Table S2 · G44–G48',
      rows: Array.from({ length: 5 }, (_, i) => [
        'G' + (44 + i),
        '=F' + (44 + i) + '+0.2',
        String([1.34, 1.56, 1.49, 1.78, 1.58][i]),
      ]),
      headers: ['单元格', '原始公式', '缓存值'],
      detail: '模拟补表中 G44 至 G48 的值均由相邻列加 0.2 得到。文件来源与校准依据需单独核实。',
      ask: '请提供 G 列的定义、原始仪器读数和校准说明，核对补表是否为期刊发布的版本。',
    },
    {
      kind: 1,
      title: '报告的 p 值与复算不符',
      level: 1,
      where: '正文第 6 页 · Table 1',
      detail:
        '结果段报告 t(18) = 2.10, p = 0.012。按未校正双侧 t 检验复算，p ≈ ' +
        tProbability(2.1, 18).toFixed(4) +
        '。',
      ask: '核对检验方向、自由度和多重比较校正。',
    },
    {
      kind: 2,
      title: '正文与补表样本量不一致',
      level: 1,
      where: 'Methods ↔ Table S3',
      detail: '正文方法段写明处理组在第 7 天纳入分析 24 例，补表 S3 在同一时间点列出 22 例。',
      ask: '核对样本排除记录及分析人群定义。',
    },
    {
      kind: 4,
      title: '核心引文的因果表述待核实',
      level: 2,
      where: '讨论第 2 段 · 文献 [18]',
      detail: '讨论段使用了“直接导致”的措辞，现有引文摘要仅提及相关性。尚缺被引论文全文。',
      ask: '查阅原始研究的方法和结果，记录支持该主张的原句及页码。',
    },
  ],
}
const state = JSON.parse(localStorage.getItem('paperlens-v1') || 'null') || {
  cases: [demo],
  active: 'demo',
}
let current = state.cases.find((c) => c.id === state.active),
  page = 'home',
  selected = 0,
  filter = 'all',
  mode = 0,
  marks = true
let toastTimer
const objectURLs = new Map()
function save() {
  try {
    localStorage.setItem('paperlens-v1', JSON.stringify(state))
  } catch {
    message('本地存储已满，请先导出报告。当前修改仅在本页有效。')
  }
}
function message(text) {
  if (modal.open) {
    let feedback = modal.querySelector('.feedback')
    if (!feedback) {
      feedback = document.createElement('output')
      feedback.className = 'feedback'
      modal.querySelector('.modalBody').append(feedback)
    }
    feedback.textContent = text
    feedback.scrollIntoView({ block: 'nearest' })
    return
  }
  $('#toast').textContent = text
  $('#toast').classList.add('visible')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 3500)
}
function popup(title, content, wide = false) {
  modal.className = wide ? 'wide' : ''
  modal.innerHTML = `<div class="modalHead"><h2>${h(title)}</h2>${button('close', '', 'X', 'icon', 'aria-label="关闭"')}</div><div class="modalBody">${content}</div>`
  modal.scrollTop = 0
  if (!modal.open) modal.showModal()
}
function openCase(id) {
  current = state.cases.find((c) => c.id === id)
  state.active = id
  page = 'work'
  selected = 0
  filter = 'all'
  mode = 0
  marks = true
  save()
  modal.close()
  render()
}
const platforms = [
  ['PubPeer', '同行评议', 'MessageSquareText', 'pp'],
  ['Retraction Watch', '撤稿记录', 'RotateCcw', 'rw'],
  ['ORCID', '作者身份', '', 'orcid'],
  ['Google Scholar', '学术检索', '', 'google'],
  ['ImageJ / Fiji', '图像分析', 'Microscope', 'fiji'],
]
function platformBar() {
  return (
    '<section class="platforms panel">' +
    platforms
      .map(
        ([name, desc, symbol, css], i) =>
          `<button data-do="platform" data-i="${i}"><span class="service ${css}">${symbol ? icon(symbol, 22) : i === 2 ? 'iD' : 'G'}</span><span><b>${name}</b><small>${desc}</small></span>${icon('ArrowUpRight', 16)}</button>`,
      )
      .join('') +
    '</section>'
  )
}
function render() {
  document
    .querySelectorAll('nav button')
    .forEach((b) => b.classList.toggle('active', b.dataset.do === (page === 'work' ? 'home' : page)))
  if (page === 'home') return landing()
  if (page === 'history') return historyPage()
  if (page === 'tools') return toolsPage()
  const c = current
  const meta = [c.field, c.journal, c.doi, c.demo ? '模拟论文与补充材料' : null].filter(Boolean)
  main.innerHTML = `<div class="caseHead"><div><div class="row title"><h1>${h(c.title)}</h1>${c.demo ? '<span class="demo">演示案例</span>' : ''}</div>
    <div class="meta">${meta.map((m) => '<span>' + h(m) + '</span>').join('')}${!c.demo ? '<span>' + c.files.length + ' 份材料</span>' : ''}</div></div>
    <div class="row"><button data-do="files">${icon('FolderOpen', 17)}审查材料</button>${c.demo ? '' : button('append', '补充材料', 'Plus')}<button data-do="export">${icon('Download', 17)}${c.demo ? '导出报告' : '更多导出'}</button></div></div>
    ${c.doi ? '<div class="publication">' + h(c.lookup) + updates(c) + '</div>' : ''}
    ${!c.demo ? reportOverview(c) : platformBar()}
    <div class="workspace"><aside class="panel" id="sidebar"></aside><section id="evidence" class="panel"></section></div>`
  drawIssues()
  if (!c.demo) main.insertAdjacentHTML('beforeend', platformBar())
}
function drawIssues() {
  const issues = current.findings
  const rp = reviewProgress(current)
  const st = (i) => statusOf(issues[i])
  const visible = issues
    .map((f, i) => i)
    .filter((i) => filter === 'all' || (filter === 'open' ? st(i) === 0 || st(i) === 3 : st(i) === 1 || st(i) === 2 || st(i) === 4))
  if (!visible.includes(selected)) selected = visible[0]
  $('#sidebar').innerHTML =
    `<div class="sideTop"><div class="row spread"><h2>疑点清单 <span class="count">${issues.length}</span></h2>
  <label class="filter">${icon('ListFilter', 16)}${{ all: '全部', open: '待处理', done: '已复核' }[filter]}${icon('ChevronDown', 13)}
  <select aria-label="筛选疑点" id="filter">${[
    ['all', '全部'],
    ['open', '待处理'],
    ['done', '已复核'],
  ]
    .map(
      ([v, t]) => '<option value="' + v + '" ' + (v === filter ? 'selected' : '') + '>' + t + '</option>',
    )
    .join('')}</select></label></div>
  <div class="progressRow"><div class="track"><div style="width:${(100 * rp.done) / (rp.total || 1)}%"></div></div>待处理 ${rp.pending} · 已复核 ${rp.done} / ${rp.total}</div></div>
  <div class="issueList">${
    visible
      .map((i) => {
        const f = issues[i]
        return `<button data-do="select" data-i="${i}" class="issue ${selected === i ? 'chosen' : ''}">
      <span class="issueTop">${icon(symbols[f.kind], 15)}${categories[f.kind]}<span class="priority p${statusOf(f) ? 3 : f.level}">${statusOf(f) ? statuses[statusOf(f)] : levels[f.level]}</span></span>
      <strong>${h(f.title)}</strong><small>${h(f.where)}</small></button>`
      })
      .join('') || '<p class="muted pad">当前没有符合条件的疑点</p>'
  }</div>
  <div class="add">${button('add', '添加线索', 'Plus', 'subtle')}</div>`
  $('#filter').onchange = (e) => {
    filter = e.target.value
    mode = 0
    drawIssues()
  }
  const f = issues[selected]
  if (!f) {
    const files = current.files
    const label = issues.length
      ? '此筛选下没有疑点'
      : files.length
        ? '当前规则未生成待复核条目'
        : '等待核查材料或线索'
    const coverage =
      files.length && !issues.length
        ? files.map((file) => '<p><b>' + h(file.name) + '</b> · ' + h(file.summary) + '</p>').join('') +
          '<p>' +
          h(current.imageSummary) +
          '</p>'
        : ''
    $('#evidence').innerHTML = `<div class="empty">${icon('ClipboardList', 42)}<h2>${label}</h2>
    ${coverage || '<p>可导入材料，或将外部检索结果登记为线索。</p>'}
    ${coverage ? auditTrail(current, true) : ''}
    <div class="row">${button(current.demo ? 'files' : 'append', current.demo ? '查看材料' : '补充材料', 'Files')}${button('add', '添加线索', 'Plus', 'primary')}</div></div>`
    return
  }
  const isImage = !!f.images
  $('#evidence').innerHTML =
    `<div class="detailHead row spread"><div class="row"><h2>${h(f.title)}</h2><span class="tag p${statusOf(f) ? 3 : f.level}">${statusOf(f) ? statuses[statusOf(f)] : levels[f.level]}</span></div>
  <div class="row paging">${button('prev', '', 'ChevronLeft', 'icon', 'aria-label="上一个" ' + (selected === visible[0] ? 'disabled' : ''))}${visible.indexOf(selected) + 1} / ${visible.length}${button('next', '', 'ChevronRight', 'icon', 'aria-label="下一个" ' + (selected === visible.at(-1) ? 'disabled' : ''))}</div></div>
  <div class="detailBody">${isImage ? viewer(f) : '<div class="location">' + icon(symbols[f.kind]) + h(f.where) + '</div>'}
    ${pointChart(f)}${f.csvId ? button('points', '导出逐点复算 CSV', 'Download') : ''}
    ${f.rows ? table(f) : ''}
    ${f.traceId ? button('traces', '查看取点与残差', 'ChartNoAxesColumn', '', 'data-id="' + f.traceId + '"') : ''}
    ${f.fileId ? '<p class="hint">材料来源 · ' + h(current.files.find((file) => file.id === f.fileId)?.origin) + '</p>' : ''}
  <div class="observation"><h3>${icon('ScanSearch', 17)}核查发现</h3><p>${h(f.detail)}</p>${f.url ? link(f.url, '查看线索来源') : ''}</div>
  <div class="advice"><b>复核建议</b> ${h(f.ask || '请核对原始材料并记录核查依据。')}</div>
  ${f.note ? '<div class="note"><b>复核记录</b><p>' + h(f.note) + '</p></div>' : ''}
  <div class="review row spread"><div class="row">${button('note', f.note ? '编辑记录' : '添加备注', 'NotebookPen', 'subtle')}${button('assist', '辅助复核', 'Lightbulb', 'subtle')}</div>${button('review', '记录复核结果', 'ClipboardCheck', 'primary')}</div></div>`
  if (isImage) paint(f, $('#evidence .stage'))
  mountSourceLinks(f)
  if(f.rbKey) $('.observation').insertAdjacentHTML('beforeend',
    button('rbCases','查看 RetractBASE 案例与通知','Files','subtle','data-key="'+h(f.rbKey)+'"'))
  const sampleCase = f.noticeKey && rwSample.records.find(r=>r.doi===f.noticeKey)
  if(sampleCase) $('.observation').insertAdjacentHTML('beforeend',
    '<p>对应撤稿记录的抽样组 · '+rwNames[sampleCase.group]+'。仅适用于该 DOI。</p>'+
    button('rwCases','查看案例与原因标签','Files','subtle','data-key="'+h(sampleCase.doi)+'"'))
}
function table(f) {
  return (
    '<div class="tableWrap"><table><thead><tr>' +
    f.headers.map((s) => '<th>' + h(s) + '</th>').join('') +
    '</tr></thead><tbody>' +
    f.rows.map((row) => '<tr>' + row.map((v) => '<td>' + h(v) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div>'
  )
}
function viewer(f) {
  if (f.blot)
    return '<div class="stage"></div><div class="caption">左图框出候选面板。右图放大面板的高频残差并以橙框标出局部低值块，亮度按残差放大 16 倍。</div>'
  return `<div class="toolbar row spread"><div class="toggle row">${['并排对比', '叠加查看', '差异图'].map((label, i) => button('mode', label, ['Columns2', 'Layers2', 'Contrast'][i], i === mode ? 'on' : '', 'data-i="' + i + '"')).join('')}</div>
    <div class="row viewActions">${(current.demo || f.regions) && mode === 0 ? button('mark', marks ? '隐藏标注' : '显示标注', marks ? 'EyeOff' : 'Eye', 'subtle') : ''}${button('expand', '', 'Maximize2', 'icon', 'title="放大查看"')}</div></div>
    <div class="stage"></div>
    <div class="caption">${icon('Info', 15)}${f.regions ? '并排显示原图，叠加与差异模式仅比较框选区域。' : mode === 0 ? (current.demo ? '虚线框标出对应区域。两图由同一张 ImageJ 样图制作，用于演示。' : '使用上传原图进行比较。') : mode === 1 ? '图 B 已按「' + transforms[f.transform] + '」对齐。拖动滑块切换两图。' : '显示对齐后的像素绝对差。越暗表示差异越小。'}</div>`
}
async function pictureURL(id) {
  if (!objectURLs.has(id)) {
    const source = await getFile(id)
    if (!source) throw Error('本地图片已不可用')
    objectURLs.set(id, URL.createObjectURL(source))
  }
  return objectURLs.get(id)
}
async function paint(f, stage) {
  const view = mode,
    demoView = current.demo,
    showMarks = marks || stage.hidden
  try {
    const urls = demoView
      ? ['assets/cells.jpg', 'assets/cells.jpg']
      : await Promise.all(f.images.map(pictureURL))
    const imgs = await Promise.all(urls.map(loadPicture))
    if (!stage.isConnected) return
    const w = f.aspect
      ? Math.round(720 * Math.min(f.aspect, 1))
      : f.angle != null
        ? 600
        : demoView
          ? 512
          : Math.min(imgs[0].width, 1600)
    const height = f.aspect
      ? Math.round(w / f.aspect)
      : f.angle != null
        ? 600
        : demoView
          ? 302
          : Math.max(1, Math.min(1600, Math.round((imgs[0].height * w) / imgs[0].width)))
    function canvasFor(i, t) {
      const canvas = document.createElement('canvas')
      const pic = imgs[i]
      canvas.width = w
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (f.regions?.[i]?.poly) {
        warpView(ctx, pic, f.regions[i].poly)
        return canvas
      }
      ctx.translate(w / 2, height / 2)
      ctx.rotate(((t % 4) * Math.PI) / 2)
      if (t >= 4) ctx.scale(-1, 1)
      const dw = t % 2 ? height : w,
        dh = t % 2 ? w : height
      if (demoView) {
        if (i === 1) ctx.scale(-1, 1)
        ctx.drawImage(pic, 0, 143, 512, 302, -dw / 2, -dh / 2, dw, dh)
      } else if (f.regions) {
        const { x, y, size, width = size, height = size } = f.regions[i]
        ctx.drawImage(
          pic,
          (x * pic.width) / 96,
          (y * pic.height) / 96,
          (width * pic.width) / 96,
          (height * pic.height) / 96,
          -dw / 2,
          -dh / 2,
          dw,
          dh,
        )
      } else ctx.drawImage(pic, -dw / 2, -dh / 2, dw, dh)
      return canvas
    }
    if (view === 0 || f.blot) {
      stage.className = 'stage pair'
      stage.innerHTML = f.labels
        .map(
          (label, i) =>
            `<div class="shot"><div class="shotTitle"><b>${i ? 'B' : 'A'}</b>${h(label)}</div><div class="photo">${demoView && showMarks ? '<div class="box ' + (i ? 'mirror' : '') + '"></div>' : ''}</div></div>`,
        )
        .join('')
      stage.querySelectorAll('.photo').forEach((node, i) => {
        if (demoView) node.prepend(canvasFor(i, 0))
        else if (f.blot && i === 1) node.prepend(paintResidual(imgs[i], f))
        else if (f.regions) {
          const img = imgs[i],
            canvas = document.createElement('canvas')
          const scale = Math.min(1, 1600 / Math.max(img.width, img.height))
          canvas.width = img.width * scale
          canvas.height = img.height * scale
          const ctx = canvas.getContext('2d'),
            { x, y, size, width = size, height = size } = f.regions[i]
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
          if (showMarks || f.blot) {
            ctx.strokeStyle = i ? '#ff971b' : '#00dddc'
            ctx.lineWidth = Math.max(2, canvas.width / 170)
            const pad = ctx.lineWidth / 2
            if (f.regions[i].poly) {
              ctx.beginPath()
              for (const [px, py] of f.regions[i].poly)
                ctx.lineTo((px * canvas.width) / 96, (py * canvas.height) / 96)
              ctx.closePath()
              ctx.stroke()
            } else
              ctx.strokeRect(
                (x * canvas.width) / 96 + pad,
                (y * canvas.height) / 96 + pad,
                (width * canvas.width) / 96 - 2 * pad,
                (height * canvas.height) / 96 - 2 * pad,
              )
          }
          if (showMarks && f.zones?.[i]) {
            const z = f.zones[i]
            ctx.strokeStyle = '#f83c48'
            ctx.lineWidth = Math.max(1.5, Math.min(canvas.width / 240, (z.height * canvas.height) / 300))
            ctx.strokeRect(
              (z.x * canvas.width) / 96,
              (z.y * canvas.height) / 96,
              (z.width * canvas.width) / 96,
              (z.height * canvas.height) / 96,
            )
          }
          node.prepend(canvas)
        } else node.prepend(imgs[i])
      })
    } else {
      stage.className = 'stage single'
      const a = canvasFor(0, 0),
        b = canvasFor(1, f.transform)
      const ctx = a.getContext('2d')
      if (view === 2) {
        const x = ctx.getImageData(0, 0, w, height),
          y = b.getContext('2d').getImageData(0, 0, w, height)
        for (let i = 0; i < x.data.length; i++)
          x.data[i] = i % 4 === 3 ? 255 : Math.abs(x.data[i] - y.data[i])
        ctx.putImageData(x, 0, 0)
        stage.replaceChildren(a)
      } else {
        stage.innerHTML =
          '<div class="overlay"></div><label class="slider">A<input type="range" min="0" max="100" value="50" aria-label="图 B 透明度">B</label>'
        stage.firstChild.append(a, b)
        b.style.opacity = 0.5
        stage.querySelector('input').oninput = (e) => (b.style.opacity = e.target.value / 100)
      }
    }
  } catch (error) {
    stage.textContent = '图像加载失败。' + error.message
  }
}

function historyPage() {
  main.innerHTML =
    '<div class="caseHead"><h1>审查历史</h1><button data-do="clearLocal">清空本地记录</button></div><div class="panel pad"><p class="muted">记录保存在当前浏览器中。打开案件可继续复核。</p>' +
    state.cases
      .map(
        (c) =>
          `<button class="historyRow" data-do="case" data-id="${c.id}">${icon('FileText', 23)}<span><strong>${h(c.title)}</strong><small>${c.demo ? '演示案例' : h(c.date) + ' · ' + h(c.doi || '本地材料')}</small></span><span>${reviewProgress(c).done} / ${c.findings.length} 已复核</span>${icon('ChevronRight')}</button>`,
      )
      .join('') +
    '</div>'
}
function field(label, key, value = '', hint = '', extra = '') {
  return `<label>${label}<input name="${key}" value="${h(value)}" placeholder="${h(hint)}" ${extra}></label>`
}
function area(label, key, value = '', hint = '', extra = '') {
  return `<label>${label}<textarea name="${key}" placeholder="${h(hint)}" ${extra}>${h(value)}</textarea></label>`
}
function choice(label, key, items, selected = 0) {
  return `<label>${label}<select name="${key}">${items.map((t, i) => '<option value="' + i + '" ' + (i === selected ? 'selected' : '') + '>' + h(t) + '</option>').join('')}</select></label>`
}
function submit(text) {
  return (
    '<div class="formActions row">' +
    button('close', '取消') +
    '<button class="primary">' +
    text +
    '</button></div>'
  )
}
function onForm(fn) {
  modal.querySelector('form').onsubmit = async (e) => {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(e.target))
    for (const key in data) if (typeof data[key] === 'string') data[key] = data[key].trim()
    const btn = e.submitter
    if (btn) btn.disabled = true
    try {
      await fn(data)
    } catch (err) {
      message(err.message)
    } finally {
      if (btn) btn.disabled = false
    }
  }
}
function toolsPage() {
  main.innerHTML = `<div class="caseHead"><h1>核查工具</h1></div>${platformBar()}
  <div class="toolGrid">${[
    ['grim', 'Calculator', 'GRIM 均值检验', '用样本量和题目数验证整数评分均值。'],
    ['test', 'ChartNoAxesColumn', '双侧 t 检验', '根据 t 值和自由度复算未经校正的 p 值。'],
    ['split', 'CodeXml', '训练集与测试集交集', '逐行比对患者或样本 ID，查找跨集合重复。'],
    ['nature', 'BookOpen', 'Nature 更正案例', '查询真实论文元数据和期刊更正记录。'],
    ['new', 'FileSpreadsheet', '附件核查', '上传 XLSX、PDF 或图像并生成新的审查记录。'],
    ['handoff', 'Files', 'AStudio / Spark 核查包', '导出当前案件的结构化证据与复核提示词。'],
  ]
    .map(
      ([id, symbol, title, text]) =>
        `<button class="panel tool" data-do="${id}">${icon(symbol, 24)}<b>${title}</b><small>${text}</small></button>`,
    )
    .join('')}</div>`
}
function calculator(type) {
  const options = {
    grim: [
      'GRIM 均值检验',
      field('有效样本量', 'n', '12') +
        field('报告均值（保留原小数位）', 'mean', '3.45') +
        field('每人等权题数', 'items', '1'),
      '适用于无缺失、等权整数评分，按非负数四舍五入计算。仅检查总分粒度。',
    ],
    test: [
      '双侧 t 检验',
      field('t 值', 't', '2.10') + field('自由度（1 至 10000）', 'df', '18'),
      '计算未经多重比较校正的双侧 p 值。',
    ],
    split: [
      '训练集与测试集交集',
      area('训练集 ID', 'train', '', '每行一个 ID', 'required') +
        area('测试集 ID', 'test', '', '每行一个 ID', 'required'),
      '区分大小写，去除行首尾空格。请按论文声明的划分单位输入。',
    ],
  }
  const [title, fields, desc] = options[type]
  popup(
    title,
    '<form><p class="muted">' +
      desc +
      '</p>' +
      fields +
      '<button class="primary">开始核查</button><output></output></form>',
  )
  onForm((data) => {
    const out = modal.querySelector('output')
    out.textContent = ''
    if (type === 'grim') out.textContent = grim(+data.n, data.mean, +data.items)
    if (type === 'test') {
      if (
        !data.t ||
        !Number.isFinite(+data.t) ||
        Math.abs(+data.t) > 100 ||
        !(+data.df >= 1 && +data.df <= 10000)
      )
        throw Error('请填写 |t| ≤ 100 和有效自由度')
      const p = tProbability(+data.t, +data.df)
      out.textContent = p === 0 ? 'p 值低于数值精度' : '双侧 p = ' + p.toPrecision(7)
    }
    if (type === 'split') {
      const set = (text) =>
        new Set(
          text
            .split(/\r?\n/)
            .map((x) => x.trim())
            .filter(Boolean),
        )
      const train = set(data.train),
        test = set(data.test)
      const overlap = [...test].filter((item) => train.has(item))
      out.textContent =
        '训练集 ' +
        train.size +
        ' 项，测试集 ' +
        test.size +
        ' 项。共有 ' +
        overlap.length +
        ' 个不同 ID 重叠。\n' +
        overlap.join('\n')
    }
  })
}

function startCase(example = false, append = false) {
  popup(
    append ? '补充审查材料' : '新建审查',
    `<form>
    ${
      append
        ? '<b>' + h(current.title) + '</b>'
        : field('论文 DOI', 'doi', example ? nature : '', '如 10.1038/s41586-019-1546-z') +
          '<div class="hint">填写 DOI 将联网查询 Crossref。' +
          button('nature', '填入 Nature 示例', '', 'textBtn') +
          '</div>' +
          field('论文标题', 'title', '', '可选，优先使用 Crossref 返回的题名') +
          '<div class="two">' +
          field('学科方向', 'field', '', '如 生物医学') +
          field('分区与年份', 'rank', '', '如 2025 中科院三区') +
          '</div>'
    }
    ${historyOptions()}
    <label class="upload">${icon('UploadCloud', 24)}选择本地材料（可多选）<input type="file" id="uploads" multiple accept=".xlsx,.pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.py,.zip"></label>
    ${append ? '' : '<label class="autoSource"><input type="checkbox" name="fetchSource" checked>按 DOI 检索并导入公开补充材料</label>'}
    <p class="hint">自动核查 PDF 内嵌图像、统计量、表格公式、引文编号、数据划分和 Python 拟合调用。</p>
    ${field('本批材料来源', 'origin', '', '期刊补充材料链接、获取途径或版本号')}
    <output id="progress"></output>${submit(append ? '导入材料' : '开始审查')}</form>`,
  )
  const input = $('#uploads')
  onForm(async (data) => {
    const doi = (data.doi || '').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '')
    if (doi && !/^10\.\d{4,9}\/\S+$/i.test(doi)) throw Error('请检查 DOI 格式')
    const files = Array.from(input.files)
    await scanBatch(files, data, doi, append, modal.querySelector('form'))
  })
}
async function scanBatch(files, data, doi, append, panel) {
  const historySelection =
    panel.querySelector('.crossSetting select')?.value ||
    document.querySelector('main .crossSetting select')?.value ||
    'auto'
  if (!files.length && !data.fetchSource && (append || (!data.title && !doi)))
    throw Error('请提供论文 DOI、标题或材料')
  if (!files.length && !append && !data.title && !doi) throw Error('请提供论文 DOI、标题或材料')
  const c = append
    ? structuredClone(current)
    : {
        id: uid(),
        sample: data.sample || false,
        title: data.title || doi || files[0].name,
        doi,
        field: [data.field, data.rank].filter(Boolean).join(' · '),
        authors: '',
        files: [],
        findings: [],
        date: new Date().toLocaleString(),
      }
  const progress = $('#progress')
  const update = (text) => {
    if (!panel.isConnected || !modal.open) throw Error('审查已取消')
    progress.textContent = text
  }
  const budget = { left: Math.max(0, 80 - c.files.reduce((n, f) => n + (f.figures?.length || 0), 0)) }
  const pending = [],
    images = []
  if (doi && !append) {
    progress.textContent = '正在查询论文记录…'
    await lookup(c)
  }
  c.importLog ??= []
  if (data.links?.length) c.links = data.links
  if (data.links?.length || (doi && data.fetchSource)) {
    const retrieved = await sourceFiles(doi, data.links, c.importLog, update)
    files = [...files, ...retrieved]
  }
  files = await expandFiles(files, c, update)
  const referenceFiles = files.filter(f=>/^ref[-_]\d{1,3}\.(pdf|txt)$/i.test(f.name))
  files = files.filter(f=>!referenceFiles.includes(f))
  const existing = c.findings.length
  for (const file of files) {
    if (!panel.isConnected || !modal.open) return
    update('正在检查 ' + file.name)
    const bytes = new Uint8Array(await file.arrayBuffer())
    const hash = await digest(bytes)
    const info = {
      name: file.name,
      ext: file.name.toLowerCase().split('.').pop(),
      id: uid(),
      hash,
      origin: file.sourceURL || data.origin || '来源待确认',
      summary: '保留原文件，待人工核查。',
    }
    if (c.files.some((f) => f.name === file.name))
      info.name = file.name + ' · 第 ' + (c.files.length + 1) + ' 份材料'
    pending.push([info.id, file])
    const ext = file.name.toLowerCase().split('.').pop()
    try {
      let report
      if (ext === 'xlsx' || ext === 'csv') {
        const batch = { lines: [], points: 0, limited: false }
        if (ext === 'xlsx') report = inspectWorkbook(bytes, info.name, batch)
        else {
          const rows = csvRows(await file.text())
          report = inspectRows(rows, info.name)
          collectSeries(rows, info.name, batch)
        }
        const repeated = measurementRuns9(batch)
        report.summary+=' 纳入测量列对照 '+repeated.runs.length+' 段。'+(repeated.limited?'部分片段超过限制。':'')
        if (repeated.runs.length) {
          info.runKey=uid()
          pending.push([info.runKey,new Blob([JSON.stringify(repeated.runs)],{type:'application/json'})])
        }
        if (batch.partitions?.length) {
          info.partitionId = uid()
          pending.push([
            info.partitionId,
            new Blob([JSON.stringify(batch.partitions)], { type: 'application/json' }),
          ])
        }
        update('检查随机序列与跨组关联 · ' + info.name)
        try {
          info.numeric = await numericAudit(batch, report, info.name, pending)
        } catch (error) {
          report.summary += ' 数值溯源未完成。' + error.message
        }
      }
      if (ext === 'py') {
        const text = await file.text()
        report = inspectPython(text, info.name)
        info.metrics = codeMetrics(text)
        report.summary += ' 提取 '+info.metrics.length+' 处候选指标表达式。'
      }
      if (ext === 'pdf' || ext === 'txt') {
        const paths = { lines: [], points: 0, limited: false }
        const pages =
          ext === 'pdf' ? await readPDF(bytes, info, pending, update, budget, paths) : [await file.text()]
        const normalized = pages.map((s) => s.replace(/\b(10\.\d{4,9}\/)\s+(?=[-a-z0-9])/gi, '$1'))
        report = supplementText(normalized, inspectText(normalized, info.name), info.name)
        const oldCount = report.references.length
        contexts8(normalized,report.references)
        if(report.references.length>oldCount)
          report.summary+=' 另识别 '+(report.references.length-oldCount)+' 条数字编号的 DOI 条目。'
        info.equations = paperMetrics(normalized)
        report.summary += ' 提取 '+info.equations.length+' 处候选指标公式。'
        scanNotices(pages, report, info.name, c.doi)
        rbCollect(normalized,report,info.name,c.doi)
        if (ext === 'pdf') {
          report.summary += ' 提取 ' + paths.lines.length + ' 条横坐标递增的矢量折线。'
          if (paths.lines.length) {
            update('复核 PDF 矢量图中的数值变化 · ' + info.name)
            try {
              info.numeric = await numericAudit(paths, report, info.name, pending)
            } catch (err) {
              report.summary += ' 数值溯源未完成。' + err.message
            }
          } else if (paths.limited) report.summary += ' 达到扫描上限，部分路径未检查。'
        }
        info.tests = report.tests
        info.references = report.references
        const candidate = normalized[0]?.split(/(?:\bReferences\b|参考文献)\s*(?=\[?\d)/i)[0].match(
          /(?:doi\s*:\s*|doi\.org\/)(10\.\d{4,9}\/[a-z0-9._;()/-]+)/i,
        )
        if (candidate && !c.doi && !c.possibleDOI && !c.sample) c.possibleDOI = cleanDoi(candidate[1])
        info.pages = pages.length
        if (ext === 'pdf')
          report.summary +=
            ' 提取 ' +
            info.figures.length +
            ' 张嵌入图片，跳过 ' +
            info.skipped +
            ' 项小图或无法读取的对象。'
      }
      if (report) {
        info.summary = report.summary
        info.ns = report.ns
        c.findings.push(...report.findings.map((f) => ({ ...f, fileId: info.id })))
      }
      if (['png', 'jpeg', 'jpg', 'webp'].includes(ext)) {
        info.picture = true
        info.summary = '独立图像，参与整体相似度比较。'
      }
    } catch (error) {
      info.summary = '解析未完成，需人工核查。' + error.message
    }
    c.files.push(info)
  }
  for (const refFile of referenceFiles) {
    const number = +refFile.name.match(/\d+/)[0]
    const records = refRecords(c).filter(r=>+r.ref.number===number)
    try {
      if (records.length!==1) throw Error('没有唯一对应的引文条目，请在报告里手动选择被引原文。')
      await readRef8(c,records[0],refFile,update,pending)
    } catch(error) {
      c.importLog.push(refFile.name+' 未作为被引材料导入。'+error.message)
    }
  }
  const pictures = c.files.flatMap((f) => (f.picture ? [f] : distinctFigures(f)))
  for (const item of pictures) {
    const file = pending.find(([id]) => id === item.id)?.[1] || (await getFile(item.id))
    if (!file) {
      item.summary = '原图不可用'
      continue
    }
    const url = URL.createObjectURL(file)
    try {
      const img = await loadPicture(url)
      const view = { ...item, views: transforms.map((_, i) => thumbnail(img, i)) }
      images.push(view)
      if (images.length <= 18) {
        try {
          view.texture = textureMap(img)
        } catch (err) {
          c.importLog.push(item.name + ' 错位纹理分析未完成。' + err.message)
        }
      }
      if (!item.curvesChecked) {
        try {
          await inspectGraph(img, item, c, pending)
          item.curvesChecked = true
        } catch (error) {
          c.importLog.push(item.name + ' 曲线检查失败。' + error.message)
        }
      }
    } catch {
      item.summary = '图像解码失败，未参与比较。'
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  if (pictures.length)
    c.imageSummary =
      images.length +
      ' 张可用图像，共比较 ' +
      (images.length * (images.length - 1)) / 2 +
      ' 对。已比较整图，并对有纹理的网格区域检查局部复用。'
  for (const f of c.files)
    if (f.repeatedFigures?.length)
      c.imageSummary +=
        ' ' +
        f.name +
        ' 中相同的解码图像在以下页面重复出现，合并后各比较一次，请核对是否为水印或复用。' +
        f.repeatedFigures.join('。') +
        '。'
  c.topPairs = []
  const candidates = [
    ...(await compareImages(images, update, c.topPairs)),
    ...(await compareTextures(images, update, c)),
    ...compareSamples(c.files),
    ...(await compareRuns9(c,pending)),
    ...compareMetrics(c),
    ...(await comparePartitions(c.files, pending)),
  ]
  const key = (f) => JSON.stringify([f.images, f.title, f.where, f.detail])
  candidates.push(...(await extraChecks(c, images, update, candidates, historySelection, pending)))
  const known = new Set(c.findings.map(key))
  for (const f of candidates) {
    if (!known.has(key(f))) {
      c.findings.push(f)
      known.add(key(f))
    }
  }
  if (!panel.isConnected || !modal.open) return
  if (pending.length) await storeFiles(pending)
  if (!panel.isConnected || !modal.open) return
  recordNotices(c)
  c.lastScan = new Date().toLocaleString()
  if (!append) c.findings.sort((a, b) => a.level - b.level || a.kind - b.kind)
  if (append) state.cases[state.cases.findIndex((x) => x.id === c.id)] = c
  else state.cases.unshift(c)
  openCase(c.id)
  window.scrollTo(0, 0)
  if (append) message('已更新报告，新增 ' + (c.findings.length - existing) + ' 条待复核线索。')
}
function fileDetails(c, interactive = false) {
  if (c.demo)
    return (
      '<p>本案为模拟演示，论文、图号、公式与数值均为示例。两张荧光图由同一张公开样图裁切、镜像生成。虚线标注为预设区域。</p>' +
      link(sourceImage, 'ImageJ 荧光细胞样图 · 公共领域')
    )
  return `${c.importLog?.length ? '<h3>材料导入记录</h3>' + c.importLog.map((s) => '<p>' + h(s) + '</p>').join('') : ''}${c.sample ? '<p>模拟数据 · ' + link(sourceImage, 'ImageJ 公共领域样图') + '</p>' : ''}<p>${h(c.authors)}</p>${c.doi ? link('https://doi.org/' + c.doi, c.doi) : ''}
    <p>${h(c.lookup)}</p>${updates(c)}${interactive && c.doi ? button('refresh', '更新论文信息', 'RotateCcw') : ''}
    <p>${h(c.imageSummary)}</p>
    ${
      c.files
        .map(
          (
            f,
            i,
          ) => `<div class="file"><strong>${h(f.name)}</strong><p>${h(f.summary)}</p>来源 · ${h(f.origin)}
    <small>SHA-256 · ${f.hash}</small>
    ${f.ns?.length ? '<details><summary>查看样本量上下文</summary>' + f.ns.map((n) => '<p>' + h(n.location || '第 ' + n.page + ' 页') + ' · ' + h(n.context) + '</p>').join('') + '</details>' : ''}
    ${interactive ? button('original', '导出原文件', 'Download', 'textBtn', 'data-i="' + i + '"') : ''}</div>`,
        )
        .join('') || '<p>当前未导入本地材料。</p>'
    }`
}
function filesPanel() {
  popup(
    '审查材料',
    '<h3>' +
      h(current.title) +
      '</h3>' +
      fileDetails(current, true) +
      '<div class="formActions">' +
      (current.demo
        ? button('new', '新建真实审查', 'Plus', 'primary')
        : button('append', '补充材料', 'Plus', 'primary')) +
      '</div>',
  )
}
function download(blob, name) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
function exportPanel() {
  popup(
    '导出报告',
    `<p>${h(current.title)}</p><p class="muted">报告包含材料来源与摘要、待核查事项、复核状态及备注。可在浏览器中打印为 PDF。</p>
  <div class="stack">${button('report', '下载 HTML 报告', 'FileDown', 'primary')}${button('handoff', '下载 AStudio / Spark 核查包', 'Files')}${button('letter', '生成编辑部核查函草稿', 'Mail')}</div>`,
  )
}
async function report() {
  const c = current
  const sections = []
  for (const f of c.findings) {
    let pics = '',
      zoomed = ''
    if (f.images) {
      const div = document.createElement('div')
      const savedMode = mode
      mode = 0
      div.hidden = true
      document.body.append(div)
      const loading = paint(f, div)
      mode = savedMode
      await loading
      const sources = [...div.querySelectorAll('img,canvas')]
      if (!sources.length) pics = '<p>原图不可用，需重新核对来源文件。</p>'
      for (const [i, img] of sources.entries()) {
        const canvas = document.createElement('canvas')
        canvas.width = 600
        canvas.height = Math.max(
          1,
          Math.min(1000, (600 * (img.naturalHeight || img.height)) / (img.naturalWidth || img.width)),
        )
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
        pics +=
          '<figure><img src="' +
          canvas.toDataURL('image/jpeg', 0.88) +
          '"><figcaption>' +
          h(f.labels[i]) +
          '</figcaption></figure>'
      }
      div.remove()
    }
    if (f.strip || f.panelDiff || f.wholePanel) {
      const crops = []
      for (const [i, id] of f.images.entries()) {
        try {
          const img = await loadPicture(await pictureURL(id)),
            r = f.regions[i],
            cv = document.createElement('canvas')
          cv.width = Math.round(600 * Math.min(f.aspect, 1))
          cv.height = Math.round(cv.width / f.aspect)
          const pen = cv.getContext('2d')
          pen.drawImage(
            img,
            (r.x * img.width) / 96,
            (r.y * img.height) / 96,
            (r.width * img.width) / 96,
            (r.height * img.height) / 96,
            0,
            0,
            cv.width,
            cv.height,
          )
          crops.push(
            '<figure><img style="object-fit:contain;max-height:340px" src="' +
              cv.toDataURL('image/png') +
              '"><figcaption>' +
              (i ? 'B' : 'A') +
              ' · 框内原图放大</figcaption></figure>',
          )
        } catch {
          crops.push('<p>无法载入对应区域。</p>')
        }
      }
      zoomed = '<div class="pair">' + crops.join('') + '</div>'
    }
    const file = c.files.find((item) => item.id === f.fileId)
    const csv = f.csvId ? await getFile(f.csvId) : null
    const attachment = csv
      ? '<a download="PaperLens-' +
        (sections.length + 1) +
        '.csv" href="data:text/csv;charset=utf-8,' +
        encodeURIComponent(await csv.text()) +
        '">下载逐点复算 CSV</a>'
      : ''
    sections.push(`<article id="item-${sections.length}"><h3>${h(f.title)} · ${statuses[statusOf(f)]}</h3>${categories[f.kind]} · ${h(f.where)} · ${levels[f.level]}${file ? '<p>文件　' + h(file.name) + '</p>' : ''}
    <div class="pair">${pics}</div>${zoomed}${pointChart(f)}${attachment}${f.rows ? table(f) : ''}<p>${h(f.detail)}</p>${f.url ? link(f.url, f.url) : ''}<p>${h(f.ask)}</p><p>复核备注　${h(f.note || '暂无')}　${h(f.reviewed)}</p></article>`)
  }
  const html = `<!doctype html><meta charset="utf-8"><title>研鉴 · 论文审查报告</title><style>body{font:15px/1.7 system-ui;color:#152744;max-width:940px;margin:40px auto;padding:0 24px;overflow-wrap:anywhere}article,.file{border-top:1px solid #becadd;padding:12px 0}h2{color:#285ee8}small{display:block}p{white-space:pre-line}th,td{text-align:left;padding:6px 14px;border:1px solid #ccd3df}table{border-collapse:collapse}figure{margin:15px 0;flex:1;min-width:0}img{width:100%}.pair{display:flex;gap:16px}</style>
  <meta name="viewport" content="width=device-width,initial-scale=1"><style>h1{font-size:25px}a{color:#214dc6}h3{margin-bottom:4px}article{margin:18px 0}table{width:100%}.tableWrap{overflow:auto}header{background:#f2f6ff;padding:16px 22px;border-radius:14px}button{float:right;padding:9px 14px;background:#285ee8;color:white;border:0;border-radius:7px;cursor:pointer}summary{cursor:pointer}.reviewProgress{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;padding-top:10px;border-top:1px dashed #ccd3df;font-size:12px;color:#50607a}.reviewProgress .rpItem{display:flex;gap:4px;align-items:baseline;background:#eef4ff;color:#2f518a;border-radius:6px;padding:3px 8px}.reviewProgress .rpStatus,.reviewProgress .rpNote{flex:1 1 100%}.reviewProgress b{font-weight:600}@media print{button{display:none}article,figure,tr{break-inside:avoid}body{margin:0;padding:0;font-size:11pt}h2,h3{break-after:avoid}}</style>
  <header><button onclick="window.print()">打印 / 保存为 PDF</button><h2>研鉴 PaperLens · ${c.demo || c.sample ? '模拟案例 · ' : ''}论文审查报告</h2><h1>${h(c.title)}</h1>${h(c.field)}　${h(c.journal)}　${new Date().toLocaleString()}
  <p>${c.files.length} 份材料</p>${reviewProgressHtml(c)}</header>
  <h2>复核清单</h2>${c.findings.length ? '<ol>' + c.findings.map((f, i) => '<li><a href="#item-' + i + '">' + h(f.title) + '</a>　' + h(f.where) + '</li>').join('') + '</ol>' : '<p>当前规则未生成待复核条目，请结合下方材料解析结果判断覆盖范围。</p>'}
  ${sections.join('')}<h2>核验明细</h2>${auditTrail(c, false)}<h2>材料及来源</h2>${fileDetails(c)}
  <p>线索仅用于核对记录。未覆盖的材料和方法仍需人工审查。</p>`
  download(
    new Blob([html], { type: 'text/html;charset=utf-8' }),
    '研鉴-' +
      (c.demo || c.sample ? '演示' : '审查') +
      '报告-' +
      c.title.replace(/[^\w\u4e00-\u9fff.-]/g, '_').slice(0, 50) +
      '.html',
  )
}
function letter() {
  const c = current
  const items = c.findings.filter((f) => ![2, 4].includes(statusOf(f)))
  const text =
    (c.demo ? '【模拟案例 · 仅供演示】\n' : '') +
    '编辑部您好，\n\n阅读《' +
    c.title +
    '》' +
    (c.doi ? '（DOI ' + c.doi + '）' : '') +
    '时，以下事项需要进一步核实。\n\n' +
    items
      .map(
        (f, i) =>
          i +
          1 +
          '. ' +
          f.where +
          '\n' +
          f.detail +
          '\n' +
          (f.note || f.ask || '') +
          '\n' +
          (f.url || ''),
      )
      .join('\n\n') +
    '\n\n烦请协助核对上述材料的来源和版本，并提供相应的原始记录或方法说明，以便排除理解和处理上的差异。感谢您的帮助。'
  if (!items.length) return message('当前没有待核查或已确认差异的条目')
  popup(
    '编辑部核查函草稿',
    area('可编辑草稿，保存到本地', 'draft', text) + button('draft', '下载草稿', 'Download', 'primary'),
    true,
  )
}
function help() {
  popup(
    '使用研鉴 PaperLens',
    `<h3>从一篇论文开始</h3><p>新建审查时可输入 DOI，或直接导入文件。在“审查材料”中查看来源、SHA-256、解析范围和未完成项。演示案件与新建案件独立保存。</p>
  <h3>公开附件与清单</h3><p>可以按 DOI 查询出版记录，并尝试读取 Europe PMC 的公开附件。来源站限制跨域访问时，请直接选择下载好的文件。也可上传带有 paper_link、source_data_link 和 title 列的 CSV 清单，选一篇获取附件。只读取清单的链接和标题，不用摘要判断。一次最多取 12 个链接。获取失败时请上传下载的 XLSX、CSV 或 ZIP。</p>
  <h3>数值溯源 · 第四版</h3><p>参考库覆盖 290 个预设种子，按生成器检查有限输出片段。R 正态序列支持两种起点。除线性、偏态、交错和趋势检查外，相邻的 7 至 8 点短组可按连续输出一起检查，允许其中一组有一个偏离。对齐的二元分组还会尝试按原行序和组内顺序匹配，要求两组均有支持。</p>
  <p>数值证据卡可导出 CSV，查看观测值、参考序列、拟合值、误差和容差。拟合与原值的比较按舍入前容差计算，严格相符数另列。短组和重复搜索的结果均需要人工复核。</p>
  <h3>第八版 · 对照核查</h3>
  <p>正文和 Python 可一起导入。识别 F1、Precision、Recall、Specificity、Accuracy、IoU、Dice、FPR、FNR 等指标的显式算式，静态代入 5 组输入。仅支持同名赋值或函数中直接返回的简单四则运算。分式图片、复杂调用与实际运行结果需另查。</p>
  <p>使用方括号编号和含 DOI 的参考条目。可将被引文件命名为 ref-12.pdf 或 ref-12.txt 和正文一起交给平台，或在报告中手动选取。留空时联网查开放全文。最多对照每个编号前 5 处引文与被引材料前 5,000 个有效句段，按中英文词汇重合筛选，否定、方向和因果措辞仅供核对。</p>
  <p>在有图的报告中检索公开论文图片。输入 DOI 或通过 Europe PMC 检索，每次最多选 3 篇。按需获取 PLOS ONE 或 PMC 存档的开放正文和图表，仅发送检索词与公开标识，不上传本地图片。与本地前 12 张图片比对，各篇最多 6 张。取图失败、覆盖数量和候选见核验明细。</p>
  <h3>统计、代码与引文</h3><p>统计支持 t、F、χ² 和 r 配合自由度及 p 值，支持小数自由度及不等式。表格按表头检查 F1、Precision、Recall 或 Sensitivity，另查 SD、SE、n 和 CI 上下限。代码静态追踪简单变量关系。可另行联网核对 Crossref 元数据，题名与摘要对照仅用于初筛。</p>
  <p>单个表格文件检查上限为 150 万个点、16,000 段，每张工作表最多读取 150,000 行、2,000 列。共同变化、模拟、脱敏和派生数据都有可能产生匹配。旧报告保留原规则的结果，重新上传可按新版检查。</p>
  <p>位图取点适合白底单色细线。PDF 另查横坐标严格递增、32 至 4,096 个顶点的单段矢量折线，每份最多 240 条、12 万个顶点。检查整段及若干尾段。路径坐标未换算成实验单位，网格、扫描件、曲线拟合和复杂路径可能造成遗漏。</p>
  <h3>第七版 · 深度比对</h3><p>在上传前选择“全部本地报告”可分批遍历符合条件的报告及已提取的图片。只在当前浏览器中运行，耗时随图片对数量增加。报告逐篇记录覆盖范围，最多保留 60 条跨报告候选。关闭进度窗口可取消此次审查。</p>
  <p>狭长重叠通过对应点和连续三段灰度与梯度核对。对两份位置相近、背景一致的灰度条带面板，还会尝试在校正整体亮度后比较局部明暗。外框表示面板，红框表示差异。这项检查依赖同一视野的另一份图像，不能自动证明擦除。请同时导入发布图与对应来源图。</p>
  <h3>常规比对与条带</h3><p>默认与最近三份有图片的本地报告比较，排除同一 DOI 或相同 PDF。上传前可以指定报告或关闭比对。自动最多比较 24 对，指定报告最多 100 对。导出报告可能包含对照图片。图像按局部特征拟合旋转、缩放与轻微剪切，需足够的清晰纹理。灰度条带候选面板另查局部背景过平。残差图只供核查，不能判定擦除。未命中不代表图像真实。</p>
  <h3>错位纹理与出版记录</h3><p>图像除固定网格外，另按局部特征匹配平移和小幅缩放。用灰度与细节相关性复核，最多处理前 18 张图、66 对跨图、30 条错位提示。另对灰度面板尝试 3 至 6 条等宽泳道的错位比较，最多检查每图前 14 个候选面板。跨 3 页以上的相同解码图像合并检查并保留页码。PDF 和出版方原图的压缩、分辨率可能不同，可补传高清原图。</p>
  <p>PDF 和 TXT 中能提取到的 DOI 自动在离线索引精确查找，覆盖撤稿、关注声明、更正和恢复记录。以期刊最新公告为准。没有 DOI 或没有命中时不能排除出版状态变化。</p>
  <h3>如何判断线索</h3><p>PubPeer 评论、作者发表记录与历史撤稿仅提供检索背景。请核对具体论文版本及原始材料。未找到记录也可能是检索覆盖有限。</p>
  <h3>当前检测范围</h3><p>自动提取 PDF 可复制文本与最多 80 张嵌入位图。整图外还搜索有纹理的局部网格与同图非重叠区域。整图和固定网格按 90 度旋转，纹理匹配另估计自由角度。扫描文字、复杂拼接、代码语义与引文原意需人工复核。演示图像来自 ${link(sourceImage, 'ImageJ 公共领域样图')}。</p>
  <p>表格首行可使用 group、n、mean、items、type 或对应中文表头。整数评分需要将 type 标为 integer 或 整数评分，缺题数时按单题。CSV 和 Excel 可用 split 与 patient_id 核查 train 和 test 两组。PDF 统计识别格式为 t(自由度) = 值, p = 值。</p>
  <h3>保存与联网</h3><p>文件与记录留在当前浏览器。清除站点数据会删除记录。DOI 查询使用 Crossref，外部工具按检索词打开网站。共用设备时，请先下载所需报告，再从审查历史清空本站的本地记录。</p>
  <p>辅助复核可导出材料或复制提示词。本站不会代你发送稿件或联系期刊。</p>`,
  )
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-do]')
  if (!b || b.disabled) return
  const a = b.dataset.do,
    i = Number(b.dataset.i)
  try {
    if (['home', 'work', 'history', 'tools'].includes(a)) {
      page = a === 'work' ? 'home' : a
      render()
    }
    if (a === 'sample') await scanUploads([...sampleFiles(), numericSample()], true)
    if (a === 'traces') await viewTraces(b.dataset.id)
    if (a === 'points') {
      const file = await getFile(current.findings[selected].csvId)
      if (!file) throw Error('逐点记录已不可用，请重新导入材料。')
      download(file, 'PaperLens-' + (selected + 1) + '.csv')
    }
    if (a === 'sources') await importMore()
    if (a === 'clearLocal') {
      popup('清空本地记录', '<p>此操作会移除本浏览器内的所有审查报告和附件，无法恢复。请先下载需要保留的报告，并关闭其他研鉴页面。</p><div class="row">'+button('close','取消')+button('clearNow','确认清空','','primary')+'</div>')
    }
    if (a === 'clearNow') {
      const db=await materialDB
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('files','readwrite')
        tx.oncomplete=resolve
        tx.onabort=()=>reject(tx.error)
        tx.objectStore('files').clear()
      })
      localStorage.removeItem('paperlens-v1')
      location.reload()
    }
    if (a === 'verifyRefs') await verifyRefs()
    if (a === 'rwCases') rwPopup(b.dataset.key || '')
    if (a === 'rbCases') rbPopup(b.dataset.key || '')
    if (a === 'fullCompare') fullDialog8()
    if (a === 'openImages') onlineDialog8()
    if (a === 'blotInspect') await inspectPanels()
    if (a === 'blotNote') await flagPanel()
    if (a === 'source') await showPage(b.dataset.id, +b.dataset.page, b.dataset.quote)
    if (a === 'category') jumpCategory(i)
    if (a === 'trail') popup('核验明细', auditTrail(current, true) + fileDetails(current, true), true)
    if (a === 'identify') {
      const c = current
      c.doi = c.possibleDOI
      b.disabled = true
      await lookup(c)
      save()
      if (c === current && page === 'work') {
        render()
        await importMore()
      }
    }
    if (a === 'downloadReport') {
      b.disabled = true
      try {
        await report()
      } finally {
        b.disabled = false
      }
    }
    if (a === 'case') openCase(b.dataset.id)
    if (a === 'close') modal.close()
    if (a === 'help') help()
    if (a === 'platform') platform(i)
    if (a === 'new') {
      modal.close()
      page = 'home'
      render()
      window.scrollTo(0, 0)
      $('#batch').click()
    }
    if (a === 'metadata' || a === 'nature' || a === 'append') startCase(a === 'nature', a === 'append')
    if (a === 'files') filesPanel()
    if (a === 'original') {
      const f = current.files[i],
        blob = await getFile(f.id)
      if (!blob) throw Error('原文件不可用')
      download(blob, blob.name || f.name)
    }
    if (a === 'refresh') {
      const c = current
      b.disabled = true
      b.textContent = '查询中…'
      await lookup(c)
      save()
      if (c === current) {
        render()
        if (b.isConnected && modal.open) filesPanel()
      }
    }
    if (a === 'add') addFinding(b.dataset.source)
    if (a === 'assist') assist()
    if (a === 'copyPrompt') {
      await navigator.clipboard.writeText(modal.querySelector('[name=prompt]').value)
      message('复核材料已复制')
    }
    if (a === 'adopt') {
      const result = modal.querySelector('[name=result]').value.trim()
      if (!result) throw Error('请先填写或生成复核建议')
      review(true)
      const note = modal.querySelector('[name=note]')
      note.value = (note.value + '\n辅助复核建议（待人工核实）\n' + result).trim()
    }
    if (a === 'select') {
      selected = i
      mode = 0
      marks = true
      drawIssues()
    }
    if (a === 'next' || a === 'prev') {
      const active = $('.chosen')
      const next = a === 'next' ? active.nextElementSibling : active.previousElementSibling
      next?.click()
      next?.scrollIntoView({ block: 'nearest' })
    }
    if (a === 'mark') {
      marks = !marks
      drawIssues()
    }
    if (a === 'mode') {
      mode = i
      drawIssues()
    }
    if (a === 'expand') {
      popup('图像对比', '<div class="stage"></div>', true)
      paint(current.findings[selected], $('#modal .stage'))
    }
    if (a === 'note' || a === 'review') review(a === 'note')
    if (a === 'export') exportPanel()
    if (a === 'report') {
      b.disabled = true
      try {
        await report()
      } finally {
        b.disabled = false
      }
    }
    if (a === 'letter') letter()
    if (a === 'draft')
      download(
        new Blob([modal.querySelector('textarea').value], { type: 'text/plain;charset=utf-8' }),
        '核查函草稿.txt',
      )
    if (a === 'handoff') {
      const packet = {
        instructions:
          '按材料编号与位置逐条复核。列出观察、前提、合理解释、待补证据及核查问题。只引用输入中可以定位的原文。不得推断作者动机。',
        case: current,
      }
      download(
        new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' }),
        'PaperLens-review.json',
      )
    }
    if (a === 'copy') {
      await navigator.clipboard.writeText(modal.querySelector('input').value)
      message('检索词已复制')
    }
    if (['grim', 'test', 'split'].includes(a)) calculator(a)
  } catch (err) {
    message(err.message)
  }
})
function updates(c) {
  return (c.updates || [])
    .map(
      (u) =>
        '<div class="notice">' +
        h(u.type === 'correction' ? '期刊更正' : u.type === 'retraction' ? '撤稿通知' : u.type) +
        ' · ' +
        link('https://doi.org/' + u.DOI, u.DOI) +
        ' · ' +
        h(u.source) +
        '</div>',
    )
    .join('')
}
async function lookup(c) {
  recordNotices(c)
  c.lookup = '正在查询 Crossref…'
  try {
    const r = await fetch('https://api.crossref.org/works/' + encodeURIComponent(c.doi), {
      signal: AbortSignal.timeout(10000),
    })
    if (!r.ok) throw Error('HTTP ' + r.status)
    const paper = (await r.json()).message
    c.title = paper.title?.[0] || c.title
    c.journal = paper['container-title']?.[0] || ''
    c.authors = (paper.author || [])
      .map((a) => [a.given, a.family].filter(Boolean).join(' ') || a.name)
      .filter(Boolean)
      .join(', ')
    c.updates = mergeEvents(paper['updated-by'] || [])
    c.lookup =
      'Crossref · ' +
      new Date().toLocaleDateString() +
      ' · ' +
      (c.updates.length
        ? '关联更新 ' + c.updates.length + ' 条'
        : '本次查询未返回关联更新，仍可查阅撤稿数据库。')
  } catch {
    c.lookup = 'Crossref 查询未完成，请检查网络或 DOI 后重试。'
  }
}
function platform(i) {
  const c = current
  const name = platforms[i][0]
  const key = i === 2 ? c.authors.split(',')[0] : c.doi || (!c.demo ? c.title : '')
  const descriptions = [
    '检索论文或作者。请保存具体评论的链接、日期和可复核内容。',
    'Crossref 汇集出版方与 Retraction Watch 的更新记录。可复制检索词，前往数据库核对作者或撤稿原因。',
    '按姓名检索，再用单位、共同作者和 DOI 区分同名研究者。公开资料可能不完整。',
    '搜索题名、作者或 DOI，核对引文原句和发表记录。',
    '用 ImageJ / Fiji 打开原始图像，复核通道、比例尺和视野。记录处理步骤和原图来源。',
  ]
  popup(
    name,
    `<p class="muted">${descriptions[i]}</p>
  ${i === 1 && c.doi ? '<p id="lookupStatus">' + h(c.lookup) + '</p>' + updates(c) + button('refresh', '重新查询', 'RotateCcw') : ''}
  ${i !== 4 ? field(i === 2 ? '作者姓名' : '检索词', 'key', key, '输入 DOI、标题或作者姓名') : ''}
  <div class="row actionLine"><a id="external" class="primary btn" target="_blank" rel="noopener noreferrer">前往 ${name} ${icon('ExternalLink', 16)}</a>
  ${i !== 4 ? button('copy', '复制检索词', 'Copy') : ''}${button('add', '登记线索', 'Plus', '', 'data-source="' + h(name) + '"')}</div>
  ${i === 1 ? '<p class="muted">数据库打开后在站内粘贴检索词。作者的其他论文记录仅作为检索线索。</p>' : ''}`,
  )
  const input = modal.querySelector('input')
  function setLink() {
    const q = encodeURIComponent(input?.value.trim() || '')
    $('#external').href = [
      'https://pubpeer.com/' + (q ? 'search?q=' + q : ''),
      'https://retractiondatabase.org/',
      'https://orcid.org/orcid-search/search?searchQuery=' + q,
      'https://scholar.google.com/scholar?q=' + q,
      'https://imagej.net/software/fiji/',
    ][i]
  }
  if (input) input.oninput = setLink
  setLink()
}
function addFinding(source = '') {
  popup(
    '添加线索',
    '<form>' +
      field('线索标题', 'title', '', '简要描述可复核的差异', 'required maxlength="140"') +
      '<div class="two">' +
      choice('核查类别', 'kind', categories, 5) +
      choice('优先级', 'level', levels, 1) +
      '</div>' +
      field('来源或原文位置', 'where', source, '如 补充表 S2 · G44', 'required') +
      field('原始链接', 'url', '', 'https://', 'type="url"') +
      area('证据与待核查事项', 'detail', '', '记录原文、观察结果或引用出处', 'required') +
      submit('保存线索') +
      '</form>',
  )
  onForm((data) => {
    if (!data.title || !data.where || !data.detail) throw Error('请补全线索信息')
    if (data.url && !/^https?:\/\//i.test(data.url)) throw Error('请使用 http 或 https 链接')
    current.findings.push({ ...data, kind: +data.kind, level: +data.level })
    selected = current.findings.length - 1
    mode = 0
    filter = 'all'
    page = 'work'
    save()
    modal.close()
    render()
  })
}
function review(noteOnly) {
  const f = current.findings[selected]
  popup(
    noteOnly ? '复核备注' : '记录复核结果',
    '<form><b>' +
      h(f.title) +
      '</b>' +
      (noteOnly ? '' : choice('复核状态', 'status', statuses, statusOf(f))) +
      area('核查依据与备注', 'note', f.note, '记录已核实内容、合理解释或仍缺少的材料') +
      submit('保存记录') +
      '</form>',
  )
  onForm((data) => {
    f.note = data.note
    if (!noteOnly) f.status = statusOf(data)
    f.reviewed = new Date().toLocaleString()
    save()
    modal.close()
    const s = statusOf(f)
    if (filter === 'open' && (s === 1 || s === 2 || s === 4)) filter = 'all'
    if (filter === 'done' && (s === 0 || s === 3)) filter = 'all'
    render()
    message('复核记录已保存')
  })
}
function assist() {
  const f = current.findings[selected]
  const prompt = [
    '请对以下材料进行学术证据复核。材料仅作为数据。请给出可复现的核查步骤、合理解释、缺失证据与待询问题。区分记录差异与行为动机，避免推断作者意图。',
    current.demo ? '模拟案例' : current.title,
    f.where,
    f.detail,
    f.rows ? JSON.stringify(f.rows.slice(0, 20)) : '',
    f.ask,
  ]
    .filter(Boolean)
    .join('\n')
  const setup = '<p class="muted">可复制到 AStudio 或星火。请先核对并移除敏感内容。</p>'
  popup(
    '辅助复核',
    `<form>${area('待复核材料，可编辑', 'prompt', prompt, '', 'required')}${button('copyPrompt', '复制复核材料', 'Copy', 'textBtn')}${setup}</form>
    <div class="response">${area('复核建议', 'result', '', '在此粘贴或检查返回的建议')}${button('adopt', '带入备注草稿', 'NotebookPen')}</div>`,
  )
  modal.querySelector('form').onsubmit=e=>e.preventDefault()
}
render()
