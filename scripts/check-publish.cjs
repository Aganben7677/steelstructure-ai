// Exercise the actual command against a private copy, never the live data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'steel-brief-test-'));
const script = 'scripts/publish-brief.js';
const file = name => path.join(temp, name);
const read = name => JSON.parse(fs.readFileSync(file('data/' + name + '.json'), 'utf8'));
const archive = () => read('briefs/index');
const log = () => read('intelligence/daily-signal-log').signals;
const epcs = () => read('intelligence/epc-index').epcs;
const projects = () => read('intelligence/projects-index').projects;
const owners = () => read('intelligence/owners-index').owners;
const snapshot = () => ['briefs', 'intelligence'].flatMap(folder =>
  fs.readdirSync(file('data/' + folder)).sort().map(name => [name, fs.readFileSync(file('data/' + folder + '/' + name), 'utf8')]));

function run(input, args = [], expectedError) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: temp, input: JSON.stringify(input), encoding: 'utf8' });
  if (expectedError) {
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, expectedError);
  } else {
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  }
}

function issue(date, contractor) {
  const bare = { headline: 'Headline', project: 'Test project', company: contractor, location: 'Location',
    country: 'Country', region: 'Region', sector: 'Sector', stage: date, progress: 'Progress', impact: 'Impact', followUp: 'Action' };
  return {
    date, title: 'Test issue', summary: 'Summary', language: 'en', generatedAt: date + 'T08:00:00+08:00',
    translations: { zh: { title: '测试简报', summary: '摘要' } },
    entities: { owners: { test: { name: 'Owner', type: 'Developer' } }, epcs: { [contractor]: { name: contractor, type: 'EPC' } } },
    sections: [{ kind: 'steel', title: 'Steel', translations: { zh: { title: '钢结构' } }, items: [{
      ...bare, signalId: date + '-test', signalType: 'notice', potentialPackages: ['Platforms'], confidence: 'high',
      translations: { zh: { ...bare, headline: '标题' } },
      entityRefs: { projects: ['test-project'], owners: ['test'], epcs: [contractor] },
      sources: [{ name: 'Owner', date, url: 'https://example.org/project' }]
    }] }]
  };
}

function industryIssue(date, topics = ['market']) {
  const items = topics.map((topic, i) => ({
    signalId: date + '-' + topic + '-' + i, topic, confidence: 'high',
    headline: 'Report ' + i, progress: 'Tonnage confirmed.', impact: 'Capacity is constrained.', followUp: '',
    translations: { zh: { headline: '报道 ' + i, progress: '吨位已核实。', impact: '产能受限。' } },
    sources: [{ name: 'Example', url: 'https://news.example.org/story/' + i, date }]
  }));
  Object.assign(items[0], {
    period: 'September · CNY/t', metrics: [{ label: 'Plate', value: '3000', change: '+5' }, { label: 'Coil', value: '3100' }],
    nextDate: '2099-10-15', nextLabel: 'Next report'
  });
  Object.assign(items[0].translations.zh, {
    period: '九月 · 元/吨', metrics: [{ label: '中板', value: '3000', change: '+5' }, { label: '卷板', value: '3100' }],
    nextLabel: '下次报告'
  });
  return {
    format: 'industry-v1', date, title: 'Industry', summary: 'Industry news', language: 'en', generatedAt: date + 'T01:00:00Z',
    translations: { zh: { title: '行业简报', summary: '行业动态' } }, entities: { owners: {}, epcs: {} },
    sections: [{ kind: 'industry', title: 'Manufacturing', translations: { zh: { title: '制造' } }, items }]
  };
}

