// Tests the Invoice Studio inside the iPhone app preview (easybid-app-preview.html, 402 x 874 pt).
// Usage: node app-invoices-test.js
const { chromium } = require('playwright'); const path = require('path');
const FILE = 'file://' + path.resolve(__dirname, '..', 'easybid-app-preview.html');
const res = []; const check = (n, ok, d = '') => res.push({ n, ok: !!ok, d });
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 600, height: 1000 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto(FILE); await p.waitForTimeout(400);
  const ev = f => p.evaluate(f); const wait = (ms = 700) => p.waitForTimeout(ms);
  const studio = () => p.frames().find(f => f !== p.mainFrame());
  await p.click('[data-jump="Home"]'); await wait(300);
  const c = await ev(() => counts());
  check('Home invoice counts come from the invoices', (await p.textContent('[data-act="invStatus"][data-f="Draft"] b')) === String(c.Draft) && (await p.textContent('[data-act="invStatus"][data-f="Paid"] b')) === String(c.Paid));
  await p.click('[data-act="invStatus"][data-f="Paid"]'); await wait(300);
  check('Paid row opens Invoices filtered to Paid', (await p.$$('.irow')).length === c.Paid && await ev(() => S.overlay === 'invoices' && S.inv.status === 'Paid'));
  await ev(() => { S.inv.status = ''; render(); });
  check('Total and balance due add up', await ev(() => { const t = INVOICES.reduce((s, d) => s + invTotal(d), 0); return document.querySelector('.isum .big').textContent === money(t); }));
  await p.click('[data-act="invSet"][data-k="page"][data-v="1"]'); check('Collected page', (await p.textContent('.isum .lab')) === 'Collected');
  await p.click('[data-act="invSet"][data-k="page"][data-v="0"]');
  await p.click('[data-act="invSearch"]'); await p.type('#invq', 'priya'); await wait(200);
  check('Search keeps focus and filters', await ev(() => document.activeElement.id === 'invq') && (await p.$$('.irow')).length === 1);
  await p.click('[data-act="invSearch"]'); await p.click('[data-act="invMenu"][data-m="period"]');
  check('Period menu lists months', (await p.$$('.imenu button')).length >= 2); await p.click('.imenu button'); 
  // Open an invoice
  await p.click('[data-act="openInvoice"][data-id="INV-1042"]'); await wait(900); const f = studio();
  check('Invoice opens in the studio with its client', (await f.textContent('#docTitle')) === 'INV-1042' && (await f.inputValue('[data-bind="client.name"]')) === 'Daniel Ortiz');
  check('Studio fills the phone (402 x 874) inside the safe areas', await f.evaluate(() => innerWidth === 402 && innerHeight === 874 && Math.round(document.querySelector('.bar').getBoundingClientRect().top) === 62 && Math.round(innerHeight - document.getElementById('dock').getBoundingClientRect().bottom) === 34));
  check('Text and targets use iPhone sizes', await f.evaluate(() => { const fs = s => getComputedStyle(document.querySelector(s)).fontSize; const h = s => document.querySelector(s).getBoundingClientRect().height;
    return fs('.field') === '17px' && fs('#docTitle') === '17px' && fs('.fl') === '15px' && fs('.card h2') === '13px' && h('.field') >= 44 && h('#backBtn') === 44 && h('#sendBtn') === 50; }));
  await f.click('#dock [data-tab="items"]'); await f.fill('[data-i="price"]', '5000'); await f.click('#saveBtn'); await wait(200);
  check('Save updates the list amount', await ev(() => invTotal(INVOICES.find(d => d.id === 'INV-1042')) === 5000));
  await f.click('#sendBtn'); await f.click('#sendBtn'); await wait(400);
  check('Send sheet offers email, text, link and PDF', (await f.$$('#sendSheet [data-sheet]')).length === 5);
  await f.click('[data-sheet="email"]'); await wait(700);
  check('Sending marks it Sent and returns to Invoices', await ev(() => INVOICES.find(d => d.id === 'INV-1042').status === 'Sent' && !S.studio && S.overlay === 'invoices') && (await p.textContent('#apptoast')).includes('Daniel Ortiz'));
  // New invoice from a project
  await p.click('.icreate [data-act="pickProject"]'); await wait(400);
  await p.click('.picker [data-act="newInvoice"][data-id="1"]'); await wait(900);
  const f2 = studio(); await f2.click('#dock [data-tab="items"]'); const items = await f2.$$eval('[data-i="title"]', a => a.map(x => x.value));
  check('Second invoice for a project bills only what is left', items.length === 1 && items[0] === 'Remaining balance', items.join());
  await f2.click('#backBtn'); await wait(600);
  check('Back keeps the new draft in the list', await ev(() => INVOICES.some(d => d.projectId === 1 && d.status === 'Draft')));
  // Project tabs
  await ev(() => { S.overlay = null; S.project = 3; S.ptab = 'Invoices'; render(); });
  check('Project Invoices tab shows estimate, invoiced and left to bill', (await p.$$('.dcard .metric')).length === 3);
  await ev(() => { S.project = 4; S.ptab = 'Estimate'; render(); }); await p.click('[data-act="openEstimate"]'); await wait(900);
  check('Estimate opens in the studio', (await studio().textContent('#docTitle')) === 'EST-47120' && await studio().evaluate(() => state.kind === 'estimate'));
  await studio().click('#backBtn'); await wait(600);
  // Settings → style
  await p.click('[data-jump="Settings"]'); await wait(300); await p.click('[data-act="openStyle"]'); await wait(900);
  const f3 = studio();
  check('Settings opens style only (Style + Preview, Done)', JSON.stringify(await f3.$$eval('#dock button', a => a.map(x => x.textContent))) === '["Style","Preview"]' && await f3.isVisible('#doneBtn') && !(await f3.isVisible('#sendBtn')));
  await f3.click('[data-set="template"][data-val="modern"]'); await f3.click('#doneBtn'); await wait(600);
  await ev(() => { S.overlay = 'invoices'; render(); }); await p.click('[data-act="openInvoice"][data-id="INV-1041"]'); await wait(900);
  check('Style chosen in Settings applies to every invoice', await studio().evaluate(() => state.theme.template === 'modern'));
  await studio().click('#backBtn'); await wait(600);
  // Spanish
  await ev(() => { lang = 'es'; render(); });
  check('Invoices screen is translated', (await p.textContent('.invhead h1')) === 'Facturas');
  await ev(() => { lang = 'en'; render(); });
  check('No horizontal scroll in the app screens', await ev(() => [...document.querySelectorAll('#root .scrollv')].every(e => e.scrollWidth <= e.clientWidth + 1)));
  check('No page errors', errs.length === 0, errs.join(' | '));
  await b.close();
  const bad = res.filter(r => !r.ok); console.log(`${res.length - bad.length}/${res.length} passed`);
  for (const r of res) console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.n}${r.ok ? '' : ' — ' + r.d}`);
  process.exit(bad.length ? 1 : 0);
})();
