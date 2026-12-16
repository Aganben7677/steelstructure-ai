#!/usr/bin/env node
'use strict';

// Rebuild the static topic pages after editing js/knowledge-notes.js.
// Run with --check to compare the generated content and check all local links.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const out = path.join(root, 'guides');
const origin = 'https://steelstructure.ai';
const checkOnly = process.argv.includes('--check');
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const number = i => String(i + 1).padStart(2, '0');
const url = (id, lang) => '/guides/' + id + '-' + lang + '.html';

// Evaluate only the repository's literal data array. The browser renderer needs a DOM.
const source = read(path.join(root, 'js', 'knowledge-notes.js'));
const array = source.match(/\bconst\s+notes\s*=\s*(\[[\s\S]*?\])\s*;/);
assert(array, 'Could not locate the notes array in knowledge-notes.js');
const notes = vm.runInNewContext(array[1], Object.create(null), {
  timeout: 500, contextCodeGeneration: { strings: false, wasm: false }
});
assert.equal(notes.length, 8, 'Review the topic inventory when adding or retiring a guide');
const slugs = new Set();
for (const n of notes) {
  assert(/^[a-z]+(?:-[a-z]+)*$/.test(n.id) && !slugs.has(n.id), 'Invalid or duplicate topic ID');
  slugs.add(n.id);
  assert(n.checks.length, 'Missing review points for ' + n.id);
  for (const pair of [n.title, n.summary, ...n.checks, n.output, n.question]) {
    assert(Array.isArray(pair) && pair.length === 2 && pair.every(v => typeof v === 'string' && v.trim()),
      'Missing bilingual content for ' + n.id);
  }
}

function page(note, index, lang) {
  const zh = lang === 'zh';
  const choose = (en, cn) => zh ? cn : en;
  const local = pair => escape(pair[zh ? 1 : 0]);
  const locale = choose('en', 'zh-CN');
  const other = choose('zh', 'en');
  const otherLocale = choose('zh-CN', 'en');
  const home = choose('Home', '首页');
  const knowledge = choose('Knowledge base', '技术知识库');
  const series = choose('Steel structure tender review', '钢结构投标审查');
  const question = choose('Industry Q&amp;A', '行业问答');
  const title = local(note.title) + ' · ' + series + ' | Steelstructure.ai';
  const description = local(note.summary) + choose(' ', '') + local(note.output);
  const canonical = origin + url(note.id, lang);
  const alternatives = ['en', 'zh-CN', 'x-default'].map(code =>
    '  <link rel="alternate" hreflang="' + code + '" href="' + origin + url(note.id, code === 'zh-CN' ? 'zh' : 'en') + '">');
  const links = notes.map((n, i) => {
    const label = '<span aria-hidden="true">' + number(i) + '</span>' + local(n.title);
    const link = i === index ? '<strong aria-current="page">' + label + '</strong>'
      : '<a href="' + url(n.id, lang) + '">' + label + '</a>';
    return '            <li>' + link + '</li>';
  });

  return `<!doctype html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <link rel="canonical" href="${canonical}">
${alternatives.join('\n')}
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Steelstructure.ai">
  <meta property="og:locale" content="${choose('en_US', 'zh_CN')}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canonical}">
  <link rel="icon" href="/favicon.ico?v=4" sizes="16x16 32x32 48x48"/>
  <link rel="icon" type="image/png" sizes="32x32" href="/assets/brand/favicon-32.png?v=4"/>
  <link rel="icon" type="image/png" sizes="96x96" href="/assets/brand/favicon-96.png?v=4"/>
  <link rel="icon" type="image/svg+xml" sizes="any" href="/assets/brand/favicon.svg?v=4"/>
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=4"/>
  <link rel="manifest" href="/site.webmanifest?v=4"/>
  <link rel="stylesheet" href="/guides/topics.css">
</head>
<body>
  <a class="skip" href="#guide">${choose('Skip to review points', '跳到审查要点')}</a>
  <header class="mast">
    <div class="wrap">
      <a class="brand" href="/">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="/assets/brand/steelstructure-ai-logo-dark.svg">
          <img src="/assets/brand/steelstructure-ai-logo-light.svg" width="1970" height="561" alt="Steelstructure.ai">
        </picture>
      </a>
      <nav aria-label="${choose('Main navigation', '主导航')}">
        <a href="/knowledge.html">${knowledge}</a>
        <a href="/community.html">${question}</a>
        <a class="language" lang="${otherLocale}" hreflang="${otherLocale}" href="${url(note.id, other)}">${choose('中文', 'English')}</a>
      </nav>
    </div>
  </header>
  <main>
    <article>
      <header class="intro">
        <div class="wrap">
          <p class="series">${series} <span>${number(index)} / ${String(notes.length).padStart(2, '0')}</span></p>
          <h1>${local(note.title)}</h1>
          <p class="summary">${local(note.summary)}</p>
        </div>
      </header>
      <div class="wrap layout">
        <div class="body">
          <section id="guide" tabindex="-1">
            <h2>${choose('Review points', '核对要点')}</h2>
            <ol class="checks">
${note.checks.map(c => '              <li>' + local(c) + '</li>').join('\n')}
            </ol>
          </section>
          <section>
            <h2>${choose('Working documents', '整理成果')}</h2>
            <p>${local(note.output)}</p>
            <a class="more" href="/resources.html#templates">${choose('Tender review templates', '投标审查模板')} <span aria-hidden="true">→</span></a>
          </section>
          <section>
            <h2>${choose('Clarification example', '澄清示例')}</h2>
            <blockquote>${local(note.question)}</blockquote>
            <a class="primary" href="/community.html">${choose('Ask the industry community', '前往行业问答提问')} <span aria-hidden="true">→</span></a>
          </section>
        </div>
        <nav class="topics" aria-labelledby="topics-title">
          <h2 id="topics-title">${choose('Review topics', '审查专题')}</h2>
          <ol>
${links.join('\n')}
          </ol>
          <a class="more" href="/knowledge.html#${note.id}">${choose('View in the knowledge base', '在知识库中查看本主题')} <span aria-hidden="true">→</span></a>
        </nav>
      </div>
    </article>
  </main>
  <footer>
    <div class="wrap">
      <a href="/">Steelstructure.ai · ${home}</a>
      <a href="/knowledge.html">${knowledge}</a>
    </div>
  </footer>
</body>
</html>
`;
}

