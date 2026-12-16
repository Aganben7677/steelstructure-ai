// Both maps use the same language setting as the rest of the site.
const mapTypeNames = {
  lng: ['LNG / Gas', 'LNG / 天然气'],
  petrochemical: ['Petrochemical', '石油化工'],
  mining: ['Mining', '采矿'],
  smelting: ['Smelting / Metallurgy', '冶炼与冶金'],
  industrial: ['Industrial Plant', '工业厂房'],
  highrise: ['High-Rise Building', '高层建筑'],
  bridge: ['Bridge', '桥梁'],
  'offshore-wind': ['Offshore Wind', '海上风电'],
  infrastructure: ['Infrastructure', '基础设施'],
  'steel-mill': ['Steel Mill', '钢厂'],
  fabricator: ['Fabricator', '加工厂'],
  port: ['Port', '港口'],
  warehouse: ['Warehouse', '仓库'],
  'epc-office': ['EPC Office', 'EPC 办公室']
};
for (const [type, [en, zh]] of Object.entries(mapTypeNames)) {
  i18n.en['map_type_' + type] = en;
  i18n.zh['map_type_' + type] = zh;
}

function mapText(en, zh) {
  return currentLang === 'zh' && zh ? zh : en;
}

function mapDetail(record, tags) {
  return `
    <div class="popup-content">
      <span class="popup-type ${record.type}">${t('map_type_' + record.type)}</span>
      <h3>${record.name}</h3>
      <p>${mapText(record.desc, record.descZh)}</p>
      <div class="popup-tags">${tags.filter(Boolean).map(tag => `<span class="popup-tag">${tag}</span>`).join('')}</div>
      <div class="popup-meta">📍 ${mapText(record.location, record.locationZh)}</div>
    </div>`;
}

// A usable list is displayed while the external map loads, and if it is unavailable.
function createDirectoryMap({ records, colors, center, detail, countText, matches = () => true }) {
  const container = document.getElementById('map');
  const count = document.getElementById('result-count');
  const sections = [...document.querySelectorAll('.category-section')];
  const selects = [...document.querySelectorAll('.filter-select')];
  const markers = new Map();
  let visible = records;
  let map;
  let failed = false;
  let selected;

  function makeMarker(record) {
    const marker = L.circleMarker([record.lat, record.lng], {
      radius: 8, color: colors[record.type], weight: 2, opacity: 0.9, fillOpacity: 0.7
    });
    marker.bindPopup(detail(record), { maxWidth: Math.min(300, window.innerWidth - 72) });
    markers.set(record, marker);
  }

  function render() {
    count.textContent = countText(visible.length, records.length);
    if (!visible.length) {
      count.textContent += mapText('. Change or reset the filters.', '。请调整或重置筛选条件。');
    }
    if (map) {
      for (const [record, marker] of markers) {
        marker.setPopupContent(detail(record));
        if (visible.includes(record)) marker.addTo(map);
        else map.removeLayer(marker);
      }
      return;
    }
    const message = failed
      ? mapText('Map unavailable. Browse the filtered list below.', '地图暂时无法加载，可在下方查看筛选结果。')
      : mapText('Loading map…', '正在加载地图…');
    container.innerHTML = `<p role="status">${visible.length ? message : count.textContent}</p>` + visible.map(detail).join('');
    if (selected && visible.includes(selected)) scrollListTo(selected);
  }

  function scrollListTo(record) {
    const card = container.children[visible.indexOf(record) + 1];
    if (!card) return;
    container.scrollTop += card.getBoundingClientRect().top - container.getBoundingClientRect().top - 8;
  }

  function focusRecord(record) {
    if (!records.includes(record)) return;
    selected = record;
    if (!visible.includes(record)) {
      const category = sections.find(section => section.dataset.type === record.type);
      if (category) setEnabled(category, true);
      apply();
    }
    if (map) {
      map.invalidateSize().setView([record.lat, record.lng], 6, { animate: false });
      markers.get(record)?.openPopup();
    } else scrollListTo(record);
  }

  function apply() {
    const enabled = new Set(sections.filter(section => section.classList.contains('open')).map(section => section.dataset.type));
    const filters = Object.fromEntries(selects.map(select => [select.dataset.filter, select.value]));
    visible = records.filter(record => enabled.has(record.type) && matches(record, record.type, filters));
    render();
    if (!map) container.scrollTop = 0;
  }

  function setEnabled(section, enabled) {
    section.classList.toggle('open', enabled);
    section.querySelector('.category-header').setAttribute('aria-pressed', String(enabled));
    const fields = section.querySelector('.category-filters');
    if (fields) fields.inert = !enabled;
  }

  function updateCounts() {
    for (const section of sections) {
      section.querySelector('.count').textContent = records.filter(item => item.type === section.dataset.type).length;
    }
  }
  updateCounts();
  for (const section of sections) {
    section.querySelector('.category-header').addEventListener('click', () => {
      setEnabled(section, !section.classList.contains('open'));
    });
  }
  document.querySelector('[data-map-apply]').addEventListener('click', () => { selected = null; apply(); });
  document.querySelector('[data-map-reset]').addEventListener('click', () => {
    selected = null;
    selects.forEach(select => { select.value = 'all'; });
    sections.forEach(section => setEnabled(section, true));
    apply();
  });
  window.addEventListener('site-language-change', render);
  apply();

  // Loading Leaflet here keeps slow or blocked third-party requests off the navigation path.
  function loadAsset(element) {
    return new Promise((resolve, reject) => {
      element.onload = resolve;
      element.onerror = reject;
      document.head.append(element);
    });
  }
  const leaflet = document.createElement('script');
  leaflet.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  const styles = document.createElement('link');
  styles.rel = 'stylesheet';
  styles.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  function fallback() {
    map?.remove();
    map = null;
    markers.clear();
    container.className = 'map-list';
    failed = true;
    render();
  }

  Promise.all([loadAsset(styles), loadAsset(leaflet)]).then(() => {
    container.replaceChildren();
    container.classList.remove('map-list');
    map = L.map(container, { zoomControl: false }).setView(center, 2);
    const zoom = L.control.zoom().addTo(map);
    function translateZoom() {
      const buttons = zoom.getContainer().querySelectorAll('a');
      [mapText('Zoom in', '放大'), mapText('Zoom out', '缩小')].forEach((label, i) => {
        buttons[i].title = label;
        buttons[i].setAttribute('aria-label', label);
      });
    }
    translateZoom();
    window.addEventListener('site-language-change', translateZoom);
    map.once('unload', () => window.removeEventListener('site-language-change', translateZoom));
    const tiles = siteMapTiles();
    let loaded = false;
    tiles.once('tileload', () => { loaded = true; });
    tiles.once('load', () => { if (!loaded) fallback(); });
    tiles.addTo(map);
    records.forEach(makeMarker);
    render();
    if (selected && map) focusRecord(selected);
  }).catch(fallback);

  function replaceRecords(next) {
    if (map) {
      for (const [record, marker] of markers) {
        if (next.includes(record)) continue;
        map.removeLayer(marker);
        markers.delete(record);
      }
      for (const record of next) if (!markers.has(record)) makeMarker(record);
    }
    records = next;
    updateCounts();
    apply();
  }

  return { resize: () => map?.invalidateSize(), replaceRecords, focusRecord };
}
