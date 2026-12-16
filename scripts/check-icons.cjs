// Read-only check of published markup and image headers, without a browser or dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const site = 'https://steelstructure.ai';
const read = (name, encoding) => fs.readFileSync(path.join(root, name), encoding);
const html = dir => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.html')).map(f => dir + f);
const pages = [...html(''), ...html('guides/'), 'community/discover.py'];
const required = [
  ['icon', '/assets/brand/favicon.svg'],
  ['icon', '/favicon.ico'],
  ['icon', '/assets/brand/favicon-32.png', 32],
  ['icon', '/assets/brand/favicon-96.png', 96],
  ['apple-touch-icon', '/apple-touch-icon.png', 180],
  ['manifest', '/site.webmanifest']
];

function local(href, base) {
  const url = new URL(href, site + base);
  assert.equal(url.origin, site, base + ' links to a non-local icon');
  return url;
}

for (const file of pages) {
  const base = file.endsWith('.py') ? '/community/thread/1' : '/' + file;
  const head = read(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '').match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1];
  assert.ok(head, file + ' missing head');
  const links = (head.match(/<link\b[^>]*>/gi) || []).map(tag => {
    const attrs = Object.fromEntries([...tag.matchAll(/\b([\w-]+)\s*=\s*(["'])(.*?)\2/gs)]
      .map(m => [m[1].toLowerCase(), m[3]]));
    return { ...attrs, rel: (attrs.rel || '').toLowerCase().split(/\s+/) };
  });
  for (const [rel, asset, size] of required) {
    const link = links.find(link => link.rel.includes(rel) && link.href && local(link.href, base).pathname === asset);
    assert.ok(link, file + ' missing ' + rel + ' ' + asset);
    if (asset.endsWith('.svg')) assert.equal(local(link.href, base).searchParams.get('v'), '4', file + ' SVG version');
    if (size && link.sizes) assert.equal(link.sizes, size + 'x' + size, file + ' ' + asset);
  }
}

const signature = Buffer.from('89504e470d0a1a0a', 'hex');
function png(data, size, name) {
  assert.ok(data.subarray(0, 8).equals(signature) && data.toString('ascii', 12, 16) === 'IHDR' &&
    data.includes('IDAT') && data.includes('IEND'), name + ' invalid PNG');
  assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], [size, size], name + ' dimensions');
}
assert.match(read('/assets/brand/favicon.svg', 'utf8'), /<svg\b[\s\S]*<\/svg>/);
for (const [, asset, size] of required) if (size) png(read(asset), size, asset);

const ico = read('/favicon.ico');
assert.equal(ico.readUInt32LE(0), 65536, 'Invalid ICO type');
const count = ico.readUInt16LE(4);
const found = new Set();
for (let i = 0; i < count; i++) {
  const offset = 6 + i * 16;
  const size = ico[offset] || 256;
  assert.equal(ico[offset + 1] || 256, size, 'Non-square ICO frame');
  const start = ico.readUInt32LE(offset + 12);
  const end = start + ico.readUInt32LE(offset + 8);
  assert.ok(start >= 6 + 16 * count && end <= ico.length && end > start, 'Invalid ICO frame offset');
  const frame = ico.subarray(start, end);
  if (frame.subarray(0, 8).equals(signature)) png(frame, size, 'ICO ' + size);
  else {
    // A bitmap icon stacks its color image and transparency mask vertically.
    assert.ok(frame.readUInt32LE(0) >= 40 && frame.length > frame.readUInt32LE(0), 'Invalid ICO bitmap');
    assert.deepEqual([frame.readInt32LE(4), frame.readInt32LE(8)], [size, 2 * size], 'ICO bitmap dimensions');
  }
  found.add(size);
}
for (const size of [16, 32, 48]) assert.ok(found.has(size), 'Missing ICO frame ' + size);

const manifest = JSON.parse(read('/site.webmanifest', 'utf8').replace(/^\uFEFF/, ''));
for (const size of [192, 512]) {
  const icon = manifest.icons.find(i => i.type === 'image/png' && i.sizes === size + 'x' + size);
  assert.ok(icon?.src, 'Missing manifest PNG ' + size);
  const file = local(icon.src, '/site.webmanifest').pathname;
  png(read(file), size, file);
}
console.log('PASS: ' + pages.length + ' icon sets, SVG v4, ICO 16/32/48, PNG 32/96/180/192/512.');
