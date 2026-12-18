"""Turn independently approved source records into public, bilingual data."""

from datetime import UTC, date, datetime
from html import unescape
import re
from unicodedata import normalize
from urllib.parse import parse_qsl, unquote, urlsplit


FIELDS = 'headline project company location country region sector stage progress impact followUp'.split()
CATEGORIES = {'award', 'strategy', 'partnership', 'capacity', 'operations', 'results'}
HAN = re.compile(r'[\u3400-\u9fff]')
UNSAFE = re.compile(
    r'[<>\x00-\x1f\x7f\ud800-\udfff\u202a-\u202e\u2066-\u2069]|'
    r'(?:java|vb)script\s*:|data\s*:\s*(?:text|image|application)/|\bon\w+\s*=|'
    r'[\w.+-]+@[\w.-]+\.\w+|\b(?:password|api[_ -]?key|access[_ -]?token|secret)\s*[:=]|'
    r'\bsk-[\w-]{20,}|\+\d{1,3}[- (]\d[\d ()-]{6,}\d|\+\d{10,15}\b|'
    r'(?<!\d)1[3-9]\d{9}(?!\d)', re.I)
HOST = re.compile(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}')


def require(condition):
    if not condition:
        raise ValueError('Invalid candidate')


def text(value, limit=1000):
    require(isinstance(value, str) and 0 < len(value) <= limit and value.strip())
    require(not UNSAFE.search(unescape(value)) and not re.search(r'https?://|\]\(', value, re.I))
    return ' '.join(value.split())


def slug(value):
    require(isinstance(value, str) and len(value) <= 128 and
            re.fullmatch(r'[a-z0-9]+(?:[-_][a-z0-9]+)*', value) and
            value not in {'constructor', 'prototype'})
    return value


def bilingual(en, zh, fields):
    english = {key: text(en[key]) for key in fields}
    chinese = {key: text(zh[key]) for key in fields}
    for key, value in english.items():
        require(not HAN.search(value))
        if key in ('headline', 'summary', 'progress', 'impact', 'followUp'):
            require(re.search('[a-zA-Z]', value) and HAN.search(chinese[key]))
    return english, chinese


def link_key(url):
    """Check the literal link first. Normalize only for duplicate detection."""
    require(isinstance(url, str) and len(url) <= 2048 and not re.search(r'[\s\\]', url))
    parts = urlsplit(url)
    host = parts.hostname or ''
    require(parts.scheme == 'https' and HOST.fullmatch(host) and
            not host.endswith(('.local', '.internal', '.localhost', '.lan', '.home', '.arpa')) and
            parts.netloc.lower() in (host, host + ':443'))
    decoded = unquote(url, errors='strict')
    path = unquote(parts.path)
    require(path.strip('/') and '\\' not in decoded and not UNSAFE.search(decoded))
    require(not re.search(r'(?:^|/)\.{1,2}(?:/|$)', path) and not parts.fragment)
    query = []
    for key, value in parse_qsl(parts.query, keep_blank_values=True):
        low = key.lower()
        require(not re.search(r'token|secret|password|signature|credential|session|api[-_]?key|^key$|^sig$', low))
        require(not re.search(r'^(?:https?:)?//', value.strip(), re.I))
        if not low.startswith('utm_') and low not in ('gclid', 'fbclid'):
            query.append((key, value))
    return host, path.rstrip('/'), tuple(sorted(query))


def companies(row, entities):
    """Stage additions locally. A rejected item must not change the entity tables."""
    additions = {'owners': {}, 'epcs': {}}
    for role, entries in additions.items():
        require(isinstance(row[role], list))
        for org in row[role]:
            key = slug(org['id'])
            record = {'name': text(org['name'], 200), 'type': text(org['type'], 150)}
            require(key not in entries and entities[role].get(key, record) == record)
            entries[key] = record
    require(additions['owners'])
    return additions


def steel_item(row, today, entities):
    project = slug(row['projectId'])
    additions = companies(row, entities)
    en, zh = bilingual(row['en'], row['zh'], FIELDS)
    source = {'name': text(row['sourceName'], 200), 'url': row['url'], 'date': row['date']}
    item = {
        **en, 'translations': {'zh': zh}, 'signalId': today + '-' + project,
        'signalType': slug(row['signalType']), 'confidence': 'high', 'potentialPackages': [],
        'entityRefs': {'projects': [project], 'owners': list(additions['owners']),
                       'epcs': list(additions['epcs'])},
        'sources': [source],
    }
    return item, additions


