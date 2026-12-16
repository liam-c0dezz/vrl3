#!/usr/bin/env python3
"""Puts the Invoice Studio into the iPhone app preview.

  python3 docs/previews/src/build-app-preview.py

Edits docs/previews/easybid-app-preview.html in place. Safe to run again: every inserted part sits
between markers and is replaced, so the preview always carries the current invoice-studio.html and
src/app-invoices.js. One-time hook edits (state, buttons, tabs) are only applied if not already there.
"""
import base64, pathlib, re

HERE = pathlib.Path(__file__).resolve().parent
PREVIEW = HERE.parent / "easybid-app-preview.html"
STUDIO = HERE.parent / "invoice-studio.html"
APPJS = HERE / "app-invoices.js"

CSS = r"""
/* ===== Invoices, client detail and the Invoice Studio host (sizes are iPhone points: 1 px here = 1 pt) =====
   Tokens used here come from the app (:root): --ink, --secondary, --accent, --dark, --light, --pill, --badge, --border.
   Local additions: --sec2 is secondary text that still reads 4.5:1 on white; --tint is the accent wash behind icons and quiet buttons. */
#root{--sec2:#6C6C75;--tint:rgba(29,82,151,.08);--card-shadow:inset 0 0 0 .5px rgba(0,0,0,.06),0 2px 8px rgba(0,0,0,.04);--ease-out:cubic-bezier(.2,.9,.25,1)}
/* Scroll edge under the floating tab bar (the editor's dock has the same one): content dissolves before it reaches the glass,
   so nothing coloured (an Overdue pill, a green amount) tints the bar and labels never collide with the tab titles. */
.tabedge{position:absolute;left:0;right:0;bottom:0;height:126px;z-index:6;pointer-events:none;background:linear-gradient(rgba(236,242,251,0),rgba(236,242,251,.82) 30px,rgba(236,242,251,.95));-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);-webkit-mask-image:linear-gradient(transparent,#000 30px);mask-image:linear-gradient(transparent,#000 30px)}
.tabbar button:focus-visible{outline-offset:-3px}
/* Touch targets: chips are 38 pt and the period menu 32 pt tall, the tappable area is 44 pt */
.chip,.pmenu{position:relative}
.chip::after{content:"";position:absolute;inset:-3px 0}
.pmenu::after{content:"";position:absolute;inset:-6px -4px}
.chip{transition:background-color .18s,box-shadow .18s,color .18s}
.chip:active{transform:scale(.96)}
.pcard,.crow{transition:transform .28s var(--ease-out)}
.pcard:active,.crow:active{transform:scale(.98);transition-duration:.09s}
.crow .av{background:var(--tint);color:var(--accent);font-weight:600}
/* Compact money metrics (Invoices summary, client page, project Invoices tab): two decimals, cents set small */
.mrow{display:flex;gap:10px}
.mrow .metric b{margin-top:4px;font:700 18px/22px var(--sf);letter-spacing:-.3px}
.mrow .metric b small{font:600 12px/1 var(--sf);letter-spacing:0;opacity:.6}
.mrow .metric span{line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pmenu{display:flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:999px;background:var(--pill);font:500 14px/18px var(--sf);color:var(--ink)!important;transition:background-color .18s}
.pmenu:active,.pmenu[aria-expanded="true"]{background:var(--badge)}
.pmenu svg{color:var(--secondary);transition:transform .22s var(--ease-out)}
.pmenu[aria-expanded="true"] svg{transform:rotate(180deg)}
.isumm{padding:18px;display:flex;flex-direction:column;gap:14px;position:relative}
.ish{display:flex;justify-content:space-between;align-items:center}
.ish>b{font:600 17px/22px var(--sf);color:var(--ink)}
.isearch{display:flex;align-items:center;gap:8px;height:44px;padding:0 14px;border-radius:12px;background:#fff;box-shadow:var(--card-shadow);color:var(--sec2);transition:box-shadow .18s}
.isearch:focus-within{box-shadow:inset 0 0 0 1.5px var(--accent),0 0 0 4px rgba(29,82,151,.14)}
.isearch input{flex:1;min-width:0;height:44px;border:0;outline:none;background:none;font:400 17px/22px var(--sf);letter-spacing:-.41px;color:var(--ink);caret-color:var(--accent)}
.isearch input:focus-visible{outline:none}
.isearch input::placeholder{color:var(--sec2);opacity:1}
.isearch input::-webkit-search-cancel-button{display:none}
.isearch input::selection{background:rgba(29,82,151,.2)}
.iclear{flex:none;width:44px;height:44px;margin-right:-14px;display:grid;place-items:center}
.iclear svg{box-sizing:border-box;width:18px;height:18px;padding:4.5px;border-radius:50%;background:var(--muted);color:#fff}
.icard{animation:rowin .32s var(--ease-out) both}
.icard .num{min-height:21px}
.icard .t{font:600 17px/22px var(--sf);letter-spacing:-.2px}
.icard .pt{font:400 14px/19px var(--sf);color:var(--sec2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.icard .bot{display:flex;justify-content:space-between;align-items:baseline;gap:10px;margin-top:4px}
.icard .p{padding-bottom:0;letter-spacing:-.2px}
.icard .due{font:500 13px/18px var(--sf);white-space:nowrap}
/* Client detail: white header like the project page, navy avatar, three contact tiles */
.cbar{position:absolute;top:62px;left:0;right:0;height:64px;display:flex;align-items:center;padding:8px 20px 12px;background:#fff}
.chead{background:#fff;padding:4px 20px 20px;display:flex;flex-direction:column;align-items:center;gap:3px;text-align:center;box-shadow:0 .5px 0 rgba(0,0,0,.08)}
.cav{width:76px;height:76px;border-radius:50%;background:linear-gradient(145deg,var(--dark),var(--accent));color:#fff;display:grid;place-items:center;font:600 27px var(--sf);letter-spacing:.5px;margin-bottom:10px;box-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 12px 22px -14px rgba(11,46,90,.7)}
.cname{font:700 26px/32px var(--sf);letter-spacing:-.3px;color:var(--ink);text-wrap:balance}
.ccomp{font:500 15px/20px var(--sf);color:var(--itemText)}
.csub{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:2px 8px;font:400 14px/19px var(--sf);color:var(--sec2);overflow-wrap:anywhere}
.csub i{width:3px;height:3px;border-radius:50%;background:var(--muted)}
.cacts{display:flex;gap:10px;width:100%;margin-top:16px}
.cact{flex:1;min-width:0;height:64px;border-radius:14px;background:var(--tint);color:var(--accent)!important;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;font:600 13px/16px var(--sf)}
.cact .cai{display:grid;place-items:center;height:20px}
.cact[data-off]{background:var(--pill);color:var(--muted)!important}
.cnote{display:flex;align-items:center;gap:6px;padding-top:12px;border-top:.5px solid var(--badge);font:500 13px/18px var(--sf);color:#B42318}
.cnone{padding:18px;color:var(--sec2);font:400 15px/20px var(--sf)}
.cnew{height:50px;border-radius:999px;padding:0 22px;font:600 17px var(--sf);justify-content:center;gap:8px;box-shadow:inset 0 1px 0 rgba(255,255,255,.25),0 10px 20px -12px rgba(29,82,151,.6)}
.hcount{display:inline-grid;place-items:center;min-width:22px;height:22px;margin-left:8px;padding:0 6px;border-radius:11px;background:rgba(60,60,67,.08);font:600 12px/1 var(--sf);font-style:normal;color:var(--sec2);vertical-align:2px}
/* Editor host: transparent so the app stays visible while the editor is pushed in. Tab bar <-> dock morph: see xferIn / xferOut. */
.studiohost{position:absolute;inset:0;z-index:80;background:transparent;visibility:hidden}
.studiohost.on{visibility:visible}
.studiohost.busy{pointer-events:none}
.studiohost iframe{display:block;width:100%;height:100%;border:0;background:transparent;color-scheme:light}
.appdim{position:absolute;inset:0;z-index:79;background:rgba(11,46,90,.22);pointer-events:none;opacity:0;visibility:hidden}
.appdim.show{visibility:visible}.appdim.on{opacity:1}
#root.morphing .tabbar{visibility:hidden}
#root.xshift{transform:translateX(-30%)}
.mdock{display:none;height:64px;z-index:85;pointer-events:none}
.mdock.on{display:block}
.mdock .mpill{position:absolute;left:0;top:5px;height:54px;border-radius:999px;background:rgba(255,255,255,.75);box-shadow:0 6px 14px -6px rgba(11,46,90,.25);will-change:transform,width}
.mdock .mg{position:absolute;inset:5px;display:flex;gap:4px}
.mdock .mg button{flex:1 1 0;min-width:0;height:54px;transition:none;background:none!important;box-shadow:none!important;will-change:transform,opacity,filter}
.mdock button.on svg{animation:none}
.mdock .b button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font:600 10px/12px var(--sf);letter-spacing:.1px;color:#4D4D54!important}
.mdock .b button svg{width:24px;height:24px}
.mdock .b button[aria-current="page"]{color:var(--accent)!important}
.imenu{position:absolute;z-index:6;min-width:220px;padding:6px 0;border-radius:14px;background:rgba(250,250,252,.94);-webkit-backdrop-filter:blur(30px) saturate(1.8);backdrop-filter:blur(30px) saturate(1.8);box-shadow:0 18px 50px -12px rgba(11,46,90,.35),inset 0 0 0 .5px rgba(0,0,0,.06);animation:menuin .22s var(--ease-out);transform-origin:top right}
.imenu button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 16px;font:400 17px/22px var(--sf);letter-spacing:-.41px;color:var(--ink);text-align:left}
.imenu button:active{background:rgba(60,60,67,.08)}
.imenu button svg{color:var(--accent)}
.imenu button i{width:14px;flex:none}
.imenu button+button{border-top:.5px solid rgba(60,60,67,.18)}
@keyframes menuin{from{opacity:0;transform:scale(.92)}}
.menucatch{position:absolute;inset:0;z-index:5}
.ilist{background:#fff;border-radius:14px;overflow:hidden;box-shadow:var(--card-shadow)}
.irow{display:flex;align-items:center;gap:14px;width:100%;min-height:72px;padding:14px 16px;text-align:left;position:relative;animation:rowin .32s var(--ease-out) both}
.irow+.irow::before{content:"";position:absolute;top:0;left:74px;right:0;height:.5px;background:rgba(60,60,67,.18)}
.irow:active{background:rgba(29,82,151,.05)}
.irow:focus-visible{outline-offset:-3px;border-radius:14px}
@keyframes rowin{from{opacity:0;transform:translateY(6px)}}
.iic{width:44px;height:44px;border-radius:12px;flex:none;display:grid;place-items:center;background:var(--tint);color:var(--accent)}
.inm{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.inm b{font:600 16px/21px var(--sf);color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.inm b.wrap2{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.inm span{font:400 13px/18px var(--sf);color:var(--sec2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.iamt{display:flex;flex-direction:column;align-items:flex-end;gap:5px;flex:none}
.iamt b{font:600 16px/21px var(--sf);color:var(--ink);font-variant-numeric:tabular-nums}
.ichev{flex:none;margin-left:-6px;color:var(--muted);display:grid}
.ipill{padding:3px 8px;border-radius:999px;font:600 11.5px/15px var(--sf);white-space:nowrap}
.iempty{display:flex;flex-direction:column;align-items:center;gap:6px;padding:30px 24px 26px;text-align:center;background:#fff;border-radius:14px;box-shadow:var(--card-shadow)}
.iempty .ie{width:52px;height:52px;margin-bottom:8px;border-radius:14px;display:grid;place-items:center;color:var(--accent);background:var(--tint)}
.iempty>b{font:600 17px/22px var(--sf);color:var(--ink)}
.iempty>span{max-width:270px;font:400 14px/19px var(--sf);color:var(--sec2);text-wrap:balance}
.iempty button{display:inline-flex;align-items:center;gap:6px;height:44px;margin-top:12px;padding:0 20px;border-radius:999px;background:var(--accent);color:#fff!important;font:600 15px/20px var(--sf)}
.iempty button[data-act="invReset"]{background:var(--tint);color:var(--accent)!important}
.picker{padding-bottom:34px}
.picker .grab{width:36px;height:5px;border-radius:3px;background:rgba(60,60,67,.3);margin:6px auto 0}
.pkhd{display:flex;align-items:center;justify-content:space-between;padding:12px 20px 0}
.pkhd b{font:600 22px/28px var(--sf);letter-spacing:-.26px}
.pksub{margin:4px 20px 14px;font:400 15px/20px var(--sf);color:var(--sec2)}
.estcard{cursor:pointer}
.estcard:active{transform:scale(.98)}
.setrow{display:flex;align-items:center;gap:12px;width:100%;text-align:left}
.apptoast{position:absolute;left:50%;bottom:112px;z-index:90;transform:translate(-50%,16px);opacity:0;padding:12px 18px;border-radius:999px;background:rgba(20,20,25,.88);color:#fff;font:600 15px/20px var(--sf);white-space:nowrap;max-width:calc(100% - 40px);overflow:hidden;text-overflow:ellipsis;pointer-events:none;transition:opacity .24s,transform .24s var(--ease-out)}
.apptoast.on{opacity:1;transform:translate(-50%,0)}
/* Re-rendering the same screen (typing in search, opening the editor) must not replay the list entrance */
#root.still .irow,#root.still .icard{animation:none}
@media (prefers-reduced-motion: reduce){.irow,.icard,.imenu{animation:none}.pcard:active,.crow:active,.chip:active{transform:none}}
"""

