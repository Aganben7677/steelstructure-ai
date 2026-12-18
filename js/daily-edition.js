// Receives an already localised issue. Preserve each source and signal anchor exactly once.
function renderIndustryEdition(brief, escape, sources) {
  const zh = currentLang === "zh";
  const words = (en, cn) => zh ? cn : en;
  const sections = Array.isArray(brief.sections) ? brief.sections : [];
  const entries = sections.flatMap(section => (section.items || []).map(item => ({
    ...item, topic: section.kind === "steel" ? "steel" : item.topic || "trends"
  })));
  if (!entries.length) return "";
  const markets = entries.filter(item => item.topic === "market");
  const stories = entries.filter(item => item.topic !== "market");
  const lead = stories.find(item => item.topic !== "steel") || stories[0];
  const features = ["standards", "coatings"].map(topic =>
    stories.find(item => item !== lead && item.topic === topic)).filter(Boolean);
  const watch = stories.filter(item => item !== lead && !features.includes(item));
  const label = item => {
    const key = "brief_topic_" + item.topic;
    return t(key) === key ? t("brief_topic_trends") : t(key);
  };
  const id = item => item.signalId ? ` id="${escape(item.signalId)}"` : "";
  const paragraph = value => value ? `<p>${escape(value)}</p>` : "";
  const heading = item => escape(item.headline || item.title || label(item));
  const date = value => `<time datetime="${escape(value)}">${escape(value)}</time>`;
  const metrics = item => Array.isArray(item.metrics)
    ? item.metrics.filter(row => row?.label && row.value != null && row.value !== "") : [];
  function category(item) {
    const detail = item.kicker || item.period || (item.topic === "steel" && item.sector);
    return `<div class="edition-kicker">${escape(label(item))}${detail ? "　/　" + escape(detail) : ""}</div>`;
  }

  function figures(item) {
    const rows = metrics(item);
    if (!rows.length) return "";
    return `<dl class="edition-figures">${rows.map(row => `<div>
        <dt>${escape(row.label)}</dt><dd>${escape(row.value)}${row.change ? " " + escape(row.change) : ""}</dd>
      </div>`).join("")}</dl>`;
  }

  function followUp(item) {
    if (!item.followUp) return "";
    const guide = {
      fabrication: words("Shop-floor check", "加工厂如何评估"),
      standards: words("Purchasing and QA", "采购与质检"),
      coatings: words("Technical check", "技术澄清")
    };
    return `<p class="edition-action"><b>${guide[item.topic] || words("Follow-up", "建议跟进")}</b> ${escape(item.followUp)}</p>`;
  }

  function mainStory(item) {
    const insight = paragraph(item.impact) + followUp(item);
    return `<article class="brief-item edition-lead"${id(item)}>
      ${category(item)}<h2>${heading(item)}</h2>
      ${paragraph(item.progress)}${figures(item)}
      ${insight ? `<div class="edition-note">${insight}</div>` : ""}
      ${sources(item.sources)}
    </article>`;
  }

  function table(item) {
    const rows = metrics(item);
    if (!rows.length) return "";
    const hasChange = rows.some(row => row.change != null && row.change !== "");
    return `<table aria-label="${heading(item)}"><thead><tr>
      <th scope="col">${words("Product / indicator", "品种或指标")}</th>
      <th scope="col">${escape(item.unit || words("Value", "数值"))}</th>
      ${hasChange ? `<th scope="col">${words("Change", "涨跌")}</th>` : ""}
    </tr></thead><tbody>${rows.map(row => {
      const [product, spec] = String(row.label).split(/\s+·\s+(.+)/);
      const change = String(row.change ?? "").trim();
      const trend = /^[+＋]/.test(change) ? "rise" : /^[-−－]/.test(change) ? "fall" : "";
      return `<tr><th scope="row">${escape(product)}${spec ? `<small>${escape(spec)}</small>` : ""}</th>
        <td>${escape(row.value)}</td>${hasChange ? `<td class="${trend}">${escape(change || "—")}</td>` : ""}</tr>`;
    }).join("")}</tbody></table>`;
  }

  function market(item, index) {
    const h = index ? "h3" : "h2";
    return `<article class="brief-item"${id(item)}>
      <${h}>${heading(item)}</${h}>
      ${paragraph(item.period)}${table(item)}
      ${item.progress !== item.period ? paragraph(item.progress) : ""}
      ${paragraph(item.impact)}${paragraph(item.followUp)}${sources(item.sources)}
    </article>`;
  }

  function feature(item) {
    return `<article class="brief-item"${id(item)}>
      ${category(item)}<h3>${heading(item)}</h3>
      ${paragraph(item.progress)}${figures(item)}${paragraph(item.impact)}${followUp(item)}
      ${sources(item.sources)}
    </article>`;
  }

  function shortStory(item) {
    const published = item.sources?.[0]?.date;
    return `<article class="brief-item"${id(item)}>
      <div class="edition-tag">${escape(label(item))}${published ? date(published) : ""}</div>
      <div><h3>${heading(item)}</h3>${paragraph(item.progress)}${figures(item)}
        ${paragraph(item.impact)}${followUp(item)}</div>
      ${sources(item.sources, Boolean(published))}
    </article>`;
  }

  const links = [];
  function jump(key, title) {
    const target = escape(brief.date + "-section-" + key);
    links.push(`<a href="#${target}">${escape(title)} ↓</a>`);
    return target;
  }
  function section(items, className, render, caption) {
    if (!items.length) return "";
    const topics = [...new Set(items.map(item => item.topic))];
    const names = topics.filter(topic => topics.length < 3 || topic !== "steel").map(topic => label({topic}));
    const title = names.length <= 2 ? names.join(words(" & ", "与")) : words("Industry updates", "行业短讯");
    return `<section id="${jump(className, title)}">
      <div class="edition-section-heading"><h2><span>${String(links.length).padStart(2, "0")}</span>${escape(title)}</h2>
        <small>${caption}</small></div>
      <div class="${className}">${items.map(render).join("")}</div>
    </section>`;
  }

  const upcoming = entries.filter(item => item.nextLabel && /^\d{4}-\d{2}-\d{2}$/.test(item.nextDate))
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate));
  const highlights = section(features, "edition-features", feature, words("Technical notes", "技术资料与应用提示"));
  const updates = section(watch, "edition-watch", shortStory,
    words("Source dates shown · Follow-up suggestions are editorial", "按原始公告日期标注 · 跟进建议为编辑判断"));
  const datesTitle = words("Dates to watch", "下一步看什么");
  const dates = upcoming.length ? `<section class="edition-dates" id="${jump("dates", datesTitle)}"><h2>${datesTitle}</h2>
    ${upcoming.map(item => `<div>${date(item.nextDate)}${paragraph(item.nextLabel)}</div>`).join("")}</section>` : "";
  const contents = links.length > 1 ? `<div class="edition-contents">
    ${brief.summary !== lead?.progress ? paragraph(brief.summary) : ""}
    <div>${links.join("")}</div></div>` : "";
  return `<div class="industry-edition">
    <div class="edition-top${lead && markets.length ? " edition-split" : ""}">
      ${lead ? `<div class="edition-cover">${mainStory(lead)}${contents}</div>` : ""}
      ${markets.length ? `<aside class="edition-market" aria-label="${escape(label(markets[0]))}">${markets.map(market).join("")}</aside>` : ""}
    </div>
    ${highlights}${updates}${dates}
  </div>`;
}
