# Plan: Invoices tab, clickable clients, tab-bar → editor morph

Owner's request (2026-12-16): clients clickable; a very clear main button to reach invoices
(one of the main tabs); the wallet-style ("Phantom") Invoices screen doesn't match EasyBid's
scheme, fix it; the change from the app's main tab bar to the invoice editor's dock must be a
smooth transformation, not clunky, with the back button as the only way out.

Roles (one comms strand: the Log at the bottom of this file):
- **Manager (Opus, coordinator):** this plan, review, final verification, publish, push.
- **Implementer (Sonnet):** builds §1–§5 in the preview + Swift.
- **Design polisher (Fable):** after the implementer, polishes with the installed design skills
  (impeccable, ui-ux-pro-max, frontend-design, make-interfaces-feel-better, ecc:motion-foundations,
  ecc:motion-patterns, ecc:liquid-glass-design, design-system, ecc:swiftui-patterns).

## Files
- Preview source: `docs/previews/src/app-invoices.js` (invoice views + studio host),
  `docs/previews/src/build-app-preview.py` (idempotent hooks into the app preview; rebuild with
  `python3 docs/previews/src/build-app-preview.py`). Output: `docs/previews/easybid-app-preview.html`.
  Edit the base preview's own markup (TABS, clientsView, tab bar CSS) directly in
  `easybid-app-preview.html` only where it is NOT produced by the build script; anything the build
  script inserts must be changed in the script / `app-invoices.js`, then rebuilt. Make sure a rebuild
  is idempotent (run it twice, diff is empty the second time).
- Editor: `docs/previews/invoice-studio.html` (embedded via iframe, `html.embed`).
- Swift: `Construction Estimate/Features/Home/HomeView.swift` (`BottomTabBar`),
  `Construction Estimate/App/ContentView.swift` (tab switch, cases 0..2),
  `Construction Estimate/Features/Invoices/InvoicesView.swift`,
  `Construction Estimate/Features/Clients/ClientsView.swift`.
- Tests: `docs/previews/src/app-invoices-test.js` (21 checks), `docs/previews/src/invoice-studio-test.js`
  (126 checks). Both must stay green; update selectors where the tab change requires it.

## EasyBid visual scheme (the reference is the Projects tab — match it exactly)
- Pale background as on Projects/Clients; white cards (`.pcard` / `.dcard` look), radii as used there.
- Ink `var(--ink)`, secondary `var(--secondary)`, accent `var(--accent)` (#1D5297 family), navy #0B2E5A.
- SF Pro (`var(--sf)`); large title `.ptitle` at `top:132px` (700 32/38); `topNav()` above it.
- Chips row `.chips` at `top:186px` with counts `<i>`; list in `.scrollv` at `top:244px`, 20px gutters.
- Status pills keep the existing semantic colours (Paid green, Overdue red, Due today amber, etc.).
- No big centred wallet number, no page dots, no gradient all-caps capsule, no period pill on its own row.

## §1 Four main tabs: Home · Projects · Invoices · Clients
- Preview: `TABS` becomes 4 entries; Invoices icon `doc.text.fill`. `S.tab` 0 Home, 1 Projects,
  2 Invoices, 3 Clients. Renderer `[homeView, projectsView, invoicesTab, clientsView][S.tab]()`.
  Every `data-act="tab" data-i="2"` that meant Clients must now be `3`.
- Invoices is a real tab (tab bar stays visible), NOT an overlay. Home "View all" and the
  Draft/Sent/Paid rows switch to tab 2 with that status filter (`invStatus` sets `S.tab=2`).
- Swift: `BottomTabBar` gets 4 items (house.fill Home, folder.fill Projects, doc.text.fill Invoices,
  person.2.fill Clients); `ContentView` routes index 2 → `InvoicesView()` and 3 → `ClientsView()`.
  `InvoicesView` must not hide the tab bar when shown as a tab (keep a back button only when
  pushed, e.g. `init(initialTab:, showsBack: Bool = false)`). All strings through `L()` with
  Spanish entries.
- The jump strip gets "Invoices" pointing at the tab.

## §2 Invoices tab restyled to the EasyBid scheme
Layout top→bottom (same coordinates as Projects):
1. `topNav()` as on other tabs, plus a clear "+ New" control that opens "Choose a project" (existing
   `pickerSheet`). No full-width gradient capsule.
2. `.ptitle` "Invoices" at 132.
3. `.chips` at 186: All · Draft · Scheduled · Sent · Overdue · Paid, each with a count.
4. Scroll area at 244:
   - Summary `.dcard`: three `.metric`s Outstanding / Overdue / Collected (period-aware), and a
     small period menu button in the card header ("All time" / last 12 months).
   - Search field (44pt, rounded, magnifying glass) filtering client / number / title.
   - White invoice cards in the `.pcard` style: number + status pill on the first line,
     client name (17 semibold), project title (secondary), amount, due text.
   - Empty states ("No invoices yet" / "Nothing matches" + "Show all invoices").
- Tapping a card opens the editor exactly as today (`openInvoice`).
- Swift `InvoicesView` gets the same structure (title, chips, summary card with 3 metrics, search,
  card list, toolbar "+" → project picker). Reuse existing design-system colours/fonts; remove the
  wallet header/pager/dots/capsule code that is no longer used.

## §3 Clickable clients → client detail
- Preview: each `.crow` becomes a `<button data-act="openClient" data-i="k">`. New full-screen
  `clientView()` (overlay state `S.client`), same chrome as project detail: back circle, avatar
  (initials, large), name, company, phone/email, three 44pt action buttons Call · Text · Email
  (toast in the preview), metrics Billed / Paid / Outstanding, "Projects" list (tap → openProject),
  "Invoices" list (tap → openInvoice), and a "New invoice" button → picker limited to this client's
  projects (or straight to `newInvoice(pid)` if only one).
- Swift: `ClientsView` rows push a new `ClientDetailView` with the same sections; the existing edit
  sheet moves to an "Edit" toolbar button on the detail screen.

## §4 Smooth tab bar ⇄ editor dock transformation (the key motion)
Goal: it reads as ONE glass bar that transforms, not a page covering another.
- Geometry match: in `invoice-studio.html` embed mode the dock capsule sits at exactly the app
  tab bar's frame (left/right 22, bottom 26, padding 5, buttons 54 high, radius 999, same glass
  material). Test with getBoundingClientRect (±1px).