def epc_item(row, registry, host):
    company = text(row['company'], 200)
    domains = registry.get(company)
    require(isinstance(domains, list) and any(
        isinstance(d, str) and HOST.fullmatch(d.lower()) and
        (host == d.lower() or host.endswith('.' + d.lower())) for d in domains))
    require(row['category'] in CATEGORIES)
    en, zh = bilingual(row, row['translations']['zh'], ('headline', 'summary'))
    return {**en, 'translations': {'zh': zh}, 'id': slug(row['id']), 'company': company,
            'category': row['category'], 'date': row['date'], 'url': row['url']}


TOPICS = ('fabrication', 'market', 'standards', 'coatings', 'customers',
          'infrastructure', 'logistics', 'trends')
MAX_ITEMS = 8
TARGET_ITEMS = 6


def age_limit(topic):
    # Only effective standards and specialist technical features get a longer window.
    return {'standards': 30, 'coatings': 21, 'fabrication': 14, 'market': 10}.get(topic, 7)


def metric_numbers(value):
    value = normalize('NFKC', value).replace(',', '').replace('−', '-')
    return re.findall(r'[-+]?\d+(?:\.\d+)?', value)


def industry_item(row, today):
    topic = row['topic']
    require(topic in TOPICS)
    fields = ['headline', 'progress']
    fields += [k for k in ('impact', 'followUp') if row['en'].get(k) or row['zh'].get(k)]
    require(len(fields) > 2)
    if row['en'].get('period') or row['zh'].get('period'):
        fields.append('period')
    en, zh = bilingual(row['en'], row['zh'], fields)
    require(len(en['headline']) <= 180 and len(zh['headline']) <= 100)
    require(len(en['progress']) <= 720 and len(zh['progress']) <= 420)
    item = {'signalId': today + '-' + slug(row['id']), 'topic': topic, 'confidence': 'high',
            'sources': [dict(name=text(row['sourceName'], 160), url=row['url'], date=row['date'])]}
    if row.get('nextDate'):
        when = date.fromisoformat(row['nextDate'])
        require(str(when) == row['nextDate'] and str(when) >= today)
        item['nextDate'] = str(when)
        en['nextLabel'] = text(row['en']['nextLabel'], 180)
        zh['nextLabel'] = text(row['zh']['nextLabel'], 100)
        require(not HAN.search(en['nextLabel']) and HAN.search(zh['nextLabel']))
    if row['en'].get('metrics') or row['zh'].get('metrics'):
        for lang, copy in [('en', en), ('zh', zh)]:
            metrics = row[lang]['metrics']
            require(isinstance(metrics, list) and 1 <= len(metrics) <= 3)
            copy['metrics'] = []
            for m in metrics:
                entry = {'label': text(m['label'], 80), 'value': text(m['value'], 50)}
                if m.get('change'):
                    entry['change'] = text(m['change'], 35)
                if lang == 'en':
                    require(not HAN.search(' '.join(entry.values())))
                copy['metrics'].append(entry)
        require(len(en['metrics']) == len(zh['metrics']))
        for a,b in zip(en['metrics'],zh['metrics']):
            require(a.keys() == b.keys())
            for key in ('value','change'):
                require(metric_numbers(a.get(key,'')) == metric_numbers(b.get(key,'')))
        if topic == 'market':
            require('period' in fields)
    return {**item, **en, 'translations': {'zh': zh}}


def select_industry(rows, limit):
    """Prioritize variety. Use a third item only if still short of the daily target."""
    rows = sorted(rows, key=lambda item: item['sources'][0]['date'], reverse=True)
    groups = {topic:[i for i in rows if i['topic']==topic] for topic in TOPICS}
    chosen = [group[rank] for rank in (0, 1) for group in groups.values() if len(group) > rank][:limit]
    shortfall = max(0, limit - (MAX_ITEMS - TARGET_ITEMS) - len(chosen))
    chosen += [group[2] for group in groups.values() if len(group) > 2][:shortfall]
    # The first non-market story leads the issue. Charts are a bonus, not a prerequisite.
    return sorted(chosen, key=lambda i:(TOPICS.index(i['topic']), not bool(i.get('metrics'))))


