const http = require('http'), fs = require('fs'), os = require('os'), path = require('path')
const clients = new Map()
const files = ['index.html', 'style.css', 'app.js', 'fx.js', 'local.js', 'config.js', 'questions.json']
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json' }

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x'), id = url.searchParams.get('id')
  if (url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    res.write(':ok\n\n')
    clients.set(id, res)
    req.on('close', () => { if (clients.get(id) === res) clients.delete(id) })
    return
  }
  if (url.pathname === '/send' && req.method === 'POST') {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', d => body += d)
    req.on('end', () => {
      for (const [other, c] of clients) if (other !== id) c.write(`data: ${body.replace(/\n/g, '')}\n\n`)
      res.end()
    })
    return
  }
  const name = url.pathname.slice(1) || 'index.html'
  if (!files.includes(name)) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'Content-Type': types[name.split('.').pop()] + '; charset=utf-8' })
  fs.createReadStream(path.join(__dirname, name)).pipe(res)
}).listen(3000, () => {
  console.log('\nИгра запущена. Не закрывайте это окно.\n\nВедущий (на ноутбуке): http://localhost:3000/?role=host\n')
  for (const list of Object.values(os.networkInterfaces()))
    for (const n of list)
      if (n.family === 'IPv4' && !n.internal) console.log(`Игрокам: http://${n.address}:3000/?role=player`)
})