- Open (≈480ms, ease `cubic-bezier(.32,.72,0,1)`; reduced motion → 150ms crossfade):
  1. App page content (not the tab bar) shifts left 30% and dims slightly.
  2. App tab bar: the capsule stays put; its 4 buttons fade + blur out (opacity 0, blur 4px,
     translateY 6px, 40ms stagger).
  3. Studio page slides in from the right; the studio's dock is NOT part of the slide: it sits on
     the app capsule's exact frame and its 5 buttons stagger in (opacity, translateY 6→0, blur→0,
     40ms stagger, from ~120ms). Net effect: the same capsule, icons morph from 4 app tabs to 5 editor tabs.
  4. The editor's action bar (Save / Preview & Send) rises 12px + fades in after the dock.
- Close only via the back button: exact reverse, ≈420ms.
- Implementation hint: the iframe host slides; the dock inside the iframe counter-translates during
  the slide, OR the iframe dock stays hidden during the slide while a host-level capsule does the
  morph and then hands off. Pick whichever is glitch-free: never two capsules visible, no white
  flash, no layout jump.
- Swift: while the editor is presented, the `BottomTabBar` capsule stays and its items transition
  out (`.opacity` + blur) while the editor's 5 items transition in, sharing the capsule via
  `matchedGeometryEffect(id: "dock")`; `.smooth(duration: 0.45)`; back reverses;
  `accessibilityReduceMotion` → crossfade only.
- References: Material container transform / shared axis (element continuity; standard ≈300ms,
  emphasized ≈450–650ms); Apple HIG tab bars (keep people oriented when the bar changes).

## §5 Tests + screenshots
- Update `app-invoices-test.js`: 4 tabs; Invoices reachable in one tap; chips filter; summary
  metrics; "+ New" → picker; card → editor; client row → client detail; client invoice → editor;
  client "New invoice"; back from editor restores a 4-button tab bar; dock frame equals tab bar frame
  ±1px; a mid-transition sample (~240ms) shows exactly one capsule; no console errors.
- `invoice-studio-test.js` still 126/126.
- Screenshots at 402×874 of the Invoices tab, client detail and 5 frames of the open transition,
  saved under `/tmp/claude-0/s/160998151906/scratchpad/inv-tab/`.

## Don't
- Don't touch any `main` branch; work in `/home/user/easybid-work` on `easybid-branding`. Don't commit or push (manager does).
- Don't change the Home balance card (owner asked for the wallet card there earlier).
- Don't commit `estimate-portal/node_modules`. No secrets.