ES = r"""
Object.assign(ES,{"Invoices":"Facturas","Back":"Atrás","All time":"Todo el tiempo","Choose period":"Elegir período","Total":"Total","Balance due":"Saldo pendiente",
"Collected":"Cobrado","1 paid invoice":"1 factura pagada","%@ paid invoices":"%@ facturas pagadas","Close search":"Cerrar búsqueda","Search invoices":"Buscar facturas",
"Show collected":"Ver cobrado","Show total":"Ver total","Filter by status":"Filtrar por estado","All statuses":"Todos los estados","Scheduled":"Programada",
"Search client or invoice number":"Buscar cliente o número de factura","No matching invoices":"No hay facturas que coincidan","No invoices yet":"Aún no hay facturas",
"Try a different period, status or search.":"Prueba otro período, estado o búsqueda.","Create an invoice from a project and it will appear here.":"Crea una factura desde un proyecto y aparecerá aquí.",
"Show all invoices":"Ver todas las facturas","Create invoice":"Crear factura","Choose a project":"Elige un proyecto","Close":"Cerrar",
"The invoice starts from the project's estimate.":"La factura parte del presupuesto del proyecto.","Due today":"Vence hoy","Overdue":"Vencida","Due %@":"Vence %@",
"New invoice":"Nueva factura","Create from estimate":"Crear desde el presupuesto","Invoiced":"Facturado","Left to bill":"Por facturar","Open estimate":"Abrir presupuesto",
"Invoice & estimate style":"Estilo de facturas y presupuestos","Link copied":"Enlace copiado","Texted to %@":"Enviada por mensaje a %@","Emailed to %@":"Enviada por correo a %@",
"client":"cliente","%@ of %@ already invoiced":"%@ de %@ ya facturado","Remaining balance":"Saldo restante","Invoice editor":"Editor de facturas","Document style":"Estilo de documentos","Estimate editor":"Editor de presupuestos","Summary":"Resumen","Last 12 months":"Últimos 12 meses","Issued %@":"Emitida %@","1 day overdue":"Vencida hace 1 día","%@ days overdue":"Vencida hace %@ días","Nothing matches":"Nada coincide","Try a different status, period or search.":"Prueba otro estado, período o búsqueda.","Call":"Llamar","No projects yet":"Aún no hay proyectos","Calling %@":"Llamando a %@","Texting %@":"Escribiendo a %@","Emailing %@":"Escribiendo a %@","No email on file":"Sin correo registrado","Clear search":"Borrar búsqueda","1 invoice overdue":"1 factura vencida","%@ invoices overdue":"%@ facturas vencidas"});
"""

