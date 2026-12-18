// The homepage, map, EPC news and global search share one request per feed.
const projectBriefs = (() => {
  const cache = new Map();
  function loadJson(file) {
    if (!cache.has(file)) {
      const request = fetch(file, { cache: 'no-cache' })
        .then(response => {
          if (!response.ok) throw new Error('Feed unavailable');
          return response.json();
        })
        .catch(error => { cache.delete(file); throw error; });
      cache.set(file, request);
    }
    return cache.get(file);
  }
  const load = (file = 'latest') => loadJson('data/briefs/' + file + '.json');
  const loadNews = () => loadJson('data/epc-news.json');
  // Only project records belong on the map. Earlier editions also used EPC sections for projects.
  function records(issue) {
    const items = issue.sections.filter(section => section.kind !== 'industry')
      .flatMap(section => section.items || []);
    return items.filter(item => item.signalId && item.stage).map(item => {
      const names = ['owners', 'epcs'].flatMap(key =>
        (item.entityRefs?.[key] || []).map(id => issue.entities?.[key]?.[id]?.name));
      const fields = ['project', 'headline', 'country', 'region', 'location', 'sector', 'company', 'stage', 'impact'];
      const terms = [item, item.translations?.zh].flatMap(copy => fields.map(key => copy?.[key]));
      const keywords = [...terms, ...names, ...(item.sources || []).map(source => source.name)].join(' ').toLowerCase();
      return { item, keywords };
    });
  }

  function industry(issue) {
    if (issue.format !== 'industry-v1') return [];
    return issue.sections.filter(section => section.kind === 'industry')
      .flatMap(section => section.items || []).filter(item => item?.headline &&
        typeof item.signalId === 'string' && item.signalId.startsWith(issue.date + '-') &&
        /^[\w-]+$/.test(item.signalId) && Object.hasOwn(i18n.en, 'brief_topic_' + item.topic));
  }
  return { load, loadNews, records, industry };
})();

