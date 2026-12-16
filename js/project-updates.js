// Join the latest dated announcement for each project with separately verified locations.
// A new bulletin can update an existing point. A bulletin alone cannot create a point.
const projectUpdates = (() => {
  let entries = [];
  let map;
  let state = 'loading';
  const list = document.getElementById('map-update-list');
  const count = document.getElementById('map-update-count');
  const dateFormat = /^\d{4}-\d{2}-\d{2}$/;
  const copy = item => ({ ...item, ...item.translations?.[currentLang] });
  const escape = text => String(text ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);

  function externalLink(url) {
    try {
      const parsed = new URL(url);
      return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
    } catch { return false; }
  }

  function verifiedPoint(point, item, types) {
    return point && point.country === item.country && Object.hasOwn(types, point.type) &&
      Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 &&
      Number.isFinite(point.lng) && Math.abs(point.lng) <= 180 &&
      point.precision && point.precisionZh && point.reference && externalLink(point.url);
  }

  function sourceLinks(record) {
    const sourceLink = source => `<a href="${escape(source.url)}" target="_blank" rel="noopener noreferrer"${source.title ? ` title="${escape(source.title)}"` : ''}>${escape(source.name)} · <time datetime="${source.date}">${source.date}</time> ↗</a>`;
    const followUps = record.followUps.length
      ? `<div class="update-followups"><strong>${mapText('Later announcements', '后续公告')}</strong>${record.followUps.map(sourceLink).join('')}</div>` : '';
    return `<div class="update-links update-sources">${record.sources.map(sourceLink).join('')}${followUps}</div>`;
  }

  // Matching is done upstream. New source links never overwrite a reviewed stage or location.
  function followUpsFor(items, projectId, issueDate, sources) {
    if (!Array.isArray(items)) return [];
    const known = new Set(sources.map(source => source.url));
    return items.filter(item => item?.projectId === projectId && item.name && item.title &&
      dateFormat.test(item.date) && item.date > issueDate && externalLink(item.url))
      .sort((a, b) => b.date.localeCompare(a.date))
      .filter(item => {
        if (known.has(item.url)) return false;
        known.add(item.url);
        return true;
      });
  }

  function actions(record, showMarker) {
    const id = encodeURIComponent(record.update.signalId);
    return `<div class="update-links">
      ${showMarker && record.point && !record.completed
        ? `<a href="#project-${record.projectId}">${mapText('Show on map', '地图定位')}</a>` : ''}
      <a href="daily.html#${id}">${mapText('Read brief', '阅读简报')}</a>
      <a href="epc.html#${id}">${mapText('EPC details', '项目档案')}</a>
    </div>`;
  }

  function locationLink(point) {
    if (!point) return '';
    const precision = escape(mapText(point.precision, point.precisionZh));
    return `<a href="${escape(point.url)}" title="${escape(point.reference)}" target="_blank" rel="noopener noreferrer">${precision} ↗</a>`;
  }

  function detail(record) {
    const item = copy(record.update);
    return `<div class="popup-content" data-project-id="${record.projectId}">
      <span class="popup-type ${record.type}">${t('map_type_' + record.type)}</span>
      <h3>${escape(item.project)}</h3>
      <p>${escape(item.country)} · ${escape(item.stage)}</p>
      <p>${escape(item.headline)}</p>
      <div class="popup-meta">${locationLink(record.point)}</div>
      ${sourceLinks(record)}${actions(record, false)}
    </div>`;
  }

  function row(record) {
    const item = copy(record.update);
    return `<article class="map-update" data-project-id="${record.projectId}">
      <div>
        <h4>${escape(item.project)}</h4>
        <small>${escape(item.country)} · ${escape(item.sector)}</small>
        <small>${locationLink(record.point)}</small>
      </div>
      <div>
        <p class="update-stage">${escape(item.stage)}</p>
        <p>${escape(item.progress)}</p>
        ${actions(record, true)}
      </div>
      ${sourceLinks(record)}
    </article>`;
  }

  function render() {
    if (state === 'loading' || state === 'error') {
      count.textContent = state === 'loading' ? mapText('Loading updates…', '正在加载简报动态…')
        : mapText('Brief updates unavailable', '简报动态暂时不可用');
      list.replaceChildren(count.textContent);
      return;
    }
    const mapped = entries.filter(record => record.point && !record.completed);
    const pending = entries.filter(record => !record.point && !record.completed);
    const completed = entries.filter(record => record.completed);
    count.textContent = mapText(
      `Briefs · ${mapped.length} mapped · ${pending.length} pending →`,
      `简报动态 · ${mapped.length} 个已定位 · ${pending.length} 个待定位 →`);
    const warning = state === 'partial'
      ? `<p role="status">${mapText('Some brief or location data could not be loaded.', '部分简报或定位数据暂时无法加载。')}</p>` : '';
    const group = (name, items) => items.length ? `<section><h3>${name} · ${items.length}</h3>${items.map(row).join('')}</section>` : '';
    list.innerHTML = warning +
      group(mapText('Mapped projects', '已定位项目'), mapped) +
      group(mapText('Awaiting location confirmation', '位置待核实'), pending) +
      group(mapText('Completed or operating', '已完工或投运'), completed);
    if (!list.textContent) list.textContent = mapText('No dated project announcements yet.', '暂无带日期的项目公告。');
  }

  async function getData(path) {
    const response = await fetch('data/' + path + '.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error('Unavailable data');
    return response.json();
  }

  function newestSignals(projects, signals) {
    const byId = new Map();
    for (const signal of signals) {
      if (!dateFormat.test(signal.briefDate) || !signal.signalId?.startsWith(signal.briefDate + '-')) continue;
      const latest = signal.sources?.map(source => source.date).filter(date => dateFormat.test(date)).sort().at(-1);
      if (latest && latest <= signal.briefDate) byId.set(signal.signalId, { signal, latest });
    }
    const rows = new Map();
    for (const project of projects) {
      const id = project.projectId;
      if (!/^[a-z0-9_-]+$/i.test(id)) continue;
      for (const signalId of project.signals) {
        const candidate = byId.get(signalId);
        if (!candidate?.signal.projectRefs.includes(id)) continue;
        const old = rows.get(id);
        if (!old || candidate.latest > old.latest ||
            (candidate.latest === old.latest && candidate.signal.briefDate >= old.signal.briefDate)) {
          rows.set(id, { projectId: id, ...candidate });
        }
      }
    }
    return [...rows.values()].sort((a, b) => b.latest.localeCompare(a.latest));
  }

  async function connect({ projectMap, currentProjects, historicalProjects, typeColors, renderHistoricalProjects }) {
    map = projectMap;
    render();
    try {
      const [{ projects }, { signals }, points, announcements] = await Promise.all([
        getData('intelligence/projects-index'), getData('intelligence/daily-signal-log'),
        getData('map-locations').catch(() => null), getData('announcements').catch(() => null)
      ]);
      state = points ? 'ready' : 'partial';
      const latest = newestSignals(projects, signals);
      const dates = [...new Set(latest.map(row => row.signal.briefDate))];
      const details = new Map();
      // Fetch only the issues still holding a project's newest announcement.
      await Promise.all(dates.map(async date => {
        try {
          const issue = await projectBriefs.load(date);
          if (issue.date !== date) throw new Error('Issue mismatch');
          for (const { item } of projectBriefs.records(issue)) details.set(item.signalId, item);
        } catch { state = 'partial'; }
      }));
      for (const { projectId, signal, latest: date } of latest) {
        const update = details.get(signal.signalId);
        const sources = update?.sources?.filter(s => externalLink(s.url) && dateFormat.test(s.date) && s.date <= signal.briefDate);
        if (!update?.entityRefs?.projects?.includes(projectId) || !sources?.some(s => s.date === date)) {
          state = 'partial';
          continue;
        }
        const point = verifiedPoint(points?.[projectId], update, typeColors) ? points[projectId] : null;
        const completed = /^(completed|operating|in operation|commissioned)$/i.test(update.stage.trim());
        const followUps = followUpsFor(announcements?.items, projectId, signal.briefDate, sources);
        entries.push({ projectId, point, update, sources, completed, followUps,
          type: point?.type, lat: point?.lat, lng: point?.lng });
      }

      // A legacy point is only replaced when the linked project has a verified location.
      const verified = entries.filter(entry => entry.point);
      const replaced = manual => verified.some(entry => manual.projectId === entry.projectId ||
        (!manual.projectId && manual.name.toLowerCase() === entry.update.project.toLowerCase()));
      const active = verified.filter(entry => !entry.completed);
      const archived = verified.filter(entry => entry.completed);
      map.replaceRecords([...active, ...currentProjects.filter(record => !replaced(record))]);
      historicalProjects.splice(0, historicalProjects.length, ...archived,
        ...historicalProjects.filter(record => !replaced(record)));
      renderHistoricalProjects();
    } catch { state = 'error'; }
    render();
    if (location.hash.startsWith('#project-')) locate(location.hash.slice(9));
  }

  function locate(projectId) {
    const record = entries.find(entry => entry.projectId === projectId && entry.point && !entry.completed);
    if (!record) return;
    const container = document.getElementById('map');
    const top = container.getBoundingClientRect().top + scrollY - document.querySelector('.sub-nav').getBoundingClientRect().bottom;
    window.scrollTo({ top, behavior: 'instant' });
    map.focusRecord(record);
  }

  window.addEventListener('site-language-change', render);
  return { connect, detail, locate };
})();
