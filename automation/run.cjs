#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const { defaults, request, parseIndex, sourceUrl, dateOf, article } = require('./sources.cjs');
const { generate, verified } = require('./draft.cjs');

const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 24);
const day = zone => new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date());
const inside = (dir, file) => {
  const rel = path.relative(dir, file);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
};
const clean = s => s.replace(/[\r\n\u0000-\u001f]/g, ' ').replace(/[<>\[\]\\`_*]/g, '\\$&');
const write = (file, value) => {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, file);
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
};

function stateDir(site) {
  const target = process.env.STEEL_STATE_DIR;
  if (!target || !path.isAbsolute(target)) throw Error('Set STEEL_STATE_DIR to a private absolute path');
  let ancestor = target;
  while (!fs.existsSync(ancestor)) {
    if (path.dirname(ancestor) === ancestor) throw Error('State volume is unavailable');
    ancestor = path.dirname(ancestor);
  }
  const resolved = path.resolve(fs.realpathSync(ancestor), path.relative(ancestor, target));
  for (const dir of [site, fs.realpathSync(path.join(__dirname, '..'))]) {
    if (inside(dir, resolved) || inside(resolved, dir)) throw Error('State must be separate from site and source directories');
  }
  fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  const drafts = path.join(resolved, 'drafts');
  fs.mkdirSync(drafts, { mode: 0o700, recursive: true });
  if (!inside(resolved, fs.realpathSync(drafts))) throw Error('Draft directory escapes private state');
  return resolved;
}

function settings(dir) {
  const file = path.join(dir, 'config.json');
  if (!fs.existsSync(file)) write(file, { sources: defaults, days: 21, maxArticles: 5, timeZone: 'Asia/Shanghai' });
  const config = { days: 21, maxArticles: 5, timeZone: 'Asia/Shanghai', ...read(file) };
  if (!Array.isArray(config.sources) || !config.sources.length || config.sources.length > 40 ||
      !Number.isInteger(config.days) || config.days < 1 || config.days > 90 ||
      !Number.isInteger(config.maxArticles) || config.maxArticles < 1 || config.maxArticles > 12) throw Error('Invalid source or window settings');
  for (const s of config.sources) {
    if (!s.name || typeof s.name !== 'string' || !s.url || (s.prefix && !s.prefix.startsWith('/'))) throw Error('Invalid source configuration');
    s.url = sourceUrl(s.url);
  }
  return config;
}

function published(site) {
  const dir = path.join(site, 'data', 'briefs');
  const history = read(path.join(dir, 'index.json'));
  const dates = new Set();
  const urls = new Set();
  for (const { date } of history) {
    if (!date || dateOf(date) !== date) throw Error('Invalid archive date');
    dates.add(date);
    const issue = read(path.join(dir, date + '.json'));
    for (const section of issue.sections) for (const item of section.items) {
      for (const s of item.sources || []) if (s.url?.startsWith('https://')) urls.add(sourceUrl(s.url));
    }
  }
  return { dates, urls };
}

async function collect(sources, fetchText) {
  return Promise.all(sources.map(async source => {
    try {
      const rows = parseIndex(source, await fetchText(source.url));
      if (!rows.length) throw Error('No dated links. Check source format.');
      return { name: source.name, rows };
    } catch (e) { return { name: source.name, error: e.message, rows: [] }; }
  }));
}

function pending(inbox, history, config, date) {
  const first = new Date(Date.parse(date) - (config.days - 1) * 86400000).toISOString().slice(0,10);
  return inbox.filter(r => r.date >= first && r.date <= date && !history.urls.has(r.url) &&
    config.sources.some(s => s.name === r.name && new URL(s.url).origin === new URL(r.url).origin &&
      (!s.prefix || new URL(r.url).pathname.startsWith(s.prefix))))
    .sort((a,b) => b.date.localeCompare(a.date));
}

function release(site, brief, inbox, history, publish) {
  const date = brief.date;
  const used = new Set();
  if (!brief.entities || !date || dateOf(date) !== date || history.dates.has(date) ||
      fs.existsSync(path.join(site, 'data', 'briefs', date + '.json'))) throw Error('Issue is unstructured or already exists');
  for (const section of brief.sections) for (const item of section.items) {
    for (const ref of item.sources) {
      if (used.has(ref.url) || !inbox.some(r => r.url === ref.url && r.name === ref.name && r.date === ref.date)) {
        throw Error('Missing, mismatched or previously used source: ' + item.signalId);
      }
      used.add(ref.url);
    }
  }
  const script = path.join(site, 'scripts', 'publish-brief.js');
  const command = dry => {
    const result = spawnSync(process.execPath, [script, ...(dry ? ['--dry-run'] : [])], {
      cwd: site, input: JSON.stringify(brief), encoding: 'utf8', windowsHide: true, timeout: 60000,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }
    });
    if (result.status !== 0) throw Error('Publisher rejected draft: ' + (result.stderr || 'execution error').slice(0, 360));
    const reply = JSON.parse(result.stdout);
    if (!reply.ok || reply.dryRun !== dry || (dry && !reply.planned?.latestPath)) throw Error('Publisher refused latest issue');
  };
  command(true);
  if (publish) command(false);
}

async function run({ mode, publish }, { fetchText = request, model } = {}) {
  if (!['collect','brief','review'].includes(mode) || (publish !== undefined && (mode !== 'review' || !publish || dateOf(publish) !== publish))) {
    throw Error('Usage: node automation/run.cjs --mode collect|brief|review [--publish YYYY-MM-DD]');
  }
  const site = fs.realpathSync(process.env.STEEL_SITE_DIR || path.join(__dirname, '..'));
  const dir = stateDir(site);
  const state = file => path.join(dir, file);
  const lock = state('.run.lock');
  if (fs.existsSync(lock) && Date.now() - fs.statSync(lock).mtimeMs > 3600000) fs.unlinkSync(lock);
  fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  try {
    const config = settings(dir);
    const date = day(config.timeZone);
    const history = published(site);
    const inboxFile = state('inbox.json');
    const inbox = fs.existsSync(inboxFile) ? read(inboxFile) : [];
    const result = { ok: true, mode, date, added: 0, failed: [], published: false };
    const draftPath = d => state(path.join('drafts', d + '.json'));
    const lookup = d => fs.existsSync(draftPath(d));
    let rows = pending(inbox, history, config, date);
    function report() {
      const drafts = fs.readdirSync(state('drafts')).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) &&
        !history.dates.has(f.slice(0, 10)));
      result.drafts = drafts;
      result.pending = rows.length;
      write(state('report.md'), [
        '# 海外工程公告待核清单', '', '更新日期 ' + date + ' · ' + config.timeZone,
        '', '以下为官网索引中的原始公告。请打开原文核实项目阶段及采购范围。',
        '', '## 待审核草稿', '', ...(drafts.length ? drafts.map(d => '- drafts/' + d) : ['暂无草稿']),
        '', '## 公告', '', ...(rows.length ? rows.map(r =>
          '- ' + r.date + ' · ' + clean(r.name) + ' · [' + clean(r.title) + '](<' + r.url + '>)') : ['窗口期内暂无未采用的公告']),
        '', '## 采集提示', '', ...(result.failed.length ? result.failed.map(f => '- ' + clean(f)) : ['无异常']), ''
      ].join('\n'));
      return result;
    }
    if (mode === 'review') {
      if (publish !== undefined) {
        if (publish > date) throw Error('Future issue');
        const draft = read(draftPath(publish));
        if (draft.date !== publish) throw Error('Unexpected draft date');
        release(site, draft, rows, history, true);
        result.published = true;
        history.dates.add(publish);
        rows = pending(inbox, published(site), config, date);
      }
      return report();
    }
    const sources = await collect(config.sources, fetchText);
    const cutoff = new Date(Date.parse(date) - 89 * 86400000).toISOString().slice(0,10);
    result.sourcesChecked = sources.filter(s => s.rows.length).length;
    const urls = new Set(inbox.map(r => r.url));
    const key = r => [r.name, r.date, r.title.toLowerCase()].join('|');
    const titles = new Set(inbox.map(key));
    const fresh = new Set();
    for (const src of sources) {
      if (src.error) result.failed.push(src.name + ' · ' + src.error);
      for (const row of src.rows) {
        if (row.date > date || row.date < cutoff) continue;
        fresh.add(row.url);
        if (urls.has(row.url) || titles.has(key(row))) continue;
        urls.add(row.url);
        titles.add(key(row));
        inbox.push({ ...row, id: hash(row.url) });
        result.added++;
      }
    }
    if (!sources.some(s => s.rows.length)) {
      report();
      throw Error('All sources failed. See private report.md');
    }
    if (result.added || !fs.existsSync(inboxFile)) write(inboxFile, inbox);
    rows = pending(inbox, history, config, date);
    report();
    if (mode === 'collect' || !rows.length) return result;
    if (!process.env.OPENAI_API_KEY || !process.env.OPENAI_MODEL) return { ...result, skipped: 'model-not-configured' };
    if (lookup(date) || history.dates.has(date)) return { ...result, skipped: 'issue-or-draft-exists' };

    const topics = /\b(steel|modules?|offshore|onshore|wind|subsea|fabricat\w*|mining|mine|terminal|bridge|power|pipeline|contracts?|projects?|construction|engineering|procurement|EPC\w*|LNG|plant|refinery|petrochem\w*|awards?|awarded)\b/i;
    const exclude = /\b(quarter|earnings|financial|webcast|dividend|investor|conference|annual report|CEO|appoint\w*|story|interview)\b/i;
    const reserved = new Set();
    for (const file of result.drafts) {
      for (const section of read(state(path.join('drafts', file))).sections) {
        for (const item of section.items) for (const ref of item.sources) reserved.add(ref.url);
      }
    }
    const selected = rows.filter(r => !reserved.has(r.url) && fresh.has(r.url) &&
      topics.test(r.title) && !exclude.test(r.title)).slice(0, config.maxArticles);
    const articles = [];
    for (const r of selected) {
      try { articles.push({ ...r, excerpt: article(await fetchText(r.url), r) }); }
      catch { result.failed.push(r.name + ' · 无法核对正文与日期 ' + r.url); }
    }
    if (!articles.length) return { ...report(), skipped: 'no-verified-articles' };
    const generated = await generate(articles, date, model);
    if (!generated) return { ...report(), skipped: 'no-supported-signals' };
    const { brief, evidence } = generated;
    release(site, brief, rows, history, false);
    write(state('drafts/' + date + '.evidence.json'), evidence);
    write(draftPath(date), brief);
    report();

    if (process.env.STEEL_AUTO_PUBLISH === '1' && !result.failed.length && await verified(brief, articles, model)) {
      release(site, brief, rows, history, true);
      history.dates.add(date);
      rows = pending(inbox, published(site), config, date);
      result.published = true;
    }
    return report();
  } finally {
    fs.unlinkSync(lock);
  }
}

if (require.main === module) {
  Promise.resolve().then(() => {
    const { values } = parseArgs({ options: { mode: { type: 'string' }, publish: { type: 'string' } } });
    return run(values);
  }).then(result => console.log(JSON.stringify(result))).catch(e => {
    console.error(JSON.stringify({ ok: false, error: e.message }));
    process.exitCode = 1;
  });
}

module.exports = { run };