const pages = new Map();
for (const [i, note] of notes.entries()) {
  for (const lang of ['en', 'zh']) pages.set(url(note.id, lang), page(note, i, lang));
}
const sitemap = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...[...pages.keys()].map(link => '  <url><loc>' + origin + link + '</loc></url>'),
  '</urlset>', ''
].join('\n');
const outputs = new Map([...pages, ['/guides/sitemap.xml', sitemap]]);
if (!checkOnly) {
  fs.mkdirSync(out, { recursive: true });
  for (const [link, body] of outputs) fs.writeFileSync(path.join(root, link), body);
}

// Validate the saved pages as well as the generated links. Dynamic knowledge
// anchors are derived from the same note IDs used by the browser renderer.
const descriptions = new Set();
for (const [link, expected] of outputs) {
  const html = read(path.join(root, link));
  assert(html === expected, 'Stale output ' + link + '. Run node scripts/build-topics.cjs');
  if (!pages.has(link)) continue;
  assert.equal(html.match(/<h1>/g)?.length, 1);
  assert.equal(html.match(/<link rel="alternate"/g)?.length, 3);
  assert(html.includes('<link rel="canonical" href="' + origin + link + '">'));
  assert(html.includes('href="/community.html"') && html.includes('href="/knowledge.html#'));
  descriptions.add(html.match(/<meta name="description" content="([^"]+)"/)[1]);
  for (const [, ref] of html.matchAll(/(?:href|src|srcset)="([^"]+)"/g)) {
    const target = new URL(ref, origin + link);
    assert.equal(target.origin, origin, 'External link in ' + link);
    const file = path.join(root, target.pathname === '/' ? 'index.html' : target.pathname);
    assert(fs.existsSync(file), link + ' points to missing ' + ref);
    if (!target.hash) continue;
    const id = target.hash.slice(1);
    const found = target.pathname === '/knowledge.html' ? slugs.has(id) : read(file).includes('id="' + id + '"');
    assert(found, link + ' points to a missing anchor ' + ref);
  }
}
assert.equal(descriptions.size, pages.size, 'Repeated page description');
assert.equal((sitemap.match(/<loc>/g) || []).length, 16);
console.log('PASS: ' + pages.size + ' bilingual guides, descriptions, language alternates, anchors, local links and sitemap.');
