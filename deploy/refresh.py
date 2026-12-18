#!/usr/bin/env python3
"""Run one scheduled collect/brief job, update SQLite, then publish a verified data snapshot."""
import datetime as dt
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
STATE = Path(os.environ['STEEL_STATE_DIR'])
SITE = Path(os.environ['STEEL_SITE_DIR'])
PUBLIC = Path(os.environ['STEEL_EXPORT_DIR'])
NOW = dt.datetime.now(ZoneInfo('Asia/Shanghai'))
TODAY = NOW.date()
TAG = NOW.strftime('%Y%m%dT%H%M%S%f')
STEEL_TERMS = r'\b(steel|fabricat\w*|monopiles?|jackets?|modules?|erection|topping out|girders?|beams?)\b'
TOPICS = [
    ('fabrication', STEEL_TERMS),
    ('construction', r'\b(construction|groundbreak\w*|installation|completion|commission\w*|first production|mechanical completion)\b'),
    ('engineering', r'\b(engineering|engineer|FEED|design|procurement|studies|study)\b'),
    ('contract', r'\b(contract\w*|awarded|EPC|EPCI|EPCIC|orders?)\b'),
    ('project', r'\b(project\w*|LNG|offshore wind|plant|refinery|pipeline|FID|investment decision|subsea|platforms?|hydrogen|carbon capture)\b')]
EXCLUDE = r'\b(shares?|investor|financial|quarter\w*|board of directors|AGM|reports? results|dividend\w*|webcast|earnings|presentation|conference|voting rights|buyback|transactions|bond|nomination|resign\w*|appointment|ceo|scholarship|award ceremony|sustainability report)\b'
# Only unambiguous project names. A reference never changes location or contract stage.
REFERENCES = {
    'karowe-underground': r'\bKarowe\b',
    'gennaker-offshore-wind': r'\bGennaker\b',
    'broadwing-energy': r'\bBroadwing (?:Energy|Power)\b',
    'argentina-lng-ngl': r'\bArgentina LNG\b.*\bNGL\b|\bNGL\b.*\bArgentina LNG\b',
    'fcl-saskatchewan-carbon-capture': r'\b(FCL|Federated Co-operatives Limited)\b.*carbon capture|carbon capture.*\b(FCL|Federated Co-operatives Limited)\b',
}

def read(file):
    return json.loads(file.read_text(encoding='utf-8-sig'))

def write(file, data):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf8')
    file.chmod(0o644)

def announcements(db, config, result, links, ids, epc):
    origins = {s['name']: (urlsplit(s['url']).netloc, s.get('prefix', '/')) for s in config['sources']}
    for r in read(STATE/'inbox.json'):
        title = ' '.join(r['title'].split())
        url = urlsplit(r['url'])
        name = r['name']
        if name not in origins or url.scheme != 'https' or url.username or url.password: continue
        host, prefix = origins[name]
        if url.netloc != host or not url.path.startswith(prefix): continue
        if not 14 <= len(title) <= 240 or re.search(r'[<>\x00-\x1F]', title): continue
        if re.search(EXCLUDE, title, re.I): continue
        day = dt.date.fromisoformat(r['date'])
        if day > TODAY or (TODAY-day).days >= config['days']: continue
        topic = next((k for k, pat in TOPICS if re.search(pat, title, re.I)), None)
        if not topic: continue
        item = dict(name=name, date=r['date'], url=r['url'], title=title, topic=topic)
        if item['url'] in links:
            item.update(links[item['url']])
        else:
            exact = [pid for pid, pat in REFERENCES.items() if pid in ids and re.search(pat, title, re.I)]
            if len(exact) == 1: item['projectId'] = exact[0]
        db.execute('INSERT INTO announcements VALUES (?,?,?) ON CONFLICT(url) DO UPDATE SET day=excluded.day, item=excluded.item',
                   (item['url'], item['date'], json.dumps(item, ensure_ascii=False)))
    items, seen = [], set()
    first = (TODAY - dt.timedelta(days=config['days']-1)).isoformat()
    corporate = {r['url'].split('?')[0].rstrip('/') for r in epc}
    for (raw,) in db.execute('SELECT item FROM announcements WHERE day BETWEEN ? AND ? ORDER BY day DESC,url', (first, TODAY.isoformat())):
        item = json.loads(raw)
        if item['name'] not in origins: continue
        if item['url'].split('?')[0].rstrip('/') in corporate: continue
        # Company and contract updates belong to the separate EPC desk.
        # Keep linked follow-ups and specific structural milestones in the daily feed.
        if not item.get('projectId') and not re.search(STEEL_TERMS,item['title'],re.I):
            continue
        label = re.sub(r'\W+', ' ', item['title']).casefold()
        if label in seen: continue
        seen.add(label)
        items.append(item)
        if len(items) == 30: break
    return dict(checkedAt=result.get('checkedAt', NOW.isoformat(timespec='seconds')), totalSources=len(origins),
                sourcesChecked=result['sourcesChecked'], items=items)

