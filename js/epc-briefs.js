(() => {
  const feed = document.getElementById('epc-feed');
  const toolbar = document.querySelector('.epc-toolbar');
  const issue = document.getElementById('epc-issue');
  const search = document.getElementById('epc-search');
  const count = document.getElementById('epc-count');
  const reset = document.getElementById('epc-clear');
  const words = (en, zh) => currentLang === 'zh' ? zh : en;
  let editions = [];
  let rows = [];
  let state = 'loading';
  let request = 0;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function record({ item }) {
    const copy = { ...item, ...item.translations?.[currentLang] };
    const article = element('article', '', 'epc-record');
    article.id = item.signalId;
    const context = element('div', '', 'epc-context');
    context.append(element('span', copy.stage, 'record-stage'),
      element('span', copy.country + ' · ' + copy.sector));
    const body = element('div', '', 'epc-summary');
    const title = element('h2', copy.project);
    const detail = element('a', words('Steel scope and follow-up →', '钢结构范围与跟进建议 →'));
    detail.href = 'daily.html#' + encodeURIComponent(item.signalId);
    body.append(title, element('div', copy.company, 'epc-company'), element('p', copy.progress), detail);
    const sources = element('div', '', 'epc-sources');
    sources.append(element('span', words('Announcements', '原始公告')));
    for (const source of item.sources) {
      if (!/^https?:\/\//i.test(source.url)) continue;
      const link = element('a');
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const date = element('time', source.date);
      date.dateTime = source.date;
      link.append(date, element('span', source.name + ' ↗'));
      sources.append(link);
    }
    article.append(context, body, sources);
    return article;
  }

  function render() {
    toolbar.hidden = !editions.length;
    issue.disabled = editions.length < 2;
    count.textContent = '';
    if (state === 'loading') {
      feed.textContent = words('Loading projects…', '正在加载项目…');
      return;
    }
    if (state === 'failed') {
      const link = element('a', words('Browse industry briefs', '查阅行业简报'));
      link.href = 'daily.html';
      feed.replaceChildren(words('Project list unavailable. ', '项目列表暂时无法加载。'), link);
      return;
    }
    const tokens = search.value.trim().toLowerCase().split(/\s+/);
    const visible = rows.filter(row => tokens.every(token => row.keywords.includes(token)));
    count.textContent = visible.length + ' / ' + rows.length + words(rows.length === 1 ? ' project' : ' projects', ' 个项目');
    feed.replaceChildren(...visible.map(record));
    if (!visible.length) feed.append(element('p', words('No matches in this issue. Try another term or reset the filter.',
      '本期没有匹配的项目，请更换关键词或重置筛选。'), 'library-notice'));
  }

  function position() {
    const target = document.getElementById(location.hash.slice(1));
    if (target) target.scrollIntoView({ block: 'start' });
  }

  async function openIssue(date) {
    const version = ++request;
    state = 'loading';
    render();
    try {
      const data = await projectBriefs.load(date || 'latest');
      if (request !== version) return;
      rows = projectBriefs.records(data);
      if (!rows.length) throw new Error('No structured project data');
      const lastDate = row => row.item.sources.map(source => source.date).sort().at(-1);
      rows.sort((a, b) => lastDate(b).localeCompare(lastDate(a)));
      if (!editions.length) {
        editions = [data.date];
        issue.add(new Option(data.date, data.date));
      }
      issue.value = data.date;
      state = 'ready';
    } catch {
      if (request !== version) return;
      state = 'failed';
    }
    render();
    position();
  }

  function followLink() {
    const date = editions.find(value => location.hash.startsWith('#' + value + '-'));
    if (date) {
      search.value = '';
      if (date !== issue.value || state !== 'ready') return openIssue(date);
      render();
    }
    position();
  }

  function clearHash() {
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  }
  issue.addEventListener('change', () => { clearHash(); openIssue(issue.value); });
  search.addEventListener('input', () => { clearHash(); render(); });
  reset.addEventListener('click', () => {
    search.value = '';
    clearHash();
    render();
    search.focus();
  });
  window.addEventListener('hashchange', followLink);
  window.addEventListener('site-language-change', () => {
    const top = document.getElementById(location.hash.slice(1))?.getBoundingClientRect().top;
    render();
    if (top >= 0 && top < innerHeight) position();
  });

  render();
  projectBriefs.load('index').then(index => {
    editions = index.filter(entry => entry.hasProjects && /^\d{4}-\d{2}-\d{2}$/.test(entry.date)).map(entry => entry.date);
    for (const date of editions) issue.add(new Option(date, date));
  }).catch(() => { /* Try the current issue even when its archive is unavailable. */ })
    .then(() => openIssue(editions.find(date => location.hash.startsWith('#' + date + '-')) || editions[0]));
})();
