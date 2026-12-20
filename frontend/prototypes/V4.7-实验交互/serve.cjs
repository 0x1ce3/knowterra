// Local review only. Serve the compiled page and one example, never the repository.
const http = require('node:http')
const {readFileSync} = require('node:fs')
const path = require('node:path')

const baseline = process.argv.includes('--baseline')
const root = baseline ? path.join(__dirname,'../V4.6-山海行纪') : __dirname
const port = baseline ? 4176 : 4177
const title = '知洲 · 山海行纪.html'
const file = name => readFileSync(path.join(root,name))
const page = file(title)
const example = baseline ? null : file('example-reading.json')

http.createServer((req,res)=>{
  if (!['GET','HEAD'].includes(req.method)) return res.writeHead(405).end()
  let pathname
  try { pathname = decodeURIComponent(req.url.split('?')[0]) }
  catch { return res.writeHead(400).end() }
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  if (pathname === '/' || pathname === '/'+title)
    return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(page)
  if (example && pathname === '/example-reading.json')
    return res.writeHead(200,{'Content-Type':'application/json; charset=utf-8',
      'Content-Disposition':'attachment; filename="example-reading.json"'}).end(example)
  res.writeHead(pathname === '/favicon.ico' ? 204 : 404).end()
}).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port+'/'))
