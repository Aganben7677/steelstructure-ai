"""Index only published community discussions. Never use private review data."""
import html
import json
import re
from urllib.parse import urlsplit
from server import database, detail, Problem, ID_PATTERN

HOST = 'https://steelstructure.ai'
esc = html.escape
labels = {'resource': ('Find resources','找资源'), 'service':('Find services','找服务'),
          'question':('Technical Q&A','技术问答'),'demand':('Project request','发布需求')}

def page(data):
    post = data['thread']
    replies = data['replies']
    url = f"{HOST}/community/thread/{post['id']}"
    zh = bool(re.search(r'[\u3400-\u9fff]',post['title']+post['body']))
    pick = lambda en,cn: cn if zh else en
    topic = labels[post['category']][int(zh)]
    def schema(row):
        return {'@type':'Comment','text':row['body'],'datePublished':row['createdAt'],
                'author':{'@type':'Person','name':row['author']}}
    markup = {**schema(post),'@context':'https://schema.org','@type':'DiscussionForumPosting',
              'headline':post['title'],'mainEntityOfPage':url,'url':url,'comment':[schema(r) for r in replies]}
    meta = json.dumps(markup,ensure_ascii=False).replace('<',r'\u003c').replace('>',r'\u003e').replace('&',r'\u0026')
    def text(row):
        by = ' · '.join(esc(row[key]) for key in ('author','organization','region') if row.get(key))
        return f'<div class="by">{by} · <time datetime="{esc(row["createdAt"])}">{esc(row["createdAt"][:10])}</time></div><p>{esc(row["body"])}</p>'
    title = esc(post['title'])
    return f"""<!doctype html><html lang="{pick('en','zh-CN')}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title} | Steelstructure.ai</title><link rel="canonical" href="{url}">
<meta name="description" content="{esc(' '.join(post['body'].split())[:150])}">
<meta property="og:title" content="{title}"><meta property="og:url" content="{url}">
<link rel="icon" href="/favicon.ico?v=4" sizes="16x16 32x32 48x48"/>
<link rel="icon" type="image/png" sizes="32x32" href="/assets/brand/favicon-32.png?v=4"/>
<link rel="icon" type="image/png" sizes="96x96" href="/assets/brand/favicon-96.png?v=4"/>
<link rel="icon" type="image/svg+xml" sizes="any" href="/assets/brand/favicon.svg?v=4"/>
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=4"/>
<link rel="manifest" href="/site.webmanifest?v=4"/>
<script type="application/ld+json">{meta}</script>
<style>*{{box-sizing:border-box}}body{{font:17px/1.75 system-ui,sans-serif;color:#102a3d;margin:0}}
main,header{{max-width:870px;padding:24px;margin:auto;overflow-wrap:anywhere}}a{{color:#006d66;text-underline-offset:4px}}header{{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px}}h1{{font-size:clamp(1.55rem,4vw,2.25rem);line-height:1.35;margin:10px 0}}.by,small{{font-size:.91rem;color:#506677}}article{{padding:24px 0;border-top:1px solid #dae4e8}}p{{white-space:pre-wrap}}.reply{{display:inline-block;background:#00736e;border-radius:6px;color:white;text-decoration:none;padding:11px 20px}}</style></head>
<body><header><a href="/"><img src="/assets/brand/steelstructure-ai-logo-light.svg" width="190" alt="Steelstructure.ai"></a><a href="/community.html">{pick('Marketplace &amp; Q&amp;A','供需与问答')}</a></header>
<main><article><small>{topic}</small><h1>{title}</h1>{text(post)}</article>
<h2>{pick('Replies','回复')} ({len(replies)})</h2>
{''.join('<article>'+text(r)+'</article>' for r in replies)}
<a class="reply" href="/community.html#thread-{post['id']}">{pick('Join the discussion','参与讨论')} →</a></main></body></html>"""

def serve_public(handler):
    route = urlsplit(handler.path).path
    with database(handler.server.db_path) as db:
        if route == '/community/sitemap.xml':
            rows = db.execute("SELECT id FROM posts WHERE parent IS NULL AND state='approved' ORDER BY id DESC LIMIT 49999")
            urls = [HOST+'/community.html', *(f'{HOST}/community/thread/{r[0]}' for r in rows)]
            content = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + ''.join('<url><loc>'+url+'</loc></url>' for url in urls) + '</urlset>'
            mime = 'application/xml'
        else:
            match = re.fullmatch('/community/thread/'+ID_PATTERN,route)
            if not match: return handler.reply(404,{'error':'NOT_FOUND'})
            try:
                content = page(detail(db,int(match[1])))
            except Problem:
                return handler.reply(404,{'error':'NOT_FOUND'})
            mime = 'text/html'
    payload = content.encode('utf8')
    handler.send_response(200)
    handler.send_header('Content-Type',mime+'; charset=utf-8')
    handler.send_header('Content-Length',str(len(payload)))
    handler.send_header('Cache-Control','no-cache')
    handler.send_header('X-Content-Type-Options','nosniff')
    handler.send_header('Content-Security-Policy',"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
    handler.end_headers()
    if handler.command!='HEAD': handler.wfile.write(payload)
