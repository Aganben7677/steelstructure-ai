(() => {
  const home = document.getElementById('home-epc-list');
  const feed = home || document.getElementById('epc-feed');
  if (!feed) return;

  const checked = document.getElementById(home ? 'home-epc-date' : 'epc-checked');
  const toolbar = document.querySelector('.epc-toolbar');
  const company = document.getElementById('epc-company');
  const search = document.getElementById('epc-search');
  const count = document.getElementById('epc-count');
  const words = (en, zh) => currentLang === 'zh' ? zh : en;
  const categories = {
    award: ['Contract awards', '合同授标'],
    strategy: ['Strategy', '企业战略'],
    partnership: ['Partnerships', '业务合作'],
    capacity: ['Capacity', '产能布局'],
    operations: ['Operations', '运营动态'],
    results: ['Financial results', '财务业绩']
  };
  let rows = [];
  let checkedAt;
  let state = 'loading';

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function valid(item) {
    if (!item || !Object.hasOwn(categories, item.category) || !/^[a-z0-9][a-z0-9_-]*$/i.test(item.id || '') ||
        !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) return false;
    const zh = item.translations?.zh;
    if (![item.company, item.headline, item.summary, zh?.headline, zh?.summary].every(
      value => typeof value === 'string' && value.trim())) return false;
    try {
      const url = new URL(item.url);
      return url.protocol === 'https:' && !url.username && !url.password &&
        new Date(item.date).toISOString().slice(0, 10) === item.date;
    } catch {
      return false;
    }
  }

  function record(item) {
    const copy = currentLang === 'zh' ? item.translations.zh : item;
    const id = 'news-' + item.id;
    const topic = words(...categories[item.category]);
    const date = element('time', item.date);
    date.dateTime = item.date;
    if (home) {
      const link = element('a');
      link.href = 'epc.html#' + id;
      link.append(element('strong', copy.headline), element('span', item.company), element('span', topic), date);
      const arrow = document.querySelector('.home-epc .home-heading svg');
      if (arrow) link.append(arrow.cloneNode(true));
      return link;
    }
    const article = element('article', '', 'epc-record');
    article.id = id;
    const context = element('div', '', 'epc-context');
    context.append(element('strong', item.company, 'epc-company'), element('span', topic, 'record-stage'));
    const body = element('div', '', 'epc-summary');
    body.append(element('h2', copy.headline), element('p', copy.summary));
    const source = element('div', '', 'epc-sources');
    const link = element('a', words('Original announcement ↗', '查看公告原文 ↗'));
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    source.append(date, link);
    article.append(context, body, source);
    return article;
  }

  function render() {
    checked.replaceChildren();
    if (toolbar) toolbar.hidden = !rows.length;
    if (checkedAt) {
      const formatted = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short'
      }).format(new Date(checkedAt));
      const time = element('time', formatted + ' UTC+8');
      time.dateTime = checkedAt;
      checked.append(words('Last checked ', '最近核验 '), time);
    }
    if (!rows.length) {
      const text = state === 'loading' ? words('Loading contractor news…', '正在加载承包商动态…') :
        state === 'failed' ? words('Contractor news is temporarily unavailable.', '承包商动态暂时无法加载。') :
          words('No contractor announcements yet.', '暂无承包商公告。');
      feed.replaceChildren(element('p', text, 'library-notice'));
      return;
    }
    if (home) {
      feed.replaceChildren(...rows.slice(0, 3).map(record));
      return;
    }
    company.options[0].textContent = words('All contractors', '全部承包商');
    const tokens = search.value.trim().toLowerCase().split(/\s+/);
    const visible = rows.filter(item => (!company.value || item.company === company.value) &&
      tokens.every(token => item.keywords.includes(token)));
    count.textContent = visible.length + ' / ' + rows.length + words(rows.length === 1 ? ' update' : ' updates', ' 条动态');
    feed.replaceChildren(...visible.map(record));
    if (!visible.length) feed.append(element('p', words('No matches. Try another keyword or reset the filters.',
      '没有匹配的动态，请更换关键词或重置筛选。'), 'library-notice'));
  }

  function followLink() {
    // Previously shared project links still open the original dated issue.
    if (/^#\d{4}-\d{2}-\d{2}-[\w-]+$/.test(location.hash)) {
      location.replace('daily.html' + location.hash);
      return true;
    }
    if (/^#(commonwealth-lng|port-arthur-lng|lng-canada)$/.test(location.hash)) {
      location.replace('epc-archive.html');
      return true;
    }
    if (location.hash.startsWith('#news-') && rows.length) {
      company.value = search.value = '';
      render();
      document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: 'start' });
    }
    return false;
  }

  if (!home) {
    if (followLink()) return;
    window.addEventListener('hashchange', followLink);
    function filter() {
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
      render();
    }
    company.addEventListener('change', filter);
    search.addEventListener('input', filter);
    document.getElementById('epc-clear').addEventListener('click', () => {
      company.value = search.value = '';
      filter();
      search.focus();
    });
  }
  window.addEventListener('site-language-change', () => {
    const target = !home && location.hash.startsWith('#news-') && location.hash.slice(1);
    const top = target ? document.getElementById(target)?.getBoundingClientRect().top : null;
    render();
    if (target && top >= 0 && top < innerHeight) document.getElementById(target)?.scrollIntoView({ block: 'start' });
  });

  render();
  projectBriefs.loadNews().then(data => {
    if (!Array.isArray(data.items) || !Number.isFinite(Date.parse(data.checkedAt))) throw Error('Invalid news data');
    const items = data.items.filter(valid).sort((a, b) => b.date.localeCompare(a.date));
    if (data.items.length && !items.length) throw Error('No usable records');
    checkedAt = data.checkedAt;
    state = 'ready';
    rows = items.map(item => ({
      ...item, keywords: [item.company, item.date, item.headline, item.summary, ...categories[item.category],
        item.translations.zh.headline, item.translations.zh.summary].join(' ').toLowerCase()
    }));
    if (!home) {
      company.add(new Option('', ''));
      const names = Array.from(new Set(rows.map(item => item.company))).sort((a, b) => a.localeCompare(b));
      for (const name of names) company.add(new Option(name, name));
    }
    render();
    if (!home && location.hash.startsWith('#news-')) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: 'start' });
    }
  }).catch(() => {
    state = 'failed';
    render();
  });
})();
