'use strict';

// Offline integration test. All network and model calls use fixtures.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { run } = require('./run.cjs');
const { dateOf, parseIndex } = require('./sources.cjs');
const { generate, verified } = require('./draft.cjs');

const tmp = fs.mkdtempSync(path.join(tmpdir(), 'steel-automation-check-'));
const site = path.join(tmp, 'site');
const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const read = name => JSON.parse(fs.readFileSync(path.join(process.env.STEEL_STATE_DIR, name)));
const source = { name: 'Fixture', url: 'https://example.org/feed' };
const title = 'Construction contract for test project';
const quote = 'Example Operator awarded the engineering and construction contract for the new facility to Test Contractor.';
const feed = '<rss><channel><item><title>' + title + '</title><pubDate>' + date +
  '</pubDate><link>https://example.org/story?utm_source=test</link></item></channel></rss>';
const text = '<article><h1>' + title + '</h1>' + date + ' ' + quote + ' Delivery will depend on the construction schedule.</article>';
const fetchText = async url => url === source.url ? feed : text;
const input = {
  headline: title, project: 'Test project', company: 'Example Operator', location: 'Fixture', region: 'Test',
  country: 'Test', sector: 'Construction', stage: 'Award', progress: 'Contract awarded',
  impact: 'Supports may be required.', followUp: 'Who supplies supports?'
};
const model = async (_, args) => Array.isArray(args) ? {
  signals: [{ kind: 'epc', signalType: 'contract', sourceId: args[0].id, projectId: 'test-project',
    confidence: 'high', evidence: quote, potentialPackages: ['Supports'], epcs: [],
    owners: [{ id: 'test-operator', name: 'Example Operator', type: 'Owner' }],
    en: input, zh: { ...input, progress: '合同已授出' } }]
} : { approved: [date + '-test-project'] };
const options = { fetchText, model };
const mode = 'brief';

function setup(name) {
  const state = path.join(tmp, name);
  process.env.STEEL_STATE_DIR = state;
  process.env.STEEL_SITE_DIR = site;
  fs.mkdirSync(state);
  fs.writeFileSync(path.join(state, 'config.json'), JSON.stringify({ sources: [source] }));
  fs.mkdirSync(path.join(site, 'data', 'briefs'), { recursive: true });
  fs.writeFileSync(path.join(site, 'data', 'briefs', 'index.json'), '[]');
}

async function test() {
  assert.equal(dateOf('Thu, 08 Dec 2026 23:45:00 -0500'), '2026-12-08');
  assert.equal(dateOf('Dec. 15, 2026'), '2026-12-15');
  assert.equal(dateOf('02/30/2026'), '');
  assert.equal(parseIndex(source, '<entry><title>A &amp; B</title><link rel="alternate" href="/a"/><published>2026-12-11T10:00:00Z</published></entry>')[0].title, 'A & B');
  assert.equal(parseIndex(source, feed.replace('example.org', 'external.example.org')).length, 0);
  assert.equal(parseIndex(source, feed.replace(date, '2026-02-30')).length, 0);
  assert.equal(parseIndex({ ...source, prefix: '/news/' }, '<a href="/news/a"><div>12/15/2026</div>Contract award</a>')[0].title, 'Contract award');
  const articles = [{ id: 'entry', name: source.name, url: 'https://example.org/story', date, excerpt: quote }];
  const { brief } = await generate(articles, date, model);
  assert.equal(await verified(brief, articles, model), true);
  brief.sections[0].items[0].progress += ' 999 tonnes.';
  assert.equal(await verified(brief, articles, model), false);
  brief.sections[0].items[0].progress = input.progress;
  brief.sections[0].items[0].confidence = 'medium';
  assert.equal(await verified(brief, articles, model), false);

  fs.mkdirSync(path.join(site, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '../scripts/publish-brief.js'), path.join(site, 'scripts/publish-brief.js'));
  delete process.env.OPENAI_API_KEY;
  delete process.env.STEEL_AUTO_PUBLISH;
  setup('manual');
  const before = process.env.STEEL_STATE_DIR;
  process.env.STEEL_STATE_DIR = path.join(site, 'unsafe');
  await assert.rejects(run({ mode }, options), /separate/);
  assert.ok(!fs.existsSync(process.env.STEEL_STATE_DIR));
  process.env.STEEL_STATE_DIR = before;
  const first = await run({ mode }, options);
  assert.equal(first.added, 1);
  assert.equal(first.skipped, 'model-not-configured');
  assert.equal(read('inbox.json')[0].url, 'https://example.org/story');
  assert.equal((await run({ mode: 'collect' }, options)).added, 0);
  const snapshot = fs.readFileSync(path.join(before, 'inbox.json'), 'utf8');
  await assert.rejects(run({ mode }, { fetchText: async () => { throw Error('offline'); } }), /All sources/);
  assert.equal(fs.readFileSync(path.join(before, 'inbox.json'), 'utf8'), snapshot);
  process.env.OPENAI_API_KEY = process.env.OPENAI_MODEL = 'mock-only';
  const mismatch = async url => url === source.url ? feed : text.replace(date, '2001-01-01');
  assert.equal((await run({ mode }, { fetchText: mismatch, model })).skipped, 'no-verified-articles');
  const badEvidence = async (prompt, rows) => {
    const result = await model(prompt, rows);
    result.signals[0].evidence = 'unsupported claim '.repeat(5);
    return result;
  };
  await assert.rejects(run({ mode }, { fetchText, model: badEvidence }), /attribution/);
  const drafted = await run({ mode }, options);
  assert.equal(drafted.published, false);
  assert.deepEqual(drafted.drafts, [date + '.json']);
  assert.equal((await run({ mode }, options)).skipped, 'issue-or-draft-exists');
  assert.equal((await run({ mode: 'review' })).pending, 1);
  assert.equal((await run({ mode: 'review', publish: date })).published, true);
  assert.equal((await run({ mode: 'review' })).pending, 0);
  await assert.rejects(run({ mode: 'review', publish: date }), /already exists/);
  const latest = path.join(site, 'data/briefs/latest.json');
  assert.equal(JSON.parse(fs.readFileSync(latest)).sections[0].items[0].sources[0].date, date);

  for (const approved of [false, true]) {
    const next = path.join(tmp, 'site-' + approved);
    fs.mkdirSync(next);
    fs.cpSync(path.join(site,'scripts'), path.join(next,'scripts'), { recursive: true });
    fs.mkdirSync(path.join(next, 'data/briefs'), { recursive: true });
    fs.writeFileSync(path.join(next, 'data/briefs/index.json'), '[]');
    setup('auto-' + approved);
    process.env.STEEL_SITE_DIR = next;
    process.env.STEEL_AUTO_PUBLISH = '1';
    const reviewer = (p,a) => Array.isArray(a) || approved ? model(p,a) : { approved: [] };
    const response = await run({ mode }, { fetchText, model: reviewer });
    assert.equal(response.published, approved);
    assert.equal(fs.existsSync(path.join(next, 'data/briefs/latest.json')), approved);
  }
  console.log('PASS: private storage, feeds, dates, deduplication, failures, no-key mode, draft, manual release and opt-in verification.');
}

test().catch(e => { console.error(e); process.exitCode = 1; })
  .finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
