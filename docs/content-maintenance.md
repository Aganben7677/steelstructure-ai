# Content Maintenance

## Public Site Structure

- Opportunity research: Daily Brief -> Projects -> EPC -> Supply Chain.
- Tender preparation: Knowledge -> review topics -> Resources -> working templates.
- Platform context: Field Notes, About and Contact.

## Knowledge Notes

Edit the bilingual records in `js/knowledge-notes.js`. Each record has a stable
anchor ID, title, summary, review points, working documents and a clarification
example. Keep IDs stable so existing links continue working. Update the content
edition in `js/i18n.js` when editorial changes are published.

These are editorial review prompts. Do not invent code requirements, acceptance
limits or material equivalences. Add technical claims only after checking the
project context and primary references.

## Resources

`resources.html` links to three blank CSV registers in `assets/templates/`.
They use UTF-8 with a BOM for Chinese field labels in spreadsheet applications.
Publish blank templates only; completed client or project registers belong outside
this public repository. Official standards links point to publisher catalogs.

## Briefs

1. Check first-party announcements from the owner, contractor or supplier.
   Record the date on each source separately from the issue date. Confirm the
   awarded scope and distinguish early work, engineering, procurement and construction.
   Keep supplier questions separate from facts. Label a tender only if the source
   actually invites bids.
2. Copy [a structured issue](../data/briefs/2026-12-16.json) into a private draft.
   Update both languages, dates, stable entity IDs and links following the
   [issue schema](../data/intelligence/README.md). Keep existing signal IDs for
   corrections. New signals start with the issue date.
3. Run the commands below from the repository root with your draft path.

```sh
node scripts/publish-brief.js --dry-run path/to/issue.json
node scripts/publish-brief.js path/to/issue.json
node scripts/check-publish.cjs
node scripts/check-briefs.cjs
```

The first command validates without writing. The second writes the dated issue,
the archive and the four linked intelligence indexes. Only the latest issue
updates `data/briefs/latest.json`. No command above commits or deploys changes.

The homepage takes up to three items each from the `steel` and `epc` sections.
It labels issues older than seven days as historical. If the feed is unavailable
it retains the archive links without displaying an unverified current date.
The Daily Brief page contains the full issue and earlier briefs. The EPC page
lists all projects in each issue marked `hasProjects`, sorted by announcement date.
The issue filter and the global search both accept Chinese and English keywords.
Older inline summaries remain separate. The project map joins published signals
to `data/map-locations.json` by project ID. An unverified location stays on the
list without creating a marker. Follow the [server guide](../deploy/README.md)
for publishing on the new host.

## Release Checks

1. Check local links, scripts, template encoding and matching translation keys.
2. Preview Home, Knowledge and Resources in English and Chinese on desktop/mobile.
3. Check search, project and topic anchors, CSV downloads and archive fallback.
4. For a public release, review the changed files before pushing. A push to
   `main` publishes to GitHub Pages.
5. Confirm the Pages build and live pages before reporting a public release complete.

`scripts/check-content.cjs` runs the browser checks with Playwright. Set
`CHROME_PATH` to an installed Chrome executable and make the Playwright package
available through Node's module resolution. It starts a temporary local server,
checks both languages at four widths, and closes the browser and server on exit.

## Follow-on Work

- Expand reviewed knowledge notes from real, publishable project questions.
- Add source dates and confidence consistently to project and supply map records.
- Build one useful bid-review workflow before adding automated AI claims.
