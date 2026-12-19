const supportedFile = /\.(xlsx|csv|txt|py|pdf|png|jpg|jpeg|webp)$/i
function numericSample() {
  // Synthetic sequence from a reproducible NumPy RandomState(42) draw.
  const values = [
    0.4967141530112327, -0.13826430117118466, 0.6476885381006925, 1.5230298564080254,
    -0.23415337472333597, -0.23413695694918055, 1.5792128155073915, 0.7674347291529088,
    -0.4694743859349521, 0.5425600435859647, -0.46341769281246226, -0.46572975357025687,
    0.24196227156603412, -1.913280244657798, -1.7249178325130328, -0.5622875292409727,
    -1.0128311203344238, 0.3142473325952739, -0.9080240755212109, -1.4123037013352915, 1.465648768921554,
    -0.22577630048653566, 0.06752820468792384, -1.4247481862134568,
  ]
  return new File(
    [['simulated_value', ...values.map((v) => (v * 5 + 21).toFixed(3))].join('\n')],
    '模拟测量.csv',
  )
}
async function expandFiles(files, c, update) {
  const result = []
  const known = new Set(c.files.map((f) => f.hash))
  async function add(file, source) {
    if (c.files.length + result.length >= 40) throw Error('已达到每案 40 份上限')
    if (file.size > 32 * 1024 * 1024) throw Error('超过单份 32 MB 上限')
    const hash = await digest(await file.arrayBuffer())
    if (known.has(hash) && source && c.files.some((item) => item.hash === hash)) {
      c.importLog.push(file.name + ' 与已导入材料内容相同，已跳过。')
      return
    }
    if (source) file.sourceURL = source
    known.add(hash)
    result.push(file)
  }
  for (const file of files) {
    if (!/\.zip$/i.test(file.name)) {
      try {
        await add(file, file.sourceURL)
      } catch (error) {
        c.importLog.push(file.name + ' · ' + error.message)
      }
      continue
    }
    update('展开补充材料 · ' + file.name)
    try {
      if (file.size > 32 * 1024 * 1024) throw Error('压缩包超过 32 MB')
      let size = 0
      const before = result.length
      const source = file.sourceURL || file.name
      const buffer = new Uint8Array(await file.arrayBuffer())
      const hash = await digest(buffer)
      const extracted = fflate.unzipSync(buffer, {
        filter(entry) {
          if (
            !supportedFile.test(entry.name) ||
            entry.name.includes('__MACOSX') ||
            entry.name.includes('~$')
          )
            return false
          if (entry.originalSize > 32 * 1024 * 1024) {
            c.importLog.push(entry.name + ' 超过 32 MB，已跳过。')
            return false
          }
          size += entry.originalSize
          if (size > 96 * 1024 * 1024) throw Error('展开后超过 96 MB，请分批导入')
          return true
        },
      })
      const entries = Object.entries(extracted).sort(
        ([a], [b]) => Number(/\.(xlsx|csv)$/i.test(b)) - Number(/\.(xlsx|csv)$/i.test(a)),
      )
      for (const [name, bytes] of entries) {
        await add(
          new File([bytes], name.split(/[\\/]/).at(-1)),
          source + ' · ' + name + ' · ZIP SHA-256 ' + hash,
        )
      }
      c.importLog.push(file.name + ' 已提取 ' + (result.length - before) + ' 份支持的材料。')
    } catch (error) {
      c.importLog.push(file.name + ' 解包未全部完成。' + error.message)
    }
  }
  return result
}
const PmcRoot = 'https://www.ebi.ac.uk/europepmc/webservices/rest/'
async function webRead(url,max=16000000) {
  let response
  try {response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(26000)})}
  catch {throw Error('公开来源暂时无法由浏览器读取，请下载后选择本地文件。')}
  if(!response.ok)throw Error('公开来源返回 HTTP '+response.status+'，可改用本地材料。')
  if(Number(response.headers.get('content-length'))>max)throw Error('文件超过本次大小限制')
  let size=0
  const reader=response.body.getReader(),parts=[]
  while(true){
    const {value,done}=await reader.read()
    if(done)break
    size+=value.length
    if(size>max){await reader.cancel();throw Error('文件超过本次大小限制')}
    parts.push(value)
  }
  return new Blob(parts,{type:response.headers.get('content-type')||''})
}
async function findOA(query,exact=false){
  const q=exact?'DOI:'+query:'('+query+') AND OPEN_ACCESS:Y'
  const raw=await webRead(PmcRoot+'search?format=json&pageSize=8&query='+encodeURIComponent(q),1800000)
  return (JSON.parse(await raw.text()).resultList?.result||[]).filter(r=>r.isOpenAccess==='Y'&&/^PMC\d+$/.test(r.pmcid)&&r.doi&&(!exact||r.doi.toLowerCase()===query.toLowerCase())).map(r=>({title:r.title||r.doi,doi:r.doi.toLowerCase(),pmcid:r.pmcid}))
}
async function requestSource({doi,url}){
  if(!url){
    const [entry]=await findOA(doi,true)
    return Response.json({links:entry?[PmcRoot+entry.pmcid+'/supplementaryFiles']:[]})
  }
  const remote=new URL(url)
  const valid={'static-content.springer.com':/^\/esm\//,'www.nature.com':/^\/articles\//,'www.ebi.ac.uk':/^\/europepmc\/webservices\/rest\/PMC\d+\/supplementaryFiles$/,'pmc-oa-opendata.s3.amazonaws.com':/^\/PMC\d+\.\d+\//,'journals.plos.org':/^\/\w+\/article\/file/,'cdn.elifesciences.org':/^\/articles\//}
  if(remote.protocol!=='https:'||remote.username||remote.password||remote.port||!Object.hasOwn(valid,remote.hostname)||!valid[remote.hostname].test(remote.pathname))throw Error('请从原始来源下载，再选择本地文件。')
  const blob=await webRead(url,32*1024*1024)
  let name=decodeURIComponent(remote.pathname.split('/').at(-1))
  const head=await blob.slice(0,30).text()
  if(head.startsWith('PK')){if(!/\.(xlsx|zip)$/i.test(name))name+='.zip'}
  else if(head.startsWith('%PDF')){if(!name.endsWith('.pdf'))name+='.pdf'}
  else if(!/\.(txt|csv)$/i.test(name)||head.trim().startsWith('<')) throw Error('未取得可识别的附件。')
  return new Response(blob,{headers:{'X-File-Name':encodeURIComponent(name)}})
}
async function publicData8({op,doi,term,pmcid,figure}){
  if(op==='search')return findOA(term)
  if(op==='text'){
    const [record]=await findOA(doi,true)
    if(!record)throw Error('未找到可读取的公开正文，可选择本地 PDF 或 TXT。')
    const url=PmcRoot+record.pmcid+'/fullTextXML'
    let xml=await (await webRead(url,10000000)).text()
    if(/^10\.1371\/journal\.pone\.\d+$/i.test(doi))xml=xml.replace(/xlink:href="pone\.\d+\.(g\d+)(?:\.jpg)?"/gi,(_,n)=>'xlink:href="'+doi+'.'+n+'"')
    return {url,xml,pmcid:record.pmcid}
  }
  if(!/^PMC\d+$/.test(pmcid)||!(/^[a-z0-9][a-z0-9_.-]{0,145}\.(?:png|jpg|jpeg)$/i.test(figure)||/^g\d{3}$/.test(figure)))throw Error('不支持此图片编号')
  const key=/^g\d{3}$/.test(figure)?doi.split('journal.').at(-1)+'.'+figure+'.jpg':figure
  const url='https://pmc-oa-opendata.s3.amazonaws.com/'+pmcid+'.1/'+encodeURIComponent(key)
  const blob=await webRead(url)
  return {url,blob}
}
async function sourceFiles(doi, links, log, update) {
  const files = []
  try {
    update('查找公开补充材料…')
    if (!links?.length) {
      const res = await requestSource({ doi })
      const data = await res.json()
      links = data.links
      if (!links.length && !/^10\.1038\/[a-zA-Z0-9.-]+$/.test(doi)) {
        log.push('未找到可直接获取的公开附件，请从期刊页面补充材料。')
        return []
      }
    }
    const targets = [...new Set(links)]
    if (/^10\.1038\/[a-zA-Z0-9.-]+$/.test(doi)) {
      const pdf = 'https://www.nature.com/articles/' + doi.slice(8) + '.pdf'
      if (!targets.includes(pdf)) targets.splice(Math.min(1, targets.length), 0, pdf)
    }
    const queue = targets.slice(0, 12)
    if (targets.length > 12) log.push('附件超过 12 份，本次优先获取前 12 份。')
    let bytes = 0
    async function retrieve() {
      while (queue.length) {
        const url = queue.shift()
        update('获取公开附件 · 剩余 ' + (queue.length + 1) + ' 份')
        try {
          const res = await requestSource({ url })
          const blob = await res.blob()
          if (bytes + blob.size > 128 * 1024 * 1024) throw Error('本次网络导入超过 128 MB')
          bytes += blob.size
          const file = new File([blob], decodeURIComponent(res.headers.get('X-File-Name')))
          file.sourceURL = url
          files.push(file)
        } catch (error) {
          log.push(url + ' · ' + error.message)
        }
      }
    }
    await Promise.all([retrieve(), retrieve()])
    log.push('发现 ' + targets.length + ' 个附件链接，成功获取 ' + files.length + ' 份。')
  } catch (error) {
    log.push('附件获取未完成。' + error.message)
  }
  return files.sort((a, b) => a.name.localeCompare(b.name))
}
async function importMore() {
  popup('获取公开附件', '<div id="running"><output id="progress">查询论文…</output></div>')
  const panel = $('#running')
  const links = current.links || []
  await scanBatch([], { links, fetchSource: true }, current.doi, true, panel)
}
async function readManifest(file) {
  const text = await file.text()
  if (!/source_data_link/i.test(text.split('\n')[0])) return false
  const [headers, ...rows] = csvRows(text)
  const source = headers.indexOf('source_data_link'),
    paper = headers.indexOf('paper_link'),
    title = headers.indexOf('title')
  if (Math.min(source, paper, title) < 0) return false
  const entries = rows
    .map((row, index) => ({
      title: row[title],
      doi: (row[paper] || '').replace(/^https?:\/\/doi\.org\//i, ''),
      links: (row[source] || '').split(/\s+;\s+/).filter((s) => /^https:\/\/[^\s]+$/i.test(s)),
      num: index + 1,
    }))
    .filter((item) => item.title)
  popup(
    '从文献清单审查',
    `<p>识别到 ${entries.length} 篇。选择一篇后获取其公开源数据，Nature 系列还会尝试获取公开正文 PDF。清单中的问题摘要不参与检测。</p>
    <form>${field('筛选论文', 'search', '', '序号、标题或 DOI')}<label>选择论文<select size="7" name="entry" required></select></label><p id="manifestInfo"></p>${submit('获取并审查')}</form>`,
    true,
  )
  const select = modal.querySelector('select')
  const search = modal.querySelector('[name=search]')
  function refresh() {
    const keyword = search.value.trim().toLowerCase()
    select.replaceChildren()
    for (const item of entries) {
      if (
        keyword &&
        !(
          item.num + '' === keyword ||
          (!/^\d+$/.test(keyword) && (item.title + ' ' + item.doi).toLowerCase().includes(keyword))
        )
      )
        continue
      select.append(new Option(item.num + ' · ' + item.title, item.num))
    }
    select.selectedIndex = 0
    select.onchange()
  }
  select.onchange = () => {
    const selected = entries.find((e) => e.num === +select.value)
    $('#manifestInfo').textContent = selected
      ? selected.doi + ' · ' + selected.links.length + ' 个来源链接'
      : '未匹配论文'
  }
  search.oninput = refresh
  refresh()
  onForm(async (data) => {
    const item = entries.find((e) => e.num === +data.entry)
    if (!item || !/^10\.\d{4,9}\/\S+$/.test(item.doi)) throw Error('请选择有有效 DOI 的论文')
    popup('审查公开源数据', '<div id="running"><output id="progress"></output></div>')
    await scanBatch(
      [],
      { title: item.title, links: item.links, fetchSource: true },
      item.doi,
      false,
      $('#running'),
    )
  })
  return true
}

// PaperLens 8. Compare only a small arithmetic grammar. No uploaded code is executed.
const metricNames = {f1:'F1', f1score:'F1', precision:'Precision', recall:'Recall',
  sensitivity:'Recall', specificity:'Specificity', accuracy:'Accuracy', acc:'Accuracy',
  iou:'IoU', dice:'Dice', dicecoefficient:'Dice', jaccard:'IoU', fpr:'FPR', fnr:'FNR'}
const normalizedMetric = s => Object.hasOwn(metricNames,s.toLowerCase().replace(/[_\s-]/g,'')) ?
  metricNames[s.toLowerCase().replace(/[_\s-]/g,'')] : ''
const metricInputs = [[7,13,3,2],[17,5,4,9],[11,19,1,7],[3,6,8,5],[29,41,13,4]]
// Keep the inputs identical across equivalent formulas in P/R and TP/FP/TN/FN.
function trialFormula(source, paper) {
  let s = source.trim()
  if (paper) s = s.replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g,'(($1)/($2))')
    .replace(/[×⋅·]|\\(?:cdot|times)\b/g,'*').replace(/[−–]/g,'-').replace(/÷/g,'/')
    .replace(/(\d)\s*(?=[a-z(])/ig,'$1*').replace(/\bPR\b/g,'P*R')
    .replace(/\b(P|R)\s+(?=[PR]\b)/g,'$1*')
  if (s.length>280) return
  const parts=s.toLowerCase().match(/[a-z_]\w*|\d+(?:\.\d+)?|[^\s]/g) || []
  const canonical = {tp:'tp',tn:'tn',fp:'fp',fn:'fn',p:'p',r:'r',precision:'p',recall:'r',
    true_positives:'tp',true_negatives:'tn',false_positives:'fp',false_negatives:'fn'}
  if (parts.length>100 || !parts.includes('/') || !parts.some(x=>Object.hasOwn(canonical,x))) return
  try {
    return metricInputs.map(([tp,tn,fp,fn])=>{
      const vars={tp,tn,fp,fn,p:tp/(tp+fp),r:tp/(tp+fn)}
      let i=0
      function atom() {
        const x=parts[i++]
        if(x==='(') {const v=expr(); if(parts[i++]!==')')throw Error(); return v}
        if(Object.hasOwn(canonical,x))return vars[canonical[x]]
        if(/^\d+(?:\.\d+)?$/.test(x))return Number(x)
        throw Error()
      }
      function term() {
        let v=atom()
        while(parts[i]==='*'||parts[i]==='/')v=parts[i++]==='*'?v*atom():v/atom()
        return v
      }
      function expr(){
        let v=term()
        while(parts[i]==='+'||parts[i]==='-')v=parts[i++]==='+'?v+term():v-term()
        return v
      }
      const v=expr()
      if(i!==parts.length || !Number.isFinite(v)) throw Error()
      return v
    })
  } catch {return}
}
function paperMetrics(pages) {
  const out=[]
  for (const [i,page] of pages.entries()) {
    const pattern=/\b(F[\s_-]*[1₁](?:[\s_-]*score)?|precision|recall|sensitivity|specificity|accuracy|acc|iou|dice(?:\s*coefficient)?|jaccard|fpr|fnr)\s*=\s*/gi
    for(const m of page.matchAll(pattern)){
      let rhs=page.slice(m.index+m[0].length,m.index+m[0].length+281)
        .split(/[\r\n,，;；。$]|\.(?!\d)|\s+(?=(?:and|where|with|in|is|for|as|which|here|the|we)\b|[a-z_]\w*\s*=)/i)[0]
        .replace(/\s+\(\d{1,3}\)\s*$/,'').trim()
      if(!rhs.includes('/')&&!rhs.includes('\\frac')) continue
      out.push({metric:normalizedMetric(m[1].replace('₁','1')),rhs,page:i+1,quote:m[0]+rhs})
      if(out.length===50)return out
    }
  }
  return out
}
function codeMetrics(text){
  const out=[]
  let fn='',indent=-1,buffer='',start=0
  const masked=text.replace(/'''[\s\S]*?(?:'''|$)|"""[\s\S]*?(?:"""|$)|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|#[^\n]*/g,
    m=>m.replace(/[^\n]/g,' '))
  for(const [i,line] of masked.split(/\r?\n/).entries()){
    if(!buffer) start=i
    buffer+=line+' '
    if(buffer.length<500 && ((buffer.match(/\(/g)||[]).length>(buffer.match(/\)/g)||[]).length || /\\\s*$/.test(line)))continue
    const s=buffer.replace(/\\\s+/g,' ')
    buffer=''
    if(!s.trim())continue
    if(s.search(/\S/)<=indent)fn=''
    const def=s.match(/^\s*def\s+(\w+)\s*\([^)]*\)\s*:\s*(.*)/)
    if(def) {fn=normalizedMetric(def[1].replace(/^(?:compute|calculate|get)_/,'').replace(/_score$/,''));indent=s.search(/\S/)}
    const stmt=def?def[2]:s.trim()
    const assignment=stmt.match(/^(\w+)\s*=(?!=)\s*(.*)$/)
    const metric=assignment?normalizedMetric(assignment[1]):/^return\s+/.test(stmt)?fn:''
    const rhs=(assignment?assignment[2]:stmt.replace(/^return\s+/,'')).trim()
    if(metric && rhs.length<=280 && rhs)out.push({metric,rhs,line:start+1})
    if(out.length===80) break
  }
  return out
}
function compareMetrics(c){
  const rows=[], findings=[]
  const code=c.files.filter(x=>x.ext==='py')
  for(const paper of c.files) for(const spec of paper.equations||[]){
    if(rows.length>=60)break
    const matches=code.flatMap(file=>(file.metrics||[]).filter(m=>m.metric===spec.metric).map(m=>({file,m})))
    const loc=paper.name+' 第 '+spec.page+' 页'
    if(!matches.length)rows.push([spec.metric,loc+' · '+spec.rhs,'—','—','缺少同名实现'])
    for(const {file,m} of matches){
      if(rows.length>=60)break
      const a=trialFormula(spec.rhs,true),b=trialFormula(m.rhs,false)
      const pos=file.name+' 第 '+m.line+' 行'
      const n=a&&b?a.filter((v,i)=>Math.abs(v-b[i])>1e-9).length:null
      rows.push([spec.metric,loc+' · '+spec.rhs,pos,m.rhs,n===null?'表达式超出支持范围':n?n+'/5 组输出不同':'5 组相符，未证明等价'])
      if(n)findings.push({
        kind:3,level:1,title:spec.metric+' 公式与 Python 表达式输出不同',fileId:paper.id,
        where:loc+' ↔ '+pos,page:spec.page,quote:spec.quote,
        detail:'论文写作 '+spec.quote+'。代码表达式为 '+m.rhs+'。在五组同一混淆矩阵输入中，'+n+' 组的结果相差超过 10⁻⁹。P 和 R 按精确率与召回率计算。仅按算术表达式复算，未运行代码。',
        headers:['TP','TN','FP','FN','论文公式','代码表达式'],
        rows:metricInputs.map((x,i)=>[...x,+a[i].toPrecision(10),+b[i].toPrecision(10)]),
        ask:'确认实际调用的函数、变量定义、正类、平均方式及版本。不同统计口径也可能产生差异。'
      })
    }
  }
  c.metricRows=rows
  return findings
}
function contexts8(pages,refs){
  // Also handle numbered bibliographies after a heading, without guessing a DOI from the body.
  let bibliography=false
  for(const [i,page] of pages.entries()){
    const heading=/(?:\bReferences\b|参考文献)\s*(?=\d{1,3}[.)、]\s*)/i.exec(page)
    if(heading)bibliography=true
    if(!bibliography || refs.length>=80)continue
    const text=heading?page.slice(heading.index+heading[0].length):page
    const entries=text.split(/(?:^|\s)(\d{1,3})[.)、]\s+(?=[A-Z\u4e00-\u9fff])/)
    for(let j=1;j<entries.length && refs.length<80;j+=2){
      const m=entries[j+1].slice(0,600).match(/^(.*?)\b(10\.\d{4,9}\/[a-z0-9._;()/-]+)/is)
      if(!m || m[1].length<10)continue
      const doi=cleanDoi(m[2])
      if(!refs.some(r=>r.number===entries[j] && r.doi===doi))
        refs.push({doi,number:entries[j],page:i+1,entry:m[1].trim(),context:''})
    }
  }
  for(const ref of refs) {
    ref.claims=[]
    for(const [i,pg] of pages.entries()){
      if(i+1>ref.page || ref.claims.length>=5)break
      let body=pg.split(/(?:\bReferences\b|参考文献)\s*(?=\[?\d)/i)[0]
      if(i+1===ref.page && ref.entry) {
        const end=body.indexOf(ref.entry)
        if(end>=0)body=body.slice(0,end)
      }
      for(const m of body.matchAll(/\[([\d,\s–-]{1,36})\]/g)){
        const hit=m[1].split(',').some(n=>{
          const [a,b]=n.trim().split(/[-–]/).map(Number)
          return +ref.number>=a && +ref.number<=(b||a)
        })
        if(!hit)continue
        const left=body.slice(Math.max(0,m.index-350),m.index).trim().replace(/[.。]$/,'').split(/[。！？!?\n]|\.\s+/).at(-1)
        const right=body.slice(m.index+m[0].length,m.index+m[0].length+240).split(/[。！？!?\n]|\.(?=\s|$)/)[0]
        const quote=(left+' '+m[0]+right).trim()
        if(quote.length<10 || /^(\[\d+\]\s*)?$/.test(quote) || quote.includes(ref.doi))continue
        ref.claims.push({page:i+1,quote})
        if(ref.claims.length===5)break
      }
    }
    if(ref.claims.length)ref.context=ref.claims[0].quote
  }
}
function refTerms(text){
  const stop=new Set('that they this were with using from also after more have showed study among their than could these patients treatment group found compared results significant significantly associated causes cause caused leads effects effect increase increased decrease decreased reduces reduced reduction association causal evidence suggest observed between associated'.split(' '))
  const terms=new Set()
  for(const w of text.toLowerCase().match(/[a-z][a-z0-9-]{2,}|[\u4e00-\u9fff]+/g)||[]){
    if(/^[a-z]/.test(w)){if(!stop.has(w))terms.add(w.replace(/s$/,''))}
    else for(let i=1;i<w.length;i++)if(!/表明|导致|显著|增加|降低|研究|发现|相关|结果|影响|可以|没有|治疗|患者|之间|存在|认为/.test(w.slice(i-1,i+1)))terms.add(w.slice(i-1,i+1))
  }
  return terms
}
function stance8(s){
  if(/\b(?:did not|does not|not significantly|no significant|no association|not associated|no evidence|could not|cannot|inconclusive|not statistically significant|not causal)\b|(?:未见|未能|无法|不显著|无显著|并无|没有|不支持|未发现|无统计学意义|不能|未增加|未降低|未提高|未减少|不导致|未引起)/i.test(s))return -2
  if(/\b(?:may|could|might|hypothes\w+|possibly)\b|可能|推测|或许/i.test(s))return 0
  if(/\b(?:reduce[sd]?|decrease[sd]?|lower(?:ed|s)?|declined?|diminished)\b|下降|降低|减少|减弱/i.test(s))return -1
  if(/\b(?:increase[sd]?|elevated?|raise[sd]?|higher|enhanced?)\b|上升|升高|增加|提高|增强/i.test(s))return 1
  if(/\b(?:caus(?:e[sd]?|al)|prove[sd]?|leads? to)\b|导致|引起|证实/i.test(s))return 2
  return 0
}
function referenceMatch(claim,paragraphs) {
  const q=refTerms(claim)
  let best=null
  for(const p of paragraphs){
    const v=refTerms(p.text)
    const common=[...q].filter(w=>v.has(w))
    const score=common.length/Math.sqrt(v.size*q.size)
    if(common.length>=2 && common.length>=q.size*0.32 && score>=0.26 && (!best||score>best.score))
      best={...p,score,common}
  }
  if(!best)return
  const a=stance8(claim),b=stance8(best.text)
  best.warning=a&&a!==-2&&b===-2?'原文含否定或限制性措辞':
    Math.abs(a)===1&&a===-b?'增减方向可能相反':
    a===2&&/\b(?:correlation|associated|association|observational)\b|相关|观察性/i.test(best.text)?'因果表述与相关性表述需核对':''
  return best
}
function checkFulltext(c,{file,ref},source,paragraphs){
  const claims=ref.claims||[]
  const result=[]
  const rows=[]
  for(const cl of claims){
    const match=referenceMatch(cl.quote,paragraphs)
    const loc=file.name+' 第 '+cl.page+' 页 ['+ref.number+']'
    const where=match?source.name+' · '+match.label:'未定位到足够相关的段落'
    const row=[loc,cl.quote,where,match?.text||'—',match?(match.warning||'已定位，需人工核对含义'):'无法判断']
    rows.push(row)
    if(match?.warning)result.push({
      title:'引文 ['+ref.number+'] · '+match.warning,kind:4,level:1,where:loc+' ↔ '+where,
      fileId:file.id,page:cl.page,quote:cl.quote,url:'https://doi.org/'+ref.doi,
      sources:match.page?[{id:source.id,page:match.page,quote:match.text}]:[],
      rows:[row],headers:refHeaders8,detail:'在所取正文中按共同词排序，重合词包括 '+match.common.slice(0,8).join('、')+'。只检测措辞，无法据此确认误引。被引文献 DOI '+ref.doi+'。'+source.identity,
      ask:'核对被引论文原段上下文、研究对象、比较方向、时间点和并列引用。否定词可能修饰不同结局。'
    })
  }
  if(!claims.length)rows.push([file.name+' ['+ref.number+']','正文中未定位到引用编号',source.name,'—','无法判断'])
  ;(c.fullChecks??=[]).push({source:source.name,doi:ref.doi,hash:source.hash,status:source.identity,count:paragraphs.length,rows})
  return result
}
const refHeaders8=['引用位置','正文说法','被引原文位置','原文摘录','核查状态']
function paragraphs8(sections){
  const result=[]
  for(const section of sections){
    for(const txt of section.text.replace(/\s+/g,' ').split(/(?<=[。！？])|(?<=[.!?])\s+(?=[A-Z0-9])/)){
      const text=txt.trim()
      if(text.length>=10 && text.length<=800)result.push({...section,text})
      if(result.length>=5000)return result
    }
  }
  return result
}
function evidenceTrail8(c){
  let out=''
  if(c.metricRows?.length)out+='<h3>论文公式与代码</h3><p>基于 5 组人工输入的静态复算。最多展示 60 组对照，未运行项目。</p>'+table({headers:['指标','论文位置和算式','Python 位置','代码表达式','复算'],rows:c.metricRows})
  for(const check of c.fullChecks||[])out+='<h3>被引正文对照 · '+h(check.doi)+'</h3><p>'+h(check.source)+' · '+h(check.status)+' · 纳入 '+check.count+' 个句段。每条引文最多取 5 处，按词汇匹配，仅供人工核实。'+h(check.passages||'')+'</p><small>SHA-256 · '+h(check.hash)+'</small>'+table({headers:refHeaders8,rows:check.rows})
  if(c.openChecks?.length)out+='<h3>对照论文图片</h3>'+table({headers:['来源','取图结果','已比较 / 可用图对','新增候选'],rows:c.openChecks})
  return out
}
function parseArticle8(data,doi){
  const xml=new DOMParser().parseFromString(data.xml,'application/xml')
  const id=xml.querySelector('front article-meta article-id[pub-id-type="doi"]')?.textContent.trim().toLowerCase()
  if(xml.querySelector('parsererror') || id!==doi)throw Error('开放正文无法解析或 DOI 不一致，未进行比对。')
  const title=xml.querySelector('article-title')?.textContent.slice(0,240)||doi
  const sections=[...xml.querySelectorAll('body p')].map((node,i)=>({
    text:node.textContent,label:(node.closest('sec')?.querySelector('title')?.textContent||'正文').slice(0,80)+' · 段 '+(i+1)
  }))
  const figures=[]
  for(const node of xml.querySelectorAll('body fig graphic')){
    const src=node.getAttribute('xlink:href')||node.getAttribute('href')||''
    const key=src.includes(doi+'.g')?src.slice(-4):src
    if(!/^(?:g\d{3}|[a-z0-9][a-z0-9_.-]*\.(?:jpe?g|png))$/i.test(key)||figures.some(x=>x.key===key))continue
    const label=node.closest('fig')?.querySelector('label')?.textContent.trim()||'图 '+(figures.length+1)
    figures.push({key,label:label.slice(0,80),num:+(label.match(/\d+/)?.[0]||figures.length+1)})
  }
  return {title,sections,figures}
}
async function refPages8(blob,ext,update){
  if(blob.size>32*1024*1024)throw Error('对照文件超过 32 MB')
  if(ext==='txt')return [await blob.text()]
  if(ext!=='pdf')throw Error('请使用 PDF 或 TXT 全文')
  const pdf=await openPDF(new Uint8Array(await blob.arrayBuffer()))
  const pages=[]
  try{
    for(let n=1;n<=pdf.numPages;n++){
      update('读取被引原文 · 第 '+n+' / '+pdf.numPages+' 页')
      const page=await pdf.getPage(n)
      pages.push((await page.getTextContent()).items.map(x=>x.str).join(' '))
      page.cleanup()
    }
  }finally{await pdf.destroy()}
  return pages
}
async function readRef8(c,record,file,update,pending){
  const doi=record.ref.doi
  let blob,info,sections
  if(file){
    const ext=file.name.split('.').pop().toLowerCase()
    const pages=await refPages8(file,ext,update)
    const id=pages[0].slice(0,3000).match(/(?:doi\s*:\s*|doi\.org\/)(10\.\d{4,9}\/[a-z0-9._;()/-]+)/i)
    if(id && cleanDoi(id[1]).toLowerCase()!==doi)throw Error('被引文件首页 DOI 与所选条目不一致，请核对版本。')
    sections=[]
    for(const [i,s] of pages.entries()){
      const body=s.split(/\bReferences\b(?=\s+\[?\d)|参考文献(?=\s*\[?\d)/i)[0]
      sections.push({text:body,page:i+1,label:'第 '+(i+1)+' 页'})
      if(s.length!==body.length)break
    }
    blob=file
    info={name:file.name,ext,pages:pages.length,origin:'本地被引文献',identity:id?'首页 DOI 相符':'按提供的编号匹配，首页 DOI 未核实'}
  }else{
    update('获取开放全文 · '+doi)
    const data=await publicData8({op:'text',doi})
    const article=parseArticle8(data,doi)
    sections=article.sections
    blob=new Blob([data.xml],{type:'application/xml'})
    info={name:article.title+'.xml',ext:'xml',origin:data.url,identity:'公开全文 DOI 相符'}
  }
  const hash=await digest(await blob.arrayBuffer())
  if(record.file.hash===hash)throw Error('被引全文与待审文件相同，请另选文件。')
  const paragraphs=paragraphs8(sections)
  if(!paragraphs.length)throw Error('未取得可比对的正文句段，请提供可复制文字的 PDF 或 TXT。')
  const prior=c.files.find(x=>x.referenceOnly&&x.hash===hash)
  const source=prior||{...info,hash,id:uid(),referenceOnly:true,summary:'仅用于被引正文对照。'+info.identity}
  if(c.fullChecks?.some(x=>x.hash===hash&&x.key===record.file.id+'-'+record.ref.number))throw Error('此条引文已与相同文件核对。')
  let overlap={status:'正文文件不可用，未进行连续文字比对。'}
  const manuscript=pending.find(([k])=>k===record.file.id)?.[1]||await getFile(record.file.id)
  if(manuscript){
    try{
      const pages=await refPages8(manuscript,record.file.ext,()=>update('核对正文与来源的连续相同文本'))
      overlap=overlapPassage10(pages,sections,record.file,source)
    }catch{overlap={status:'无法读取待审正文，连续文字比对未完成。'}}
  }
  const findings=checkFulltext(c,record,source,paragraphs)
  c.fullChecks.at(-1).passages=overlap.status
  if(overlap.card&&!c.findings.some(f=>f.where===overlap.card.where&&f.title===overlap.card.title))findings.push(overlap.card)
  c.fullChecks.at(-1).key=record.file.id+'-'+record.ref.number
  c.findings.push(...findings)
  if(!prior){
    c.files.push(source)
    pending.push([source.id,blob])
  }
}

// Compare only provided or explicitly requested full texts. Find long, contiguous word sequences,
// ignoring punctuation and case. No network searches, no submission of manuscript contents.
function overlapPassage10(pages,sections,file,source){
  const size=14,cap=80000,positions=new Map()
  function units(text){
    return [...text.matchAll(/\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu)]
      .map(m=>({start:m.index,end:m.index+m[0].length,word:m[0].normalize('NFKC').toLowerCase()}))
  }
  const key=(seq,i)=>seq.slice(i,i+size).map(t=>t.word).join(' ')
  let count=0,covered=0,limit=false
  for(const section of sections){
    if(count>=cap){limit=true;break}
    const words=units(section.text.slice(0,400000)).slice(0,cap-count)
    count+=words.length
    if(count===cap||section.text.length>400000)limit=true
    for(let i=0;i<=words.length-size;i+=4){
      const k=key(words,i)
      if(!positions.has(k))positions.set(k,{section,words,i})
    }
  }
  let best=null
  for(const [page,raw] of pages.entries()){
    const text=raw.split(/(?:\bReferences\b|参考文献)\s*(?=\[?\d)/i)[0]
    if(covered>=cap){limit=true;break}
    const a=units(text.slice(0,400000)).slice(0,cap-covered)
    covered+=a.length
    if(covered===cap||text.length>400000)limit=true
    for(let x=0;x<=a.length-size;x++){
      const match=positions.get(key(a,x))
      if(!match)continue
      const {section,words:b,i:y}=match
      let n=size
      while(a[x+n]&&b[y+n]&&a[x+n].word===b[y+n].word)n++
      let before=0
      while(before<3&&a[x-before-1]&&b[y-before-1]&&a[x-before-1].word===b[y-before-1].word)before++
      const part=a.slice(x-before,x+n)
      if(part.length>=36&&part.length>(best?.length||0)){
        const han=part.filter(v=>/\p{Script=Han}/u.test(v.word)).length
        const letters=part.filter(v=>/\p{L}/u.test(v.word))
        if((han<part.length/2||part.length>=60)&&letters.length>=part.length*.7&&new Set(letters.map(t=>t.word)).size>=18){
          const sample=text.slice(part[0].start,part.at(-1).end)
          const other=section.text.slice(b[y-before].start,b[y+n-1].end)
          best={length:part.length,page:page+1,section,quote:sample.slice(0,240),other:other.slice(0,240)}
        }
      }
      x+=n-1
    }
    if(text.length!==raw.length)break
  }
  const status='连续文字比对覆盖正文 '+covered+'、对照材料 '+count+' 个词或汉字。'+(limit?'达到长度上限。':'')
  if(!best)return {status}
  return {status,card:{kind:4,level:1,title:'正文与被引原文存在较长连续相同文本',fileId:file.id,page:best.page,
    quote:best.quote,where:file.name+' 第 '+best.page+' 页 ↔ '+source.name+' · '+best.section.label,
    sources:best.section.page?[{id:source.id,page:best.section.page,quote:best.other}]:[],
    headers:['材料','对应片段（前 240 字符）'],rows:[['待审正文',best.quote],['被引原文',best.other]],
    detail:status+'忽略标点及大小写后，发现连续 '+best.length+' 个词或汉字相同。已选出一处长片段。此处只比较提供的两份材料。',
    ask:'核实是否为规范引述、方法模板、同一研究的其他版本或已披露复用。不能仅凭文字相同认定抄袭。'}}
}
function finishCompare8(c,priorCount,notice){
  const index=state.cases.findIndex(x=>x.id===c.id)
  if(index<0||current?.id!==c.id)return
  c.lastScan=new Date().toLocaleString()
  state.cases[index]=c
  openCase(c.id)
  if(c.findings.length>priorCount){selected=priorCount;drawIssues()}
  message(notice+' · 新增 '+(c.findings.length-priorCount)+' 条线索')
}
function fullDialog8(){
  const records=refRecords(current)
  popup('核对被引正文','<form>'+choice('选择正文引文','ref',records.map(({file,ref})=>file.name+' ['+ref.number+'] '+ref.doi))+
    '<label class="upload">被引 PDF 或 TXT（可选）<input type="file" name="source" accept=".pdf,.txt"></label>'+
    '<p class="hint">上传的全文只作本地对照。留空时按所选 DOI 请求开放正文，先核对 DOI，再定位可能相关的句段。不会发送你的稿件。</p><output id="fullProgress"></output>'+submit('对照原文')+'</form>')
  const progress=$('#fullProgress')
  const input=modal.querySelector('[name=source]')
  onForm(async data=>{
    const c=structuredClone(current)
    if(c.files.length>=40)throw Error('已达到 40 份材料上限')
    const update=t=>{if(!modal.open||!progress.isConnected)throw Error('已停止');progress.textContent=t}
    const pending=[]
    const count=c.findings.length
    await readRef8(c,records[+data.ref],input.files[0],update,pending)
    update('保存原文与定位记录')
    await storeFiles(pending)
    if(progress.isConnected&&modal.open)finishCompare8(c,count,'正文对照已保存到核验明细')
  })
}
async function view8(info,blob){
  const url=URL.createObjectURL(blob)
  try{
    const img=await loadPicture(url)
    return {...info,texture:textureMap(img),views:transforms.map((_,i)=>thumbnail(img,i))}
  }finally{URL.revokeObjectURL(url)}
}
function onlineDialog8(){
  popup('检索公开论文图片','<form>'+
    field('检索开放论文（可选）','term','','输入公开关键词或作者名')+
    button('publicSearch','搜索 Europe PMC','ScanSearch','subtle')+'<div id="paperHits"></div>'+
    area('对照论文 DOI，每行一篇，最多 3 篇','dois','','10.1371/journal.pone.0109734')+
    field('指定图号（可选，应用于各篇）','numbers','','如 4,5，留空取前 6 张')+
    '<p class="hint">只提交检索词、DOI 与图号。按 DOI 尝试获取 PMC 存档原图，在本地比对。每篇最多 6 张，对照本案前 12 张可用图。检索结果不代表所有论文。导出时包含命中的对照图片。</p><output id="openProgress"></output>'+submit('获取图片并比对')+'</form>',true)
  const panel=$('#openProgress')
  const update=t=>{if(!modal.open||!panel.isConnected)throw Error('已停止');panel.textContent=t}
  const form=modal.querySelector('form')
  const input=form.elements.dois
  const search=form.querySelector('[data-do=publicSearch]')
  search.onclick=async()=>{
    try{
      search.disabled=true
      update('搜索开放论文…')
      const items=await publicData8({op:'search',term:form.elements.term.value.trim()})
      update(items.length?'选择论文加入下方列表':'未找到有 DOI 的开放论文')
      const list=$('#paperHits')
      list.replaceChildren()
      for(const item of items){
        const el=document.createElement('button')
        el.type='button'
        el.className='textBtn'
        el.textContent='+ '+item.title+' · '+item.doi
        el.onclick=()=>{input.value=[...new Set([...input.value.split(/\s+/),item.doi])].filter(Boolean).join('\n')}
        list.append(el)
      }
    }catch(e){if(panel.isConnected&&modal.open)message(e.message)}
    finally{search.disabled=false}
  }
  onForm(async data=>{
    const c=structuredClone(current)
    const dois=[...new Set(data.dois.split(/\s+/).filter(Boolean).map(d=>d.toLowerCase().replace(/^https?:\/\/doi\.org\//,'')))]
    const numbers=data.numbers?data.numbers.split(/[,，\s]+/).map(Number):[]
    if(!dois.length||dois.length>3||dois.some(x=>!/^10\.\d{4,9}\/[a-z0-9._()/;-]+$/.test(x)))throw Error('请填入 1 至 3 个有效 DOI')
    if(numbers.length>6||numbers.some(n=>!Number.isInteger(n)||n<1))throw Error('请输入最多 6 个正整数图号')
    update('读取本案图像')
    const {output,total,missing}=await historicImages(c,12)
    if(!output.length)throw Error('本案无可读取的图片，请先补充论文或图片。')
    for(const item of output)delete item.historyId
    const count=c.findings.length
    const pending=[]
    const status=[]
    c.openChecks??=[]
    for(const doi of dois){
      let n=0,acquired=0,added=0,planned=0
      const notes=[]
      try{
        if(doi===(c.doi||c.possibleDOI||'').toLowerCase())throw Error('与待审 DOI 相同，跳过')
        update('获取图表清单 · '+doi)
        const data=await publicData8({op:'text',doi})
        const article=parseArticle8(data,doi)
        const figs=article.figures.filter(x=>!numbers.length||numbers.includes(x.num)).slice(0,6)
        planned=figs.length
        if(!planned)throw Error('无可取的对应图号')
        if(numbers.some(num=>!figs.some(x=>x.num===num)))notes.push('部分指定图号不在清单内')
        for(const fig of figs){
          update(doi+' · '+fig.label+' · 正在取图')
          try{
            const {url,blob}=await publicData8({op:'image',doi,pmcid:data.pmcid,figure:fig.key})
            const hash=await digest(await blob.arrayBuffer())
            const id=uid()
            const ref=await view8({id,name:fig.label,sourceHash:hash},blob)
            acquired++
            let keep=false
            for(const source of output){
              update(doi+' · '+fig.label+' · 比对 '+(n+1)+' / '+(planned*output.length))
              await new Promise(r=>setTimeout(r,0))
              const hits=comparePair(source,ref,{title:doi,doi})
              n++
              for(const hit of hits){
                if(c.findings.some(f=>f.publicImage===url && f.images?.[0]===source.id && f.title===hit.title.replace('跨报告','公开对照')))continue
                hit.publicImage=url
                hit.url=url
                hit.title=hit.title.replace('跨报告','公开对照')
                hit.detail='公开对照文献《'+article.title+'》 · '+doi+' · '+fig.label+' · 原图 SHA-256 '+hash+'。\n'+hit.detail.replaceAll('对照报告','公开对照论文')
                keep=true
                c.findings.push(hit)
                added++
              }
            }
            if(keep)pending.push([id,blob])
          }catch(err){notes.push(fig.label+' '+err.message)}
        }
      }catch(err){notes.push(err.message)}
      const label=acquired+'/'+planned+' 张，对照本案 '+output.length+'/'+total+' 张'+(missing?'，部分本地图缺失':'')+'。'+notes.join('。')
      c.openChecks.push([doi,label,n+' / '+(acquired*total),added])
      status.push(doi+' 取图 '+acquired+' 张，比对 '+n+' 对'+(notes.length?'，详见核验明细':''))
    }
    update('保存公开图片对照结果')
    if(pending.length)await storeFiles(pending)
    if(panel.isConnected&&modal.open)finishCompare8(c,count,status.join('；'))
  })
}

