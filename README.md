# steelstructure.ai

Steel industry portal with a static bilingual frontend, scheduled announcements,
project tracking and a moderated community API. See [operations](deploy/README.md).

## Live Site

- Primary domain: https://steelstructure.ai/
- Itinerary archive: https://steelstructure.ai/itinerary.html
- GitHub Pages preview: https://aganben7677.github.io/steelstructure-ai/

## Launch Record

Steelstructure.ai officially launched on **June 18, 2026**.

- Launch log: [`docs/launch-log.md`](docs/launch-log.md)
- V1.1 roadmap: [`docs/v1.1-roadmap.md`](docs/v1.1-roadmap.md)
- Launch evidence archive: [`launch-evidence/`](launch-evidence/)

## Site Map

- `index.html` - seven-sector carousel, project and tender tools, dated steel and EPC updates
- `epc.html` - bilingual project search by issue, original announcements and earlier EPC archives
- `daily.html` - steel structure industry daily brief
- `supply-map.html` - supplier, mill, port, warehouse, and EPC office map
- `hot-projects-map.html` - global hot projects map
- `itinerary.html` - daily itinerary log, route map, local archive traces, and export files
- `knowledge.html` - eight bilingual, searchable tender-review notes
- `resources.html` - downloadable working registers, official standards references, and research links
- `community.html` - moderated marketplace and Q&A with a [private SQLite store](community/README.md)
- `guides/` - bilingual technical guides built from the existing knowledge notes
- `about.html` - platform positioning
- `contact.html` - contact information
- `sign-in.html` - sign-in placeholder

## Assets

- `css/logo-update.css` - shared navigation, search, logo and theme colours
- `css/sector-carousel.css`, `js/sector-carousel.js` and `js/sector-data.js` - homepage and seven illustrations in `assets/images/sector-ai-v2/`
- `js/main.js` - theme toggle, bilingual search dialog, mobile menu and optional auth hook
- `js/i18n.js` - English and Simplified Chinese translations. A saved choice overrides the browser language.
- `js/map-i18n.js` - map filters, translated popups and a filterable list when maps are unavailable
- `js/map-tiles.js` - shared Leaflet tile provider. See the [OpenStreetMap tile policy](https://operations.osmfoundation.org/policies/tiles/) before changing caching or scaling traffic.

## Local preview and checks

Run `node scripts/preview.cjs` and open http://127.0.0.1:4173/ to preview the site. The server exposes public assets and HTML only. Opening the HTML directly from disk may prevent the browser from fetching the brief feed.

Set `STEEL_PREVIEW_PYTHON` to a Python 3.12 executable before starting the preview
to enable the forum with an isolated local database. Use `node scripts/build-topics.cjs`
after editing the knowledge notes.

Edit the shared menu, search dialog and footer in `index.html`. Run `node scripts/sync-navigation.cjs` to propagate them to the other pages. The script sets the current page and archive parent separately.

Run the following checks before publishing. The browser checks use Playwright and `CHROME_PATH` for a local Chrome installation. Carousel checks also use Sharp.

```sh
node scripts/sync-navigation.cjs --check
node scripts/check-navigation.cjs
node scripts/check-content.cjs
node scripts/check-publish.cjs
node scripts/check-briefs.cjs
node scripts/check-sector-carousel.cjs
node scripts/build-topics.cjs --check
node scripts/check-community.cjs
node scripts/check-community-live.cjs
node scripts/check-announcements.cjs
node scripts/check-map-updates.cjs
node automation/check.cjs
python3 -B community/check.py
```

Check the project and supply maps visually with the network enabled. A successful image request alone does not establish that the tile contains a map.

## Maintenance Notes

- Content ownership and release checks: [`docs/content-maintenance.md`](docs/content-maintenance.md).
- `js/knowledge-notes.js` holds bilingual review notes; `assets/templates/` holds blank working registers.
- Use [the brief publishing guide](data/intelligence/README.md) to prepare a bilingual issue and update project, owner and contractor indexes locally.
- `js/home-brief-preview.js`, `js/daily-briefs.js` and `js/epc-briefs.js` read the same issue data.
- GitHub Pages tracks `main`. Keep the fallback branch intact while migrating. The forum and background jobs need a server.
- Use matching keys in `js/i18n.js` for shared UI text. For individual records, place the Chinese translation in `data-zh` on the English text element. Keep these elements free of child markup.
- Historical map points remain inline. New announcements and verified map locations are loaded from JSON.
- Site search loads the current issue when first opened. Update the `pages` index in `js/main.js` when adding top-level pages.
- Use small, focused commits so content updates, layout changes, and data changes are easy to review separately.

## Current Priorities

1. Continue checking owner and contractor announcements for new project milestones.
2. Move the historical inline EPC and map records into reusable data files.
3. Build the V1.1 tender review workflow.
4. Improve SEO metadata and social preview tags.
