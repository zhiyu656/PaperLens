// Independent end-to-end check. Run with Node, Playwright and Edge.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const url = process.argv[2] || pathToFileURL(path.join(__dirname,'web/index.html')).href
;(async function verify(){
  const browser = await chromium.launch({channel:'msedge', headless:true})
  try {
    const p = await browser.newPage({viewport:{width:390,height:844}})
    p.setDefaultTimeout(10000)
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    if(url.startsWith('file:')) await p.context().setOffline(true)
    await p.goto(url, {timeout:60000})
    const library = await p.evaluate(()=>{
      const records = [...rwSample.records,...rbSample.records]
      return [rwSample.records.length,rbSample.records.length,new Set(records.map(r=>r.doi)).size]
    })
    assert.deepEqual(library,[60,60,120])
    console.log('两组案例数及去重 DOI 数',library)
    await p.locator('#batch').setInputFiles(path.join(__dirname,'v8-synthetic.zip'))
    const summary = p.locator('.overview')
    await summary.waitFor()
    const text = async el => (await el.innerText()).replace(/\s+/g,' ')
    console.log('初始报告', (await text(summary)).slice(0,280))
    assert.equal(await p.locator('.issue').count(),2)
    async function mark(index, status) {
      await p.locator('.issue[data-i="'+index+'"]').click()
      await p.locator('[data-do=review]').click()
      await p.locator('select[name=status]').selectOption(String(status))
      await p.locator('#modal form .primary').click()
      await p.locator('#modal').waitFor({state:'hidden'})
      assert.equal(await p.locator('.issue.chosen').getAttribute('data-i'), String(index))
    }
    await mark(0,3)
    console.log('需补材料',await text(p.locator('.progressRow')))
    const afterFirst = await text(p.locator('.progressRow'))
    await mark(1,4)
    console.log('再标误报', (await text(summary)).slice(0,290))
    const width = await p.evaluate(()=>document.documentElement.scrollWidth)
    console.log('手机页面宽度',width)
    const [file]=await Promise.all([p.waitForEvent('download'),p.locator('[data-do=downloadReport]').click()])
    const report=await browser.newPage()
    await report.setContent(fs.readFileSync(await file.path(),'utf8'))
    if (process.env.PL_SAVE_DEMO === '1') {
      await file.saveAs(path.join(__dirname,'V11-模拟数据复核报告.html'))
      await p.evaluate(()=>window.scrollTo(0,0))
      await p.screenshot({path:path.join(__dirname,'V11-手机报告预览.png')})
    }
    console.log('导出', (await text(report.locator('header'))).slice(0,280))
    await p.locator('#filter').selectOption('open')
    console.log('待处理', await p.locator('.issue').count())
    await p.locator('#filter').selectOption('done')
    console.log('已复核', await p.locator('.issue').count())
    console.log('脚本错误',errors)
    assert.deepEqual(errors,[])
    assert.equal(width,390)
    assert.match(afterFirst,/0\s*\/\s*2/)
    await p.locator('#filter').selectOption('open')
    assert.deepEqual(await p.locator('.issue').evaluateAll(ns=>ns.map(n=>n.dataset.i)),['0'])
    await p.locator('#filter').selectOption('done')
    assert.deepEqual(await p.locator('.issue').evaluateAll(ns=>ns.map(n=>n.dataset.i)),['1'])
    for(const el of [summary,report.locator('header')]){
      const s=await text(el)
      for(const label of ['需补材料','误报','待处理','已复核','不能据此认定学术不端'])assert.ok(s.includes(label),label)
      assert.match(s.replace(/\s/g,''),/总数2待处理1已复核1优先待核0待复核0·确认差异0·已有解释0·需补材料1·误报1/)
    }
    await p.setViewportSize({width:1366,height:900})
    const previous = await text(summary)
    await p.reload()
    await p.locator('.recent [data-do=case]').first().click()
    console.log('刷新后', (await text(summary)).slice(0,250))
    assert.equal(await text(summary), previous)
    for (const statuses of [[0,1,2,3,4],[undefined,0,3],['0','3',99,-1,1.5,'4'],[true,'01',' 4','2.0',null],[]]) {
      // Temporary synthetic entries in the isolated browser context only.
      await p.evaluate(values=>{
        const template=current.findings[0]
        current.findings=values.map((status,i)=>({...template,status,level:0,title:'模拟线索 '+i}))
        render()
      },statuses)
      const completed=statuses.filter(n=>[1,2,4,'1','2','4'].includes(n)).length
      const priority=statuses.filter(n=>![1,2,3,4,'1','2','3','4'].includes(n)).length
      console.log('状态组合',statuses,(await text(summary)).slice(0,190))
      assert.match((await text(p.locator('.progressRow'))).replace(/\s/g,''),new RegExp(completed+'/'+statuses.length))
      assert.ok(!(await text(summary)).includes('NaN'))
      assert.match((await text(summary)).replace(/\s/g,''),new RegExp('优先待核'+priority))
      assert.ok(!(await text(p.locator('#sidebar'))).includes('undefined'))
    }
    assert.deepEqual(errors,[])
    await p.goto(url, {timeout:60000})
    await p.locator('[data-do=sample]').click()
    await summary.waitFor({timeout:60000})
    const sample = await p.evaluate(()=>({
      pages:current.files.filter(f=>f.ext==='pdf').reduce((n,f)=>n+(f.pages||0),0),
      findings:current.findings.length
    }))
    assert.ok(sample.pages>0 && sample.findings>0)
    console.log('内置模拟论文',sample)
    assert.deepEqual(errors,[])
    console.log('PASS')
  } finally {await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})
