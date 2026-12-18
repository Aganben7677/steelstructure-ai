"""Trusted publisher. The search process cannot write to the site or select files."""
import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from refresh import ROOT, SITE, STATE, PUBLIC, TODAY, NOW, read, export
sys.path.insert(0, str(ROOT/'automation'))
from editor import MAX_APPROVALS, context
from editor_rules import vetted

def prepare(site, mode, batch, registry):
    today=TODAY.isoformat()
    if batch.get('mode') != mode or batch.get('date') != today:
        raise ValueError("Refusing stale or mismatched candidates")
    data=site/'data'
    prior,_=context(data)
    latest=read(data/'briefs/latest.json')['date']
    payload=batch['payload']
    if mode=='evening' or (latest>=today and mode!='trial'):
        payload={**payload,'steel':[],'industry':[]}
    if not isinstance(batch['approved'],list) or len(batch['approved'])>MAX_APPROVALS:
        raise ValueError("Invalid review")
    brief,news=vetted(payload,today,registry,prior,set(batch['approved']))
    if brief and mode!='trial' and any(row['date']>=today for row in read(data/'briefs/index.json')):
        raise ValueError('Today or a later issue already exists')
    return brief,news

def publish_brief(site,brief,dry):
    args=[os.environ.get('STEEL_NODE','/opt/steelstructure/node/node'),str(site/'scripts/publish-brief.js')]
    if dry:
        args.append('--dry-run')
    cmd=subprocess.run(args, cwd=site, input=json.dumps(brief,ensure_ascii=False),
                       capture_output=True,text=True,timeout=60,check=True)
    status=json.loads(cmd.stdout)
    if not status['ok'] or status['dryRun']!=dry or not status['planned' if dry else 'written']['latestPath']:
        raise ValueError("Publisher check failed")

def apply(mode, batch, registry, site=SITE, dry=False):
    if mode=='trial' and not dry:
        raise ValueError('Trials cannot write to the site')
    brief,news=prepare(site,mode,batch,registry)
    if brief:
        publish_brief(site,brief,True)
    epc=site/'data/epc-news.json'
    current=read(epc)
    updates=sorted(news+current['items'],key=lambda x:x['date'],reverse=True)
    if not dry:
        if brief:
            publish_brief(site,brief,False)
        with tempfile.NamedTemporaryFile('w',dir=epc.parent,encoding='utf8',delete=False) as f:
            json.dump(dict(items=updates,checkedAt=NOW.isoformat(timespec='seconds')),f,ensure_ascii=False)
        os.replace(f.name,epc)
    print(json.dumps(dict(mode=mode,day=TODAY.isoformat(),dry=dry,issue=bool(brief),
                          sectionCounts={s['kind']:len(s['items']) for s in brief['sections']} if brief else {},
                          epcAdded=len(news),epcTotal=len(updates))),flush=True)

def main(mode):
    if mode not in ('morning','evening','trial'):
        raise ValueError("Unknown edition")
    registry=read(Path(os.environ['CREDENTIALS_DIRECTORY'])/'registry')
    with (STATE/'refresh.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        batch=read(Path('/var/lib/steel-editor')/(mode+'.json'))
        if mode=='trial':
            apply(mode,batch,registry,dry=True)
            return
        if (STATE/'collection.json').exists():
            report=read(STATE/'collection.json')
        else:
            feed=read(PUBLIC/'current/announcements.json')
            report={k:feed[k] for k in ('checkedAt','sourcesChecked')}
        if report['sourcesChecked']<1:
            raise ValueError("No successful source snapshot")
        apply(mode,batch,registry)
        export({**report,'mode':'publish-'+mode,'failed':report.get('failed',[])})
        latest=read(SITE/'data/briefs/latest.json')
        if read(PUBLIC/'current/briefs/latest.json')!=latest or read(PUBLIC/'current/epc-news.json')!=read(SITE/'data/epc-news.json'):
            raise ValueError("Incomplete snapshot")
        print('Verified snapshot, latest brief dated',latest['date'],flush=True)

if __name__=='__main__':
    main(sys.argv[1])
