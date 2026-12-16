#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const indexPath = 'data/briefs/index.json';
const latestPath = 'data/briefs/latest.json';
const entryPath = date => 'data/briefs/' + date + '.json';
const parse = text => JSON.parse(text.replace(/^\uFEFF/, ''));
const read = file => parse(fs.readFileSync(path.join(root, file), 'utf8'));
const exists = file => fs.existsSync(path.join(root, file));
const unique = values => [...new Set(values)];

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function fields(obj, keys, label) {
  for (const key of keys.split(' ')) {
    check(typeof obj?.[key] === 'string' && obj[key].trim(), label + '.' + key + ' is required');
  }
}

function dateCheck(date, label) {
  check(/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date, label + ' must be a valid YYYY-MM-DD');
}

function validate(brief) {
  fields(brief, 'date title', 'brief');
  dateCheck(brief.date, 'brief.date');
  check(Array.isArray(brief.sections) && brief.sections.length, 'Missing sections');
  const structured = Object.hasOwn(brief, 'entities');
  if (structured) {
    fields(brief, 'summary generatedAt language', 'brief');
    fields(brief.translations?.zh, 'title summary', 'brief.translations.zh');
    check(Number.isFinite(Date.parse(brief.generatedAt)), 'Invalid generatedAt');
    for (const key of ['owners', 'epcs']) {
      const table = brief.entities?.[key];
      check(table && typeof table === 'object' && !Array.isArray(table), 'Missing entities.' + key);
      for (const [id, entity] of Object.entries(table)) fields(entity, 'name type', key + '.' + id);
    }
  }
  const seen = new Set();
  for (const section of brief.sections) {
    fields(section, 'title', 'section');
    if (structured) {
      check(['steel', 'epc'].includes(section.kind), 'Section kind must be steel or epc');
      fields(section.translations?.zh, 'title', section.title + '.translations.zh');
    }
    check(Array.isArray(section.items) && section.items.length, section.title + ' needs items');
    for (const item of section.items) {
      if (!structured) {
        fields(item, item?.headline ? 'headline' : 'title', section.title);
        continue;
      }
      const id = item?.signalId;
      check(typeof id === 'string' && id.startsWith(brief.date + '-') &&
        /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/i.test(id.slice(11)) && !seen.has(id), 'Invalid or duplicate signalId: ' + id);
      seen.add(id);
      const bilingual = 'headline project company location country region sector stage progress impact followUp';
      fields(item, 'signalType confidence ' + bilingual, id);
      fields(item.translations?.zh, bilingual, id + '.translations.zh');
      const refs = item.entityRefs;
      for (const key of ['projects', 'owners', 'epcs']) {
        const ids = refs?.[key];
        check(Array.isArray(ids) && ids.every(v => typeof v === 'string' && v.trim()) &&
          unique(ids).length === ids.length, id + ' has invalid ' + key);
      }
      check(refs.projects.length === 1 && refs.owners.length, id + ' needs one project and at least one owner');
      check(Array.isArray(item.potentialPackages) &&
        item.potentialPackages.every(v => typeof v === 'string' && v.trim()), id + ' has invalid potentialPackages');
      check(Array.isArray(item.sources) && item.sources.length, id + ' needs a dated source');
      for (const source of item.sources) {
        fields(source, 'name url date', id + '.sources');
        dateCheck(source.date, id + '.source.date');
        check(source.date <= brief.date, id + ' source is newer than issue');
        const url = new URL(source.url);
        check(/^https?:$/.test(url.protocol) && !url.username && !url.password, id + ' has invalid source URL');
      }
    }
  }
}

const tables = {
  signals: ['daily-signal-log', 'signalId'],
  projects: ['projects-index', 'projectId'],
  owners: ['owners-index', 'ownerId'],
  epcs: ['epc-index', 'epcId']
};

