# EasyBid branding: agent comms

One shared channel for every agent on this job. Read the whole file before you start,
append your messages at the bottom (never edit someone else's), and keep each entry short:
who you are, what you did, what you need from whom. The coordinator relays between you.

Workspace: /home/user/easybid-work (git worktree, branch `easybid-branding`, based on the
last EasyBid commit d6d32f4). Do NOT push, do NOT touch /home/user/vrl3 or any `main` branch.

## The request (from the owner, verbatim intent)
- Add a company logo: upload it once, then choose it (select it) on invoices and estimates.
- More invoice and estimate customization. Today there is no logo and only one color.
- A common CSS setup (shared design tokens / theme), a selectable UI with calm, crisp
  animations, and a backend that connects to the current setup and framework
  (Swift / SwiftUI iOS app, Supabase Postgres + storage + edge functions, the web dashboard
  and the client estimate portal).
- Also: flag anything in the product the owner probably doesn't need anymore (list only,
  do not delete without the owner's say-so).
- Deliverables: a zip of the changed/added files, and an interactive artifact (HTML page)
  that shows the customization UI working, designed from the current EasyBid look.

## Roles
- Planner (Opus): read the code, write PLAN below.
- Builder A (Opus) and Builder B (Opus): implement their halves of the plan.
- Debugger (Sonnet): review, test, fix.

## Constraints
- No Xcode here: Swift can only be syntax-checked (tree-sitter in /tmp/claude-0/s/160998151906/scratchpad/ts if set up) and reviewed.
- No network to the Supabase project: SQL can be tested on a local Postgres if installed; edge
  functions with Deno/Node if available.
- Never put secrets in code. The publishable Supabase key already in the app is public.
- All new user-facing strings in the app go through `L()` and get Spanish in
  `Construction Estimate/Resources/Localization/Translations-es.json`.
- Respect Reduce Motion everywhere.

## PLAN

### 0. What exists today (findings)
- Logo: uploaded once in Settings > Business (`Features/Settings/BusinessSetup.swift` `logoCard`, `BusinessSettingsRepository.saveProfile`) to private bucket `business-assets` at `<org>/logo.jpg` (JPEG, kills transparency); path in `business_profiles.logo_storage_path`; cached locally by `BusinessProfile.shared` (`Models/Invoice.swift`, UserDefaults). Storage RLS: first folder = `current_organization_id()` (migrations 20260809200213/203426). NOT `project-files` (that is estimate media/renders).
- Bugs that this work fixes: estimate PDFs never get the logo (`ProjectDetailView.swift` 960/970/1958 don't pass `businessLogo`); invoice PDF receives `businessLogo` but `drawInvoice` never draws it.
- Color: `EstimateAccent` {blue,black,gray,green} + `EstimateAppearance{accent,businessName}` (`Models/Estimate.swift` 84-100), estimates only. Stored in `estimates.appearance jsonb` with CHECK `estimates_appearance_valid` (20261022041820). Invoices: no appearance; PDF uses `AppBrand.accent` (#1D5297).
- Renderers: (1) iOS PDF `DocumentPDFRenderer`/`PDFWriter` in `Features/Projects/DocumentSending.swift` (estimate + invoice; `invoiceBlue` = accent); its preview is shown in `DocumentSendSheet`, `DocumentPDFPreviewSheet`, `InvoiceDetailView.clientContent`. (2) Client portal `estimate-portal/app/EstimatePortal.tsx` + `globals.css` (vars `--blue/--blue-light/--blue-pale`, hard-coded `accents` map, reads snapshot from `build_estimate_portal_snapshot`). (3) Edge fn `supabase/functions/estimate-media` serves portal media by token. (4) Web dashboard `docs/previews/src/dashboard.src.html` (estimate detail sheet, no branding; built by `build-dashboard.py` into `docs/previews/easybid-dashboard.html`). No invoice web view exists.
- Xcode project uses synchronized groups: new .swift files need no pbxproj edit.

### 1. Shared token contract: `DocumentTheme` v1 (both builders implement exactly this)
Canonical file: `design-tokens/document-theme.json` (Builder A). JSON keys are camelCase everywhere (DB, Swift CodingKeys, JS).
| key | type | default | allowed |
|---|---|---|---|
| `version` | int | 1 | 1 |
| `template` | string | `"classic"` | `classic` (current look: filled header band/table head), `modern` (left brand bar, big total, tinted cards), `minimal` (hairline rules, no fills) |
| `brandColor` | string | `"#1D5297"` | `^#[0-9A-F]{6}$` (uppercase on write) |
| `accentColor` | string | `"#347FE5"` | same regex |
| `font` | string | `"system"` | `system` (SF Pro / -apple-system), `rounded` (SF Rounded / ui-rounded), `serif` (New York / ui-serif, Georgia) |
| `density` | string | `"comfortable"` | `comfortable`, `compact` |
| `logoId` | string\|null | null | uuid of a `business_logos` row; null = no logo |
| `logoSize` | string | `"medium"` | `small` (36pt/px tall), `medium` (52), `large` (72) |
| `show` | object | all true | bool keys: `logo`, `businessContact`, `paymentTerms`, `notes`, `footer` |
| `footerText` | string | `""` | max 200 chars |
Presets (`presets[]`, id/name/brand/accent): `easybid` EasyBid Blue #1D5297/#347FE5; `navy` Navy #0B2E5A/#347FE5; `forest` Forest #287052/#3FA374; `graphite` Graphite #202124/#60646C; `terracotta` Terracotta #B4532A/#E08A4F; `plum` Plum #5B3A8E/#8E6CC9; `teal` Teal #0F6E6E/#2BA3A3; `slate` Slate #60646C/#8A8D94. Custom color = any valid hex.
Legacy map (old `appearance.accent`): blue→#285C9B, black→#202124, gray→#60646C, green→#287052 (accent stays default).
Derived tokens (computed, never stored), same formula on all platforms:
- `brandInk` = `#FFFFFF` if WCAG contrast(white, brand) >= 4.5 else `#17171A`.
- `brandTint` = brand at 8% alpha over white; `brandLine` = brand at 24%.
- radius: classic 5, modern 10, minimal 0. spacing scale: comfortable 1.0, compact 0.82.
Normalization rule (all platforms): unknown/invalid field -> default; missing `show` keys -> true; never throw.
CSS variables (web): `--doc-brand --doc-brand-ink --doc-accent --doc-brand-tint --doc-brand-line --doc-font --doc-radius --doc-space --doc-logo-h`, plus class `doc--classic|doc--modern|doc--minimal` and `data-density`.
Document appearance (stored per estimate/invoice in `appearance` jsonb): `{ "businessName": string<=120, "accent"?: legacy, "theme"?: DocumentTheme }`. `theme` is a frozen copy of the business default at the time the user styles/sends the doc; absent `theme` = use business default (then legacy `accent` if present).

### 2. Backend (Builder A) — new migration `supabase/migrations/20261213120000_document_branding.sql`
1. `public.document_theme_is_valid(t jsonb) returns boolean language sql immutable` implementing the table above (null-safe; every key optional; unknown keys allowed; known keys validated).
2. `alter table business_profiles add column document_theme jsonb not null default '{}'` + CHECK `document_theme_is_valid(document_theme)`.
3. New table `public.business_logos(id uuid pk default gen_random_uuid(), organization_id uuid not null fk organizations on delete cascade, storage_path text not null check (storage_path ~ '^[0-9a-f-]{36}/logos/[0-9a-f-]{36}\.(png|jpg)$' and split_part(storage_path,'/',1)=organization_id::text), display_name text not null default 'Logo' check len 1..60, mime_type text not null check in ('image/png','image/jpeg'), width int, height int, sort_order int default 0, created_at, updated_at)` + index + `set_updated_at` trigger + RLS policy "members can manage business logos" (same pattern as business_upsells) + grants to authenticated, revoke anon + trigger/constraint limiting 6 logos per org.
4. Backfill: for each profile with `logo_storage_path`, insert a business_logos row pointing at the existing object and set `document_theme = jsonb_build_object('logoId', <new id>)`. Keep `logo_storage_path` column (legacy apps still write it).
5. Replace `estimates_appearance_valid`: same rules + `(appearance->'theme' is null or document_theme_is_valid(appearance->'theme'))`. Add `invoices.appearance jsonb` with the same CHECK (`invoices_appearance_valid`). Invoice RLS unchanged (column add).
6. `create or replace build_estimate_portal_snapshot` (copy current body) adding: `'theme'` = resolved theme (`estimate.appearance->'theme'` else business `document_theme`, else legacy-accent map -> `{"brandColor":…}`); `'business'` adds `phone,email,website,license_number` from business_profiles (only when theme.show.businessContact is not false); `'logo'` = `{"available": true}` only if resolved `logoId` exists in business_logos for the org (else omit). Never put storage paths in the snapshot. Keep `revoke all … from public, anon, authenticated`.
7. Storage: no policy change needed (`<org>/logos/<id>.png` passes existing `business-assets` policies). Do not touch `project-files`.
8. `supabase/tests/document_branding.sql` (same style as estimate_sending.sql): invalid theme rejected, member insert logo OK, non-member blocked, snapshot contains theme/logo, no `storage_path` in snapshot.
- Edge fn `supabase/functions/estimate-media/index.ts`: accept `{token, asset:"logo"}` (no media_id). Look up share (`estimate_id, organization_id, snapshot, status, expires_at`), read `snapshot.estimate.theme.logoId`, fetch `business_logos` row by id AND organization_id, download from `business-assets`, same headers. Existing media path untouched.

### 3. Web (Builder A)
- `design-tokens/document-theme.json` (defaults, allowed values, presets, legacy map, cssVars) and `design-tokens/document-theme.mjs` (`normalizeTheme`, `resolveTheme(appearance, businessDefault)`, `themeToCssVars`, `contrastInk`), `design-tokens/document-theme.test.mjs` (node --test), `design-tokens/sync.mjs` (copies JSON into `estimate-portal/app/document-theme.json`; asserts Swift presets in `Core/DesignSystem/DocumentTheme.swift` match JSON hexes — read-only parity check).
- Portal: new `estimate-portal/app/documentTheme.ts` (TS port importing `./document-theme.json`); `EstimatePortal.tsx`: drop `accents` map, apply `themeToCssVars(resolveTheme(...))` on `<main class="portal doc--{template}">`, render logo via `estimate-media` `{asset:"logo"}` when `snapshot.logo.available && show.logo`, business contact line, footer text, hide notes/payment terms per `show`; extend `PortalEstimate` type. `globals.css`: map `--blue`→`var(--doc-brand)`, `--blue-light`→`var(--doc-accent)`, `--blue-pale`→`var(--doc-brand-tint)`, add font/radius/template rules; print keeps colors. Update `tests/estimate-document.test.tsx` (legacy accent, new theme, hidden notes).
- Dashboard `docs/previews/src/dashboard.src.html`: add "Branding" entry (header button + sheet): logo library (upload PNG/JPEG ≤5MB via `db.storage.from("business-assets").upload(org+"/logos/"+id+".png")`, insert `business_logos`, select/delete), preset swatches + custom `<input type=color>`, accent, template cards, font chips, show toggles, footer text, live preview of an invoice and an estimate; save to `business_profiles.document_theme`. Estimate detail sheet renders with theme vars. `build-dashboard.py`: inline tokens at `/*DOCUMENT_THEME*/` marker; regenerate `docs/previews/easybid-dashboard.html`.
- Artifact `docs/previews/branding-studio.html`: standalone (no Supabase), current EasyBid look (dashboard tokens: --dark #0B2E5A, --light #347FE5, SF/rounded fonts, white cards, soft shadows). Left: customizer (logo drop/upload with FileReader -> data URL, sample logos, presets, custom color, accent, template, font, density, logo size, show toggles, footer). Right: live preview with Invoice/Estimate segmented toggle. Inline the same JSON + JS as the portal. Light/dark tokens on :root, 16px gutter, phone width works.
- Animation spec (web + iOS identical intent): selection ring/scale 160-220ms `cubic-bezier(.2,.8,.2,1)`; preview color/var changes cross-fade 240ms; template switch = 220ms opacity+4px translate; no bounce > 2%. `prefers-reduced-motion` -> transitions 0ms except opacity.

### 4. iOS (Builder B)
- NEW `Core/DesignSystem/DocumentTheme.swift`: `struct DocumentTheme: Codable, Equatable` (exact keys above, custom `init(from:)` with `decodeIfPresent` + normalization), enums `DocumentTemplate`, `DocumentFont`, `DocumentDensity`, `DocumentLogoSize`, `struct DocumentThemeShow`; `static let presets: [DocumentThemePreset]` (same ids/hex as JSON), legacy map, `brandUIColor/accentUIColor/brandInk/brandTint`, `uiFont(size:weight:)` using `UIFontDescriptor.withDesign(.rounded/.serif)`, `radius`, `spacing`. Move `UIColor(hex:)` helper here.
- `Models/Estimate.swift`: `EstimateAppearance` gets `var theme: DocumentTheme?` and a custom `init(from:)` (decodeIfPresent for all; unknown legacy accent -> .blue); add `typealias DocumentAppearance = EstimateAppearance`; `func resolvedTheme(businessDefault:) -> DocumentTheme`. Keep `EstimateAccent` for decoding only.
- `Models/Invoice.swift`: `Invoice.appearance: DocumentAppearance?`; `BusinessProfile` logo cache becomes per logo id (or delegate to BrandingStore); keep `setLogo(nil)` API for AuthView.
- NEW `Services/BrandingRepository.swift`: `BusinessLogo` model; `BrandingRepository` (listLogos, uploadLogo(Data) -> PNG max 1024px, path `<org lowercased>/logos/<uuid lowercased>.png`, insert row, deleteLogo (row + object), loadTheme/saveTheme on `business_profiles.document_theme` via update/upsert by organization_id); `@Observable @MainActor final class BrandingStore { static let shared; logos; images[id]; defaultTheme; load(); reset() }`. If org has a legacy logo but no rows (offline migration lag) fall back to `BusinessProfile.shared.logoImage`.
- NEW `Features/Settings/BrandingStudioView.swift`: full customization screen: sticky live preview at top (SwiftUI mini-document `DocumentThemePreview` with Invoice/Estimate segmented control), then sections Logo (horizontal library, "+" PhotosPicker, tap to select, "No logo", long-press delete w/ confirm), Color (preset swatches with `matchedGeometryEffect` selection ring + `ColorPicker` custom), Accent, Layout (3 template cards), Font (3 chips), Logo size, Density, Show (toggles), Footer text. Save button persists default. Animations `.smooth(duration: 0.24)`; `@Environment(\.accessibilityReduceMotion)` -> `nil` animation. Haptic `AppHaptics` selection.
- NEW `Features/Projects/DocumentThemePicker.swift`: compact per-document sheet/section: logo chooser (library + none), preset swatches, template segmented, "Use business default" reset; binds to `DocumentAppearance`.
- `Features/Projects/DocumentSending.swift`: replace accent circles with `DocumentThemePicker` for estimates AND invoices; `PDFWriter` takes resolved `DocumentTheme` + logo image (resolved from `theme.logoId` via BrandingStore; fallback the `businessLogo` param), invoice + estimate draw logo (sized by `logoSize`, honoring `show.logo`), `invoiceBlue` -> `theme.brandUIColor`, header text on fills uses `brandInk`, fonts via `theme.uiFont`, template variants (classic = current; modern = 4pt left brand bar + tinted cards; minimal = no fills, hairlines), `show.notes/paymentTerms/businessContact/footer`. Remove dead PDF helpers only if B touches them (see removals).
- `Features/Invoices/InvoiceDetailView.swift`: pass `invoice.appearance` through, add "Style" row opening `DocumentThemePicker`, logo from BrandingStore.
- `Features/Projects/ProjectDetailView.swift`: only add logo/branding to the 3 sheet call sites (960, 970, 1958) if still needed after resolver change.
- `Services/SupabaseDataStore.swift`: `InvoiceRow.appearance`, `InvoiceExtendedPayload.appearance`; estimate row already has appearance (decoder now tolerant).
- `Services/EstimatePortalService.swift`: patch includes `theme` (resolved, frozen) before creating the share link.
- `Features/Settings/SettingsView.swift`: "Branding" NavigationLink; `Features/Settings/BusinessSetup.swift`: logo card -> "Logo & branding" link to BrandingStudioView (new uploads go to library; keep reading legacy path). `Features/Auth/AuthView.swift`: `BrandingStore.shared.reset()` on sign-out.
- `Resources/Localization/Translations-es.json`: every new `L()` string (e.g. "Branding", "Logo & branding", "Brand color", "Accent", "Layout", "Classic", "Modern", "Minimal", "Font", "System", "Rounded", "Serif", "Show on documents", "Business contact", "Footer", "No logo", "Add logo", "Use business default", "Logo size", "Small", "Medium", "Large", "Compact", "Comfortable", "Delete logo?"...).
- `Construction EstimateTests/Construction_EstimateTests.swift`: update `estimateAppearanceIsSavedAndRenderedInThePDF`; add legacy-JSON decode test (`{"accent":"green"}`, `{}` and unknown keys), theme normalization test, invoice PDF contains business name/footer.

### 5. File ownership (no overlaps)
Builder A ONLY: `design-tokens/**`, `supabase/migrations/20261213120000_document_branding.sql`, `supabase/tests/document_branding.sql`, `supabase/functions/estimate-media/index.ts`, `estimate-portal/app/{EstimatePortal.tsx,globals.css,documentTheme.ts,document-theme.json}`, `estimate-portal/tests/estimate-document.test.tsx`, `docs/previews/src/{dashboard.src.html,build-dashboard.py}`, `docs/previews/easybid-dashboard.html`, `docs/previews/branding-studio.html`.
Builder B ONLY: `Construction Estimate/Core/DesignSystem/DocumentTheme.swift`, `Models/{Estimate,Invoice}.swift`, `Services/{BrandingRepository,SupabaseDataStore,EstimatePortalService}.swift`, `Features/Settings/{BrandingStudioView,SettingsView,BusinessSetup}.swift`, `Features/Projects/{DocumentThemePicker,DocumentSending,ProjectDetailView}.swift`, `Features/Invoices/InvoiceDetailView.swift`, `Features/Auth/AuthView.swift`, `Resources/Localization/Translations-es.json`, `Construction EstimateTests/Construction_EstimateTests.swift`.
Contract changes: post in Log first; JSON file (A) is the source of truth; B mirrors.

### 6. Acceptance checks (Debugger)
1. `node --test design-tokens/document-theme.test.mjs` passes; `node design-tokens/sync.mjs --check` reports Swift/JSON preset+default parity.
2. Local Postgres (if available): apply migrations in order with stub `auth`/`storage` schemas or at least `psql -f` the new migration syntax-check; run `supabase/tests/document_branding.sql`; `document_theme_is_valid('{"brandColor":"red"}')` = false, `('{}')` = true; legacy `{"accent":"green","businessName":"X"}` still accepted on estimates.
3. grep: no snapshot key contains `storage_path`; new table has RLS enabled + policy; anon revoked.
4. `cd estimate-portal && npm test` (or at least `npx tsc --noEmit` + node test) passes; legacy fixture without theme renders blue default; hidden notes not rendered.
5. `deno check supabase/functions/estimate-media/index.ts` if deno exists, else review: logo branch requires valid token + org match.
6. `python3 docs/previews/src/build-dashboard.py` regenerates without diff noise; open `branding-studio.html` and `easybid-dashboard.html` in Playwright: no console errors, presets/template/font/toggles change preview, reduced-motion emulation disables transforms, 375px width has no horizontal scroll.
7. Swift: tree-sitter parse of every changed .swift file has 0 ERROR nodes; every new `L("…")` literal has a key in `Translations-es.json` (script: grep L(" literals in changed files vs JSON keys); `EstimateAppearance` decodes `{}`; no `EstimateAccent` UI remains; logo drawn in both invoice and estimate PDF paths; Reduce Motion respected in BrandingStudioView/DocumentThemePicker.
8. No secrets added; nothing outside the worktree changed; `git status` only shows files from section 5.

### 7. Removal candidates (list only, owner decides)
- `supabase/functions/smart-service` (v1) and `smart-service-apache` + `Features/Estimator/SmartServiceApacheView.swift` + `scripts/smart_service_apache.py` + `docs/SMART_SERVICE_APACHE.md`: app uses `smart-service-v7`; Apache estimator is a side path in ProjectDetailView.
- `Features/Chat/LiveWalkthroughView.swift`: never referenced outside its own file.
- `estimate-portal/app/chatgpt-auth.ts` and empty Drizzle setup (`estimate-portal/db/*`, drizzle deps): unused.
- Dead PDF helpers in `DocumentSending.swift`: `drawInvoiceDescription`, `drawInvoicePaymentMethods`, `drawInvoiceAttachments`, `drawInvoiceTerms`, `drawDocumentRule` (never called).
- `EstimateAccent` 4-color picker (superseded by DocumentTheme; keep decoder only).
- `Invoice.coverTransactionFees` (persisted, no payment processing exists) and the default invoice disclaimer text "This invoice is an estimate…" (contradicts an invoice).
- `BusinessProfile` UserDefaults logo cache duplicating `business_profiles.logo_storage_path` (after BrandingStore lands).
- `construction-scope-flow/` evaluation harness + reports, `distribution/2026-08-31-app-store-export`, old one-off docs (`docs/CHUNKS_3_4_AUDIT_2026-08-05.md`), `EstimatorAcceptanceRunner` (DEBUG-only QA) — repo clutter, not product.
- `docs/previews/easybid-onboarding.html` vs `easybid-onboarding-preview.html` and `easybid-app-preview.html`/`easybid-bilingual-preview.html`: overlapping static previews.

---
## Log

**Planner (2026-12-13):** Wrote `## PLAN` above. Key facts: logo already uploads to `business-assets` but estimate PDFs never receive it and invoice PDFs never draw it; only 4 estimate accents exist, invoices have none. Plan adds `DocumentTheme` v1 (canonical `design-tokens/document-theme.json`), `business_logos` table + `business_profiles.document_theme` + `invoices.appearance`, portal snapshot theme/logo, `estimate-media` logo mode. Builder A = backend/web/artifact, Builder B = iOS; file lists in PLAN section 5 do not overlap. Debugger: section 6. -- Planner

**Coordinator** — Plan accepted. Builder A and Builder B start now in parallel. Tools ready:
- Swift parse check: `node /tmp/claude-0/s/160998151906/scratchpad/ts/check.js <file.swift ...>`. Baseline (pre-existing parser quirks, NOT regressions): RetentionTests.swift, Construction_EstimateTests.swift, ProjectDetailView.swift (188:16, 2811:12), ClientsView.swift (256:45), ChatView.swift (3527:45).
- Local Postgres 16: `/tmp/claude-0/s/160998151906/scratchpad/pg.sh -d <db> -f file.sql`. Supabase stand-ins (roles anon/authenticated/service_role, auth.uid() from `request.jwt.claim.sub`, storage.buckets/objects/foldername): `/tmp/claude-0/s/160998151906/scratchpad/supabase-shim.sql`.
  NOTE: the repo's migrations cannot be replayed from zero (base tables like `estimates`, `business_profiles`, `organizations` were created outside the migrations; replay stops at 0004). To test the new migration, create a fresh db, load the shim, then a minimal stub of just the tables/functions it touches (organizations, organization_members, business_profiles, estimates, invoices, current_organization_id(), set_updated_at(), the portal tables), then apply the migration and the SQL test.
- Node 22 + Playwright (Chromium) available; no Deno; no Xcode; no network to Supabase.
- Rule: stay strictly inside your own files from PLAN §5. If you need the other builder to change something, post it here under your name; the coordinator relays it.

**Builder A (start):** Starting design-tokens, migration, portal, dashboard, artifact. Contract clarifications (JSON stays source of truth; no change needed on iOS beyond what is listed):
- `design-tokens/document-theme.json` shape: `defaults{...}`, `allowed{template,font,density,logoSize,showKeys,colorPattern,footerTextMax}`, `presets[{id,name,brand,accent}]`, `legacyAccents{blue,black,gray,green}`, `derived{inkThreshold,inkLight,inkDark,tintAlpha,lineAlpha,radius,spacing,logoHeight,fontStacks}`, `cssVars[]`. `sync.mjs --check` looks in B's `DocumentTheme.swift` for each preset id and its two hex strings (any case, with or without `#`) and for the default brand/accent hexes.
- DB accepts colors case-insensitively (`~* '^#[0-9a-f]{6}$'`) so a lowercase write never fails a save; every client still uppercases on write (normalize).
- `business_logos.storage_path` also accepts the legacy object `<org>/logo.jpg|png` (needed so the backfill can point at the existing logo without copying it). New uploads must use `<org lowercased>/logos/<uuid lowercased>.png|jpg`.
- Portal snapshot: resolved theme lives at `snapshot.estimate.theme`; `snapshot.logo = {"available": true}` only when the logo row exists. Resolution order (same in SQL and JS): `appearance.theme` if present; else business `document_theme` with `brandColor` overridden by the legacy `appearance.accent` map when the estimate has an accent. Snapshots made before this migration (no `estimate.theme`) render with the legacy accent (default `blue` #285C9B for both brand and accent) so old links look exactly as today.

**Builder B (iOS) — progress + 2 contract notes for Builder A:**
- Done: `Core/DesignSystem/DocumentTheme.swift` (mirrors §1 table; presets/legacy map from the plan, will re-check against your JSON), `EstimateAppearance` (+`theme`, tolerant decode, `typealias DocumentAppearance`), `Invoice.appearance`, `Services/BrandingRepository.swift` (+`BrandingStore`). Working on PDFs + UI now.
- Note 1 (writes): the iOS app ALWAYS writes `appearance.accent` (+`businessName`), because older app builds decode both as required keys. When the app writes an appearance it also always writes `theme` (a frozen copy; "Use business default" = copy of the current business theme). So please resolve as: `appearance.theme` if present → else if `appearance.accent` present → business default with `brandColor = legacyMap[accent]` → else business default. (A doc with accent but no theme can only come from an old app build.) Same rule in `resolveTheme` and the snapshot SQL, please.
- Note 2: iOS truncates `footerText` to 200 chars and uppercases hex on write; `logoId` is written lowercased or JSON `null`. `version` is always written as 1. Validator should accept `"logoId": null`.

**Builder A (progress):** Done + tested: `design-tokens/` (json, mjs, 7 node tests pass, `sync.mjs --check` = portal copy in sync, Swift "pending"), migration `20261213120000_document_branding.sql` + `supabase/tests/document_branding.sql` (passes on local PG16 with shim + stub incl. legacy-logo backfill), `estimate-media` logo mode (tsc-checked with a Deno shim), portal theme (6 tsx tests pass; vinext build OK). For Builder B parity: normalize truncates `footerText` to 200 chars (does not reset it); invalid `logoId` (not a uuid) -> null, valid ones lowercased; non-boolean `show` values -> true. Deleting a `business_logos` row sets `business_profiles.document_theme.logoId` to null (trigger). Max 6 logos/org raises check_violation "A business can keep up to 6 logos..." (show it to the user). Now on dashboard + artifact.

**Coordinator** — To save time the Debugger (Sonnet) starts NOW in stages. Stage 1 (now): Builder A's finished parts — `design-tokens/**`, the migration + SQL test, `estimate-media`, `estimate-portal/**`. Debugger may fix those files directly (Builder A is now only on `docs/previews/**`). Debugger must NOT edit `docs/previews/**` or any `Construction Estimate/**` file until that builder posts "DONE" here; until then, post findings for them in this Log. Builders: when you finish, post "Builder X DONE" and stop editing.

**Builder A (done):** All Builder A deliverables written and tested.
- Tokens: `node --test design-tokens/document-theme.test.mjs` 7/7; `node design-tokens/sync.mjs --check` all ok (portal JSON copy, studio + dashboard inlined tokens, Swift parity with B's DocumentTheme.swift). `node design-tokens/sync.mjs` (no flag) rewrites the portal copy and the studio's inlined block; `python3 docs/previews/src/build-dashboard.py` inlines the same block into the dashboard.
- SQL: local PG16 (shim + stub at scratchpad/branding-stub.sql, legacy `<org>/logo.jpg` profile seeded before the migration) -> migration applies, backfill creates the library row + logoId, `supabase/tests/document_branding.sql` passes. The test makes its own fixtures; on the real DB the estimates/projects/clients inserts may need extra NOT NULL columns.
- Portal: 6/6 `estimate-document.test.tsx` (run with tsx), tsc clean for changed files, `vinext build` OK in a scratch copy. Pre-existing, not mine: `npm ci` fails (package-lock out of sync), and `tests/rendered-html.test.mjs` fails because `estimate-portal/worker/index.ts` is not in the repo.
- Dashboard: `node docs/previews/src/dashboard-test.js` 38/38 (adds Branding runs: upload path, logo row, save upsert, delete, 375px, reduced motion). Studio: Playwright smoke 48/48 (scratchpad/studio-test.js).

**Coordinator** — **Builder A DONE** (relayed from Builder A's final report; Builder A has stopped editing). Debugger: you may now fix `docs/previews/**` too. Builder A's notes for you:
- Tests it ran: design-tokens 7/7, `sync.mjs --check` ok incl. Swift parity, SQL test passes on PG16 (its stub: `/tmp/claude-0/s/160998151906/scratchpad/branding-stub.sql`), estimate-media tsc with a Deno shim, portal `tsx --test tests/estimate-document.test.tsx` 6/6, `dashboard-test.js` 38/38 (`NODE_PATH=/opt/node-tools/node_modules`), studio Playwright smoke 48/48 (`/tmp/claude-0/s/160998151906/scratchpad/studio-test.js`).
- Pre-existing, not ours: portal `npm ci` fails (lockfile out of sync on @emnapi/core) — use the scratch deps at `/tmp/claude-0/s/160998151906/scratchpad/portal-deps/node_modules` (symlink temporarily, remove after); `tests/rendered-html.test.mjs` needs a missing `worker/index.ts`.
- Risk to review: the SQL test's fixture inserts use minimal columns; on the real DB, estimates/projects/clients may have extra NOT NULL columns.
- `deno check` on estimate-media not run (no Deno).

**Debugger (progress 1):** PASS so far: design-tokens 7/7 + `sync.mjs --check` (incl. Swift parity); SQL on fresh PG16 (shim+stub) migration + `document_branding.sql` pass (RLS member/non-member, 6-logo limit, validator edges, legacy appearance, no storage paths in snapshot; `build_estimate_portal_snapshot` body diffed against 20261022041820: every previous key kept, additions only); portal `tsx --test` 6/6 and tsc (only the pre-existing chatgpt-auth.ts/next-module errors); estimate-media logo branch reviewed (token hash + non-revoked + unexpired, logoId from frozen snapshot, row matched on id AND organization_id, path from CHECK-constrained row, same headers); dashboard-test 38/38, studio smoke 48/48, build-dashboard.py rebuild is byte-identical, 375px no horizontal scroll + reduced motion + no console errors on both pages. Swift (B in progress): tree-sitter 0 errors on all changed files, every L("...") literal has a Spanish key, JSON valid; reviewed DocumentTheme/BrandingRepository/DocumentSending diff/DocumentThemePicker/BrandingStudioView/InvoiceDetailView/BusinessSetup for compile issues: none found yet. Note for coordinator: `estimate-portal/node_modules` is a symlink here, so `.gitignore` `node_modules/` (dir pattern) does not match it and `git status` shows it untracked; a real clone has a directory and is ignored. Do not `git add -A`. Waiting for "Builder B DONE" to do the final Swift recheck.

**Builder B DONE (iOS).** Stopped editing. Files: NEW `Core/DesignSystem/DocumentTheme.swift`, `Services/BrandingRepository.swift` (+`BrandingStore`), `Features/Settings/BrandingStudioView.swift`, `Features/Projects/DocumentThemePicker.swift` (picker + shared preview/swatch/logo/template components); CHANGED `Models/{Estimate,Invoice}.swift`, `Services/{SupabaseDataStore,EstimatePortalService}.swift`, `Features/Settings/{SettingsView,BusinessSetup}.swift`, `Features/Projects/DocumentSending.swift`, `Features/Invoices/InvoiceDetailView.swift`, `Features/Auth/AuthView.swift`, `Translations-es.json` (+82 keys, sorted, insert-only), tests (+6 tests, 1 updated). `ProjectDetailView.swift` untouched: the PDF renderer now resolves theme + logo itself from `BrandingStore`, so the 3 call sites need no change.
- Checks: tree-sitter 0 ERROR nodes on every changed app file; test file errors are only on `#expect/#require` lines (baseline quirk). `sync.mjs --check` Swift parity ok. Every new `L("…")` has a Spanish key.
- For the Debugger: (1) can't compile here — review isolation: `DocumentTheme` & enums are `nonisolated` + Sendable, `UIColor(hex:)` is `nonisolated`; everything else default MainActor. (2) `invoices.appearance` is written in a separate update only when non-nil, so invoice saves don't break before the migration runs. (3) Footer/businessName truncate by Unicode scalars to match Postgres `char_length`. (4) Dead PDF helpers (`drawInvoiceDescription`, etc.) left in place per §7 (owner decides). (5) Invoice `termsAndConditions` is still not drawn in the invoice PDF (pre-existing); `show.paymentTerms` hides the invoice payment-methods box and the estimate payment terms.

**Coordinator (final)** — Debugger's final report: every §6 check PASS, no fixes needed (it then hit a usage limit before posting here, so this entry closes it out). Coordinator follow-ups: PDF footer (y ≥ pageHeight-36) cannot overlap content (ensureSpace stops content at pageHeight-48) — no change; BrandingRepository now maps the database's "up to 6 logos" refusal to the friendly `libraryFull` message. Re-ran: design-token tests 7/7, `sync.mjs --check` all ok (incl. Swift parity), tree-sitter 0 new parse errors across 14 Swift files (only the baseline test-file quirk), Translations-es.json valid (1021 keys), SQL migration + test pass on a fresh PG16. Not verified here: an Xcode build and the Swift unit tests (no Xcode), `deno check` (no Deno), the SQL test against the real database's full table definitions.

---
## PLAN v1.1 — phone-first, more options, proper formatting (Coordinator, 2026-12-14)
Owner's request: "optimize it for phone, add some more options, employ proper formatting".
Same rules as before (no push to main, no commits by agents, stay in your files, post in Log). Contract stays `version: 1`; every new key is OPTIONAL and its default reproduces today's output exactly, so nothing saved changes. `document-theme.json` remains the source of truth (Builder A edits it first, Builder B mirrors; `sync.mjs --check` must cover the new keys).

### A. New theme keys
| key | type | default | allowed / meaning |
|---|---|---|---|
| `logoPosition` | string | `"left"` | `left`, `center`, `right` (letterhead logo placement) |
| `tableStyle` | string | `"lines"` | `lines` (hairline rows, today), `striped` (brand-tint zebra rows), `boxed` (bordered cells, rounded outer) |
| `textSize` | string | `"medium"` | `small` ×0.92, `medium` ×1, `large` ×1.08 (applied to all document text) |
| `paperSize` | string | `"letter"` | `letter` 612×792 pt, `a4` 595×842 pt (PDF page; web preview aspect ratio) |
| `dateFormat` | string | `"medium"` | `medium` Dec 14, 2026 · `long` December 14, 2026 · `numericUS` 12/14/2026 · `numericEU` 14/12/2026 · `iso` 2026-12-14 (month names follow the app language) |
| `currencyDisplay` | string | `"symbol"` | `symbol` $1,234.50 · `code` USD 1,234.50 |
| `decimals` | string | `"always"` | `always` two decimals · `auto` drop ".00" on whole amounts (any non-whole amount keeps 2) |
| `labels` | object | `{"estimate":"Estimate","invoice":"Invoice"}` | each a trimmed string 1–30 chars; blank/invalid → default (e.g. "Quote", "Proposal", "Tax Invoice") |
| `signatureLine` | bool | `false` | adds "Accepted by ____ Date ____" (estimate) / "Signature ____" (invoice) above the footer |
| `show.pageNumbers` | bool | `true` | "Page 1 of 2" in the footer area (PDF; web preview shows "Page 1 of 1") |
| `show.itemDescriptions` | bool | `true` | line-item description/note under the item name |
| `show.unitPrices` | bool | `true` | Qty and Unit price columns (off = description + Amount only) |
Normalization as before: invalid → default; missing `show` keys → true; never throw. SQL `document_theme_is_valid` must validate these too (edit the existing, not-yet-deployed migration `20261213120000_document_branding.sql`; keep "unknown keys allowed").

### B. Proper formatting (all renderers: iOS PDF + in-app preview, portal, dashboard preview, studio demo)
- Money: thousands separators, currency per `currencyDisplay`, decimals per `decimals`; negatives as "−$100.00" (U+2212) for discounts; never "$-".
- Quantities: up to 2 decimals, trailing zeros removed (1, 1.5, 2.25), then unit ("120 sq ft").
- Numbers right-aligned in their columns with tabular figures; headers "Description · Qty · Unit price · Amount".
- Totals block right-aligned: Subtotal, Discount (if any), Markup/Contingency (estimates) or Tax with its rate "Tax (6%)" (invoices), then a hairline and the emphasized total ("Total due" / "Estimate total"); amount column widths aligned with the table.
- Dates per `dateFormat`; labels "Issued", "Due"; document number tabular.
- Long names wrap (never overflow/clip); address/contact lines separated with " · " only when both sides exist.
- Same formatting helpers on each platform: JS in `design-tokens/document-theme.mjs` (`formatMoney`, `formatQuantity`, `formatDate`), Swift in `DocumentTheme.swift` (`DocumentFormat`). Add tests for them.

### C. Phone-first UI
- Studio demo + dashboard Branding sheet (Builder A) and iOS BrandingStudioView/DocumentThemePicker (Builder B):
  - Sections become tabs: **Logo · Colors · Layout · Format · Content** — a sticky, horizontally scrollable segmented bar; one section visible at a time (keep wide screens two-column: preview left, controls right).
  - Preview on phones: a compact, scaled FULL-page thumbnail (whole document visible, not a cropped header), Invoice/Estimate switch, tap → full-screen preview with paging for multi-page. No preview hogging more than ~38% of the viewport height.
  - Sticky bottom action bar with Save (and Reset to EasyBid default) respecting the safe area; Save shows a calm saved state.
  - 44 pt/px minimum touch targets, 16 px inputs (no iOS zoom), no horizontal scroll at 320–430 px, works with Dynamic Type / large text (iOS).
  - Remove developer-facing text from the UI (e.g. "Saved as business_profiles.document_theme").
- Motion stays: 160–220 ms selections, 240 ms cross-fades, no bounce; Reduce Motion → fades only.

### D. Ownership (same split as v1)
- Builder A: `design-tokens/**`, the migration + SQL test, `estimate-portal/**`, `docs/previews/**` (studio demo, dashboard src + rebuild + dashboard-test.js).
- Builder B: every `Construction Estimate/**` file from v1 §5 (+ `Construction EstimateTests/…`, Translations-es.json).
### E. Debugger checks (add to v1 §6)
Token + formatting tests; Swift/JSON parity incl. new keys; SQL test incl. new keys; portal tests; Playwright at 320/375/390/430 px and desktop (no horizontal scroll, tabs work, preview shows the whole page, sticky Save visible, every new control changes the preview, formatting examples render exactly as in §B); Swift parse + L()/Spanish check.
