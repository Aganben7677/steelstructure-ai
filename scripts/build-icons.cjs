// Regenerate the downloadable icons from one vector source. Requires sharp.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const root = path.resolve(__dirname, '..');
const asset = name => path.join(root, name);
const svg = fs.readFileSync(asset('assets/brand/favicon.svg'), 'utf8');
const render = (source, size) => sharp(Buffer.from(source), {density: 1152})
  .resize(size, size).png({compressionLevel: 9}).toBuffer();

// ICONDIR followed by one ICONDIRENTRY per embedded RGBA PNG.
function ico(sizes, images) {
  const directory = Buffer.alloc(6 + 16 * sizes.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  let offset = directory.length;
  sizes.forEach((size, i) => {
    const entry = 6 + 16 * i;
    directory[entry] = directory[entry+1] = size;
    directory.writeUInt16LE(1, entry+4);
    directory.writeUInt16LE(32, entry+6);
    directory.writeUInt32LE(images[i].length, entry+8);
    directory.writeUInt32LE(offset, entry+12);
    offset += images[i].length;
  });
  return Buffer.concat([directory, ...images]);
}

(async () => {
  const sizes = [16, 32, 48];
  const frames = await Promise.all(sizes.map(n => render(svg, n)));
  fs.writeFileSync(asset('favicon.ico'), ico(sizes, frames));
  fs.writeFileSync(asset('assets/brand/favicon-32.png'), frames[1]);
  fs.writeFileSync(asset('assets/brand/favicon-96.png'), await render(svg, 96));
  for (const n of [192, 512]) fs.writeFileSync(asset('assets/brand/app-'+n+'.png'), await render(svg, n));
  // The operating system applies its own mask. Provide an opaque, square
  // background with enough breathing room for both circular and square crops.
  const square = svg.replace(/ rx="[^"]+"/, '')
    .replace('<path ', '<g transform="translate(4 4) scale(.875)"><path ')
    .replace('</svg>', '</g></svg>');
  for (const [file, size] of [['apple-touch-icon.png', 180], ['assets/brand/app-maskable-512.png', 512]]) {
    const pixels = await render(square, size);
    fs.writeFileSync(asset(file), await sharp(pixels).removeAlpha().png({compressionLevel: 9}).toBuffer());
  }
})().catch(e => {console.error(e); process.exitCode = 1;});