def between(s, start, end, body):
    if start in s:
        i, j = s.index(start), s.index(end) + len(end)
        return s[:i] + start + body + end + s[j:]
    return None

def once(s, old, new, done_marker):
    if done_marker in s:
        return s
    assert s.count(old) == 1, ("hook not found or not unique", old[:80])
    return s.replace(old, new)

s = PREVIEW.read_text()
studio_b64 = base64.b64encode(STUDIO.read_bytes()).decode()
js = APPJS.read_text() + ES

# Inserted blocks (replaced on every run)
blk = between(s, "/*<<INVOICES-CSS*/", "/*INVOICES-CSS>>*/", CSS)
s = blk if blk else s.replace("</style>\n</head>\n<body>", "</style>\n<style id=\"invoices\">/*<<INVOICES-CSS*/" + CSS + "/*INVOICES-CSS>>*/</style>\n</head>\n<body>", 1)
assert "/*<<INVOICES-CSS*/" in s, "CSS hook missing"
blk = between(s, "/*<<INVOICES-JS*/", "/*INVOICES-JS>>*/", "\n" + js)
s = blk if blk else s.replace("function renderApp(){", "/*<<INVOICES-JS*/\n" + js + "/*INVOICES-JS>>*/\nfunction renderApp(){", 1)
blk = between(s, '<script type="text/plain" id="studioSrc">', "</script><!--/studioSrc-->", studio_b64)
s = blk if blk else s.replace("</body>", '<script type="text/plain" id="studioSrc">' + studio_b64 + "</script><!--/studioSrc-->\n</body>", 1)

