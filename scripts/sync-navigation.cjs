// Keep static pages usable without a rendering framework. Edit the shared markup in index.html.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const home = read('index.html');
const header = /<nav\b[\s\S]*?<\/dialog>/;
const footer = /<footer\b[\s\S]*?<\/footer>/;
const section = {
  'daily-archive.html': 'daily.html',
  'epc-archive.html': 'epc.html',
  'projects-archive.html': 'hot-projects-map.html'
};
const navTemplate = home.match(header)[0].replace(' class="active" aria-current="page"', '');
const footerTemplate = home.match(footer)[0];

for (const file of fs.readdirSync(root).filter(name => name.endsWith('.html'))) {
  const page = read(file);
  if (!page.includes('<nav')) continue; // Redirects have no menu.
  if (!header.test(page) || !footer.test(page)) throw Error('Incomplete shared markup in ' + file);
  const current = section[file] || file;
  const active = ' class="active" aria-current="' + (section[file] ? 'location' : 'page') + '"';
  const link = '<li><a href="' + current + '"';
  const nav = navTemplate.replace(link, link + active);
  const next = page.replace(header, nav).replace(footer, footerTemplate);
  if (page === next) continue;
  if (process.argv.includes('--check')) {
    console.error('Navigation differs in ' + file);
    process.exitCode = 1;
  } else {
    fs.writeFileSync(path.join(root, file), next);
  }
}
