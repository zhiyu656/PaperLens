function landing() {
  const recent = state.cases.filter((c) => !c.demo).slice(0, 3)
  main.innerHTML = `<section class="intro">
    <h1>论文审查工作台</h1>
    <p>核对图像、统计量与引文，生成带有证据位置的审查报告。</p>
    <small class="muted">V11 · 复核进度模块由 AStudio 实现</small></section>
    <section class="panel intake">
      <label class="drop" id="drop" for="batch">
        <div class="paperStack" aria-hidden="true"><div class="sheet"><i></i><i></i><div class="micro"></div><i></i><i></i></div><div class="scan"></div><span>${icon('ScanSearch', 27)}</span></div>
        <strong>拖入论文 PDF 和补充材料</strong>
        <span class="extensions">PDF、XLSX、CSV、ZIP、TXT、PNG、JPG、WebP、PY</span>
        <span class="primary btn">${icon('UploadCloud', 19)}选择文件并开始审查</span>
        <small>每份最大 32 MB，最多 40 份</small>
        <input type="file" id="batch" multiple accept=".pdf,.xlsx,.csv,.zip,.txt,.png,.jpg,.jpeg,.webp,.py" aria-label="上传论文及附件">
      </label>
      ${historyOptions()}
      <p class="hint">支持同时选择正文和附件。将被引论文命名为 ref-12.pdf，可自动对照引用 [12]。</p>
      <div class="quick">${button('metadata', '通过 DOI 查询', 'Link2', 'subtle')}${button('sample', '试用示例论文', 'FlaskConical', 'subtle')}</div>
    </section>
    <div class="privacy">${icon('ShieldCheck', 16)}无需登录 · 文件与审查记录仅保存在当前浏览器</div>
    ${recent.length ? `<div class="sectionTitle"><h2>最近报告</h2>${button('history', '查看全部', 'History', 'subtle')}</div><div class="panel recent">${recent.map((c) => `<button class="historyRow" data-do="case" data-id="${c.id}">${icon('FileText', 22)}<span><strong>${h(c.title)}</strong><small>${h(c.lastScan || c.date)} · ${c.files.length} 份材料</small></span><span>${c.findings.length} 条线索</span>${icon('ChevronRight')}</button>`).join('')}</div>` : ''}
    <div class="sectionTitle"><h2>撤稿案例库 · 120 篇</h2></div>
    <div class="panel row books">${button('rbCases','RetractBASE · 60 篇','Files','subtle')}${button('rwCases','Retraction Watch · 60 篇','Files','subtle')}<small>可按期刊、撤稿原因或讨论分类检索。</small></div>
    <div class="sectionTitle"><h2>自动审查范围</h2>${button('help', '查看规则', 'CircleHelp', 'subtle')}</div>
    <section class="checks panel">${[
      '跨论文、旋转与条带背景',
      't、F、χ²、相关与 F1',
      '组别、区间与公式',
      '公式与代码、跨表 ID',
      '撤稿、DOI 与原文对照',
      '分组、交错与短序列',
    ]
      .map((t, k) => {
        const i = k === 5 ? 6 : k
        return `<div>${icon(symbols[i], 21)}<b>${categories[i]}</b><small>${t}</small></div>`
      })
      .join('')}</section>
    <p class="privacy">${typeof noticeIndex === 'undefined' ? '离线出版记录未加载，请检查 assets 文件夹。' : '内置 Crossref / Retraction Watch 离线索引，覆盖 ' + noticeIndex.count.toLocaleString() + ' 个原文 DOI。'}</p>
    <div class="sectionTitle"><h2>外部核查工具</h2></div>${platformBar()}`
  const drop = $('#drop')
  $('#batch').onchange = (e) => scanUploads([...e.target.files])
  drop.ondragover = (e) => {
    e.preventDefault()
    drop.classList.add('dragging')
  }
  drop.ondragleave = () => drop.classList.remove('dragging')
  drop.ondrop = (e) => {
    e.preventDefault()
    drop.classList.remove('dragging')
    scanUploads([...e.dataTransfer.files])
  }
}
async function scanUploads(files, sample = false) {
  if (!files.length) return
  if ($('#batch')) $('#batch').value = ''
  const unsupported = files.find(
    (file) => !/[.](pdf|xlsx|csv|txt|png|jpe?g|webp|py|zip)$/i.test(file.name),
  )
  if (unsupported) return message('暂不支持 ' + unsupported.name + '，请使用页面列出的文件类型。')
  const mainFiles = files.filter(f=>!/^ref[-_]\d{1,3}\.(pdf|txt)$/i.test(f.name))
  const first = mainFiles.find(f=>/\.pdf$/i.test(f.name)) || mainFiles[0] || files[0]
  popup(
    '正在生成审查报告',
    `<div id="running"><div class="loader"></div><p>已选择 ${files.length} 份材料</p><output id="progress">正在准备文件…</output></div>`,
  )
  const panel = $('#running')
  try {
    if (
      files.length === 1 &&
      files[0].size < 8 * 1024 * 1024 &&
      /\.csv$/i.test(first.name) &&
      (await readManifest(first))
    )
      return
    await scanBatch(
      files,
      {
        title: sample ? '模拟研究 · 内皮细胞成像与分组数据' : first.name.replace(/\.[^.]+$/, ''),
        origin: sample ? '内置模拟材料，含 ImageJ 公共领域样图' : '本地上传，来源待确认',
        sample,
      },
      '',
      false,
      panel,
    )
  } catch (err) {
    if (panel.isConnected && modal.open) {
      panel.innerHTML = '<p>审查未完成</p>'
      message(err.message)
    }
  }
}
function reportOverview(c) {
  const pages = c.files.reduce((n, f) => n + (f.ext === 'pdf' ? f.pages || 0 : 0), 0)
  const failed = c.files.filter((f) =>
    /解析未完成|未提取到正文|未参与比较|原图不可用|数值溯源未完成|达到扫描上限/.test(f.summary),
  )
  return `<section class="overview panel"><div class="summaryLine"><div><h2>自动审查报告</h2>
  <p>${c.files.length} 份材料 · ${pages} 页 PDF · ${c.findings.length} 条线索</p></div>
  <div class="row">${c.doi ? button('sources', '获取附件', 'Download') : ''}${button('trail', '核验明细', 'ClipboardList')}${button('downloadReport', '下载完整报告', 'Download', 'primary')}</div></div>
  ${reviewProgressHtml(c)}
  ${c.noticeInfo?.records.length ? '<div class="incomplete">所填 DOI 有' + h(noticeCaption(c.noticeInfo.records)) + '，请在核验明细中查看通知和日期。</div>' : ''}
  ${c.noticeInfo?.matched ? '<p class="doiHint">材料中有 ' + c.noticeInfo.matched + ' 条 DOI 出版更新提示。请区分本文、引文与讨论对象。　' + button('category', '查看引文线索', '', 'textBtn', 'data-i="4"') + '</p>' : ''}
  ${refRecords(c).length ? '<p class="doiHint">识别 ' + refRecords(c).length + ' 条引文。仅向 Crossref 发送 DOI，每次最多 12 条。　' + button('verifyRefs', '联网核对引文', '', 'textBtn') + '</p>' : ''}
  ${c.importLog?.length ? '<div class="incomplete">' + h(c.importLog.at(-1)) + '　' + button('files', '查看记录', '', 'textBtn') + '</div>' : ''}
  ${c.traces?.length ? '<p class="doiHint">已从 ' + c.traces.length + ' 张图提取候选曲线　' + button('trail', '查看取点与残差', '', 'textBtn') + '</p>' : ''}
  ${c.possibleDOI && !c.doi ? '<p class="doiHint">首页识别到 DOI　' + h(c.possibleDOI) + '　' + button('identify', '确认 DOI，查询更正与撤稿并获取附件', '', 'textBtn') + '</p>' : ''}
  ${failed.length ? '<div class="incomplete">' + icon('CircleAlert', 16) + h(failed.map((f) => f.name).join('、')) + ' 有内容未能解析。请查看审查材料。</div>' : ''}
  ${c.crossLog?.length ? '<p class="doiHint">' + h(c.crossLog.join(' ')) + '</p>' : ''}
  ${c.blotPanels?.length ? '<p class="doiHint">' + button('blotInspect', '逐个复核条带候选面板（' + c.blotPanels.length + '）', 'ScanSearch', 'subtle') + '　包括未触发背景提示的面板</p>' : ''}
  ${!c.demo ? '<div class="row">'+(refRecords(c).length ? button('fullCompare','核对被引正文','Quote','subtle') : '')+(c.files.some(f=>f.picture||f.figures?.length) ? button('openImages','检索公开论文图片','ScanSearch','subtle') : '')+'</div>' : ''}
  ${c.metricRows?.length || c.fullChecks?.length || c.openChecks?.length ? '<p class="doiHint">公式对照 '+(c.metricRows?.length||0)+' 项 · 被引正文 '+(c.fullChecks?.length||0)+' 次 · 公开图片来源 '+(c.openChecks?.length||0)+' 次　'+button('trail','查看对照明细','','textBtn')+'</p>':''}
  ${c.openChecks?.length?'<p class="doiHint">最近一次取图　'+h(c.openChecks.at(-1).slice(0,2).join(' · '))+'</p>':''}
  ${rwOverview(c)}
  ${rbOverview(c)}
  ${coverageTable(c)}
  ${sourceChecklist(c)}
  <div class="reportCounts">${[6, 0, 1, 2, 3, 4]
    .map((i) => {
      const label = categories[i]
      const count = c.findings.filter((f) => f.kind === i).length
      return button(
        'category',
        label + '<b>' + count + '</b>',
        symbols[i],
        '',
        'data-i="' + i + '" ' + (count ? '' : 'disabled'),
      )
    })
    .join('')}</div></section>`
}
function statusOf(f) {
  const s = f.status
  if (typeof s === 'string' && s.length === 1 && s >= '0' && s <= '4') return +s
  if (Number.isInteger(s) && s >= 0 && s <= 4) return s
  return 0
}
function reviewProgress(c) {
  const counts = [0, 0, 0, 0, 0]
  let pending = 0,
    done = 0
  for (const f of c.findings) {
    const s = statusOf(f)
    counts[s] += 1
    if (s === 0 || s === 3) pending += 1
    else done += 1
  }
  return {
    total: c.findings.length,
    pending,
    done,
    counts,
    priority: c.findings.filter((f) => statusOf(f) === 0 && f.level === 0).length,
  }
}
function reviewProgressHtml(c) {
  const p = reviewProgress(c)
  return `<div class="reviewProgress"><span class="rpItem"><b>总数</b>${p.total}</span><span class="rpItem"><b>待处理</b>${p.pending}</span><span class="rpItem"><b>已复核</b>${p.done}</span><span class="rpItem"><b>优先待核</b>${p.priority}</span><span class="rpStatus">${statuses.map((t, i) => t + ' ' + p.counts[i]).join(' · ')}</span><span class="rpNote">确认差异只表示记录不一致，不能据此认定学术不端。</span></div>`
}
function jumpCategory(kind) {
  filter = 'all'
  selected = current.findings.findIndex((f) => f.kind === kind)
  mode = 0
  drawIssues()
  $('.chosen')?.scrollIntoView({ block: 'nearest' })
  $('#evidence').scrollIntoView({ behavior: 'smooth', block: 'start' })
}
function refRecords(c) {
  return c.files.flatMap((file) => (file.references || []).map((ref) => ({ file, ref })))
}
function refTable(c) {
  const records = refRecords(c)
  if (!records.length) return ''
  return (
    '<h3>引文对照</h3><p>按编号抽取引用附近的文字。登记题名、年份和摘要仅供对照。未收录或未取得摘要不能证明来源虚构。</p>' +
    records
      .map(
        ({ file, ref }) =>
          '<details><summary>' +
          h(file.name) +
          ' · 第 ' +
          ref.page +
          ' 页 [' +
          h(ref.number) +
          ']　' +
          h(ref.status || '尚未联网核对') +
          '</summary><p>' +
          link('https://doi.org/' + ref.doi, ref.doi) +
          '</p><p>参考条目　' +
          h(ref.entry) +
          '</p><p>正文附近　' +
          h(ref.context || '未定位到对应编号') +
          '</p>' +
          (ref.title
            ? '<p>登记题名　' +
              h(ref.title) +
              '　' +
              h(ref.year) +
              '</p><p>摘要摘录　' +
              h(ref.abstract || '登记信息无摘要') +
              '</p>'
            : '') +
          '</details>',
      )
      .join('')
  )
}
function refCompare(ref, paper) {
  const plain = (x) =>
    String(x || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  ref.title = plain(paper.title?.[0]).slice(0, 450)
  ref.year = paper.issued?.['date-parts']?.[0]?.[0] || ''
  ref.abstract = plain(paper.abstract).slice(0, 620)
  const tokens = (s) => [...new Set(s.toLowerCase().match(/[a-z]{4,}/g) || [])]
  const words = tokens(ref.title),
    entry = new Set(tokens(ref.entry))
  const mismatch =
    words.length >= 5 && entry.size >= 5 && words.filter((v) => entry.has(v)).length < words.length * 0.25
  const years = ref.entry.match(/\b(?:19|20)\d\d\b/g)
  const yearIssue = years?.length === 1 && ref.year && Math.abs(+years[0] - ref.year) > 1
  const strong = /\b(?:proves?|causes?|caused|causal effect|demonstrates? causality)\b|证实|导致/.test(
    ref.context.toLowerCase(),
  )
  const caution =
    /cannot (?:be inferred|establish|determine)|no (?:significant )?association|causality (?:cannot|could not)|not associated/i.test(
      ref.abstract,
    )
  return [
    mismatch ? '题名关键词重合很少' : '',
    yearIssue ? '年份相差超过一年' : '',
    strong && caution ? '正文与摘要可能存在因果表述差异' : '',
  ].filter(Boolean)
}
async function verifyRefs() {
  const c = current
  const queue = refRecords(c)
    .filter(({ ref }) => !ref.checked)
    .slice(0, 12)
  if (!queue.length) return popup('引文对照', refTable(c), true)
  popup(
    '联网核对引文',
    '<p>正在按 DOI 查询 Crossref。关闭可停止后续查询。</p><output id="refProgress"></output>',
  )
  const progress = $('#refProgress')
  for (const [i, { file, ref }] of queue.entries()) {
    if (!progress.isConnected || !modal.open || c !== current) break
    progress.textContent = i + 1 + ' / ' + queue.length + '　' + ref.doi
    try {
      const r = await fetch('https://api.crossref.org/works/' + encodeURIComponent(ref.doi), {
        signal: AbortSignal.timeout(8000),
      })
      if (!r.ok) throw Error(String(r.status))
      const data = (await r.json()).message
      if (data.DOI?.toLowerCase() !== ref.doi) throw Error('DOI 未对齐')
      const warnings = refCompare(ref, data)
      ref.checked = true
      ref.status = warnings.join('、') || '已取得登记信息，原意待核对'
      if (warnings.length)
        c.findings.push({
          kind: 4,
          level: 1,
          title: '引文信息需核对',
          fileId: file.id,
          page: ref.page,
          where: file.name + ' · [' + ref.number + ']',
          url: 'https://doi.org/' + ref.doi,
          quote: ref.doi,
          detail:
            ref.status +
            '。条目为 ' +
            ref.entry +
            '。登记题名为 ' +
            ref.title +
            '（' +
            ref.year +
            '）。正文附近文字为 ' +
            (ref.context || '未定位') +
            '。',
          ask: '对照原文，排除预印本、在线出版时间、题名翻译和否定词的影响。',
        })
    } catch (e) {
      ref.status = '网络或登记查询未完成，可重试'
    }
    save()
  }
  if (current === c && page === 'work') render()
  if (progress.isConnected && modal.open) popup('引文对照', refTable(c), true)
}
function auditTrail(c, interactive) {
  const blocks = [rbTrail(c),rwTrail(c),evidenceTrail8(c), coverageTable(c), sourceChecklist(c), noticeInfo(c), refTable(c)]
  if(c.runSummary)blocks.push('<h3>同值测量列</h3><p>'+h(c.runSummary)+'</p>')
  if (c.files.some((f) => f.numeric))
    blocks.push(
      '<h3>数值溯源</h3><p>' +
        (c.files.some((f) => f.numeric?.version === 4)
          ? '第四版参考库覆盖 290 个种子，新增 R 正态序列的另一种起点、相邻短组和二元分组对照。'
          : c.files.some((f) => f.numeric?.version === 3)
            ? '第三版参考库包含 290 个不同种子。64 个用于多种参考序列，另外 226 个用于 NumPy RandomState 和 MATLAB twister 的正态序列。'
            : '旧版参考库包含 64 个种子。') +
        '只覆盖各生成器的部分输出。参数经搜索和拟合选取，同一数据点可能参与多段分析。短段、相关性和有意模拟需结合方法及原始记录复核。尾段复核仅指固定参数后的比较。匹配不能判定作者意图。</p>',
    )
  if (c.traces?.length)
    blocks.push(
      '<h3>曲线取点</h3>' +
        c.traces
          .map(
            (t) =>
              '<p>' +
              h(t.name) +
              ' · ' +
              t.count +
              ' 条候选，' +
              t.points +
              ' 个像素位置 ' +
              (interactive
                ? button('traces', '检查取点与残差', '', 'textBtn', 'data-id="' + t.id + '"')
                : '') +
              '</p>',
          )
          .join(''),
    )
  if (c.topPairs?.length) {
    blocks.push(
      '<h3>图像相似度最高的配对</h3><p>最多展示五对。灰度缩略图相关系数达到 0.94 时列为线索。</p>' +
        table({
          headers: ['图像 A', '图像 B', '对齐方式', '相关系数'],
          rows: c.topPairs.map((pair) => [pair.left, pair.right, pair.alignment, pair.score.toFixed(4)]),
        }),
    )
  }
  for (const file of c.files) {
    const rows = file.numeric?.index
    if (rows?.length)
      blocks.push(
        '<h3>' +
          h(file.name) +
          ' · 序列匹配明细（' +
          rows.length +
          ' / ' +
          file.numeric.matches +
          ' 段）</h3>' +
          table({
            headers: ['位置', '参考序列', '种子', '跳过', '总点数', '容差内', '严格相符¹'],
            rows,
          }) +
          '<small>¹ 检出统一小数位时按该精度舍入后比较，否则按浮点容差比较。</small>',
      )
    if (file.tests?.length)
      blocks.push(
        '<h3>' +
          h(file.name) +
          ' · 统计检验复算</h3><p>未进行多重比较校正，最多展示 80 处。</p>' +
          table({ headers: ['页', '原文', '复算 p 值', '结果'], rows: file.tests }),
      )
    if (interactive && file.ext === 'pdf' && file.pages) {
      const pages = [
        ...new Set([
          1,
          ...(file.tests || []).map((row) => row[0]),
          ...(file.figures || []).map((fig) => fig.page),
        ]),
      ].sort((a, b) => a - b)
      blocks.push(
        '<h3>' +
          h(file.name) +
          '</h3><div class="sourceLinks">' +
          pages
            .map((num) =>
              button(
                'source',
                '第 ' + num + ' 页',
                'FileText',
                'textBtn',
                'data-id="' + file.id + '" data-page="' + num + '"',
              ),
            )
            .join('') +
          '</div>',
      )
    }
  }
  const limit =
    '图像检查覆盖独立位图及最多 80 张 PDF 嵌入位图。局部匹配受网格和纹理限制，不能排除拼接。扫描文字、引文原意及代码执行路径需另行核实。'
  return '<div class="trail">' + blocks.join('') + '<p>' + limit + '</p></div>'
}
function sourceRecord(c, s) {
  return (s.historyId ? state.cases.find((v) => v.id === s.historyId) : c)?.files.find(
    (file) => file.id === s.id,
  )
}
function sourcesFor(c, f) {
  const sources = [...(f.sources || [])]
  if (f.fileId && f.page) {
    sources.push({ id: f.fileId, page: f.page, quote: f.quote })
    if (f.relatedPage) sources.push({ id: f.fileId, page: f.relatedPage })
  }
  return sources.filter(
    (s, i) =>
      sourceRecord(c, s)?.ext === 'pdf' &&
      sources.findIndex((v) => v.id === s.id && v.page === s.page) === i,
  )
}
function mountSourceLinks(f) {
  const sources = sourcesFor(current, f)
  if (!sources.length) return
  const buttons = sources
    .map((s) =>
      button(
        'source',
        (s.historyId ? '查看对照原页 · 第 ' : '查看原页 · 第 ') + s.page + ' 页',
        'FileText',
        'textBtn',
        'data-id="' +
          s.id +
          '" data-page="' +
          s.page +
          '" data-quote="' +
          h(s.quote || '') +
          '" title="' +
          h(sourceRecord(current, s).name) +
          '"',
      ),
    )
    .join('')
  $('.observation').insertAdjacentHTML('afterbegin', '<div class="sourceLinks">' + buttons + '</div>')
}
async function showPage(id, num, quote) {
  const info =
    current.files.find((f) => f.id === id) || state.cases.flatMap((c) => c.files).find((f) => f.id === id)
  popup(info.name + ' · 第 ' + num + ' 页', '<div class="pageView"><p></p><canvas></canvas></div>', true)
  const container = $('.pageView')
  container.firstChild.textContent = quote ? '原文定位　' + quote : '正在加载原页…'
  const file = await getFile(id)
  if (!file) throw Error('原 PDF 不可用，请重新导入。')
  const documentPDF = await openPDF(new Uint8Array(await file.arrayBuffer()))
  try {
    const p = await documentPDF.getPage(num)
    const original = p.getViewport({ scale: 1 })
    const viewport = p.getViewport({ scale: Math.min(1750 / original.width, 3000 / original.height) })
    const canvas = container.querySelector('canvas')
    canvas.width = viewport.width
    canvas.height = viewport.height
    const ctx = canvas.getContext('2d')
    await p.render({ canvasContext: ctx, viewport }).promise
    if (!quote) {
      container.firstChild.textContent = ''
      return
    }
    const items = (await p.getTextContent()).items
    const compact = (str) => str.replace(/\s+/g, '').toLowerCase()
    const term = compact(quote)
    const joined = compact(items.map((item) => item.str).join(''))
    const start = joined.indexOf(term)
    if (start < 0 || !term) return
    let offset = 0,
      top
    const pdf = await pdfReady
    ctx.fillStyle = 'rgba(255,196,0,.38)'
    for (const item of items) {
      const end = offset + compact(item.str).length
      if (end > start && offset < start + term.length) {
        const matrix = pdf.Util.transform(viewport.transform, item.transform)
        const height = Math.hypot(matrix[2], matrix[3])
        const x = matrix[4],
          y = matrix[5] - height
        ctx.fillRect(x, y, item.width * viewport.scale, height * 1.2)
        top ??= y
      }
      offset = end
    }
    if (container.isConnected && top != null)
      modal.scrollTop = Math.max(0, (top * canvas.clientHeight) / canvas.height - 110)
  } finally {
    await documentPDF.destroy()
  }
}