# One-time hooks into the existing app screens
s = once(s, '<div id="root" class="screen"></div>', '<div id="root" class="screen"></div><div id="studioHost" class="studiohost" aria-hidden="true"></div><div class="apptoast" id="apptoast" role="status" aria-live="polite"></div>', 'id="studioHost"')
s = once(s, 'gsOpen:true,overlay:null};', 'gsOpen:true,overlay:null,picker:false,studio:null,pickerClient:null,client:null,studio:null,inv:{period:"",status:"",q:"",menu:""}};', "pickerClient:null")
s = once(s, '  if(S.project) html+=detailView();', '  if(S.client!=null) html+=clientView();\n  if(S.project) html+=detailView();', 'html+=clientView()')
s = once(s, '  if(S.overlay==="help") html+=helpSheet();\n  return html;', '  if(S.overlay==="help") html+=helpSheet();\n  if(S.picker) html+=pickerSheet();\n  return html;', "html+=pickerSheet()")
# Home: Invoice quick action, Invoices section and its status rows
s = once(s, '["doc.plaintext.fill","Invoice","openProject",\' data-id="2" data-pt="Invoices"\']', '["doc.plaintext.fill","Invoice","pickProject",""]', '"Invoice","pickProject"')
s = once(s, '''<span class="h20">${t("Invoices")}</span><button type="button" class="viewall" data-act="tab" data-i="1">${t("View all")}</button></div>
      <div class="stack" style="gap:10px">${status("doc.text","Draft",1)}${status("paperplane","Sent",2)}${status("checkmark.circle","Paid",4)}</div>''',
 '''<span class="h20">${t("Invoices")}</span><button type="button" class="viewall" data-act="invStatus" data-f="">${t("View all")}</button></div>
      <div class="stack" style="gap:10px">${(()=>{const c=counts();return [["doc.text","Draft"],["paperplane","Sent"],["checkmark.circle","Paid"]].map(([ic,l])=>status(ic,l,c[l]).replace('data-act="tab" data-i="1"',`data-act="invStatus" data-f="${l}"`)).join("")})()}</div>''', 'data-act="invStatus" data-f=""')
