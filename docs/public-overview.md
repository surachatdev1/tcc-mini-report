# Public overview dashboard

Route: `/dashboard/overview`. Anyone can view, search, open aggregate details and export without an account. Administrator authentication is only for preparing/updating the public dataset; it is never a viewer requirement. The existing `/dashboard` search and `/admin` remain protected by individual Google-account access.

The approved design has one Overview menu, filters applied only by Search, vehicle icons beside headings, unobstructed charts, a province map and aggregate Excel export. The primary filter order is province → school/agency → assessment type → assessment date range, followed by optional year, affiliation and grade. Defaults search all records. Changing fields does not change the applied result until Search is pressed. Export is disabled while a changed query is waiting for Search.

## Publication

Deploy Hosting, Firestore rules and indexes together. When an existing project administrator opens `/dashboard` or `/admin`, the system checks saved `submissions` and automatically publishes the first summary, upgrades an older schema to version 2, or refreshes a summary older than the latest submission. Until that upgrade, the previous summary is still usable; school and date-range controls are disabled with an explanatory message. **อัปเดตภาพรวมสาธารณะ** remains available for manual refresh. Open `/dashboard/overview` without signing in to verify the result.

New assessments are included the next time an administrator opens a protected page or presses the refresh button. No background server job runs while every administrator is offline. The footer displays the publication time. Before first publication, the page displays an explicit unpublished state, never sample data. No new backend service or Cloud Function is required, and assessment submission writes are unchanged.

Public readers access only the current aggregate version and its selected-year cells. They never read `submissions` or `submission_assessors`. Schema 2 publishes institution names, normalized institution keys and assessment days for the requested public search. It contains no submission IDs, evaluator details, contact information or free-text answers. This expands the public institution/date dimensions, not access to raw submissions.

Cells are partitioned by year (including a precomputed All-years scope), province, affiliation, institution and assessment day. Precomputed type/grade combinations provide the matching metrics. The selector deduplicates institution keys across days and years for each result group. More institution/day combinations require more public cell reads than schema 1. A version becomes public after all cells are written. A private revision document guards concurrent publication/deletion. Deleting submissions atomically invalidates the current overview; publish again afterwards. Old versions cannot be read publicly.

## Metrics

- Schools: unique normalized name + province; agencies counted separately.
- Grade donuts/bars: submitted assessment sets, not unique schools.
- Map: school counts for the same applied province/school/type/date/year/affiliation/grade query used by all other cards and Excel. Provinces outside that query show no matching data and cannot expand a province-filtered detail view.
- No participation percentage is shown because there is no verified target denominator.
- All-types safety cards group related original rubric categories. Categories within each assessment are averaged with original category weights, then applicable assessments are averaged. Driver includes motorcycle behavior; management includes trip planning/support. These display groups do not change original scores or grades. The information panel explains this.
- Choosing a type displays its original categories; agency categories stay separated by subtype. Missing data displays a dash.
- Gap percentages use only assessments containing that question. Long questions expand in place.
- Excel captures the rendered result before loading the spreadsheet library. It never reloads records or applies a separate filter. Sheets cover the overview, grades, type counts, category scores, provinces and the exact gap list shown on the main dashboard. Every sheet includes the applied filters, number of matching assessments, publication time and source version. Worksheet rows represent aggregate metrics, not individual submissions. Staff assessment export continues to include all pages of the applied result in the displayed sort order.

## Consistent metrics across staff Dashboard and Excel

The source of truth is `submissions`. Both private Dashboard and public publisher decode the same saved assessments using `firestoreRecord` and the current rubric; the staff Excel receives the *same applied, sorted search rows* as the private Dashboard. The public Dashboard and public Excel read the **last published** `public_overview/current` snapshot, so compare only when the public publication is up to date and filters match.

Definitions shared by reports:
- **Assessment sets:** number of submissions, not the number of participating schools.
- **Unique schools:** unique registered school ID; older/manual entries use normalized name plus province. School identity is not confirmed for records without a registry ID.
- **Unique agencies:** counted separately from unique schools; an agency assessment never increases the school count.
- **Mean score:** arithmetic mean of scored assessment sets using the original rubric; display rounded to one decimal.
- **Grade A–D:** number of assessment sets in each grade, not number of schools.
- **Below standard question:** scores 0–1; keyed by assessment topic, agency subtype and question ID (not question title). Eligible denominator counts sets answering that specific rubric question. Same-title questions on different forms stay separate.
- **Ordering of gaps:** highest number of affected sets, then stable rubric key. Staff summary shows the top five, matching the public default; staff Excel provides all rubric-specific rows.

