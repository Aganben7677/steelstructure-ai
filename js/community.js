(() => {
  const api = '/api/community/threads';
  const get = id => document.getElementById(id);
  const results = get('thread-results');
  const query = get('thread-query');
  const form = get('thread-editor');
  const fields = form.elements;
  const status = get('thread-status');
  const error = get('editor-error');
  const tr = (en, zh) => document.documentElement.lang.startsWith('zh') ? zh : en;
  const categories = {
    resource: ['Find materials', '找资源', 'Specify the grade, section size, quantity and delivery port.', '说明材质牌号、截面规格、数量和交货港口。'],
    service: ['Find services', '找服务', 'Describe the detailing, testing or erection work, location and schedule.', '说明深化设计、检测或安装范围，以及作业地点和工期。'],
    question: ['Technical Q&A', '技术问答', 'Give the applicable code, working conditions and what you have already tried.', '写明适用规范、工况、遇到的难点和已尝试的方法。'],
    demand: ['Post a requirement', '发布需求', 'Include the work package, quantities, qualifications and response deadline.', '列出工程包范围、预计工程量、资质要求和回复截止日期。']
  };
  const outlines = {
    resource: ['Grade and dimensions\nQuantity\nDelivery port and date', '材质与规格\n需求数量\n交货港口及日期'],
    service: ['Scope and deliverables\nLocation and schedule\nRequired qualifications', '服务范围与交付物\n地点与工期\n资质要求'],
    question: ['Applicable code and conditions\nSpecific question\nChecks already made', '规范及工况\n具体问题\n已经做过的核查'],
    demand: ['Work package and quantity\nSupplier requirements\nDeadline and next steps', '工程包及数量\n供应商要求\n截止日期和后续安排']
  };
  const categoryName = id => Object.hasOwn(categories, id) ? tr(...categories[id]) : tr('All posts', '全部');
  const errors = {
    INVALID_TITLE: ['Use 4–120 characters for the title.', '标题应为 4–120 字。'],
    INVALID_BODY: ['Use 10–3,000 characters for the message.', '正文应为 10–3000 字。'],
    INVALID_CATEGORY: ['Select a category.', '请选择分类。'],
    INVALID_AUTHOR: ['Use 2–60 characters for your public name.', '昵称应为 2–60 字。'],
    INVALID_ORGANIZATION: ['Check the organization name (up to 100 characters).', '请检查机构名称，最多 100 字。'],
    INVALID_REGION: ['Check the region (up to 100 characters).', '请检查地区，最多 100 字。'],
    INVALID_CONTACT: ['Enter a valid email or leave it blank.', '请正确填写邮箱或留空。'],
    CONSENT_REQUIRED: ['Please agree to the community rules first.', '请先同意社区规则。'],
    PUBLIC_CONTACT: ['Remove contact details and external links from public fields.', '请删除公开内容中的联系方式和外部链接。'],
    INVALID_REQUEST: ['Use plain text and check the required fields.', '请使用纯文本，并检查必填字段。'],
    INVALID_QUERY: ['Please shorten your search.', '请缩短搜索词。'],
    FORBIDDEN: ['Submission unavailable. Please retry from the community page.', '提交受限，请从社区页面重试。'],
    RATE_LIMITED: ['Too many requests. Please try again later.', '操作过于频繁，请稍后再试。'],
    NOT_FOUND: ['This post is unavailable.', '该帖子暂时不可用。'],
    TOO_LARGE: ['Please shorten your submission.', '请缩短提交内容。'],
    SERVER_ERROR: ['Could not submit. Your draft is still here. Please try again later.', '提交失败，草稿仍在，请稍后重试。']
  };
  const drafts = new Map();
  let category = '', search = '', page = 1, thread = '', data, failure, revision = 0;
  let editing = '', pending = '', problem = '', saving = false;

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function button(text, action, className) {
    const node = el('button', text, className);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }
  function reveal(node) {
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: 'start' });
  }
  function post(item, mode) {
    const card = el('article', null, 'thread-card ' + mode);
    const meta = el('div', null, 'thread-meta');
    if (mode !== 'reply') meta.append(el('strong', categoryName(item.category)));
    meta.append(el('span', [item.author, item.organization, item.region].filter(Boolean).join(' · ')));
    const created = new Date(item.createdAt);
    if (Number.isFinite(+created)) {
      const date = el('time', created.toLocaleDateString(document.documentElement.lang, { dateStyle: 'medium' }));
      date.dateTime = created.toISOString();
      meta.append(date);
    }
    card.append(meta);
    if (mode !== 'reply') {
      const heading = el('h2', item.title);
      if (mode === 'preview') {
        const link = el('a', item.title);
        link.href = '#thread-' + item.id;
        heading.replaceChildren(link);
        meta.append(el('span', tr(item.replyCount + (item.replyCount === 1 ? ' reply' : ' replies'), item.replyCount + ' 条回复')));
      }
      card.append(heading);
    }
    card.append(el('p', item.body));
    return card;
  }

  function showList() {
    if (!data.items.length) {
      const filtered = category || search || page > 1;
      results.append(el('h2', filtered ? tr('No matching posts', '未找到符合条件的帖子') :
        tr('No published posts yet', '暂时还没有公开帖子'), 'empty-heading'));
      results.append(el('p', tr('Choose a template to start a discussion. All posts are reviewed before publication.',
        '选择模板，写下你的第一个问题或需求。帖子经站务审核后公开。')));
      const cards = el('div', null, 'thread-templates');
      for (const [key, labels] of Object.entries(categories)) {
        const card = el('a');
        card.href = '#new-' + key;
        card.append(el('strong', categoryName(key) + ' ↗'), el('span', tr(labels[2], labels[3])));
        cards.append(card);
      }
      results.append(cards);
      return;
    }
    results.append(el('p', tr(data.total + (data.total === 1 ? ' post' : ' posts'), '共 ' + data.total + ' 条帖子'), 'thread-total'));
    for (const item of data.items) results.append(post(item, 'preview'));
    const pages = Math.ceil(data.total / data.pageSize);
    if (pages <= 1) return;
    const pager = el('div', null, 'thread-pager');
    const previous = button(tr('Previous', '上一页'), () => browse(page - 1));
    const next = button(tr('Next', '下一页'), () => browse(page + 1));
    previous.disabled = page <= 1;
    next.disabled = page >= pages;
    pager.append(previous, el('span', page + ' / ' + pages), next);
    results.append(pager);
  }

  function showThread() {
    const actions = el('div', null, 'editor-actions');
    const reply = button(tr('Reply', '回复'), () => openEditor(thread), 'primary');
    const copy = button(tr('Copy link', '复制帖子链接'), async () => {
      const url = location.origin + '/community/thread/' + data.thread.id;
      try {
        await navigator.clipboard.writeText(url);
        copy.textContent = tr('Link copied', '链接已复制');
      } catch {
        const field = el('input');
        field.value = url;
        field.readOnly = true;
        field.setAttribute('aria-label', tr('Post link', '帖子链接'));
        copy.replaceWith(field);
        field.select();
      }
    });
    actions.append(reply, copy);
    results.append(post(data.thread, 'detail'), actions,
      el('h3', tr('Replies', '回复') + ' (' + data.replies.length + ')'));
    for (const item of data.replies) results.append(post(item, 'reply'));
    if (!data.replies.length) results.append(el('p', tr('No published replies yet.', '暂时还没有公开回复。')));
  }

  function render() {
    const creating = editing === 'new';
    get('thread-tools').hidden = Boolean(thread || creating);
    get('new-thread').hidden = Boolean(thread || creating);
    get('thread-back').hidden = !thread && !creating;
    query.placeholder = tr('Search posts', '搜索帖子');
    query.setAttribute('aria-label', query.placeholder);
    get('thread-categories').replaceChildren(...['', ...Object.keys(categories)].map(key => {
      const chip = button(categoryName(key), () => { category = key; browse(1); });
      chip.setAttribute('aria-pressed', String(category === key));
      return chip;
    }));
    status.textContent = pending ? (pending === 'new'
      ? tr('Post received. It will appear after moderator approval.', '帖子已提交，待站务审核通过后公开。')
      : tr('Reply received. It will appear after moderator approval.', '回复已提交，待站务审核通过后公开。')) : '';
    results.hidden = creating;
    results.replaceChildren();
    if (!creating) {
      if (failure) {
        results.append(el('p', Object.hasOwn(errors, failure) && failure !== 'SERVER_ERROR' ? tr(...errors[failure]) :
          tr('Unable to load discussions right now.', '暂时无法加载社区内容。')), button(tr('Retry', '重试'), load));
      } else if (!data) results.append(el('p', tr('Loading discussions…', '正在加载帖子…')));
      else if (thread) showThread();
      else showList();
    }
    updateEditor();
  }

  async function load() {
    const version = ++revision;
    data = failure = null;
    render();
    try {
      const res = await fetch(api + (thread ? '/' + thread : '?' + new URLSearchParams({ category, q: search, page })),
        { cache: 'no-store' });
      const payload = await res.json();
      if (version !== revision) return;
      if (!res.ok) failure = payload.error || 'SERVER_ERROR';
      else if (thread ? payload.thread?.id === Number(thread) && Array.isArray(payload.replies) :
        Array.isArray(payload.items) && payload.pageSize > 0) data = payload;
      else failure = 'SERVER_ERROR';
      render();
    } catch {
      if (version === revision) { failure = 'SERVER_ERROR'; render(); }
    }
  }

  function browse(number) {
    pending = '';
    search = query.value.trim();
    page = number;
    load();
    get('thread-tools').scrollIntoView({ block: 'nearest' });
  }
  get('thread-search').addEventListener('submit', event => { event.preventDefault(); browse(1); });
  get('thread-reset').addEventListener('click', () => { category = query.value = ''; browse(1); });
  get('new-thread').addEventListener('click', () => { location.hash = category ? 'new-' + category : 'new'; });

  function updateEditor() {
    form.hidden = !editing;
    if (!editing) return;
    const creating = editing === 'new';
    get('editor-title').textContent = creating ? tr('New post', '发布新帖') : tr('Write a reply', '撰写回复');
    fields.title.parentElement.parentElement.hidden = !creating;
    fields.title.disabled = fields.category.disabled = !creating;
    for (const option of fields.category.options) option.textContent = categoryName(option.value);
    const tips = categories[fields.category.value];
    fields.body.placeholder = creating ? tr(...outlines[fields.category.value]) : tr('Write your reply', '填写回复内容');
    get('editor-tip').textContent = creating ? tr(tips[2], tips[3]) :
      tr('Share relevant experience, references or a follow-up question.', '可以分享相关经验、规范依据或追问细节。');
    error.textContent = problem ? tr(...errors[problem]) : '';
  }
  function closeEditor() {
    if (editing && !saving) {
      const draft = new FormData(form);
      for (const name of ['consent', 'contact', 'website']) draft.delete(name);
      drafts.set(editing, draft);
    }
    editing = '';
    problem = '';
    form.reset();
    form.hidden = true;
  }
  function openEditor(key, preset) {
    if (editing !== key) {
      closeEditor();
      editing = key;
      for (const [name, value] of drafts.get(key) || []) {
        fields[name].value = value;
      }
    }
    if (preset) fields.category.value = preset;
    pending = '';
    render();
    reveal(get('editor-title'));
  }
  for (const key of Object.keys(categories)) fields.category.add(new Option(categoryName(key), key));
  fields.category.addEventListener('change', updateEditor);
  get('editor-cancel').addEventListener('click', () => {
    if (editing === 'new') location.hash = 'threads';
    else { closeEditor(); reveal(results); }
  });

  function validate(values) {
    for (const [key, min, max] of [['title', 4, 120], ['body', 10, 3000], ['author', 2, 60]]) {
      if (key in values && ([...values[key]].length < min || [...values[key]].length > max)) return 'INVALID_' + key.toUpperCase();
    }
    for (const key of ['title', 'author', 'body', 'organization', 'region']) {
      const text = (values[key] || '').normalize('NFKC');
      if (/<\s*(?:\/?[a-zA-Z]|[!?])[^>]*>/.test(text)) return 'INVALID_REQUEST';
      if (/@|\[at\]|\(at\)|https?:\/\/|www\.|(?:微信|电话|手机号|wechat|whatsapp|qq)\s*[:：]?\s*[a-z\d_-]{4,}/i.test(text) ||
        /(?:\+?\d[\s().-]*){7,}/.test(text.replace(/(?<!\d)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/g, ' DATE '))) return 'PUBLIC_CONTACT';
    }
    return '';
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || !editing) return;
    const key = editing;
    const values = Object.fromEntries([...new FormData(form)].map(([name, value]) => [name, value.trim()]));
    values.consent = fields.consent.checked;
    problem = validate(values);
    updateEditor();
    if (problem) return;
    const fieldset = form.querySelector('fieldset');
    saving = fieldset.disabled = true;
    try {
      const res = await fetch(api + (key === 'new' ? '' : '/' + key + '/replies'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values)
      });
      const payload = await res.json();
      if (res.status === 202 && payload.status === 'pending') {
        drafts.delete(key);
        if (editing !== key) return;
        pending = key;
        closeEditor();
        if (key === 'new') {
          history.replaceState(null, '', '#threads');
          load();
        }
        else render();
        reveal(status);
      } else if (editing === key) problem = Object.hasOwn(errors, payload.error) ? payload.error : 'SERVER_ERROR';
    } catch {
      if (editing === key) problem = 'SERVER_ERROR';
    } finally {
      saving = fieldset.disabled = false;
      updateEditor();
    }
  });

  function route() {
    pending = '';
    const create = location.hash.match(/^#new(?:-(resource|service|question|demand))?$/);
    thread = location.hash.match(/^#thread-([1-9]\d*)$/)?.[1] || '';
    if (create) { ++revision; openEditor('new', create[1]); return; }
    closeEditor();
    load();
    if (thread || location.hash === '#threads') reveal(thread ? get('thread-back') : results);
  }
  window.addEventListener('hashchange', route);
  window.addEventListener('site-language-change', render);
  // i18n.js restores the saved language on DOMContentLoaded. Direct #new-*
  // links render only once, so wait for that initial translation first.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', route, { once: true });
  } else {
    route();
  }
})();