// Keep hand-curated rows and their original relationships. Rebuild generated rows
// from dated issues so a correction can also remove or reassign a signal.
function curatedRows(rows, previous) {
  return rows.filter(row => {
    check(Array.isArray(row.signals), 'Invalid entity signal list');
    const linked = row.signals.map(id => previous.get(id));
    check(linked.every(Boolean), 'Unknown signal in intelligence index');
    const old = linked.filter(s => s.generated);
    if (!old.length) return true;
    const keep = linked.filter(s => !s.generated);
    if (!keep.length) return false;
    row.signals = keep.map(s => s.signalId);
    for (const key of ['projectRefs', 'ownerRefs', 'epcRefs']) {
      if (!row[key]) continue;
      row[key] = row[key].filter(id => !old.some(s => s[key].includes(id)) || keep.some(s => s[key].includes(id)));
    }
    return true;
  });
}

function intelligence(issues, managedDates) {
  const files = {};
  const db = {};
  for (const [key, [name, id]] of Object.entries(tables)) {
    const file = 'data/intelligence/' + name + '.json';
    const table = exists(file) ? read(file) : { schemaVersion: '0.1', [key]: [] };
    check(Array.isArray(table[key]), 'Invalid ' + file);
    const rows = new Map(table[key].map(row => [row[id], row]));
    check(rows.size === table[key].length && !rows.has(undefined), 'Missing or duplicate ID in ' + file);
    files[file] = table;
    db[key] = rows;
    table.lastUpdated = issues.at(-1).generatedAt;
  }
  const previous = new Map([...db.signals].map(([id, s]) => [id, { ...s, generated: managedDates.has(s.briefDate) }]));
  const curated = new Set();
  for (const key of ['projects', 'owners', 'epcs']) {
    const rows = curatedRows([...db[key].values()], previous);
    db[key] = new Map(rows.map(row => [row[tables[key][1]], row]));
    rows.forEach(row => curated.add(row));
  }
  for (const [id, signal] of previous) if (signal.generated) db.signals.delete(id);

  const curatedDates = new Set([...db.signals.values()].map(signal => signal.briefDate));
  for (const brief of issues) {
    check(!curatedDates.has(brief.date), 'Cannot replace a manually indexed issue: ' + brief.date);
    for (const section of brief.sections) for (const item of section.items) {
      const { signalId, signalType, headline, country, region, sector, stage, confidence, sources } = item;
      const { projects, owners, epcs } = item.entityRefs;
      const sourceNames = unique(sources.map(s => s.name));
      check(!db.signals.has(signalId), 'Signal conflicts with historical data: ' + signalId);
      db.signals.set(signalId, {
        signalId, briefDate: brief.date, briefPath: entryPath(brief.date), section: section.title,
        signalType, headline, country, region, sector, stage,
        projectRefs: projects, ownerRefs: owners, epcRefs: epcs,
        steelRelevance: item.impact, followUpAction: item.followUp, confidence, sourceNames, sources
      });

      const projectId = projects[0];
      const project = db.projects.get(projectId) || { projectId };
      db.projects.set(projectId, project);
      if (!curated.has(project)) {
        Object.assign(project, { name: item.project, country, region, location: item.location,
          sector, stage, steelStructureRelevance: item.impact, potentialPackages: item.potentialPackages });
        append(project, { sourceNames });
      }
      append(project, { ownerRefs: owners, epcRefs: epcs, signals: [signalId] });

      for (const key of ['owners', 'epcs']) for (const id of item.entityRefs[key]) {
        const isOwner = key === 'owners';
        const row = db[key].get(id) || { [tables[key][1]]: id };
        if (!curated.has(row)) {
          const entries = brief.entities[key];
          if (Object.hasOwn(entries, id)) {
            const { name, type } = entries[id];
            Object.assign(row, { name, type });
          }
          fields(row, 'name type', key + '.' + id);
          if (isOwner) {
            row.steelStructureInterest = item.impact;
            append(row, { sectors: [sector] });
          } else {
            row.steelStructureRelevance = item.impact;
            append(row, { activeSectors: [sector], followUpFocus: [item.followUp] });
          }
        }
        append(row, { projectRefs: projects, signals: [signalId], ...(isOwner ? { epcRefs: epcs } : { ownerRefs: owners }) });
        db[key].set(id, row);
      }
    }
  }
  for (const signal of db.signals.values()) {
    for (const [key, refs] of [['projects', 'projectRefs'], ['owners', 'ownerRefs'], ['epcs', 'epcRefs']]) {
      for (const id of signal[refs]) {
        check(db[key].get(id)?.signals.includes(signal.signalId), 'Missing ' + key + ' link: ' + id);
      }
    }
  }
  for (const [key, [name]] of Object.entries(tables)) {
    files['data/intelligence/' + name + '.json'][key] = [...db[key].values()];
  }
  return files;
}

