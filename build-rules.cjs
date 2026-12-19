// Only --write changes web/checks.js. Reuse the published offline data snapshot.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const at = (...parts) => path.join(__dirname, ...parts)
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const names = ['core-checks', 'texture', 'notices', 'forensics', 'overlap', 'blot-comparison']
const out = at('web', 'checks.js')
const original = fs.readFileSync(out, 'utf8')
const current = read(out)
const separator = '\n;const noticeIndex='
const pos = current.lastIndexOf(separator)
assert.ok(pos > 0, '没有找到原始 DOI 索引，请从源码包恢复 web/checks.js')
const raw = current.slice(pos + separator.length).trim().replace(/;$/, '')
const index = JSON.parse(raw)
assert.equal(Object.keys(index.entries).length, index.count)
assert.equal(Object.values(index.entries).reduce((n, rows) => n + rows.length, 0), index.records)
const output = current.slice(0, current.indexOf('\n') + 1)
  + names.map(n => read(at('rules', n + '.js'))).join('\n;\n')
  + current.slice(pos)
new vm.Script(output, {filename: 'checks.js'})
if (process.argv.includes('--write')) {
  const file = original.includes('\r\n') ? output.replace(/\n/g, '\r\n') : output
  fs.writeFileSync(out, file)
} else if (output !== current) {
  throw Error('规则源码和 web/checks.js 不一致。确认修改后可运行 node build-rules.cjs --write')
}
const home = read(at('web', 'index.html'))
for (const [,name] of home.matchAll(/(?:src|href)="([^"]+)"/g)) {
  const file = at('web',name)
  assert.ok(fs.existsSync(file), '引用文件缺失 ' + name)
  if (name.endsWith('.js')) new vm.Script(read(file), {filename:name})
}
for (const name of ['references.js','cells.jpg']) assert.ok(fs.statSync(at('web','assets',name)).size)
console.log('PASS', names.length, '个规则模块', index.count, '个原文 DOI', index.records, '条通知')
