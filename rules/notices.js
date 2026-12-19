// Only exact article DOI matches. The status of a referenced article must never
// be attributed to the document citing it. Store results with the original scan.
const eventNames = { r: '撤稿', e: '关注声明', c: '更正', s: '恢复记录' }
function cleanDoi(text) {
  let v = text
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[.,;:]+$/, '')
  while (v.endsWith(')') && v.split(')').length > v.split('(').length) v = v.slice(0, -1)
  return v
}
function noticeRows(doi) {
  if (typeof noticeIndex === 'undefined') return []
  const key = cleanDoi(doi)
  if (!key.startsWith('10.')) return []
  return noticeIndex.entries[key] || []
}
function noticeCaption(events) {
  if (events.some((x) => x[0] === 's')) return '含恢复记录，需核实最新状态'
  return [...new Set(events.map((x) => eventNames[x[0]]))].join('、') + '记录'
}
function scanNotices(pages, report, name, primary) {
  if (typeof noticeIndex === 'undefined') {
    report.summary += ' 撤稿索引未载入，未核对出版记录。'
    return
  }
  const sources = new Map()
  for (const [i, page] of pages.entries()) {
    for (const match of page.matchAll(/\b10\.\d{4,9}\/\s*[-a-z0-9._;():/]+/gi)) {
      const key = cleanDoi(match[0])
      if (!sources.has(key))
        sources.set(key, {
          pages: new Set(),
          quote: match[0],
          sample: page.slice(Math.max(0, match.index - 80), match.index + match[0].length + 68),
        })
      sources.get(key).pages.add(i + 1)
    }
  }
  let count = 0
  for (const [doi, entry] of sources) {
    const records = noticeRows(doi)
    if (!records.length) continue
    count++
    if (count > 80) continue
    const main = doi === cleanDoi(primary || '')
    const id = records.find((x) => x[2])?.[2]
    const pagesFound = Array.from(entry.pages)
    report.findings.push({
      kind: 4,
      level: records.some((x) => x[0] === 'r') && !records.some((x) => x[0] === 's') ? 0 : 1,
      title: (main ? '所填论文 DOI 有' : '文中 DOI 有') + noticeCaption(records),
      page: pagesFound[0],
      quote: entry.quote,
      noticeKey: doi,
      where: name + ' · 第 ' + pagesFound.join('、') + ' 页 · ' + doi,
      url: 'https://doi.org/' + (id || doi),
      headers: ['日期', '记录类型', '通知 DOI', '记录编号'],
      rows: records.map(([type, date, doc, num]) => [
        date || '未注明',
        eventNames[type],
        doc || '未提供',
        num,
      ]),
      detail:
        '精确匹配原文 DOI ' +
        doi +
        '。Crossref / Retraction Watch 离线索引，生成于 ' +
        noticeIndex.built +
        '。附近原文为 ' +
        entry.sample,
      ask: '先区分本篇、引文和撤稿讨论，再核实通知原文及后续处理。比较引用日期与通知日期。文献被撤稿不代表引用它的论文有不端行为。',
    })
  }
  report.summary +=
    ' 离线核对 ' +
    sources.size +
    ' 个不同 DOI，' +
    count +
    ' 个有出版记录更新。' +
    (count > 80 ? '仅展示前 80 个。' : '')
}
function noticeInfo(c) {
  const result = c.noticeInfo
  if (!result) return ''
  const { matched, records, built, total, digest } = result
  return (
    '<h3>离线出版记录核对</h3><p>' +
    link(
      'https://www.crossref.org/documentation/retrieve-metadata/retraction-watch/',
      'Crossref / Retraction Watch',
    ) +
    ' · 生成于 ' +
    h(built) +
    ' · ' +
    total.toLocaleString() +
    ' 个原文 DOI。按 DOI 精确匹配，未匹配可能是收录、时效或解析限制。</p><small>索引源文件 SHA-256　' +
    h(digest) +
    '</small>' +
    (matched ? '<p>材料内有 ' + matched + ' 处 DOI 更新提示，详见引文证据卡。</p>' : '') +
    (records?.length
      ? '<p>所填 DOI 对应的更新</p>' +
        records
          .map(
            ([k, d, doi, n]) =>
              '<p>' +
              h(d) +
              '　' +
              h(eventNames[k]) +
              '　' +
              (doi ? link('https://doi.org/' + doi, doi) : '无通知 DOI') +
              '　记录 ' +
              h(n) +
              '</p>',
          )
          .join('')
      : '')
  )
}
function recordNotices(c) {
  if (typeof noticeIndex === 'undefined') return
  c.noticeInfo = {
    built: noticeIndex.built,
    total: noticeIndex.count,
    digest: noticeIndex.digest,
    matched: c.findings.filter((f) => f.noticeKey).length,
    records: noticeRows(c.doi || ''),
  }
}
function mergeEvents(records) {
  const map = new Map()
  for (const { DOI, type, source } of records) {
    if (!DOI || !type) continue
    const key = cleanDoi(DOI) + '|' + type
    if (!map.has(key)) map.set(key, { DOI, type, sources: new Set() })
    if (source) map.get(key).sources.add(source)
  }
  return [...map.values()].map(({ DOI, type, sources }) => ({
    DOI,
    type,
    source: [...sources].join(' / '),
  }))
}
