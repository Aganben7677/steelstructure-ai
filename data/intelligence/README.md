# Publishing a Daily Brief

Prepare a UTF-8 JSON draft outside the public site. Verify each original
announcement, its date and the exact scope awarded. Keep possible steel packages
and follow-up questions separate from confirmed work. The script checks the
data structure. It does not check external facts or deploy the site.

From the repository root, replace `path/to/issue.json` with your draft path.

```sh
node scripts/publish-brief.js --dry-run path/to/issue.json
node scripts/publish-brief.js path/to/issue.json
node scripts/check-publish.cjs
```

Omit the file path to read JSON from standard input. The dry run validates
the draft and reports proposed files without writing them. The test runs
the command in a temporary copy of the data.

## Structured issue fields

- Use the editorial `date` in `YYYY-MM-DD` format, a `generatedAt` timestamp,
  `language` set to `en`, `title`, `summary` and matching `translations.zh` fields.
- Include `entities.owners` and `entities.epcs` as objects keyed by stable IDs.
  Define each new entity with `name` and `type`. Reuse existing IDs for the same
  organization. Use an empty object when there are no confirmed contractors.
- Use `format` equal to `industry-v1` for new issues. Include either or both of
  the `industry` and `steel` sections. Each section needs a `kind`, a `title`,
  a `translations.zh.title` and a non-empty `items` array. Keep the original
  `steel` and `epc` sections on historical issues without a format field.
  New EPC company releases go to the separate EPC feed.
- Give each item a unique `signalId` such as `2026-12-16-project-name-milestone`.
  Keep it stable during corrections. A new issue has up to eight items with
  `confidence` set to `high` and dated, direct HTTPS sources. Never include
  private evidence or unpublished leads.
- Industry items use a `topic` of `fabrication`, `market`, `standards`, `coatings`,
  `customers`, `infrastructure`, `logistics` or `trends`. Write `headline`,
  `progress` and at least one of `impact` and `followUp` in English and
  `translations.zh`. Optional bilingual `metrics` arrays contain one to three
  matching rows with string fields `label`, `value` and optional `change`.
  Check units and signs and give a bilingual `period` for market figures.
  Use `nextDate` and bilingual `nextLabel` only for confirmed dates on or
  after the issue date.
- For project items include `signalType`, `confidence`,
  `potentialPackages` as a string array and `entityRefs` with arrays for
  `projects` (one ID), `owners` (at least one) and `epcs` (can be empty).
  Supply `headline`, `project`, `company`, `location`, `country`, `region`,
  `sector`, `stage`, `progress`, `impact` and `followUp` in English and
  under `translations.zh`.
- Every item needs at least one entry in `sources`. Provide the source
  `name`, direct HTTP(S) `url` and original publication `date` in
  `YYYY-MM-DD` format. For an effective standard or a weekly observation
  on a rolling table, identify the date's meaning in both languages.
  This date cannot be later than the issue date.

## Files and corrections

The publisher saves the dated issue to `data/briefs/YYYY-MM-DD.json`, updates
the bilingual titles in `data/briefs/index.json` and adds `hasProjects: true`
for structured issues, including issues with only industry news. Only the
newest date can update `data/briefs/latest.json`. Industry items appear in
the archive and search. Only project items enter the four indexes and map.

To correct an issue, edit a copy of its dated JSON and rerun the same commands.
The publisher rebuilds the following indexes from structured issues in date
order. It preserves the original manually curated signals and profiles.

- `daily-signal-log.json` links signals to issues, sources and entities.
- `projects-index.json` links projects to owners, contractors and signals.
- `epc-index.json` links contractors to projects, owners and signals.
- `owners-index.json` links owners to projects, contractors and signals.

Legacy briefs without `entities` still update the brief archive and leave
the four indexes untouched. Keep their original format when replaying older
issues. Review the changed files and preview both languages before release.
