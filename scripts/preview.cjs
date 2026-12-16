// Loopback-only preview. Serve public pages and assets, never the workspace root.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const os = require('node:os');

const root = path.resolve(__dirname, '..');
const mime = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.csv': 'text/csv',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.xml': 'application/xml', '.txt': 'text/plain',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json'
};

function createPreview(communityPort) {
  return http.createServer((req, res) => {
    let name;
    try { name = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname.slice(1)) || 'index.html'; }
    catch { return res.writeHead(400).end(); }
    if (communityPort && /^(?:api\/community\/|community\/(?:thread\/|sitemap\.xml))/.test(name)) {
      const headers = { host: req.headers.host, 'x-forwarded-proto': 'http' };
      for (const key of ['content-type','content-length','origin','sec-fetch-site']) {
        if (req.headers[key]) headers[key] = req.headers[key];
      }
      const proxy = http.request({ hostname:'127.0.0.1', port:communityPort, path:req.url, method:req.method, headers }, upstream => {
        res.writeHead(upstream.statusCode, upstream.headers);
        upstream.pipe(res);
      });
      proxy.on('error', () => res.writeHead(503).end());
      req.pipe(proxy);
      return;
    }
    const type = mime[path.extname(name)];
    if (!type || !/^(?:[\w-]+\.html|robots\.txt|sitemap\.xml|favicon\.ico|apple-touch-icon\.png|site\.webmanifest|(?:assets|css|js|data|guides)\/(?:[\w-]+\/)*[\w.-]+)$/.test(name)) {
      return res.writeHead(404).end();
    }
    fs.readFile(path.join(root, name), (error, content) => {
      if (error) return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }).end(content);
    });
  });
}

module.exports = { createPreview };
if (require.main === module) {
  const port = Number(process.argv[2] || 4173);
  const api = process.env.STEEL_PREVIEW_PYTHON ? port + 14000 : undefined;
  const server = createPreview(api);
  server.listen(port, '127.0.0.1', () => {
    if (api) {
      const child = spawn(process.env.STEEL_PREVIEW_PYTHON, ['-B','-X','utf8',path.join(root,'community','server.py')], {
        windowsHide:true, stdio:['ignore','inherit','inherit'], env: { ...process.env,
          STEEL_COMMUNITY_DIR:path.join(os.tmpdir(),'steelstructure-preview-'+port),
          STEEL_COMMUNITY_PORT: String(api), STEEL_COMMUNITY_ORIGINS:'http://127.0.0.1:'+port }
      });
      process.on('exit', () => child.kill());
      child.on('exit', () => server.close());
    }
    console.log('Steelstructure.ai preview at http://127.0.0.1:' + server.address().port + '/');
  });
}
