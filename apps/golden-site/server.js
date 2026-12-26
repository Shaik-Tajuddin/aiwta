const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, 'public');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }
  const pathname = new URL(req.url || '/', 'http://localhost').pathname;
  const file = pathname === '/' ? 'index.html' : path.basename(pathname);
  const fullPath = path.join(publicDir, file);
  if (!fullPath.startsWith(publicDir + path.sep)) {
    res.writeHead(400).end('bad path');
    return;
  }
  fs.readFile(fullPath, (error, data) => {
    if (error) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': mime[path.extname(fullPath)] || 'application/octet-stream',
    });
    res.end(data);
  });
});
server.listen(8080, '0.0.0.0', () => console.log('Golden fixture listening on :8080'));
