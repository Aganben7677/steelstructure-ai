(function () {
  const grid = document.getElementById('home-brief-preview');
  const date = document.getElementById('home-brief-date');
  if (!grid || !date) return;
  let brief;
  let preview;

  function validSource(source) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(source?.date)) return false;
    try {
      const url = new URL(source.url);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password &&
        new Date(source.date).toISOString().slice(0, 10) === source.date;
    } catch { return false; }
  }

  function chooseStories(issue) {
    const steel = issue.sections.filter(section => section.kind === 'steel');
    const projects = steel.flatMap(section => section.items || []);
    if (issue.format !== 'industry-v1') {
      const rows = steel.length ? projects : issue.sections.flatMap(section => section.items || []);
      return rows.slice(0, 3).map(item => ({ item, source: item.sources?.find(validSource) }));
    }

    // Keep the editor's topic order, using the freshest source within each topic.
    const newest = new Map();
    for (const item of projectBriefs.industry(issue)) {
      for (const source of item.sources || []) {
        if (!validSource(source) || source.date > issue.date) continue;
        const prior = newest.get(item.topic);
        if (!prior || source.date > prior.source.date) newest.set(item.topic, { item, source });
      }
    }
    const rows = [...newest.values()];
    const lead = rows.findIndex(row => row.item.topic !== 'market');
    if (lead > 0) rows.unshift(...rows.splice(lead, 1));
    if (rows.length < 3 && projects.length) {
      const item = projects.find(project => project.signalId && project.sources?.some(validSource));
      if (item) rows.push({ item, source: item.sources.find(validSource) });
    }
    return rows.slice(0, 3);
  }

  function appendPrices(card, copy) {
    if (!copy.period || !Array.isArray(copy.metrics) || !copy.metrics.length) return;
    const period = document.createElement('small');
    period.textContent = copy.period;
    const prices = document.createElement('dl');
    prices.className = 'home-steel-prices';
    for (const metric of copy.metrics.slice(0, 3)) {
      const product = document.createElement('dt');
      const value = document.createElement('dd');
      product.textContent = metric.label;
      value.textContent = metric.value + (metric.change ? ' (' + metric.change + ')' : '');
      prices.append(product, value);
    }
    card.append(period, prices);
  }
  function showDate(container) {
    const time = document.createElement('time');
    time.dateTime = brief.date;
    time.textContent = brief.date;
    container.replaceChildren(t('home_latest_date') + ' · ', time);
    if (Date.now() - Date.parse(brief.date + 'T00:00:00Z') > 7 * 86400000) {
      container.append(' · ' + t('home_stale_note'));
    }
  }
  function render() {
    if (!brief) return;
    const fragment = document.createDocumentFragment();
    preview.forEach(({ item, source }, index) => {
      const localized = { ...item, ...(item.translations?.[currentLang] || {}) };
      const card = document.createElement('article');
      card.className = 'home-daily-card' + (index === 0 ? ' featured' : '');
      const tag = document.createElement('span');
      tag.className = 'home-tag';
      tag.textContent = item.topic ? t('brief_topic_' + item.topic)
        : localized.sector || localized.company || t('home_project');
      const heading = document.createElement('h3');
      const link = document.createElement('a');
      link.href = item.signalId ? 'daily.html#' + encodeURIComponent(item.signalId) : 'daily.html';
      link.textContent = localized.headline || localized.title;
      heading.append(link);
      const desc = document.createElement('p');
      desc.textContent = item.topic ? localized.progress : localized.impact || localized.progress || '';
      card.append(tag, heading, desc);
      if (item.topic === 'market') appendPrices(card, localized);
      if (source) {
        const time = document.createElement('time');
        time.dateTime = source.date;
        time.textContent = source.date;
        tag.append(item.topic ? ' · ' : ' · ' + t('home_announcement') + ' ', time);
        const sourceLink = document.createElement('a');
        sourceLink.className = 'brief-source';
        sourceLink.href = source.url;
        sourceLink.target = '_blank';
        sourceLink.rel = 'noopener noreferrer';
        const domain = new URL(source.url).hostname;
        const name = currentLang === 'en' && /[\u3400-\u9fff]/.test(source.name) ? domain : source.name;
        sourceLink.textContent = t('home_source') + ' · ' + (name || domain);
        card.append(sourceLink);
      }
      fragment.append(card);
    });
    grid.replaceChildren(fragment);
    showDate(date);
  }
  window.addEventListener('site-language-change', render);
  projectBriefs.load()
    .then(data => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date) || !Number.isFinite(Date.parse(data.date)) ||
          !Array.isArray(data.sections) || !data.sections.some(section => Array.isArray(section.items) && section.items.length)) return;
      preview = chooseStories(data);
      if (!preview.length) return;
      brief = data;
      render();
    })
    .catch(() => { /* Retain the archive links without claiming a current issue date. */ });
})();