def export(result):
    data = SITE/'data'
    config = read(STATE/'config.json')
    latest, index = read(data/'briefs/latest.json'), read(data/'briefs/index.json')
    if not index or latest['date'] != index[0]['date']: raise ValueError('Stale latest issue')
    db = sqlite3.connect(STATE/'projects.sqlite3')
    db.executescript('''
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, record TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS signals(id TEXT PRIMARY KEY, day TEXT NOT NULL, record TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS announcements(url TEXT PRIMARY KEY, day TEXT NOT NULL, item TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runs(stamp TEXT PRIMARY KEY, mode TEXT, checked INTEGER, items INTEGER);
    ''')
    build = Path(tempfile.mkdtemp(prefix='.build-', dir=PUBLIC))
    with db:
        projects = read(data/'intelligence/projects-index.json')['projects']
        signals = read(data/'intelligence/daily-signal-log.json')['signals']
        db.execute('DELETE FROM projects')
        db.execute('DELETE FROM signals')
        db.executemany('INSERT INTO projects VALUES(?,?)', ((p['projectId'], json.dumps(p, ensure_ascii=False)) for p in projects))
        db.executemany('INSERT INTO signals VALUES(?,?,?)', ((s['signalId'],s['briefDate'],json.dumps(s, ensure_ascii=False)) for s in signals))
        links, ids = {}, {p['projectId'] for p in projects}
        brief_ids, industry_sources = set(), []
        for entry in index:
            date = entry['date']
            if dt.date.fromisoformat(date).isoformat() != date or entry['path'] != 'data/briefs/'+date+'.json':
                raise ValueError('Broken issue path')
            issue = read(data/'briefs'/(date+'.json'))
            if issue['date'] != date or (date == latest['date'] and issue != latest): raise ValueError('Issue mismatch')
            if entry.get('hasProjects'):
                for section in issue['sections']:
                    if section.get('kind') == 'industry':
                        if issue.get('format') != 'industry-v1':
                            raise ValueError('Unexpected industry section')
                        industry_sources.extend(src for item in section['items'] for src in item['sources'])
                        continue
                    for item in section['items']:
                        pid = item['entityRefs']['projects'][0]
                        if pid not in ids: raise ValueError('Unlinked project')
                        brief_ids.add(item['signalId'])
                        for src in item['sources']:
                            links.setdefault(src['url'],dict(signalId=item['signalId'], projectId=pid))
            write(build/'briefs'/(date+'.json'),issue)
        write(build/'briefs/index.json',index)
        write(build/'briefs/latest.json',latest)
        if not brief_ids.issubset({s['signalId'] for s in signals}): raise ValueError('Missing signals')
        public_signals = [{k:s[k] for k in ('signalId','briefDate','projectRefs','sources')} for s in signals if s['signalId'] in brief_ids]
        public_projects = [dict(projectId=p['projectId'],signals=[i for i in p['signals'] if i in brief_ids]) for p in projects if brief_ids.intersection(p['signals'])]
        write(build/'intelligence/projects-index.json',dict(projects=public_projects))
        write(build/'intelligence/daily-signal-log.json',dict(signals=public_signals))
        write(build/'map-locations.json',read(data/'map-locations.json'))
        epc = read(data/'epc-news.json') if (data/'epc-news.json').exists() else dict(checkedAt=None,items=[])
        write(build/'epc-news.json', epc)
        feed = announcements(db, config, result, links, ids, epc['items'] + industry_sources)
        if feed['sourcesChecked'] < 1: raise ValueError('All sources unavailable')
        write(build/'announcements.json',feed)
        db.execute('INSERT INTO runs VALUES(?,?,?,?)',(TAG, result['mode'],feed['sourcesChecked'],len(feed['items'])))
    db.close()
    for p in build.rglob('*'):
        if p.is_dir(): p.chmod(0o755)
    build.chmod(0o755)
    build.rename(PUBLIC/TAG)
    link = PUBLIC/('.current-'+TAG)
    link.symlink_to(TAG)
    link.replace(PUBLIC/'current')
    # Keep two weeks of previous exports, always retaining the last four.
    releases = sorted([p for p in PUBLIC.iterdir() if re.fullmatch(r'\d{8}T\d{12}',p.name) and p.is_dir() and not p.is_symlink()])
    for old in releases[:-4]:
        if old.name < (TODAY-dt.timedelta(days=14)).strftime('%Y%m%d'): shutil.rmtree(old)
    print(json.dumps(dict(latest=latest['date'], projects=len(projects), sources=feed['sourcesChecked'],
                          headlines=len(feed['items']), errors=result['failed'], release=TAG)), flush=True)

if __name__ == '__main__':
    with (STATE/'refresh.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        # The two website timers collect only. An isolated editor owns both writing and verification.
        if sys.argv[1:] not in (['--mode','brief'],['--mode','collect']):
            raise SystemExit('Expected a collection timer')
        cmd = [os.environ.get('STEEL_NODE','/opt/steelstructure/node/node'), str(ROOT/'automation/run.cjs'), '--mode','collect']
        reply = subprocess.run(cmd, capture_output=True,text=True,timeout=780)
        if reply.returncode:
            print(reply.stderr[:500], file=sys.stderr)
            raise SystemExit(reply.returncode)
        report = json.loads(reply.stdout)
        if not report.get('ok'): raise RuntimeError('Collector failed')
        report['mode'] = sys.argv[-1]
        report['checkedAt'] = NOW.isoformat(timespec='seconds')
        pending = STATE/'collection.tmp'
        pending.write_text(json.dumps(report),encoding='utf8')
        pending.replace(STATE/'collection.json')
        export(report)
