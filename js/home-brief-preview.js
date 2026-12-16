(function () {
  const grid = document.getElementById('home-brief-preview');
  const date = document.getElementById('home-brief-date');
  const projects = document.getElementById('home-epc-list');
  const projectDate = document.getElementById('home-epc-date');
  if (!grid || !date) return;
  let brief;
  function showDate(container) {
    const time = document.createElement('time');
    time.dateTime = brief.date;
    time.textContent = brief.date;
    container.replaceChildren(t('home_latest_date') + ' · ', time);
    if (Date.now() - Date.parse(brief.date + 'T00:00:00Z') > 7 * 86400000) {
      container.append(' · ' + t('home_stale_note'));
    }
  }
  function showProjects(items) {
    if (!projects || !projectDate || !items.length) return;
    const arrow = document.querySelector('.home-epc .home-heading svg');
    const links = items.slice(0, 3).map(item => {
      const copy = { ...item, ...item.translations?.[currentLang] };
      const link = document.createElement('a');
      link.href = 'epc.html#' + encodeURIComponent(item.signalId);
      for (const key of ['project', 'company', 'country', 'stage']) {
        const field = document.createElement(key === 'project' ? 'strong' : 'span');
        field.textContent = copy[key];
        link.append(field);
      }
      if (arrow) link.append(arrow.cloneNode(true));
      return link;
    });
    projects.replaceChildren(...links);
    showDate(projectDate);
  }
  function render() {
    if (!brief) return;
    const steel = brief.sections.filter(section => section.kind === 'steel');
    const items = (steel.length ? steel : brief.sections).flatMap(section => section.items || []).slice(0, 3);
    const fragment = document.createDocumentFragment();
    items.forEach((item, index) => {
      const localized = { ...item, ...(item.translations?.[currentLang] || {}) };
      const card = document.createElement('article');
      card.className = 'home-daily-card' + (index === 0 ? ' featured' : '');
      const tag = document.createElement('span');
      tag.className = 'home-tag';
      tag.textContent = localized.sector || localized.company || t('home_project');
      const heading = document.createElement('h3');
      const link = document.createElement('a');
      link.href = item.signalId ? 'daily.html#' + encodeURIComponent(item.signalId) : 'daily.html';
      link.textContent = localized.headline || localized.title;
      heading.append(link);
      const desc = document.createElement('p');
      desc.textContent = localized.impact || localized.progress || '';
      card.append(tag, heading, desc);
      const source = item.sources?.find(source => /^https?:\/\//i.test(source.url));
      if (source) {
        if (source.date) {
          const time = document.createElement('time');
          time.dateTime = source.date;
          time.textContent = source.date;
          tag.append(' · ' + t('home_announcement') + ' ', time);
        }
        const sourceLink = document.createElement('a');
        sourceLink.className = 'brief-source';
        sourceLink.href = source.url;
        sourceLink.target = '_blank';
        sourceLink.rel = 'noopener noreferrer';
        sourceLink.textContent = t('home_source') + ' · ' + (source.name || new URL(source.url).hostname);
        card.append(sourceLink);
      }
      fragment.append(card);
    });
    grid.replaceChildren(fragment);
    showDate(date);
    showProjects(brief.sections.filter(section => section.kind === 'epc').flatMap(section => section.items || []));
  }
  window.addEventListener('site-language-change', render);
  projectBriefs.load()
    .then(data => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date) || !Number.isFinite(Date.parse(data.date)) ||
          !Array.isArray(data.sections) || !data.sections.some(section => Array.isArray(section.items) && section.items.length)) return;
      brief = data;
      render();
    })
    .catch(() => { /* Retain the archive links without claiming a current issue date. */ });
})();
