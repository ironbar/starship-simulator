import { createServer } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { resolve, sep, extname } from 'node:path'

const base = '/preview/starship-simulator/'
const dist = resolve('dist')
if (!existsSync(resolve(dist, 'index.html'))) throw new Error('Run npm run build before the browser tests.')

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.woff2': 'font/woff2' }

createServer((request, response) => {
  const path = new URL(request.url ?? '/', 'http://localhost').pathname
  const file = resolve(dist, path.slice(base.length) || 'index.html')
  if (!path.startsWith(base) || !file.startsWith(dist + sep) || !existsSync(file) || !statSync(file).isFile()) {
    response.writeHead(404).end()
    return
  }
  response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(response)
}).listen(4181)
