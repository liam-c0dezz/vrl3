// Tests the Invoices tab, client detail and the Invoice Studio inside the iPhone app preview (easybid-app-preview.html, 402 x 874 pt).
// Usage: node app-invoices-test.js
const { chromium } = require('playwright'); const path = require('path');
const FILE = 'file://' + path.resolve(__dirname, '..', 'easybid-app-preview.html');
const res = []; const check = (n, ok, d = '') => res.push({ n, ok: !!ok, d });
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 600, height: 1000 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto(FILE); await p.waitForTimeout(1300);
  const ev = f => p.evaluate(f); const wait = (ms = 700) => p.waitForTimeout(ms);
  const studio = () => p.frames().find(f => f !== p.mainFrame());
  await p.click('[data-jump="Home"]'); await wait(300);
  // ---- four main tabs
  check('Tab bar has four tabs: Home, Projects, Invoices, Clients', JSON.stringify(await p.$$eval('.tabbar button', a => a.map(x => x.textContent.trim()))) === '["Home","Projects","Invoices","Clients"]');
  const c = await ev(() => counts());
  check('Home invoice counts come from the invoices', (await p.textContent('[data-act="invStatus"][data-f="Draft"] b')) === String(c.Draft) && (await p.textContent('[data-act="invStatus"][data-f="Paid"] b')) === String(c.Paid));
  await p.click('[data-act="invStatus"][data-f="Paid"]'); await wait(300);
  check('Home Paid row switches to the Invoices tab filtered to Paid (tab bar stays)', (await p.$$('.icard')).length === c.Paid && await ev(() => S.tab === 2 && !S.overlay && S.inv.status === 'Paid') && (await p.$$('.tabbar button')).length === 4);
  await p.click('.tabbar [data-i="0"]'); await wait(200); await p.click('.tabbar [data-i="2"]'); await wait(300);
  check('Invoices is one tap from any tab', await ev(() => S.tab === 2) && (await p.textContent('.ptitle')) === 'Invoices' && (await p.textContent('.tabbar button.on')).trim() === 'Invoices');
  await ev(() => { S.inv = { period: '', status: '', q: '', menu: '' }; render(); });
  const exp = await ev(() => ['All:' + INVOICES.length, 'Draft:' + INVOICES.filter(d => d.status === 'Draft').length, 'Scheduled:0', 'Sent:' + INVOICES.filter(d => d.status === 'Sent').length, 'Overdue:' + INVOICES.filter(isOverdue).length, 'Paid:' + INVOICES.filter(d => d.status === 'Paid').length]);
  check('Chips: All, Draft, Scheduled, Sent, Overdue, Paid with counts', JSON.stringify(await p.$$eval('.chips .chip', a => a.map(x => x.textContent.replace(/\d+$/, '') + ':' + x.querySelector('i').textContent))) === JSON.stringify(exp), exp.join());
  await p.click('.chip[data-v="Overdue"]'); await wait(200);
  check('Overdue chip filters the list', (await p.$$('.icard')).length === await ev(() => INVOICES.filter(isOverdue).length) && (await p.$$('.icard')).length >= 1);
  await p.click('.chip[data-v=""]'); await wait(200);
  check('Summary shows Outstanding, Overdue and Collected that add up', await ev(() => { const m = [...document.querySelectorAll('.isumm .metric b')].map(x => x.textContent); const s = a => a.reduce((x, d) => x + invTotal(d), 0);
    return m.length === 3 && m[0] === money(s(INVOICES.filter(d => d.status !== 'Paid' && d.status !== 'Draft'))) && m[1] === money(s(INVOICES.filter(isOverdue))) && m[2] === money(s(INVOICES.filter(d => d.status === 'Paid'))); }));
  check('Every amount on the Invoices tab shows two decimals', await ev(() => [...document.querySelectorAll('.isumm .metric b, .icard .p')].every(e => /^\$[\d,]+\.\d{2}$/.test(e.textContent))));
  check('Content fades out under the tab bar (scroll edge), so the glass stays neutral', await ev(() => { const e = document.querySelector('.tabedge'), tb = document.querySelector('#root .tabbar'); return !!e && e.getBoundingClientRect().top < tb.getBoundingClientRect().top && +getComputedStyle(e).zIndex < +getComputedStyle(tb).zIndex; }));
  await p.click('#invq'); await p.type('#invq', 'zzz'); await wait(200);
  check('Search keeps focus and filters (no match shows the empty state)', await ev(() => document.activeElement.id === 'invq') && (await p.$$('.icard')).length === 0 && (await p.$$('.iempty')).length === 1);
  await p.click('.iclear'); await wait(200);
  check('Clear button empties the search and keeps focus', await ev(() => S.inv.q === '' && document.activeElement.id === 'invq' && !document.querySelector('.iclear')) && (await p.$$('.icard')).length > 0);
  await p.fill('#invq', ''); await p.type('#invq', 'ortiz'); await wait(200);
  check('Search finds invoices by client', (await p.$$('.icard')).length === await ev(() => INVOICES.filter(d => projOf(d).client === 'Daniel Ortiz').length));
  await ev(() => { S.inv.q = ''; render(); });
  await p.click('[data-act="invMenu"][data-m="period"]');
  check('Period menu offers All time and Last 12 months', (await p.$$('.imenu button')).length === 2); await p.click('.imenu button'); await wait(100);
  // ---- + New opens the project picker
  await p.click('.topnav .newbtn'); await wait(400);
  check('+ New opens "Choose a project"', await p.isVisible('.picker') && (await p.$$('.picker [data-act="newInvoice"]')).length === 4);
  await p.click('.picker .pkhd [data-act="closePicker"]'); await wait(300);
  // ---- open an invoice: the tab bar morphs into the editor dock
  const bar = await ev(() => { const r = document.querySelector('.tabbar').getBoundingClientRect(), o = document.getElementById('root').getBoundingClientRect(), s = o.width / 402; return { l: (r.left - o.left) / s, t: (r.top - o.top) / s, w: r.width / s, h: r.height / s }; });
  await p.click('[data-act="openInvoice"][data-id="INV-1042"]'); await wait(240);
  check('Mid-transition (~240 ms) shows exactly one capsule', await ev(() => { const vis = e => e && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none';
    const n = [document.querySelector('#root .tabbar'), document.getElementById('morphDock'), studioFrame.contentDocument.getElementById('dock')].filter(vis).length; return n === 1; }));
  check('Mid-transition the capsule carries one selection pill and the editor casts a leading-edge shadow', await ev(() => document.querySelectorAll('#morphDock .mpill').length === 1 && [...document.querySelectorAll('#morphDock .mg button')].every(b => getComputedStyle(b).backgroundColor === 'rgba(0, 0, 0, 0)') && getComputedStyle(studioFrame.contentDocument.querySelector('.app')).boxShadow !== 'none'));
  await wait(900); const f = studio();
  check('Invoice opens in the studio with its client', (await f.textContent('#docTitle')) === 'INV-1042' && (await f.inputValue('[data-bind="client.name"]')) === 'Daniel Ortiz');
  const dk = await f.evaluate(() => { const r = document.getElementById('dock').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height, v: getComputedStyle(document.getElementById('dock')).visibility }; });
  check('Editor dock sits exactly on the tab bar frame (+-1 px) and is shown once settled', Math.abs(dk.l - bar.l) <= 1 && Math.abs(dk.t - bar.t) <= 1 && Math.abs(dk.w - bar.w) <= 1 && Math.abs(dk.h - bar.h) <= 1 && dk.v === 'visible', JSON.stringify({ dk, bar }));
  check('Studio fills the phone (402 x 874) inside the safe areas', await f.evaluate(() => innerWidth === 402 && innerHeight === 874 && Math.round(document.querySelector('.bar').getBoundingClientRect().top) === 62 && Math.round(innerHeight - document.getElementById('dock').getBoundingClientRect().bottom) === 26));
  check('Text and targets use iPhone sizes', await f.evaluate(() => { const fs = s => getComputedStyle(document.querySelector(s)).fontSize; const h = s => document.querySelector(s).getBoundingClientRect().height;
    return fs('.field') === '17px' && fs('#docTitle') === '17px' && fs('.fl') === '15px' && fs('.card h2') === '13px' && h('.field') >= 44 && h('#backBtn') === 44 && h('#sendBtn') === 50; }));
  await f.click('#dock [data-tab="items"]'); await f.fill('[data-i="price"]', '5000'); await f.click('#saveBtn'); await wait(200);
  check('Save updates the list amount', await ev(() => invTotal(INVOICES.find(d => d.id === 'INV-1042')) === 5000));
  await f.click('#sendBtn'); await f.click('#sendBtn'); await wait(400);
  check('Send sheet offers email, text, link and PDF', (await f.$$('#sendSheet [data-sheet]')).length === 5);
  await f.click('[data-sheet="email"]'); await wait(1100);
  check('Sending marks it Sent and returns to the Invoices tab', await ev(() => INVOICES.find(d => d.id === 'INV-1042').status === 'Sent' && !S.studio && S.tab === 2) && (await p.textContent('#apptoast')).includes('Daniel Ortiz'));
  check('After the editor closes the tab bar is back with four buttons and no leftover capsule', (await p.$$('.tabbar button')).length === 4 && await ev(() => getComputedStyle(document.querySelector('#root .tabbar')).visibility === 'visible' && getComputedStyle(document.getElementById('morphDock')).display === 'none' && !document.getElementById('studioHost').classList.contains('on') && !document.getElementById('root').classList.contains('xshift')));
  // new invoice from a project via + New
  await p.click('.topnav .newbtn'); await wait(400);
  await p.click('.picker [data-act="newInvoice"][data-id="1"]'); await wait(1100);
  const f2 = studio(); await f2.click('#dock [data-tab="items"]'); const items = await f2.$$eval('[data-i="title"]', a => a.map(x => x.value));
  check('Second invoice for a project bills only what is left', items.length === 1 && items[0] === 'Remaining balance', items.join());
  await f2.click('#backBtn'); await wait(900);
  check('Back keeps the new draft in the list', await ev(() => INVOICES.some(d => d.projectId === 1 && d.status === 'Draft')));
  // ---- clients
  await p.click('.tabbar [data-i="3"]'); await wait(300);
  check('Clients tab lists clients as buttons', (await p.$$('button.crow')).length === 4);
  await p.click('button.crow[data-i="1"]'); await wait(500);
  check('Client row opens client detail (name, Call/Text/Email, metrics, projects, invoices)', (await p.textContent('.cname')) === 'Daniel Ortiz' && (await p.$$('.cact')).length === 3 && (await p.$$('.clientscr .dcard .metric')).length === 3 && (await p.$$('.clientscr [data-act="openProject"]')).length === 1 && (await p.$$('.clientscr [data-act="openInvoice"]')).length === await ev(() => INVOICES.filter(d => projOf(d).client === 'Daniel Ortiz').length));
  check('Client action buttons are at least 44 pt high', await ev(() => [...document.querySelectorAll('.cact')].every(e => Math.round(e.getBoundingClientRect().height / (document.getElementById('root').getBoundingClientRect().width / 402)) >= 44)));
  check('Client page amounts all show two decimals', await ev(() => [...document.querySelectorAll('.clientscr .metric b, .clientscr .iamt b')].every(e => /^\$[\d,]+\.\d{2}$/.test(e.textContent))));
  await p.click('[data-act="clientAct"][data-k="call"]'); await wait(150);
  check('Call shows a toast in the preview', (await p.textContent('#apptoast')).includes('Daniel Ortiz'));
  await p.click('.clientscr [data-act="openInvoice"][data-id="INV-1040"]'); await wait(1100);
  check('Client invoice opens in the editor (no tab bar underneath, dock rises)', (await studio().textContent('#docTitle')) === 'INV-1040');
  await studio().click('#backBtn'); await wait(900);
  check('Back from the editor returns to the client detail', await ev(() => S.client === 1 && !S.studio) && (await p.$$('.cname')).length === 1);
  const before = await ev(() => INVOICES.length);
  await p.click('[data-act="newClientInvoice"]'); await wait(1100);
  check('Client "New invoice" with one project goes straight to the editor', (await ev(() => INVOICES.length)) === before + 1 && await ev(() => S.studio === 'Invoice editor'));
  await studio().click('#backBtn'); await wait(900);
  await p.click('[data-act="closeClient"]'); await wait(300);
  check('Client detail closes back to the Clients tab', await ev(() => S.client === null && S.tab === 3));
  // ---- project tabs
  await ev(() => { S.overlay = null; S.project = 3; S.ptab = 'Invoices'; render(); });
  check('Project Invoices tab shows estimate, invoiced and left to bill', (await p.$$('.dcard .metric')).length === 3);
  await ev(() => { S.project = 4; S.ptab = 'Estimate'; render(); }); await p.click('[data-act="openEstimate"]'); await wait(1100);
  check('Estimate opens in the studio', (await studio().textContent('#docTitle')) === 'EST-47120' && await studio().evaluate(() => state.kind === 'estimate'));
  await studio().click('#backBtn'); await wait(900);
  // Settings -> style
  await ev(() => { S.project = null; render(); });
  await p.click('[data-jump="Settings"]'); await wait(300); await p.click('[data-act="openStyle"]'); await wait(1100);
  const f3 = studio();
  check('Settings opens style only (Style + Preview, Done)', JSON.stringify(await f3.$$eval('#dock button', a => a.map(x => x.textContent))) === '["Style","Preview"]' && await f3.isVisible('#doneBtn') && !(await f3.isVisible('#sendBtn')));
  await f3.click('[data-set="template"][data-val="modern"]'); await f3.click('#doneBtn'); await wait(900);
  await ev(() => { S.overlay = null; S.project = null; S.tab = 2; render(); }); await p.click('[data-act="openInvoice"][data-id="INV-1041"]'); await wait(1100);
  check('Style chosen in Settings applies to every invoice', await studio().evaluate(() => state.theme.template === 'modern'));
  await studio().click('#backBtn'); await wait(900);
  // Spanish
  await ev(() => { lang = 'es'; render(); });
  check('Invoices tab is translated', (await p.textContent('.ptitle')) === 'Facturas' && (await p.textContent('.tabbar button.on')).trim() === 'Facturas');
  await ev(() => { lang = 'en'; render(); });
  check('No horizontal scroll in the app screens', await ev(() => [...document.querySelectorAll('#root .scrollv')].every(e => e.scrollWidth <= e.clientWidth + 1)));
  check('No page errors', errs.length === 0, errs.join(' | '));
  await b.close();
  const bad = res.filter(r => !r.ok); console.log(`${res.length - bad.length}/${res.length} passed`);
  for (const r of res) console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.n}${r.ok ? '' : ' — ' + r.d}`);
  process.exit(bad.length ? 1 : 0);
})();
