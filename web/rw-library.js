// Uses only the 60 preselected records. No lookups by author or institutional affiliation.
const rwNames = ['数据伪造或捏造','图像伪造或捏造','结果伪造或捏造','数据操纵','图像操纵','结果操纵']
const rwGuides = [
  '核对逐次采集记录、设备导出与补表。检查数列生成特征，确认模拟、脱敏或共享对照能否解释。',
  '按图号追溯带元数据的原图及完整曝光，核对每个样本的对应关系和原图处理记录。',
  '从独立原始记录重建主要终点、人数和统计量，查明关键结论是否有对应的观测支持。',
  '比较导出文件与分析表的行序、公式、排除和变换，排除正常排序、单位换算及重复提供同一数据。',
  '对照图注与整幅原图，复核裁切、旋转、镜像、长宽比和局部重叠。先排除共用对照和已披露复用。',
  '核对预设终点、分析代码、排除规则与报告版本。区分口径不同、统计错误和未经说明的结果变化。'
]
const rwEsc = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
function rwLink(url,title){
  return '<a href="'+rwEsc(url)+'" target="_blank" rel="noopener noreferrer">'+rwEsc(title)+' ↗</a>'
}
function rwStatus(r){
  if(r.relations.some(([kind,src])=>src==='publisher'&&kind==='retraction'))return '出版方也登记为撤稿'
  if(r.relations.some(([kind,src])=>src==='publisher'&&kind==='erratum'))return '出版方登记为勘误，需核对通知'
  return '此关联未见出版方撤稿标记'
}
function rwDoi(d){return 'https://doi.org/'+d.split('/').map(encodeURIComponent).join('/')}
function rwDetails(r){
  return '<p>原文 '+rwLink(rwDoi(r.doi),r.doi)+'<br>通知 '+rwLink(rwDoi(r.notice),r.notice)+'</p>'+
    '<p>撤稿日期 '+rwEsc(r.date)+'　·　RW #'+rwEsc(r.id)+'　·　'+rwStatus(r)+'</p>'+
    '<p><b>数据库原始标签</b>　'+r.reasons.map(rwEsc).join(' · ')+'</p>'+
    (r.reading?'<p><b>通知要点</b>　'+rwEsc(r.reading[0])+'　'+rwLink(r.reading[1],'核对来源')+'</p>':'<p>已核对 DOI 关联，尚未逐条审读通知正文。</p>')+
    '<p><b>同类问题的复核建议</b>　'+rwGuides[r.group]+'</p>'
}
function rwMount(root,filter=''){
  const records=rwSample.records
  const journals=[...new Set(records.map(r=>r.journal))].sort((a,b)=>a.localeCompare(b))
  const options=arr=>arr.map((v,i)=>'<option value="'+i+'">'+rwEsc(v)+'</option>').join('')
  root.classList.add('rw')
  root.innerHTML='<div class="rwTop"><small>PAPERLENS　/　RETRACTION WATCH</small><h2>撤稿原因与核查线索</h2>'+
    '<p>60 篇研究与临床论文　·　54 种期刊　·　6 组各 10 篇</p></div>'+
    '<details class="rwMethod"><summary>抽样方法、来源与局限</summary>'+
    '<p>使用 '+rwLink('https://retractiondatabase.org/','Retraction Watch')+' 与 '+rwLink('https://www.crossref.org/documentation/retrieve-metadata/retraction-watch/','Crossref 开放数据')+' 的本地快照。索引构建于 '+rwEsc(rwSample.built)+'。仅纳入有不同原文和通知 DOI 的撤稿，排除快照中有恢复记录的原文。仅含研究论文与临床研究。'+rwLink('https://retractionwatch.com/retraction-watch-database-user-guide/retraction-watch-database-user-guide-appendix-b-reasons/','原因词表')+'</p>'+
    '<p>采用分层配额抽样。Nature、Science、Cell 各 3 篇，其余每刊 1 篇。固定种子 '+rwSample.seed+'，先分配三刊名额，再从期刊种类较少的组开始，按哈希顺序选择期刊和记录。原文、通知均去重。每篇只归入一个抽样组，保留其余标签。样本无法用于估算学科、期刊或作者的问题比例。</p>'+
    '<p>60 对 DOI 均在 Crossref 的 Retraction Watch 关联中匹配。23 条另有出版方撤稿标记，16 条出版方标为勘误，其余 21 条未见出版方撤稿标记。两套字段可能来自同一信息源。选读覆盖六类的 8 份通知，另外 52 篇仅核对元数据。以最新期刊通知和调查为准。</p>'+
    '<small>源快照 SHA-256　'+rwSample.digest+'</small></details>'+
    '<div class="rwFields"><label>抽样组<select id="rwGroup"><option value="">全部原因</option>'+options(rwNames)+'</select></label>'+
    '<label>期刊<select id="rwJournal"><option value="">全部期刊</option>'+options(journals)+'</select></label>'+
    '<label>核对范围<select id="rwDepth"><option value="">全部记录</option><option value="read">有通知要点</option><option value="diff">出版方标为勘误</option><option value="publisher">出版方标为撤稿</option><option value="meta">仅核对元数据</option></select></label>'+
    '<label>检索<input id="rwQuery" placeholder="题名、DOI、标签、编号"></label></div>'+
    '<div class="rwActions"><b id="rwCount"></b><button type="button" id="rwReset">重置</button><button type="button" id="rwSave">导出筛选结果 JSON</button></div>'+
    '<div id="rwGuide"></div><div id="rwList"></div>'
  const el=s=>root.querySelector('#rw'+s)
  const keys=['Group','Journal','Depth','Query']
  el('Query').value=filter
  let shown=[]
  function draw(){
    const [g,j,d,q]=keys.map(k=>el(k).value.trim().toLowerCase())
    shown=records.filter(r=>(!g||+g===r.group)&&(!j||journals[+j]===r.journal)&&
      (!d||(d==='read'&&r.reading)||(d==='meta'&&!r.reading)||(d==='diff'&&rwStatus(r).includes('勘误'))||
      (d==='publisher'&&rwStatus(r).includes('也登记')))&&
      [r.title,r.journal,r.id,r.doi,r.notice,r.date,...r.reasons,rwNames[r.group],r.reading?.[0]].join(' ').toLowerCase().includes(q))
    el('Count').textContent=shown.length+' / 60 篇 · '+new Set(shown.map(r=>r.journal)).size+' 种期刊'
    el('Save').disabled=!shown.length
    el('Guide').textContent=g?rwGuides[+g]:'标签来自撤稿数据库。仅据撤稿、期刊或引文关系，不能判定行为动机。'
    el('List').innerHTML=shown.map(r=>'<details class="rwCard" '+(shown.length===1?'open':'')+'><summary><span class="rwTag">'+rwNames[r.group]+'</span> <span>'+rwEsc(r.journal)+' · '+r.date.slice(0,4)+(r.reading?' · 有通知要点':'')+'</span><strong>'+rwEsc(r.title)+'</strong></summary>'+rwDetails(r)+'</details>').join('')||'<p>没有匹配记录。可清空筛选条件。</p>'
  }
  for(const key of keys)el(key).oninput=draw
  el('Reset').onclick=()=>{for(const key of keys)el(key).value='';draw()}
  el('Save').onclick=()=>{
    const data={...rwSample,records:shown.map(r=>({...r,groupName:rwNames[r.group],guide:rwGuides[r.group]}))}
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
    a.download='PaperLens-RW-'+shown.length+'.json'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),5000)
  }
  draw()
}
function rwPopup(key=''){
  popup('撤稿案例库','<div id="rwContent"></div>',true)
  rwMount(document.getElementById('rwContent'),key)
}
function rwMatches(c){
  const primary=cleanDoi(c.doi||'')
  const mentioned=new Set(c.findings.map(f=>f.noticeKey).filter(Boolean))
  return rwSample.records.filter(r=>primary===r.doi||mentioned.has(r.doi)).map(r=>({r,main:r.doi===primary}))
}
function rwTrail(c){
  const matches=rwMatches(c)
  if(!matches.length)return ''
  return '<h3>撤稿案例库 · 原文 DOI 精确匹配</h3><p>仅按已填写的论文 DOI 区分本文。出现在材料中的其他 DOI 可能是引文、讨论对象或未确认的本文。撤稿原因不能转移给引用方。</p>'+
    matches.map(({r,main})=>'<h4>'+(main?'所填论文':'材料提及')+' · '+rwEsc(r.journal)+' · '+rwNames[r.group]+'</h4><p>'+rwEsc(r.title)+'</p>'+rwDetails(r)).join('')
}
function rwOverview(c){
  const matches=rwMatches(c)
  if(!matches.length)return ''
  return '<p class="doiHint">撤稿样本库匹配 '+matches.length+' 篇 · '+(matches.some(v=>v.main)?'包括所填论文 DOI':'仅材料中出现该 DOI，归属待核')+'　'+
    button('trail','查看撤稿原因和核查建议','','textBtn')+'</p>'
}
