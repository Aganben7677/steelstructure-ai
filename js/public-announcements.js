(() => {
  const panel = document.getElementById('public-announcements');
  if (!panel) return;

  const topics = {
    contract: ['Contract', '合同'],
    engineering: ['Engineering', '工程设计'],
    fabrication: ['Fabrication', '制造'],
    construction: ['Construction', '施工'],
    project: ['Project', '项目']
  };
  const label = (en, zh) => document.documentElement.lang.startsWith('zh') ? zh : en;

  function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function validItem(item) {
    if (!item || item.draft || (item.status && item.status !== 'published')) return false;
    if (![item.name, item.title, item.url].every(value => typeof value === 'string' && value.trim())) return false;
    if (!Object.hasOwn(topics, item.topic) || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) return false;
    try {
      const url = new URL(item.url);
      return url.protocol === 'https:' && !url.username && !url.password &&
        new Date(item.date).toISOString().slice(0, 10) === item.date;
    } catch {
      return false;
    }
  }

  function row(item) {
    const article = element('article', '', 'announcement-row');
    const meta = element('div', '', 'announcement-meta');
    const date = element('time', item.date);
    date.dateTime = item.date;
    meta.append(date, element('strong', item.name), element('span', label(...topics[item.topic])));
    const title = element('a', item.title, 'announcement-source');
    title.lang = 'en';
    title.href = item.url;
    title.target = '_blank';
    title.rel = 'noopener noreferrer';
    article.append(meta, title);
    if (/^\d{4}-\d{2}-\d{2}-[\w-]+$/.test(item.signalId)) {
      const link = element('a', label('Read brief →', '查看简报 →'), 'announcement-brief');
      link.href = 'daily.html#' + encodeURIComponent(item.signalId);
      article.append(link);
    }
    return article;
  }

  function show({ checkedAt, sourcesChecked, totalSources, items }) {
    if (!Array.isArray(items) || !Number.isInteger(sourcesChecked) || !Number.isInteger(totalSources) ||
        sourcesChecked < 0 || totalSources < 1 || sourcesChecked > totalSources ||
        !/(Z|[+-]\d\d:\d\d)$/.test(checkedAt) || !Number.isFinite(Date.parse(checkedAt))) return;
    const records = items.filter(validItem).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30);
    if (!records.length) return;

    const stamp = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short'
    }).format(new Date(checkedAt)) + ' UTC+8';
    const heading = element('h2');
    heading.id = 'announcement-title';
    const status = element('div', '', 'announcement-status');
    const time = element('time', stamp);
    time.dateTime = checkedAt;
    const coverage = element('span');
    const toggle = element('button');
    toggle.type = 'button';
    toggle.hidden = records.length === 1;
    const more = element('div');
    more.id = 'announcement-more';
    more.hidden = true;
    toggle.setAttribute('aria-controls', more.id);
    function updateToggle() {
      toggle.setAttribute('aria-expanded', String(!more.hidden));
      toggle.textContent = more.hidden
        ? label('View all (' + records.length + ')', '查看全部（' + records.length + '）')
        : label('Collapse', '收起');
    }
    toggle.addEventListener('click', () => {
      more.hidden = !more.hidden;
      updateToggle();
    });

    const header = element('div', '', 'announcement-header');
    header.append(heading, status, toggle);
    const first = element('div');
    panel.append(header, first, more);
    function render() {
      // The brief may have already positioned a deep link before the feed arrived.
      const target = document.getElementById(location.hash.slice(1));
      const top = target?.getBoundingClientRect().top;
      heading.textContent = label('Official announcements', '官方公告');
      status.replaceChildren(label('Automatic check ', '自动核验 '), time, coverage);
      const count = sourcesChecked + '/' + totalSources;
      coverage.textContent = label(count + ' sources checked', '已核验 ' + count + ' 个来源') +
        (sourcesChecked < totalSources ? label(' · Some unavailable', ' · 部分来源不可用') : '');
      updateToggle();
      first.replaceChildren(row(records[0]));
      more.replaceChildren(...records.slice(1).map(row));
      panel.hidden = false;
      if (top >= 0 && top < innerHeight) {
        window.scrollBy({ top: target.getBoundingClientRect().top - top, behavior: 'instant' });
      }
    }
    render();
    window.addEventListener('site-language-change', render);
  }

  fetch('data/announcements.json', { cache: 'no-cache' })
    .then(response => response.ok ? response.json() : null)
    .then(data => { if (data && !data.draft && (!data.status || data.status === 'published')) show(data); })
    .catch(() => { /* This optional feed must never block the edited issue. */ });
})();