function verifyIndustry() {
  const indexes = () => [log(), projects(), owners(), epcs()];
  const original = indexes();
  const topics = ['market', 'customers', 'fabrication', 'standards', 'coatings', 'infrastructure', 'logistics', 'trends'];
  const only = industryIssue('2099-09-16', topics);
  const second = only.sections[0].items[1];
  delete second.impact;
  delete second.translations.zh.impact;
  second.followUp = 'Verify the supplier.';
  second.translations.zh.followUp = '核实供应商。';
  const before = snapshot();
  assert.equal(run(only, ['--dry-run']).planned.files.length, 7);
  assert.deepEqual(snapshot(), before);
  run(only);
  assert.deepEqual(read('briefs/latest'), only);
  assert.equal(archive()[0].hasProjects, true);
  assert.deepEqual(indexes(), original);

  const mixed = issue('2099-09-17', 'mixed-contractor');
  mixed.format = 'industry-v1';
  run(mixed, ['--dry-run']); // A day with only verified project news.
  mixed.sections.unshift(industryIssue(mixed.date).sections[0]);
  run(mixed);
  assert.deepEqual(read('briefs/latest'), mixed);
  assert.equal(log().length, original[0].length + 1);
  assert.equal(log().at(-1).signalId, mixed.date + '-test');
  assert.ok(epcs().some(e => e.epcId === 'mixed-contractor'));
  const once = snapshot();
  run(mixed);
  assert.deepEqual(snapshot(), once);
  run(industryIssue(mixed.date)); // Correction removes the project and contractor from the indexes.
  assert.deepEqual(indexes(), original);
  assert.equal(archive().filter(e => e.date === mixed.date).length, 1);
  assert.equal(archive()[0].hasProjects, true);

  const valid = snapshot();
  function reject(edit, message) {
    const draft = structuredClone(mixed);
    const story = draft.sections[0].items[0];
    edit(story, story.translations.zh, draft, draft.sections[1].items[0]);
    run(draft, [], message);
  }
  reject((s, z, b) => delete b.entities, /requires entities/);
  reject((s, z, b) => delete b.format, /requires industry-v1/);
  reject((s, z, b) => b.format = 'industry-v2', /format/);
  reject((s, z, b) => b.sections[1].kind = 'epc', /Section kind/);
  reject((s, z, b) => b.sections = [], /Missing sections/);
  reject((s, z, b) => b.sections[0] = industryIssue(b.date, topics).sections[0], /at most 8/);
  reject((s, z, b, steel) => steel.signalId = s.signalId, /duplicate signalId/);
  reject((s, z, b, steel) => steel.headline = '  REPORT    0 ', /duplicate headline/);
  reject((s, z, b, steel) => steel.sources[0].url = s.sources[0].url + '/?utm_source=archive', /duplicate source/);
  reject((s, z, b, steel) => steel.sources[0].url = 'http://example.org/page', /HTTPS/);
  reject(s => s.confidence = 'medium', /confidence/);
  reject(s => s.topic = 'opinion', /topic/);
  reject(s => s.sources = [], /dated source/);
  reject(s => s.sources[0].url = 'http://example.org/page', /HTTPS/);
  reject(s => s.sources[0].url = 'https://user:pass@example.org/page', /source URL/);
  reject(s => s.sources[0].date = '2099-09-31', /YYYY-MM-DD/);
  reject(s => s.sources[0].date = '2099-09-18', /newer/);
  reject(s => s.progress = ' ', /progress/);
  reject((s, z) => delete z.progress, /progress/);
  reject((s, z) => { s.impact = ''; delete z.impact; }, /needs impact or followUp/);
  reject((s, z) => delete z.impact, /impact/);
  reject((s, z) => z.followUp = 1, /followUp/);
  reject(s => s.evidence = 'Private', /Unexpected field/);
  reject((s, z) => delete z.period, /period/);
  reject((s, z) => s.metrics = z.metrics = [], /metrics/);
  reject((s, z) => s.metrics = z.metrics = [...s.metrics, ...s.metrics], /metrics/);
  reject((s, z) => z.metrics.pop(), /metrics/);
  reject(s => s.metrics[0].value = 3000, /value/);
  reject((s, z) => delete z.metrics[0].change, /change/);
    reject((s, z) => z.metrics[0].change = '－5', /change numbers/);
    reject((s, z) => z.metrics[0].value = '3,001', /value numbers/);
  reject((s, z) => delete z.nextLabel, /nextLabel/);
  reject((s, z) => z.nextDate = s.nextDate, /Unexpected field/);
  reject(s => s.nextDate = '2099-02-29', /YYYY-MM-DD/);
  reject(s => s.nextDate = '2099-09-16', /precedes/);
  assert.deepEqual(snapshot(), valid);
}

