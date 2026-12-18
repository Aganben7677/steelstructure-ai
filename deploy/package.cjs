// Build a release by allowlist. Never publish the parent directory or the private seed.
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname,'..');
const name = 'steel-' + new Date().toISOString().replace(/\D/g,'').slice(0,17);
const stage = path.join(root,'.local',name);
const archive = stage + '.tar.gz';
const files = new Set();
function copy(from, to, transform) {
  const file = path.join(root,from);
  if(!fs.lstatSync(file).isFile()) throw Error('Not a regular file: ' + from);
  const output = path.join(stage,to);
  fs.mkdirSync(path.dirname(output), {recursive:true});
  const raw = fs.readFileSync(file);
  const buffer = transform ? transform(raw.toString('utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n')) : raw;
  fs.writeFileSync(output,buffer,{flag:'wx'});
  files.add(to);
}
const html = 'index about community contact daily daily-archive daily-brief epc epc-archive field-notes hot-projects-map itinerary knowledge projects projects-archive resources sign-in supply-chain supply-map'.split(' ');
const css = 'style brand-refresh logo-update content-library daily-edition sector-carousel community'.split(' ');
const js = 'community daily-briefs daily-edition epc-briefs home-brief-preview i18n knowledge-notes main map-i18n map-tiles project-updates public-announcements sector-carousel sector-data'.split(' ');
const pages = html.map(n=>n+'.html');
const publicFiles = [...pages,'sitemap.xml','robots.txt','site.webmanifest','favicon.ico','apple-touch-icon.png',
  ...['favicon-32','favicon-96','app-192','app-512','app-maskable-512'].map(n=>'assets/brand/'+n+'.png'),
  'guides/sitemap.xml','guides/topics.css',
  ...'scope materials bolting welding coating fabrication inspection logistics'.split(' ')
    .flatMap(n=>['en','zh'].map(lang=>'guides/'+n+'-'+lang+'.html')),
  ...css.map(n=>'css/'+n+'.css'), ...js.map(n=>'js/'+n+'.js'),
  ...['favicon','steelstructure-ai-logo-dark','steelstructure-ai-logo-light'].map(n=>'assets/brand/'+n+'.svg'),
  ...['project-opportunities','technical-clarifications','tender-review'].map(n=>'assets/templates/'+n+'.csv'),
  'assets/images/steel-hero.jpg','assets/images/sectors/LUCIDE-LICENSE.txt',
  ...'buildings-infrastructure industrial-manufacturing mining-metals oil-gas-lng ports-marine power-utilities renewable-energy'.split(' ')
    .flatMap(n=>['','-mobile'].map(suffix=>'assets/images/sector-ai-v2/'+n+suffix+'.webp'))];
for(const f of publicFiles) copy(f,'public/'+f);
for(const f of ['community/server.py','community/discover.py','deploy/steel-community.service',
  'deploy/backup.sh','deploy/steel-backup.service','deploy/steel-backup.timer']) copy(f,f,x=>x);
for (const f of pages) {
  const text=fs.readFileSync(path.join(stage,'public',f),'utf8');
  for (const [, target] of text.matchAll(/(?:href|src)="([^"{}<>$]+)"/g)) {
    const link=target.split(/[?#]/)[0];
    if(!link || /^(?:https?:|mailto:|tel:|data:|\/|data\/|javascript:)/.test(link)) continue;
    if(!files.has('public/'+link)) throw Error(f+' missing resource '+link);
  }
}
const index=JSON.parse(fs.readFileSync(path.join(root,'data/briefs/index.json'),'utf8'));
for (const e of index) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date) || e.path!=='data/briefs/'+e.date+'.json') throw Error('Invalid date');
  copy(e.path,'seed/'+e.path);
}
for (const f of ['epc-news','map-locations','briefs/index','briefs/latest','intelligence/projects-index','intelligence/owners-index','intelligence/daily-signal-log','intelligence/epc-index']) {
  copy('data/'+f+'.json','seed/data/'+f+'.json');
}
for (const f of ['automation/editor.py','automation/editor_rules.py','deploy/publish.py',
  'deploy/steel-editor@.service','deploy/steel-publish@.service','deploy/steel-editor.timer',
  'deploy/editor-evening.conf']) copy(f,f,x=>x);
for (const f of ['automation/run.cjs','automation/sources.cjs','automation/draft.cjs','scripts/publish-brief.js','deploy/refresh.py','deploy/install.sh','deploy/activate.sh','deploy/preview.caddy','deploy/website.caddy','deploy/steelstructure@.service','deploy/steelstructure-collect.timer','deploy/steelstructure-brief.timer']) copy(f,f,x=>x);
copy('deploy/website.caddy','deploy/static.caddy',txt=>txt.split('\nsteelstructure.ai {')[0]+'\n');
execFileSync('tar',['-czf',archive,'-C',stage,'public','automation','community','scripts','seed','deploy']);
const sha = require('node:crypto').createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
console.log(JSON.stringify({name,sha,files:files.size,public:publicFiles.length,bytes:fs.statSync(archive).size}));