def issue(today, steel, industry, entities):
    stories = select_industry(industry, MAX_ITEMS-len(steel))
    sections = []
    for kind, title, title_zh, rows in [
            ('industry', 'Industry in brief', '产业链要闻', stories),
            ('steel', 'Project milestones', '项目进展', steel)]:
        if rows:
            sections.append({'kind':kind, 'title':title, 'items':rows,
                             'translations':{'zh':{'title':title_zh}}})
    all_items = stories + steel
    lead = next((s for s in all_items if s.get('topic') != 'market'), all_items[0])
    other = next((s for s in all_items if s is not lead), None)
    def edition_copy(zh):
        obj = lambda row: row['translations']['zh'] if zh else row
        headline = obj(lead)['headline']
        summary = (('本期还关注' if zh else 'Also in this issue · ') + obj(other)['headline']
                   if other else obj(lead).get('impact') or obj(lead)['followUp'])
        return {'title': headline, 'summary':summary}
    return {
        'date': today, 'generatedAt': datetime.now(UTC).isoformat(timespec='seconds'), 'language':'en',
        'format': 'industry-v1', **edition_copy(False), 'translations': {'zh':edition_copy(True)},
        'sections': sections, 'entities': entities,
    }


def title_key(value):
    return ' '.join(value.casefold().split())


def source_key(url, day):
    key = link_key(url)
    # AISI publishes new weekly observations on one canonical URL.
    if key[0] in ('steel.org','www.steel.org') and key[1] == '/industry-data':
        return ('steel.org', '/industry-data', day)
    return key


def vetted(payload, today, registry, prior, approved):
    """Reserve keys only after validation. No industry record enters the project index."""
    day = date.fromisoformat(today)
    require(day.isoformat() == today)
    ids, links, titles, same_issue = set(), set(), set(), set()
    for old in prior:
        ids.add(old['id'])
        titles.add(title_key(old['headline']))
        if old.get('zh'):
            titles.add(title_key(old['zh']))
        try:
            links.add(source_key(old['url'].split('#', 1)[0], old['date']))
        except ValueError:
            pass

    entities = {'owners': {}, 'epcs': {}}
    steel, industry, news = [], [], []
    for kind in ('steel', 'industry', 'epc'):
        rows = payload.get(kind) if isinstance(payload, dict) else None
        if not isinstance(rows, list):
            continue
        for row in rows:
            try:
                require(isinstance(row,dict) and row['confidence'] == 'high' and row['url'] in approved)
                require(row['url'].startswith('https://'))
                published = date.fromisoformat(row['date'])
                window = age_limit(row['topic']) if kind == 'industry' else 7
                require(published.isoformat() == row['date'] and 0 <= (day - published).days <= window)
                evidence = text(row['evidence'])
                # Official Chinese standards entries often use short, dense titles.
                # Accept a concise Han excerpt only for independently approved industry items.
                compact_zh = kind == 'industry' and len(HAN.findall(evidence)) >= 15
                require(len(evidence) >= (20 if compact_zh else 25) and re.search('[a-zA-Z\u3400-\u9fff]', evidence))
                require(kind != 'epc' or not HAN.search(evidence))
                require(not re.fullmatch(r'(.)\1{5,}', evidence))
                if HAN.search(evidence):
                    require(len(set(evidence)) >= 10)
                link = source_key(row['url'], row['date'])
                require(link not in links and link_key(row['url']) not in same_issue)
                if kind == 'steel':
                    require(len(steel) < 3)
                    item, additions = steel_item(row, today, entities)
                    identifier = item['signalId']
                elif kind == 'industry':
                    item = industry_item(row, today)
                    identifier = item['signalId']
                else:
                    require(len(news) < 5)
                    item = epc_item(row, registry, link[0])
                    identifier = item['id']
                for copy in (item, item['translations']['zh']):
                    require(all(evidence not in value for value in copy.values() if isinstance(value, str)))
                heads = {title_key(copy['headline']) for copy in (item,item['translations']['zh'])}
                require(identifier not in ids and not heads.intersection(titles))
            except (KeyError, TypeError, ValueError, AttributeError):
                continue
            ids.add(identifier)
            titles.update(heads)
            links.add(link)
            same_issue.add(link_key(row['url']))
            if kind == 'steel':
                for role, orgs in additions.items():
                    entities[role].update(orgs)
                steel.append(item)
            elif kind == 'industry':
                industry.append(item)
            else:
                news.append(item)
    return (issue(today, steel, industry, entities) if steel or industry else None), news