## Log
- **Manager** — plan written. Implementer (Sonnet) starts §1–§5; Fable polish follows; manager verifies.
- **Implementer** — done: §1 four tabs (preview + Swift BottomTabBar/ContentView; Home rows and "View all" switch to tab 2 via `tabBar.openInvoices`), §2 Invoices tab restyled (chips with counts, summary card with period menu, search, `.pcard`-style invoice cards, `+ New` in the top bar opens the project picker; wallet header/pager/dots/capsule removed in preview and Swift), §3 clickable clients (preview `clientView`, Swift `ClientDetailView` with Edit button, `ProjectActionPickerView(clientId:)`), §4 morph (studio dock on the tab bar frame 22/22/26, host-level `#morphDock` capsule hands off to the editor's own dock; page slides, app shifts 30% and dims; reverse on Back; reduced motion = 150 ms crossfade; no-tab-bar openings, e.g. from a client page, make the capsule rise). Swift: `BottomTabBar(editor: EditorDock?)` morphs items with opacity+blur inside one glass capsule (`matchedGeometryEffect "dock"`, `.smooth(0.45)`, reduce-motion crossfade). Strings in `Translations-es.json` and the preview's ES. tests: app-invoices-test 37/37, invoice-studio-test 126/126; rebuild is idempotent; Swift files parse clean (ClientsView.swift has one pre-existing trailing-comma parse error from the old tree-sitter grammar, unchanged). Screenshots in /tmp/claude-0/s/160998151906/scratchpad/inv-tab/. known gaps: Swift editor has no dock sections yet (nothing sets `tabBar.editorDock`, and the invoice editor is a sheet), so the Swift morph is the capsule API only; no Xcode build was possible; per-item stagger (40 ms) is preview-only.
- **Design polisher (Fable)** — done, not committed. Skills applied: impeccable (polish pass + craft floor; its launcher script is not executable here, so project context was read directly), ui-ux-pro-max, frontend-design, make-interfaces-feel-better, ecc:motion-foundations, ecc:motion-patterns, ecc:liquid-glass-design, design-system, ecc:swiftui-patterns, ecc:accessibility.
  - **Money:** one format everywhere, two decimals. Compact metric rows (Invoices summary, client totals, project Invoices tab) set the cents small so three amounts fit; client project rows no longer drop the cents. Swift: `MoneyText` + `MoneyMetric` in `InvoicesView.swift` replace the per-view formatters (and `formattedTotal`, which ignored the app language) on these screens.
  - **Pink tab bar:** it was an Overdue pill behind the glass, amplified by `saturate(1.8)`. Added a scroll edge under the tab bar (`.tabedge`, the same fog the editor's dock already had; Swift `TabBarScrollEdge` in `ContentView`), so content dissolves before the glass on every tab and row text no longer collides with tab titles.
  - **Transition:** now a push. Editor casts a leading-edge shadow (`html.embed.xfer .app` in `invoice-studio.html`), app page dims to .22 navy, the app's top bar and title fade out in 130 ms and the editor's title/back fade in from 30%, so two headers are never both solid. Capsule: a single selection pill (`.mpill`) glides and resizes from the app tab to the editor section (and back from whichever section is open); outgoing icons leave together in 130 ms, incoming ones blur in with the 40 ms stagger. Timings live in one `MOTION` object; Swift mirrors them in `DockMotion`, with one persistent pill and per-item `DockItemPresence` (stagger is no longer preview-only). Reduced motion: 150 ms fades, no transforms (checked). Fixed a glitch where opening/closing the editor (or typing in search) replayed the list entrance (`#root.still`).
  - **Invoices tab vs Projects:** list cards 14 radius and the same card shadows; search field is a card-style field with an accent focus ring and a 44 pt clear button; period menu and chips keep their look with 44 pt hit areas; empty state uses the tint tile and real buttons (its text was inheriting grey from a `span` rule); secondary text on white is #6C6C75 (4.5:1).
  - **Client detail:** navy gradient avatar, company line, three 64 pt contact tiles (Email greys out without an address), totals card with an overdue note, section counts, invoice rows lead with the project and show number + due text (the client name was repeated on every row; same fix on the project Invoices tab), project rows wrap to two lines and show the price with cents. Clients list avatars use the same blue tint.
  - **Tests:** app-invoices-test 42/42 (5 new checks; the 44 pt action-button check is now "at least 44"), invoice-studio-test 126/126; rebuild idempotent; Swift files parse clean except the pre-existing trailing-comma error in `ClientsView.swift`. New strings: "1 invoice overdue", "%@ invoices overdue" (preview ES + `Translations-es.json`), "Clear search" (preview ES).
  - **Not done:** no Xcode build (Swift is syntax-checked only); the Swift invoice editor is still a sheet and nothing sets `tabBar.editorDock`, so the Swift morph is ready but not wired; the Swift page push (shadow/dim/title cross-fade) is not mirrored for the same reason. Screenshots: /tmp/claude-0/s/160998151906/scratchpad/inv-polish/.
- **Manager** (2026-12-17) — Swift editor wired to the morph. `TabBarVisibility.openInvoiceEditor` pushes `InvoiceDetailView` over the current screen (`ContentView` editor layer; the page behind slides 30% left and dims; `DockMotion.push` = timingCurve(.32,.72,0,1), 0.48 s open / 0.42 s close, crossfade with Reduce Motion). While it is open `tabBar.editorDock` (computed) gives the capsule Details · Items · Payment · Style · Preview; tapping one scrolls the form to that section (Preview shows the client view, or asks for a client). Back (arrow) is the only exit and saves the draft; delete / sent close without a second save. The action button sits on frosted glass above the dock and rises in after it. Opened via `.dockedInvoiceEditor($editingInvoice)` from the Invoices tab, client detail and the project Invoices tab (the bar rises from the bottom where the tab bar was hidden). The render flow's full-screen cover is unchanged. Syntax-checked only (no Xcode).