# Project: next-action button, Estimate and Invoices tabs
s = once(s, 'action?`<button type="button" class="actbtn">${S_(action[1],13)}${t(action[0])}</button>`', 'action?`<button type="button" class="actbtn press" data-act="${si===2?"newInvoice":"openEstimate"}" data-id="${p.id}">${S_(action[1],13)}${t(action[0])}</button>`', 'data-act="${si===2?"newInvoice":"openEstimate"}"')
s = re.sub(r'    if\(S\.ptab==="Estimate"\)\{\n      body=`<div class="dcard"[^\n]*\n[^\n]*</div></div>`;\n    \}', '    if(S.ptab==="Estimate"){\n      body=projEstimateBody(p);\n    } else if(S.ptab==="Invoices"){\n      body=projInvoicesBody(p);\n    }', s, count=1)
assert "body=projInvoicesBody(p);" in s, "project tab hook missing"
# Settings: document style row under Business
s = once(s, '${row(t("Business details"),undefined,"blue")}', '${row(t("Business details"),undefined,"blue")}<button type="button" class="lrow blue setrow" data-act="openStyle"><span style="flex:1">${t("Invoice & estimate style")}</span><span style="color:#C4C4C7">${S_("chevron.right",13)}</span></button>', 'data-act="openStyle"')
# Actions
s = once(s, '''  else if(a==="close"){ S.overlay=null; }
  else return;''', '''  else if(a==="close"){ S.overlay=null; S.inv.menu=""; }
  else if(a==="invStatus"){ S.tab=2; S.project=null; S.client=null; S.overlay=null; S.inv={...S.inv,status:el.dataset.f,period:"",q:"",menu:""}; }
  else if(a==="invMenu"){ S.inv.menu=S.inv.menu===el.dataset.m?"":el.dataset.m; }
  else if(a==="invSet"){ S.inv[el.dataset.k]=el.dataset.v; S.inv.menu=""; }
  else if(a==="invFocus"){ const q=document.getElementById("invq"); if(q){ q.closest(".scrollv").scrollTo({top:0}); q.focus(); } return; }
  else if(a==="invReset"){ S.inv={...S.inv,status:"",period:"",q:"",menu:""}; }
  else if(a==="invClear"){ S.inv.q=""; render(); const q=document.getElementById("invq"); q&&q.focus(); return; }
  else if(a==="openClient"){ S.client=+el.dataset.i; }
  else if(a==="closeClient"){ S.client=null; }
  else if(a==="clientAct"){ clientAct(el.dataset.k); return; }
  else if(a==="pickProject"){ S.picker=true; S.pickerClient=el.dataset.client||null; }
  else if(a==="closePicker"){ S.picker=false; S.pickerClient=null; }
  else if(a==="newClientInvoice"){ clientNewInvoice(); return; }
  else if(a==="newInvoice"){ newInvoice(+el.dataset.id); return; }
  else if(a==="openInvoice"){ openInvoice(el.dataset.id); return; }
  else if(a==="openEstimate"){ openEstimate(+el.dataset.id); return; }
  else if(a==="openStyle"){ openStyle(); return; }
  else return;''', 'a==="invStatus"')