// Header controls are shared by every non-redirect page.
document.addEventListener('DOMContentLoaded', () => {
  const header = document.querySelector('nav');
  const menu = header.querySelector('.nav-links');
  const hamburger = document.getElementById('hamburger');
  const theme = document.getElementById('theme-toggle');
  const openSearch = document.getElementById('search-btn');
  const dialog = document.getElementById('search-overlay');
  const input = document.getElementById('search-input');
  const results = document.getElementById('search-results');
  const desktop = matchMedia('(min-width: 1101px)');
  const saved = readPreference('theme');
  const html = document.documentElement;
  html.classList.toggle('dark', saved === 'dark' || (!saved && matchMedia('(prefers-color-scheme: dark)').matches));

  function labelControls() {
    theme.title = t(html.classList.contains('dark') ? 'theme_light' : 'theme_dark');
    theme.setAttribute('aria-label', theme.title);
    hamburger.title = t(menu.classList.contains('active') ? 'menu_close' : 'menu_open');
    hamburger.setAttribute('aria-label', hamburger.title);
  }

  function setMenu(open) {
    menu.classList.toggle('active', open);
    hamburger.classList.toggle('active', open);
    hamburger.setAttribute('aria-expanded', String(open));
    labelControls();
  }

  hamburger.addEventListener('click', () => {
    setMenu(!menu.classList.contains('active'));
    if (menu.classList.contains('active')) menu.querySelector('a').focus();
  });
  menu.addEventListener('click', () => setMenu(false));
  desktop.addEventListener('change', () => setMenu(false));
  function dismissMenu(event) {
    if (menu.classList.contains('active') && !header.contains(event.target)) setMenu(false);
  }
  document.addEventListener('pointerdown', dismissMenu);
  document.addEventListener('focusin', dismissMenu);
  document.getElementById('lang-toggle').addEventListener('click', toggleLanguage);
  theme.addEventListener('click', () => {
    const dark = html.classList.toggle('dark');
    savePreference('theme', dark ? 'dark' : 'light');
    labelControls();
  });

  // Match either language, but display only the selected one.
  const pages = [
    ['nav_home', 'index.html', 'steelstructure.ai'],
    ['nav_daily', 'daily.html', 'structural steel industry brief news 钢结构 产业链 行业 简报 新闻 要闻'],
    ['nav_epc', 'epc.html', 'epc contractors company news 总包商 承包商 企业动态'],
    ['nav_projects', 'hot-projects-map.html', 'projects opportunity 项目 地图'],
    ['nav_supply', 'supply-map.html', 'supplier steel mill fabricator port 供应商 钢厂 加工厂 港口'],
    ['nav_community', 'community.html', 'marketplace community forum question answer services request 交流 提问 技术问答 发布需求 服务 找资源 论坛 社区 合作'],
    ['knowledge_title', 'knowledge.html', 'technical tender review 技术 投标 审查'],
    ['resource_templates', 'resources.html#templates', 'resources templates csv download checklist clarification 资源 模板 下载 清单 澄清'],
    ['nav_about', 'about.html', 'about 关于'],
    ['footer_contact', 'contact.html', 'email 邮箱 联系'],
    ['resource_standards', 'resources.html#standards', 'standards aisc aws astm iso 标准 规范'],
    ['search_daily_archive', 'daily-archive.html', 'daily history 历史简报'],
    ['search_epc_archive', 'epc-archive.html', 'historical contractors 历史项目'],
    ['search_project_history', 'hot-projects-map.html#historical', 'map landmarks 地图 地标']
  ];
  const topics = [
    ['scope', 'Scope & documents', '范围与文件管理', 'inquiry 询价'],
    ['materials', 'Materials & quantities', '材料与工程量', 'steel grade 牌号'],
    ['bolting', 'Bolting & connections', '螺栓与连接', 'bolt 螺母'],
    ['welding', 'Welding & examination', '焊接与检测', 'weld 焊缝'],
    ['coating', 'Coating & fireproofing', '防腐与防火', 'galvanizing 镀锌 涂装'],
    ['fabrication', 'Fabrication & assembly', '制作与预拼装', 'trial fit'],
    ['inspection', 'Inspection & traceability', '检验与可追溯性', 'test itp 试验'],
    ['logistics', 'Packing & delivery', '包装与交付', 'shipment transport 运输 物流']
  ];
  const destinations = pages.map(([key, url, words]) => [url, i18n.en[key], i18n.zh[key], words]);
  for (const [id, en, zh, keywords] of topics) destinations.push(['knowledge.html#' + id, en, zh, keywords]);

  function renderSearch() {
    results.replaceChildren();
    const query = input.value.trim().toLowerCase();
    const matches = query ? destinations.filter(([, en, zh, words]) => {
      const terms = (en + ' ' + zh + ' ' + words).toLowerCase();
      return query.split(/\s+/).every(word => terms.includes(word));
    }) : destinations.slice(0, 9);
    for (const [href, en, zh] of matches) {
      const link = document.createElement('a');
      link.href = href;
      link.textContent = currentLang === 'zh' ? zh : en;
      results.append(link);
    }
    if (!matches.length) {
      const empty = document.createElement('p');
      empty.textContent = t('search_empty');
      results.append(empty);
    }
    results.scrollTop = 0;
  }

  // Load each feed independently so one outage does not hide the other results.
  const searchFeeds = [
    async () => {
      const issue = await projectBriefs.load();
      const articles = projectBriefs.industry(issue).map(item => {
        const topic = 'brief_topic_' + item.topic;
        const zh = item.translations?.zh;
        const terms = [item.topic, i18n.en[topic], i18n.zh[topic], issue.date,
          ...[item, zh].flatMap(copy => [copy?.progress, copy?.impact, copy?.followUp, copy?.period,
            ...(copy?.metrics || []).flatMap(metric => [metric.label, metric.value, metric.change])]),
          ...(item.sources || []).flatMap(source => [source.name, source.date])];
        return ['daily.html#' + encodeURIComponent(item.signalId), item.headline,
          zh?.headline || item.headline, terms.join(' ')];
      });
      const projects = projectBriefs.records(issue).map(({ item, keywords }) => [
        'daily.html#' + encodeURIComponent(item.signalId), item.project,
        item.translations?.zh?.project || item.project, keywords
      ]);
      return [...articles, ...projects];
    },
    async () => (await projectBriefs.loadNews()).items
      .filter(item => item?.id && item.headline && /^https:\/\//i.test(item.url) && /^[a-z0-9_-]+$/i.test(item.id))
      .map(item => [
        'epc.html#news-' + encodeURIComponent(item.id), item.headline,
        item.translations?.zh?.headline || item.headline,
        [item.company, item.summary, item.translations?.zh?.summary, item.date, item.category].join(' ')
      ])
  ];
  const requested = new Set();
  function showSearch() {
    setMenu(false);
    input.value = '';
    renderSearch();
    dialog.showModal();
    input.focus();
    for (const load of searchFeeds) {
      if (requested.has(load)) continue;
      requested.add(load);
      load().then(entries => {
        destinations.push(...entries);
        if (dialog.open && input.value && document.activeElement === input) renderSearch();
      }).catch(() => requested.delete(load));
    }
  }
  openSearch.addEventListener('click', showSearch);
  document.getElementById('search-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target === dialog || event.target.closest('a')) dialog.close();
  });
  input.addEventListener('input', renderSearch);
  dialog.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      dialog.close();
    }
    if (event.key === 'Enter' && event.target === input) results.querySelector('a')?.click();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const links = [input, ...results.querySelectorAll('a')];
      const step = event.key === 'ArrowDown' ? 1 : -1;
      links[(links.indexOf(event.target) + step + links.length) % links.length].focus();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (dialog.open) dialog.close();
      else showSearch();
    }
    if (event.key === 'Escape' && menu.classList.contains('active')) {
      setMenu(false);
      hamburger.focus();
    }
  });
  window.addEventListener('site-language-change', () => {
    labelControls();
    if (dialog.open) renderSearch();
  });
  labelControls();
});

// Clerk authentication
window.addEventListener('load', async function() {
  if (typeof Clerk === 'undefined') return;

  try {
    await Clerk.load();

    const userButton = document.getElementById('clerk-user-button');
    if (!userButton) return;

    userButton.innerHTML = '';

    if (Clerk.user) {
      // User is signed in - mount Clerk user button (avatar + dropdown)
      Clerk.mountUserButton(userButton, {
        appearance: {
          elements: {
            userButtonAvatarBox: { width: '32px', height: '32px' },
            userButtonTrigger: { 
              padding: '0',
              border: 'none',
              background: 'transparent',
              color: 'var(--text-secondary)'
            }
          }
        }
      });
    } else {
      // User is not signed in - show sign-in icon
      const signInBtn = document.createElement('button');
      signInBtn.className = 'btn-icon';
      signInBtn.innerHTML = '👤';
      signInBtn.title = 'Sign In';
      signInBtn.style.fontSize = '1rem';
      signInBtn.addEventListener('click', function() {
        Clerk.openSignIn({
          appearance: {
            variables: {
              colorPrimary: '#2563eb',
              colorBackground: 'var(--card-bg)',
              colorText: 'var(--text-primary)',
              colorInputBackground: 'var(--bg-secondary)',
              colorInputText: 'var(--text-primary)',
              borderRadius: '8px'
            }
          }
        });
      });
      userButton.appendChild(signInBtn);
    }
  } catch (e) {
    console.error('Clerk init error:', e);
  }
});
