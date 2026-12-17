"""Turn independently approved source records into public, bilingual data."""

from datetime import UTC, date, datetime
from html import unescape
import re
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


def issue(today, items, entities):
    return {
        'date': today, 'generatedAt': datetime.now(UTC).isoformat(timespec='seconds'), 'language': 'en',
        'title': 'Steelwork brief · ' + today, 'summary': items[0]['progress'],
        'translations': {'zh': {'title': '钢结构简报 · ' + today,
                                'summary': items[0]['translations']['zh']['progress']}},
        'sections': [{'kind': 'steel', 'title': 'Project milestones',
                      'translations': {'zh': {'title': '项目进展'}}, 'items': items}],
        'entities': entities,
    }


def title_key(value):
    return ' '.join(value.casefold().split())


def vetted(payload, today, registry, prior, approved):
    """Prefer steel for cross-section duplicates. Only accepted entries reserve keys."""
    day = date.fromisoformat(today)
    require(day.isoformat() == today)
    ids, links, titles = set(), set(), set()
    for old in prior:
        ids.add(old['id'])
        titles.add(title_key(old['headline']))
        try:
            links.add(link_key(old['url'].split('#', 1)[0]))
        except ValueError:
            pass  # Earlier sources may use obsolete URL formats.

    entities = {'owners': {}, 'epcs': {}}
    steel, news = [], []
    for kind in ('steel', 'epc'):
        rows = payload.get(kind) if isinstance(payload, dict) else None
        if not isinstance(rows, list):
            continue
        for row in rows:
            try:
                require(row['confidence'] == 'high' and row['url'] in approved)
                published = date.fromisoformat(row['date'])
                require(published.isoformat() == row['date'] and 0 <= (day - published).days <= 7)
                evidence = text(row['evidence'])
                require(len(evidence) >= 25 and re.search('[a-zA-Z]', evidence) and not HAN.search(evidence))
                link = link_key(row['url'])
                require(link not in links)
                if kind == 'steel':
                    item, additions = steel_item(row, today, entities)
                    identifier = item['signalId']
                else:
                    item = epc_item(row, registry, link[0])
                    identifier = item['id']
                require(all(evidence not in value for value in item.values() if isinstance(value, str)))
                title = title_key(item['headline'])
                require(identifier not in ids and title not in titles)
            except (KeyError, TypeError, ValueError):
                continue

            ids.add(identifier)
            titles.add(title)
            links.add(link)
            if kind == 'steel':
                for role, orgs in additions.items():
                    entities[role].update(orgs)
                steel.append(item)
            else:
                news.append(item)
    return (issue(today, steel, entities) if steel else None), news
