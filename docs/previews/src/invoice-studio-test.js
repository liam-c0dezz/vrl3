// Functional test of docs/previews/invoice-studio.html: every control found by the code scan
// is driven in a phone-sized browser and its effect is checked.
// Usage: node invoice-studio-test.js [screenshot-dir]
const { chromium, devices } = require('playwright');
const path = require('path'); const fs = require('fs'); const os = require('os');
const FILE = 'file://' + path.resolve(__dirname, '..', 'invoice-studio.html');
const out = process.argv[2];
const results = []; const check = (area, name, ok, detail = '') => results.push({ area, name, ok: !!ok, detail });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-'));
const png = path.join(tmp, 'logo.png');
fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const txt = path.join(tmp, 'Change-order.pdf'); fs.writeFileSync(txt, 'x'.repeat(2048));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage(); const errors = [];
  p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await p.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await p.goto(FILE); await p.waitForTimeout(400);
  const S = () => p.evaluate(() => JSON.parse(JSON.stringify(state)));
  const tab = async t => { await p.click(`#dock [data-tab="${t}"]`); await p.waitForTimeout(250); };
  const center = sel => p.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), sel);
  const tap = async sel => { await center(sel); await p.waitForTimeout(60); await p.tap(sel); await p.waitForTimeout(120); };
  const type = async (sel, v) => { await center(sel); await p.fill(sel, v); await p.waitForTimeout(80); };
  const preview = async () => { await tab('preview'); return p.innerHTML('#frame'); };

  // ---- Header ----
  await tap('[data-kind="estimate"]'); check('Header', 'Invoice/Estimate switch → Estimate', (await S()).kind === 'estimate' && (await p.textContent('#docTitle')) === 'Estimate');
  await tap('[data-kind="invoice"]'); check('Header', 'Invoice/Estimate switch → Invoice', (await S()).kind === 'invoice');

  // ---- Dock tabs ----
  for (const t of ['details', 'items', 'pay', 'style', 'preview']) { await tab(t); check('Tab bar', `${t} tab opens`, (await S()).tab === t && (await p.getAttribute(`#dock [data-tab="${t}"]`, 'aria-current')) === 'page'); }

  // ---- Details: every bound field ----
  await tab('details');
  const fields = { 'business.name': 'Acme Remodel', 'business.phone': '(555) 222-3333', 'business.license': 'LIC-42', 'business.email': 'a@acme.example', 'business.address': '1 Main St',
    'client.name': 'Sam Lee', 'client.address': '9 Oak Rd', 'client.email': 'sam@example.com', 'client.phone': '(555) 444-5555', 'serviceAddress': '11 Pine Ct', 'doc.title': 'Deck rebuild', 'doc.number': 'INV-7' };
  for (const [k, v] of Object.entries(fields)) {
    await type(`[data-bind="${k}"]`, v);
    const s = await S(); const val = k.startsWith('doc.') ? s.invoice[k.slice(4)] : k.split('.').reduce((o, x) => o[x], s);
    check('Details', `field ${k}`, val === v, val);
  }
  await type('[data-bind="doc.issued"]', '2026-12-01');
  check('Details', 'Issued date also moves the Net 15 due date', (await S()).invoice.dueDate === '2026-12-16', (await S()).invoice.dueDate);
  for (const due of ['On completion', 'Net 30', 'Custom', 'Net 15']) {
    await tap(`[data-set="due"][data-val="${due}"]`);
    const s = await S(); check('Details', `Due: ${due}`, s.invoice.due === due && (due !== 'Net 30' || s.invoice.dueDate === '2026-12-31'), s.invoice.dueDate);
    if (due === 'Custom') { await type('[data-bind="doc.dueDate"]', '2027-01-20'); check('Details', 'Custom due date field', (await S()).invoice.dueDate === '2027-01-20'); }
  }
  // Rich text toolbar
  await center('#rich'); await p.click('#rich'); await p.keyboard.press('ControlOrMeta+A'); await p.keyboard.type('Scope text');
  check('Details', 'Description typing', (await S()).invoice.description.includes('Scope text'));
  // Each format button toggles: press once and the selected text gains (or loses) the format, press again and it flips back.
  for (const [cmd, tag] of [['bold', '<b>'], ['italic', '<i>'], ['insertUnorderedList', '<ul>'], ['insertOrderedList', '<ol>']]) {
    await p.click('#rich'); await p.keyboard.press('ControlOrMeta+A');
    const has0 = (await S()).invoice.description.includes(tag);
    await tap(`[data-cmd="${cmd}"]`); const has1 = (await S()).invoice.description.includes(tag);
    await p.click('#rich'); await p.keyboard.press('ControlOrMeta+A'); await tap(`[data-cmd="${cmd}"]`);
    const has2 = (await S()).invoice.description.includes(tag);
    if (!has1) { await p.click('#rich'); await p.keyboard.press('ControlOrMeta+A'); await tap(`[data-cmd="${cmd}"]`); }
    check('Details', `Toolbar: ${cmd} (on and off)`, has1 !== has0 && has2 !== has1, `${has0}→${has1}→${has2}`);
  }
  await type('[data-bind="doc.terms"]', 'Net terms apply.'); check('Details', 'Terms & conditions', (await S()).invoice.terms === 'Net terms apply.');
  await tap('[data-kind="estimate"]');
  await type('[data-bind="doc.validUntil"]', '2027-02-01'); check('Details (estimate)', 'Valid until', (await S()).estimate.validUntil === '2027-02-01');
  await type('[data-bind="doc.paymentTerms"]', '50/50'); check('Details (estimate)', 'Payment terms', (await S()).estimate.paymentTerms === '50/50');
  await type('[data-bind="doc.exclusions"]', 'Permits'); check('Details (estimate)', 'Not included', (await S()).estimate.exclusions === 'Permits');
  await tap('[data-kind="invoice"]');

  // ---- Items ----
  await tab('items');
  const firstId = (await S()).invoice.items[0].id;
  for (const [k, v] of [['title', 'Framing'], ['note', 'Pressure treated'], ['qty', '2.5'], ['unit', 'hr'], ['price', '80']]) await type(`[data-item="${firstId}"] [data-i="${k}"]`, v);
  let it = (await S()).invoice.items[0];
  check('Items', 'Edit item name/details/qty/unit/price', it.title === 'Framing' && it.note === 'Pressure treated' && it.qty === 2.5 && it.unit === 'hr' && it.price === 80);
  check('Items', 'Item amount line updates', (await p.textContent(`[data-item="${firstId}"] .amt`)).includes('2.5 hr × $80.00') && (await p.textContent(`[data-item="${firstId}"] .amt b`)) === '$200.00');
  const n0 = (await S()).invoice.items.length; await tap('#addItem'); check('Items', 'Add item', (await S()).invoice.items.length === n0 + 1);
  const lastId = (await S()).invoice.items.at(-1).id; await tap(`[data-del="${lastId}"]`); check('Items', 'Delete item', (await S()).invoice.items.length === n0);
  await type('[data-bind="doc.discount"]', '100'); await type('[data-bind="doc.taxPercent"]', '8.25');
  const s1 = await S(); const sub = s1.invoice.items.reduce((a, x) => a + x.qty * x.price, 0); const expect = (sub - 100) * 1.0825;
  const shown = await p.textContent('.totals .r.grand b');
  check('Items', 'Discount + tax update Balance due', shown === '$' + expect.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), `${shown} (expected ${expect.toFixed(2)})`);
  await tap('[data-kind="estimate"]'); await tab('items');
  await type('[data-bind="doc.markupPercent"]', '12'); await type('[data-bind="doc.contingencyPercent"]', '3');
  check('Items (estimate)', 'Markup and contingency', (await S()).estimate.markupPercent === 12 && (await S()).estimate.contingencyPercent === 3);
  await tap('[data-kind="invoice"]');

  // ---- Payment ----
  await tab('pay');
  const pm0 = (await S()).invoice.payments.length; await tap('#addPm'); let s2 = await S();
  check('Payment', 'Add payment method', s2.invoice.payments.length === pm0 + 1);
  const pmId = s2.invoice.payments.at(-1).id;
  await center(`[data-pm="${pmId}"] [data-p="type"]`); await p.selectOption(`[data-pm="${pmId}"] [data-p="type"]`, 'Square');
  await type(`[data-pm="${pmId}"] [data-p="details"]`, 'square.link/acme');
  s2 = await S(); const pmNew = s2.invoice.payments.find(x => x.id === pmId);
  check('Payment', 'Change type and details', pmNew.type === 'Square' && pmNew.details === 'square.link/acme', JSON.stringify(pmNew));
  await tap(`[data-pdel="${pmId}"]`); check('Payment', 'Remove payment method', (await S()).invoice.payments.length === pm0);
  for (const k of ['before', 'after']) { await p.setInputFiles(`[data-render="${k}"]`, png); await p.waitForTimeout(250); }
  s2 = await S(); check('Payment', 'Before & after photo upload', s2.invoice.render.before && s2.invoice.render.after && s2.invoice.render.include);
  await center('[data-bool="doc.render.include"]'); await p.tap('[data-bool="doc.render.include"]'); await p.waitForTimeout(120);
  check('Payment', '"Include with invoice" switch', (await S()).invoice.render.include === false);
  const a0 = (await S()).invoice.attachments.length; await p.setInputFiles('#attIn', txt); await p.waitForTimeout(200);
  check('Payment', 'Add files', (await S()).invoice.attachments.length === a0 + 1);
  const attId = (await S()).invoice.attachments.at(-1).id; await tap(`[data-adel="${attId}"]`);
  check('Payment', 'Remove attachment', (await S()).invoice.attachments.length === a0);
  await tap('[data-kind="estimate"]'); await tab('pay');
  check('Payment (estimate)', 'Estimate shows the terms note instead', (await p.textContent('#editor')).includes('Estimates show your payment terms'));
  await tap('[data-kind="invoice"]');

  // ---- Style ----
  await tab('style');
  await p.setInputFiles('#logoIn', png); await p.waitForTimeout(250);
  let s3 = await S(); const newLogo = s3.logos.at(-1).id;
  check('Style', 'Upload logo (selects it)', s3.logos.length === 2 && s3.theme.logoId === newLogo);
  await tap('[data-logo=""]'); check('Style', 'No logo', (await S()).theme.logoId === null);
  await tap(`[data-logo="${newLogo}"]`); check('Style', 'Pick a logo', (await S()).theme.logoId === newLogo);
  await tap(`[data-ldel="${newLogo}"]`); s3 = await S(); check('Style', 'Delete logo (clears selection)', s3.logos.length === 1 && s3.theme.logoId === null);
  await tap('[data-logo="sample"]');
  const sets = { logoSize: ['small', 'large', 'medium'], logoPosition: ['center', 'right', 'left'], template: ['modern', 'minimal', 'classic'], tableStyle: ['striped', 'boxed', 'lines'],
    font: ['rounded', 'serif', 'system'], textSize: ['small', 'large', 'medium'], density: ['compact', 'comfortable'], paperSize: ['a4', 'letter'],
    dateFormat: ['long', 'numericUS', 'numericEU', 'iso', 'medium'], currencyDisplay: ['code', 'symbol'], decimals: ['auto', 'always'] };
  for (const [k, vals] of Object.entries(sets)) for (const v of vals) {
    await tap(`[data-set="${k}"][data-val="${v}"]`);
    check('Style', `${k} → ${v}`, (await S()).theme[k] === v && (await p.getAttribute(`[data-set="${k}"][data-val="${v}"]`, 'aria-pressed')) === 'true');
  }
  for (const id of ['easybid', 'navy', 'forest', 'graphite', 'terracotta', 'plum', 'teal', 'slate']) {
    await tap(`[data-preset="${id}"]`); const t = (await S()).theme;
    check('Style', `Color preset ${id}`, (await p.getAttribute(`[data-preset="${id}"]`, 'aria-pressed')) === 'true', t.brandColor);
  }
  for (const [k, v] of [['brandColor', '#aa3355'], ['accentColor', '#3355aa']]) {
    await center(`[data-color="${k}"]`); await p.evaluate(([key, val]) => { const el = document.querySelector(`[data-color="${key}"]`); el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, [k, v]);
    await p.waitForTimeout(120); check('Style', `Custom ${k}`, (await S()).theme[k] === v.toUpperCase());
  }
  await type('[data-label="invoice"]', 'Tax Invoice'); await type('[data-label="estimate"]', 'Quote');
  s3 = await S(); check('Style', 'Custom document titles', s3.theme.labels.invoice === 'Tax Invoice' && s3.theme.labels.estimate === 'Quote' && (await p.textContent('#docTitle')) === 'Tax Invoice');
  const bools = ['theme.show.logo', 'theme.show.businessContact', 'theme.show.paymentTerms', 'theme.show.notes', 'theme.show.itemDescriptions', 'theme.show.unitPrices', 'theme.signatureLine', 'theme.show.pageNumbers', 'theme.show.footer'];
  for (const b of bools) {
    const before = (await S()).theme; const get = t => b.split('.').slice(1).reduce((o, x) => o[x], t);
    await center(`[data-bool="${b}"]`); await p.tap(`[data-bool="${b}"]`); await p.waitForTimeout(100);
    const after = get((await S()).theme); check('Style', `Switch ${b.replace('theme.', '')}`, after === !get(before));
    await p.tap(`[data-bool="${b}"]`); await p.waitForTimeout(80);
  }
  await type('[data-bind="theme.footerText"]', 'Licensed & insured');
  check('Style', 'Footer text + counter', (await S()).theme.footerText === 'Licensed & insured' && (await p.textContent('#footCount')) === '18 / 200');

  // ---- Preview reflects the options + zoom ----
  await tap('[data-set="currencyDisplay"][data-val="code"]'); await tap('[data-set="dateFormat"][data-val="iso"]'); await tap('[data-set="tableStyle"][data-val="boxed"]');
  await center('[data-bool="theme.signatureLine"]'); await p.tap('[data-bool="theme.signatureLine"]');
  let html = await preview();
  check('Preview', 'Shows the changed details', html.includes('Acme Remodel') && html.includes('Sam Lee') && html.includes('INV-7') && html.includes('Tax Invoice'));
  check('Preview', 'Shows currency code, ISO dates, boxed table, signature line', /USD \d/.test(html) && html.includes('2026-12-01') && html.includes('tbl-boxed') && html.includes('Signature'));
  check('Preview', 'Discount uses a real minus, tax shows its rate', html.includes('−USD 100') && html.includes('Tax (8.25%)'));
  check('Preview', 'Footer text shown', html.includes('Licensed &amp; insured'));
  await p.tap('#frame'); await p.waitForTimeout(150);
  check('Preview', 'Tap page to zoom', await p.evaluate(() => document.getElementById('frame').classList.contains('zoom')));
  await p.tap('#frame'); await p.waitForTimeout(150);
  check('Preview', 'Tap again to fit', !(await p.evaluate(() => document.getElementById('frame').classList.contains('zoom'))));
  if (out) await p.screenshot({ path: path.join(out, 'scan-preview.png') });

  // ---- Bottom actions ----
  await tab('details'); await tap('#saveBtn');
  check('Actions', 'Save shows "Saved"', (await p.textContent('#toast')) === 'Saved' && (await p.evaluate(() => !!localStorage.getItem('easybid-invoice-studio-v1'))));
  await tap('#sendBtn'); check('Actions', 'Preview & Send opens the preview', (await S()).tab === 'preview');
  await tap('#sendBtn'); check('Actions', 'Preview & Send again prints / saves PDF', (await p.evaluate(() => window.__printed)) === 1);
  await tab('details'); await type('[data-bind="client.name"]', ''); await tap('#sendBtn');
  check('Actions', 'Preview & Send without a client asks for one', (await p.textContent('#toast')).includes('Add a client') && (await S()).tab === 'details');
  await type('[data-bind="client.name"]', 'Sam Lee');
  p.once('dialog', d => d.dismiss()); await tap('#resetBtn');
  check('Actions', 'Reset → Cancel keeps changes', (await S()).business.name === 'Acme Remodel');
  p.once('dialog', d => d.accept()); await tap('#resetBtn');
  check('Actions', 'Reset → OK restores the example', (await S()).business.name === 'Northside Builders' && (await S()).theme.template === 'classic');
  await p.reload(); await p.waitForTimeout(300);
  check('Actions', 'Saved work survives a reload', (await S()).business.name === 'Northside Builders');

  // ---- Keyboard reachability of upload controls (code-scan finding) ----
  await tab('style');
  const focusable = await p.evaluate(() => ['logoIn'].every(id => { const el = document.getElementById(id); el.focus(); return document.activeElement === el; }));
  check('Accessibility', 'Logo upload reachable by keyboard', focusable);
  await tab('pay');
  const focusable2 = await p.evaluate(() => [...document.querySelectorAll('[data-render], #attIn')].every(el => { el.focus(); return document.activeElement === el; }));
  check('Accessibility', 'Photo and file uploads reachable by keyboard', focusable2);
  check('Accessibility', 'All buttons have a name', await p.evaluate(() => [...document.querySelectorAll('button')].every(b => (b.getAttribute('aria-label') || b.textContent).trim().length > 0)));

  // ---- Layout ----
  for (const t of ['details', 'items', 'pay', 'style', 'preview']) { await tab(t); check('Layout', `${t}: no sideways scroll on iPhone`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); }
  check('Errors', 'No page or console errors', errors.length === 0, errors.join(' | '));

  await browser.close(); fs.rmSync(tmp, { recursive: true, force: true });
  const failed = results.filter(r => !r.ok);
  console.log(`${results.length - failed.length}/${results.length} passed`);
  let area = ''; for (const r of results) { if (r.area !== area) { area = r.area; console.log(`\n${area}`); } console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail && !r.ok ? ' — ' + r.detail : ''}`); }
  process.exit(failed.length ? 1 : 0);
})();