try {
  fs.mkdirSync(file('scripts'));
  fs.copyFileSync(path.join(__dirname, 'publish-brief.js'), file(script));
  fs.cpSync(path.join(__dirname, '..', 'data'), file('data'), { recursive: true });
  const before = snapshot();
  const latestProjectIssue = archive().find(entry => entry.hasProjects);
  if (latestProjectIssue) {
    run(null, [latestProjectIssue.path]);
    assert.deepEqual(snapshot(), before, 'Replaying the latest project issue changed published data');
  }
  const originalSignals = log();
  const originalContractor = epcs().find(e => e.epcId === 'mcdermott');
  const next = issue('2099-09-15', 'mcdermott');
  assert.equal(run(next, ['--dry-run']).planned.files.length, 7);
  assert.deepEqual(snapshot(), before);

  run(next);
  const once = snapshot();
  run(next);
  assert.deepEqual(snapshot(), once);
  assert.deepEqual(read('briefs/latest'), next);
  assert.equal(archive()[0].hasProjects, true);
  assert.equal(archive()[0].translations.zh.title, '测试简报');
  assert.deepEqual(log().slice(0, originalSignals.length), originalSignals);
  assert.equal(log().at(-1).sources[0].date, next.date);
  const updated = epcs().find(e => e.epcId === 'mcdermott');
  assert.equal(updated.name, originalContractor.name);
  assert.ok(updated.projectRefs.includes('test-project') && updated.ownerRefs.includes('test'));

  const backfill = issue('2099-09-12', 'example');
  fs.writeFileSync(file('draft.json'), '\uFEFF' + JSON.stringify(backfill));
  assert.equal(run(null, ['draft.json']).written.latestPath, null);
  assert.deepEqual(read('briefs/latest'), next);
  assert.equal(projects().find(p => p.projectId === 'test-project').stage, next.date);
  assert.equal(owners().find(o => o.ownerId === 'test').signals.length, 2);

  // Correct the newest issue, including a changed ID and an unnamed contractor.
  const item = next.sections[0].items[0];
  item.entityRefs.epcs = [];
  item.signalId += '-corrected';
  run(next);
  assert.deepEqual(epcs().find(e => e.epcId === 'mcdermott'), originalContractor);
  assert.deepEqual(owners().find(o => o.ownerId === 'test').epcRefs, ['example']);
  assert.deepEqual(projects().find(p => p.projectId === 'test-project').signals, ['2099-09-12-test', item.signalId]);
  assert.equal(log().length, originalSignals.length + 2);

  const legacy = read('briefs/2026-06-03');
  run(legacy);
  assert.equal(archive().find(e => e.date === legacy.date).hasProjects, undefined);
  assert.deepEqual(read('briefs/latest'), next);
  assert.deepEqual(read('briefs/2026-06-03'), legacy);

  const valid = snapshot();
  run(issue('2026-06-18', 'mcdermott'), [], /manually indexed issue/);
  run({ ...legacy, date: next.date }, [], /structured issue/);
  run({ ...next, date: '2099-02-30' }, [], /YYYY-MM-DD/);
  run({ ...next, translations: {} }, [], /translations.zh.title/);
  run({ ...next, sections: [{ ...next.sections[0], kind: 'invalid' }] }, [], /Section kind/);
  run({ ...next, sections: [...next.sections, ...next.sections] }, [], /duplicate signalId/);
  item.entityRefs.owners = ['unknown-owner'];
  run(next, [], /unknown-owner/);
  item.sources[0].date = '2099-09-16';
  run(next, [], /newer/);
  item.sources[0].date = next.date;
  item.sources[0].url = 'javascript:alert(1)';
  run(next, [], /source URL/);
  assert.deepEqual(snapshot(), valid);
  verifyIndustry();

  // A malformed existing index must fail before any output is replaced.
  fs.writeFileSync(file('data/intelligence/projects-index.json'), '{}');
  const malformed = snapshot();
  run(backfill, [], /projects-index/);
  assert.deepEqual(snapshot(), malformed);
  console.log('PASS: legacy, steel, mixed and industry-only issues, dry run, replay, archive, four indexes, corrections, backfill and validation.');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