s = once(s, '''  else if(a==="invReset"){ S.inv={...S.inv,status:"",period:"",q:"",menu:""}; }''', '''  else if(a==="invReset"){ S.inv={...S.inv,status:"",period:"",q:"",menu:""}; }
  else if(a==="invClear"){ S.inv.q=""; render(); const q=document.getElementById("invq"); q&&q.focus(); return; }''', 'a==="invClear"')
# Scroll edge under the tab bar
s = once(s, '<nav class="tabbar" aria-label="App tabs">', '<div class="tabedge"></div><nav class="tabbar" aria-label="App tabs">', 'class="tabedge"')
# Search field keeps focus while typing
s = once(s, '''  renderStrip();
  startPageAnimations();
}''', '''  const iq=document.getElementById("invq");
  if(iq){ iq.oninput=()=>{S.inv.q=iq.value; const pos=iq.selectionStart; render(); const n=document.getElementById("invq"); n.focus(); n.setSelectionRange(pos,pos);}; }
  renderStrip();
  startPageAnimations();
}''', 'getElementById("invq")')
s = once(s, 'const key=[S.mode,S.ob,S.tab,S.project,S.overlay].join("|");', 'const key=[S.mode,S.ob,S.tab,S.project,S.client,S.overlay,S.picker].join("|");', "S.client,S.overlay,S.picker]")
# Jump strip
s = once(s, '["Project",()=>S.mode==="app"&&!!S.project&&!S.overlay]', '["Project",()=>S.mode==="app"&&!!S.project&&!S.overlay&&!S.studio],["Invoices",()=>S.mode==="app"&&!S.project&&!S.overlay&&S.client==null&&S.tab===2&&!S.studio],["Invoice editor",()=>S.studio==="Invoice editor"],["Estimate editor",()=>S.studio==="Estimate editor"],["Document style",()=>S.studio==="Document style"]', '["Invoice editor",')
s = once(s, '''  const b=e.target.closest("[data-jump]"); if(!b) return; const j=b.dataset.jump; S.overlay=null;''', '''  const b=e.target.closest("[data-jump]"); if(!b) return; const j=b.dataset.jump; S.overlay=null; S.picker=false;
  if(S.studio){ S.studio=null; resetStudioUI(); }
  S.client=null;
  if(j==="Invoices"){ S.mode="app"; S.project=null; S.tab=2; S.inv={...S.inv,status:"",period:"",q:"",menu:""}; render(); return; }
  if(j==="Invoice editor"){ S.mode="app"; S.project=null; S.tab=2; render(); openInvoice("INV-1042"); return; }
  if(j==="Estimate editor"){ S.mode="app"; S.overlay=null; S.project=2; S.ptab="Estimate"; render(); openEstimate(2); return; }
  if(j==="Document style"){ S.mode="app"; S.project=null; S.overlay="settings"; render(); openStyle(); return; }''', 'if(j==="Invoice editor")')

PREVIEW.write_text(s)
print("built", PREVIEW.name, f"({len(s)//1024} KB, studio {len(studio_b64)//1024} KB)")