function append(row, changes) {
  for (const [key, values] of Object.entries(changes)) row[key] = unique([...(row[key] || []), ...values]);
}

function plan(brief) {
  validate(brief);
  const archive = exists(indexPath) ? read(indexPath) : [];
  check(Array.isArray(archive), 'Invalid brief index');
  const byDate = new Map();
  for (const entry of archive) {
    dateCheck(entry.date, 'index.date');
    check(!byDate.has(entry.date), 'Duplicate index date: ' + entry.date);
    byDate.set(entry.date, entry);
  }
  const managed = new Set(archive.filter(e => e.hasProjects).map(e => e.date));
  const { date, title, translations, entities } = brief;
  check(entities || !managed.has(date), 'Cannot overwrite a structured issue with a legacy issue');
  const previous = byDate.get(date);
  const entry = { ...previous, date, title, path: entryPath(date) };
  for (const [lang, value] of Object.entries(translations || {})) {
    if (!value.title) continue;
    entry.translations ||= {};
    entry.translations[lang] = { ...entry.translations[lang], title: value.title };
  }
  if (entities) entry.hasProjects = true;
  byDate.set(date, entry);
  const index = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  const files = { [entry.path]: brief, [indexPath]: index };
  if (entities) {
    const issues = index.filter(e => e.hasProjects).reverse().map(e => {
      if (e.date === date) return brief;
      const stored = read(entryPath(e.date));
      check(stored.date === e.date && stored.entities, 'Invalid structured archive: ' + e.date);
      validate(stored);
      return stored;
    });
    Object.assign(files, intelligence(issues, managed));
  }
  const latest = exists(latestPath) ? read(latestPath) : null;
  if (latest) dateCheck(latest.date, 'latest.date');
  if (index[0].date === date && (!latest || latest.date <= date)) files[latestPath] = brief;
  return files;
}

// Prepare every output before replacing any file. Update latest.json last.
function write(files) {
  const staged = [];
  const written = [];
  try {
    for (const [file, data] of Object.entries(files)) {
      const dest = path.join(root, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const temp = dest + '.' + randomUUID() + '.tmp';
      staged.push({ dest, temp, original: fs.existsSync(dest) ? fs.readFileSync(dest) : null });
      fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
    }
    for (const file of staged) {
      fs.renameSync(file.temp, file.dest);
      written.push(file);
    }
  } catch (error) {
    for (const { dest, original } of written.reverse()) {
      if (original === null) fs.unlinkSync(dest);
      else fs.writeFileSync(dest, original);
    }
    throw error;
  } finally {
    for (const { temp } of staged) if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

try {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const files = args.filter(s => s !== '--dry-run');
  check(files.length <= 1, 'Usage: node scripts/publish-brief.js [--dry-run] [brief.json]');
  const raw = fs.readFileSync(files[0] || 0, 'utf8');
  check(raw.trim(), 'Provide brief JSON by file path or stdin');
  const brief = parse(raw);
  if (!Object.hasOwn(brief, 'entities')) {
    fields(brief, 'date title', 'brief');
    brief.date = brief.date.trim();
    brief.title = brief.title.trim();
    brief.summary = typeof brief.summary === 'string' ? brief.summary.trim() : '';
    brief.generatedAt ||= new Date().toISOString();
    brief.language ||= 'zh-CN';
  }
  const outputs = plan(brief);
  if (!dryRun) write(outputs);
  const report = { entryPath: entryPath(brief.date), indexPath, latestPath: outputs[latestPath] ? latestPath : null,
    files: Object.keys(outputs) };
  console.log(JSON.stringify({ ok: true, dryRun, [dryRun ? 'planned' : 'written']: report }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