The staff Excel's `ภาพรวม` and `ตามจังหวัด` sheets now expose separate school and agency columns. Its new `รายโรงเรียน` sheet has **one row per unique school key** and shows how many bus, trip, and motorcycle assessment sets were submitted (plus a three-type presence indicator; this is not an official completion rate). The sheet has as many rows as the staff KPI **โรงเรียนที่ส่งประเมินแล้ว (ไม่ซ้ำ)** for the same applied filters. Its `ประเด็นเร่งพัฒนา` sheet includes a rubric-qualified key and eligible denominator, matching public gap meanings. The **staff `ผลประเมิน` and `รายละเอียดรายข้อ` sheets are row-level**, whereas public Excel sheets are **aggregates**, so those sheet row counts must not be compared directly.

Changing the publication algorithm or receipt of new assessments does not rewrite an existing public snapshot immediately. Public footer and Excel include the publication time. Super Admin must republish the overview from the original submissions after the code release before comparing against live staff figures. No source assessments are rewritten by this reconciliation.

## Release

```sh
git pull --ff-only origin main
npm ci
npm run firebase:build
npx firebase deploy --only hosting,firestore:rules,firestore:indexes --project tcc-safe-travel
npm run firebase:smoke
```

Run `npx firebase login` first if needed. Node 22.13+; Java 21+ for Firestore Emulator tests.

Validation: `npm run test:firebase`; `npm run test:rules`; browser widths 320/390/768/1024/1536 px; explicit Search/reset; Excel output; empty/error/unpublished states; public vs protected routes. Emulator integration covers actual Admin publication, guest aggregate queries, deletion invalidation and republishing.

Geometry: apisit/thailand.json (MIT), notice at `/notices/thailand-map-license.txt`. Decorative illustrations come from the user-supplied approved reference; data and charts are real components.

## Troubleshooting public search

A page shell loading successfully does not mean Firestore is ready. If the public manifest returns `403 PERMISSION_DENIED`, deploy the rules and indexes as well as Hosting; verify App Check configuration if access remains denied. Do not open raw `submissions` to anonymous readers.

```sh
npx firebase deploy --only hosting,firestore:rules,firestore:indexes --project tcc-safe-travel
npm run firebase:smoke
```

The smoke check now verifies anonymous access to the manifest and published cells. A missing manifest (`404`) requires an administrator to publish the first snapshot. Search is disabled with an explanatory message until public data is available. Filters still apply only when Search is pressed.

Summary cards, grade legends, bar segments, category cards and pilot provinces open an accessible detail dialog. Details preserve the applied province/school/date/year/type/affiliation/grade and expose only published aggregates. The full gaps table includes the numerator and eligible denominator. Individual submissions remain behind staff authentication. Icons use a shared SVG viewBox; charts and the map preserve their native aspect ratios across responsive layouts.

## Stored record mapping

- `submissions/{id}` stores `schemaVersion: 2`, `institution`, `province`, `assessmentDate` (`YYYY-MM-DD`), `topicId` (`bus`, `trip`, `moto`, `agency`), `agencyType`, `rubricVersion`, `answers`, `publicConsent`, and server `createdAt`.
- Each answer contains `score` (0–3) and an explanation. Overall score and grade are recalculated with the original rubric by `firestoreRecord`, shared with staff search.
- `submission_assessors/{id}` stores names, phone numbers, roles and positions separately. Overview does not read this collection.
- Public filters use the saved school/agency, assessment day, year, province and type; grade is recalculated and affiliation is resolved from the school directory. A missing assessment day falls back to the Bangkok date of creation. Anonymous search reads the published search dimensions and numeric aggregates only.
- An absent `public_overview/current` is an unpublished summary, not proof that `submissions` is empty. Opening a protected page as an admin now initializes it automatically.
- The overview shell spans the viewport width and height, including empty/loading states and displays wider than 1920 px.

## School identity migration (schema 3)

Submissions selected from the bundled registry now include a `school` map with ID, official code when available, district, subdistrict, and source. Public cells carry this same non-contact identity and use `school:registered:{id}` as their institution key. Legacy/manual names retain their prior province+name group; no automatic assignment is made when a name is ambiguous. Search labels include the area and official code. Counts disclose that unresolved legacy groups are not a verified number of unique schools. Excel uses the same selected data and includes identity columns in staff row exports.

The admin publisher upgrades an older manifest to schema 3 even when no new submission exists. Deploy both Rules and Hosting before opening a protected page to trigger this refresh. The new reader supports schemas 1, 2 and 3.
