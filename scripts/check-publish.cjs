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

  // A malformed existing index must fail before any output is replaced.
  fs.writeFileSync(file('data/intelligence/projects-index.json'), '{}');
  const malformed = snapshot();
  run(backfill, [], /projects-index/);
  assert.deepEqual(snapshot(), malformed);
  console.log('PASS: file and stdin, dry run, translations, archive, four indexes, corrections, backfill and validation.');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
