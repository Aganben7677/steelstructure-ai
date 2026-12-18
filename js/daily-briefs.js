(function () {
  const latestEl = document.getElementById("latest-brief");
  const archiveEl = document.getElementById("brief-archive-list");
  const issueDate = document.getElementById("edition-date");
  const browse = document.getElementById("browse-editions");
  const countEl = document.getElementById("brief-count");
  const archiveTitleEl = document.querySelector("[data-brief-archive-title]");
  const latestJsonLink = document.querySelector("[data-brief-json-link]");

  if (!latestEl || !archiveEl) return;

  const cacheBust = `v=${Date.now()}`;
  const briefCache = new Map();
  let archiveEntries;
  let briefFailed = false;
  let activePath = "data/briefs/latest.json";
  let activeBrief = null;

  const ui = {
    en: {
      archive: "Archive",
      latestJson: "Data feed",
      loadingLatest: "Loading latest brief...",
      loadingArchive: "Loading archive...",
      noArchive: "No archived briefs yet.",
      unavailableTitle: "This issue could not be loaded.",
      archiveUnavailable: "Archive unavailable.",
      untitled: "Untitled update",
      defaultTitle: "Daily Steel Structure Brief",
      source: "Source",
      progress: "Announcement",
      impact: "Steelwork scope",
      whyItMatters: "Why it matters",
      followUp: "Supplier follow-up",
      updated: "Updated",
      selected: "Selected",
      dataFile: "Data file",
    },
    zh: {
      archive: "历史简报",
      latestJson: "数据源",
      loadingLatest: "正在加载最新简报...",
      loadingArchive: "正在加载历史简报...",
      noArchive: "还没有历史简报。",
      unavailableTitle: "暂时无法加载本期简报。",
      archiveUnavailable: "历史简报暂时不可用。",
      untitled: "未命名动态",
      defaultTitle: "每日钢结构简报",
      source: "来源",
      progress: "公告内容",
      impact: "钢结构范围",
      whyItMatters: "为什么重要",
      followUp: "建议跟进",
      updated: "更新于",
      selected: "已选择",
      dataFile: "数据文件",
    },
  };

  function label(key) {
    const lang = currentLang;
    return (ui[lang] && ui[lang][key]) || ui.en[key] || key;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function formatDate(value) {
    if (!value) return "";
    const date = new Date(`${value}T00:00:00`);
    if (Number.isNaN(date.getTime())) return escapeHtml(value);
    return date.toLocaleDateString(currentLang === "zh" ? "zh-CN" : "en", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  async function getJson(path) {
    if (briefCache.has(path)) return briefCache.get(path);
    const res = await fetch(`${path}?${cacheBust}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`Unable to load ${path}`);
    const json = await res.json();
    briefCache.set(path, json);
    return json;
  }

  function mergeLocalized(base, localized) {
    return { ...(base || {}), ...(localized || {}) };
  }

  function localizeBrief(brief) {
    const lang = currentLang;
    const localizedBrief = mergeLocalized(brief, brief.translations && brief.translations[lang]);
    const sections = Array.isArray(brief.sections) ? brief.sections : [];
    const localizedSections =
      localizedBrief.sections && localizedBrief.sections !== brief.sections
        ? localizedBrief.sections
        : sections.map((section) => {
            const sectionCopy = mergeLocalized(section, section.translations && section.translations[lang]);
            const items = Array.isArray(section.items) ? section.items : [];
            const localizedItems =
              sectionCopy.items && sectionCopy.items !== section.items
                ? sectionCopy.items
                : items.map((item) => mergeLocalized(item, item.translations && item.translations[lang]));
            return { ...sectionCopy, items: localizedItems };
          });

    return { ...localizedBrief, sections: localizedSections };
  }

  function localizeEntry(entry) {
    const lang = currentLang;
    return mergeLocalized(entry, entry.translations && entry.translations[lang]);
  }

  function renderSources(sources, firstDateShown = false) {
    if (!Array.isArray(sources) || !sources.length) return "";

    return `
      <div class="brief-sources">
        ${sources.map((source, index) => {
          const original = source.name || source.url || label("source");
          let name = original, url = "";
          try {
            const address = new URL(source.url);
            if (["https:", "http:"].includes(address.protocol) && !address.username && !address.password) {
              url = escapeHtml(source.url);
              if (currentLang === "en" && /[\u3400-\u9fff]/.test(original) && !/[a-z]/i.test(original)) {
                name = address.hostname.replace(/^www\./, "");
              }
            }
          } catch { /* Keep the source attribution as text if the URL is missing or invalid. */ }
          const title = name !== original ? ` title="${escapeHtml(original)}"` : "";
          const date = source.date && !(firstDateShown && index === 0)
            ? ` · <time datetime="${escapeHtml(source.date)}">${escapeHtml(source.date)}</time>` : "";
          return url
            ? `<a href="${url}"${title} target="_blank" rel="noopener noreferrer">${escapeHtml(name)}${date} ↗</a>`
            : `<span>${escapeHtml(name)}${date}</span>`;
        }).join("")}
      </div>
    `;
  }

  function renderItem(item) {
    const structured = item.stage && item.signalId;
    const meta = (structured ? [item.company, item.location] :
      [item.company, item.project, item.region, item.country, item.sector, item.value]).filter(Boolean);
    const context = structured ? [item.country, item.sector, item.stage].map(escapeHtml).join(" · ") : "";
    const facts = ["progress", "whyItMatters", "impact", "followUp"].filter(key => item[key]);

    return `
      <article class="brief-item"${item.signalId ? ` id="${escapeHtml(item.signalId)}"` : ""}>
        ${context ? `<div class="record-stage">${context}</div>` : ""}
        <h3>${escapeHtml(item.headline || item.title || label("untitled"))}</h3>
        ${meta.length ? `<div class="brief-meta">${meta.map(escapeHtml).join(" · ")}</div>` : ""}
        ${facts.length ? `<dl class="brief-facts">${facts.map(key =>
          `<dt>${label(key)}</dt><dd>${escapeHtml(item[key])}</dd>`).join("")}</dl>` : ""}
        ${item.note ? `<p>${escapeHtml(item.note)}</p>` : ""}
        <div class="brief-links">${renderSources(item.sources)}</div>
      </article>
    `;
  }

  function renderBrief(brief) {
    const localized = localizeBrief(brief);
    const sections = Array.isArray(localized.sections) ? localized.sections : [];
    const edition = brief.format === "industry-v1" && typeof renderIndustryEdition === "function"
      ? renderIndustryEdition(localized, escapeHtml, renderSources) : "";
    if (issueDate) {
      const day = new Date(`${brief.date}T00:00:00Z`);
      issueDate.hidden = !edition || !Number.isFinite(day.getTime());
      if (!issueDate.hidden) {
        issueDate.dateTime = brief.date;
        issueDate.textContent = day.toLocaleDateString(currentLang === "zh" ? "zh-CN" : "en-GB",
          { dateStyle: "full", timeZone: "UTC" }).replace("星期", "　星期");
      }
    }
    if (edition) {
      latestEl.innerHTML = edition;
      return;
    }

    latestEl.innerHTML = `
      <header class="brief-hero">
        <div class="brief-date">${t("home_latest_date")} · <time datetime="${escapeHtml(localized.date)}">${formatDate(localized.date)}</time></div>
        <h2>${escapeHtml(localized.title || label("defaultTitle"))}</h2>
        ${localized.summary ? `<p>${escapeHtml(localized.summary)}</p>` : ""}
        ${localized.generatedAt && !localized.entities ? `<span>${label("updated")} ${escapeHtml(new Date(localized.generatedAt).toLocaleString(currentLang === "zh" ? "zh-CN" : "en"))}</span>` : ""}
      </header>
      <div class="brief-sections">
        ${sections.map((section) => `
          <section class="brief-section">
            <h2>${escapeHtml(section.title || "")}</h2>
            <div class="brief-items">
              ${(section.items || []).map(renderItem).join("")}
            </div>
          </section>
        `).join("")}
      </div>
    `;
  }

  function renderArchive(entries) {
    if (!entries) {
      archiveEl.textContent = label(entries === null ? "archiveUnavailable" : "loadingArchive");
      return;
    }
    const list = entries;
    if (browse) browse.hidden = list.length < 2;
    if (countEl) countEl.textContent = String(list.length);
    if (archiveTitleEl) archiveTitleEl.textContent = label("archive");
    if (latestJsonLink) latestJsonLink.textContent = label("latestJson");

    archiveEl.innerHTML = list.length
      ? list.map((entry) => {
          const localized = localizeEntry(entry);
          const path = escapeHtml(entry.path || "");
          const isActive = entry.path === activePath || (activePath === "data/briefs/latest.json" && entry.date === activeBrief?.date);
          return `
            <button class="brief-archive-item${isActive ? " active" : ""}" type="button" aria-pressed="${isActive}" data-brief-path="${path}">
              <strong>${escapeHtml(localized.title || label("defaultTitle"))}</strong>
              <span>${formatDate(entry.date)}</span>
            </button>
          `;
        }).join("")
      : `<div class="brief-loading">${label("noArchive")}</div>`;
  }


  function renderReader() {
    if (activeBrief) renderBrief(activeBrief);
    else latestEl.textContent = label(briefFailed ? "unavailableTitle" : "loadingLatest");
    renderArchive(archiveEntries);
  }

  async function loadBrief(path) {
    activePath = path;
    activeBrief = null;
    briefFailed = false;
    if (issueDate) issueDate.hidden = true;
    latestEl.textContent = label("loadingLatest");
    try {
      const brief = await getJson(path);
      if (path !== activePath) return;
      activeBrief = brief;
    } catch {
      if (path !== activePath) return;
      briefFailed = true;
    }
    renderReader();
    scrollToSignal();
  }

  browse?.addEventListener("click", () => {
    const archive = archiveEl.closest("details");
    archive.open = true;
    archive.querySelector("summary").focus({ preventScroll: true });
    archive.scrollIntoView({ block: "start" });
  });

  archiveEl.addEventListener("click", async event => {
    const button = event.target.closest("[data-brief-path]");
    if (!button) return;
    const path = button.dataset.briefPath;
    if (!path) return;
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
    if (path !== activePath || briefFailed) await loadBrief(path);
    if (path === activePath) {
      latestEl.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  });

  function linkedSignal() {
    return location.hash && [...latestEl.querySelectorAll("[id]")].find(el => "#" + encodeURIComponent(el.id) === location.hash);
  }

  function scrollToSignal() {
    const target = linkedSignal();
    if (target) target.scrollIntoView({ block: "start" });
  }
  window.addEventListener("hashchange", () => {
    const issue = archiveEntries?.find(entry => location.hash.startsWith("#" + entry.date + "-"));
    if (issue && activeBrief?.date !== issue.date) loadBrief(issue.path);
    else scrollToSignal();
  });
  window.addEventListener("site-language-change", () => {
    const target = linkedSignal();
    const top = target && target.getBoundingClientRect().top;
    renderReader();
    if (target && top > 0 && top < innerHeight) scrollToSignal();
  });

  latestEl.textContent = label("loadingLatest");
  archiveEl.textContent = label("loadingArchive");
  // A link shared from the homepage should still open the same issue after the next release.
  const datedSignal = /^#\d{4}-\d{2}-\d{2}-/.test(location.hash);
  if (!datedSignal) loadBrief("data/briefs/latest.json");
  getJson("data/briefs/index.json").catch(() => null).then(index => {
    archiveEntries = Array.isArray(index) ? index : null;
    const issue = archiveEntries?.find(entry => location.hash.startsWith("#" + entry.date + "-"));
    renderArchive(archiveEntries);
    if (datedSignal) loadBrief(issue?.path || "data/briefs/latest.json");
  });
})();
