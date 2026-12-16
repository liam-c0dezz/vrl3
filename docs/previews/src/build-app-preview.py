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
/* ===== Invoices and the Invoice Studio (sizes are iPhone points: 1 px here = 1 pt) ===== */
.invhead{position:absolute;top:62px;left:0;right:0;height:62px;display:flex;align-items:center;gap:12px;padding:8px 20px 10px}
.invhead h1{margin:0;font:700 30px/36px var(--sf);letter-spacing:.2px;color:var(--ink)}
.period{display:flex;align-items:center;gap:8px;padding:5px 14px 5px 5px;border-radius:999px;background:rgba(255,255,255,.7);box-shadow:inset 0 0 0 .5px rgba(0,0,0,.05);color:var(--secondary);min-height:40px}
.period b{font:600 16px/21px var(--sf);color:var(--ink)}
.period .cal{width:30px;height:30px;border-radius:50%;background:#fff;display:grid;place-items:center;color:var(--accent)}
.imenu{position:absolute;z-index:6;min-width:220px;padding:6px 0;border-radius:14px;background:rgba(250,250,252,.94);-webkit-backdrop-filter:blur(30px) saturate(1.8);backdrop-filter:blur(30px) saturate(1.8);box-shadow:0 18px 50px -12px rgba(11,46,90,.35),inset 0 0 0 .5px rgba(0,0,0,.06);animation:menuin .22s cubic-bezier(.2,.9,.25,1);transform-origin:top center}
.imenu button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 16px;font:400 17px/22px var(--sf);letter-spacing:-.41px;color:var(--ink);text-align:left}
.imenu button i{width:14px;flex:none}
.imenu button+button{border-top:.5px solid rgba(60,60,67,.18)}
@keyframes menuin{from{opacity:0;transform:scale(.92)}}
.menucatch{position:absolute;inset:0;z-index:5}
.isum{height:118px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center}
.isum .lab{font:500 15px/20px var(--sf);color:var(--itemText)}
.isum .big{font:700 44px/52px var(--rounded);color:var(--ink);font-variant-numeric:tabular-nums;letter-spacing:-.5px}
.isum .det{font:500 14px/19px var(--sf);color:var(--itemText);font-variant-numeric:tabular-nums}
.ictl{display:flex;align-items:center;justify-content:space-between;position:relative;z-index:6}
.ictl .circ.on{background:var(--accent)!important;color:#fff!important}
.dots{display:flex;gap:6px}
.dots button{padding:8px 0;display:grid;place-items:center;min-height:44px}
.dots i{display:block;width:6px;height:6px;border-radius:3px;background:rgba(29,82,151,.22);transition:width .25s cubic-bezier(.2,.9,.25,1),background .25s}
.dots button[aria-pressed="true"] i{width:16px;background:var(--accent)}
.isearch{display:flex;align-items:center;gap:8px;height:46px;padding:0 14px;border-radius:14px;background:#fff;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.06);color:var(--secondary)}
.isearch input{flex:1;min-width:0;border:0;outline:none;background:none;font:400 17px/22px var(--sf);letter-spacing:-.41px;color:var(--ink)}
.ilist{background:#fff;border-radius:20px;overflow:hidden;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.05),0 6px 14px -6px rgba(11,46,90,.08)}
.irow{display:flex;align-items:center;gap:14px;width:100%;min-height:72px;padding:14px 16px;text-align:left;position:relative;animation:rowin .32s cubic-bezier(.2,.9,.25,1) both}
.irow+.irow::before{content:"";position:absolute;top:0;left:74px;right:0;height:.7px;background:var(--badge)}
.irow:active{background:rgba(29,82,151,.05)}
@keyframes rowin{from{opacity:0;transform:translateY(6px)}}
.iic{width:44px;height:44px;border-radius:12px;flex:none;display:grid;place-items:center;background:rgba(29,82,151,.08);color:var(--accent)}
.inm{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.inm b{font:600 16px/21px var(--sf);color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.inm span{font:400 13px/18px var(--sf);color:var(--secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.iamt{display:flex;flex-direction:column;align-items:flex-end;gap:5px;flex:none}
.iamt b{font:600 16px/21px var(--sf);color:var(--ink);font-variant-numeric:tabular-nums}
.ipill{padding:3px 8px;border-radius:999px;font:600 11.5px/15px var(--sf);white-space:nowrap}
.iempty{display:flex;flex-direction:column;align-items:center;gap:10px;padding:28px 24px;text-align:center;background:#fff;border-radius:20px;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.05)}
.iempty .ie{width:52px;height:52px;border-radius:14px;display:grid;place-items:center;color:#fff;background:linear-gradient(135deg,var(--light),var(--accent))}
.iempty b{font:600 17px/22px var(--sf)}
.iempty span{font:400 14px/19px var(--sf);color:var(--secondary)}
.iempty button{font:600 15px/20px var(--sf);color:var(--accent);min-height:44px}
.icreate{position:absolute;left:20px;right:20px;bottom:34px;z-index:4}
.icreate::before{content:"";position:absolute;left:-20px;right:-20px;top:-28px;bottom:-34px;z-index:-1;pointer-events:none;background:linear-gradient(rgba(240,245,252,0),rgba(240,245,252,.9) 28px,rgba(244,247,252,.97));-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);-webkit-mask-image:linear-gradient(transparent,#000 28px);mask-image:linear-gradient(transparent,#000 28px)}
.icreate button{width:100%;height:56px;border-radius:999px;display:flex;align-items:center;justify-content:center;gap:10px;color:#fff;font:600 16px/21px var(--sf);letter-spacing:.6px;text-transform:uppercase;background:linear-gradient(90deg,var(--dark),var(--accent),var(--light));box-shadow:0 6px 12px -2px rgba(11,46,90,.25)}
.picker{padding-bottom:34px}
.picker .grab{width:36px;height:5px;border-radius:3px;background:rgba(60,60,67,.3);margin:6px auto 0}
.pkhd{display:flex;align-items:center;justify-content:space-between;padding:12px 20px 0}
.pkhd b{font:600 22px/28px var(--sf);letter-spacing:-.26px}
.pksub{margin:4px 20px 14px;font:400 15px/20px var(--sf);color:var(--secondary)}
.estcard{cursor:pointer}
.estcard:active{transform:scale(.98)}
.setrow{display:flex;align-items:center;gap:12px;width:100%;text-align:left}
.studiohost{position:absolute;inset:0;z-index:80;background:#E6EEF9;transform:translateX(100%);visibility:hidden;transition:transform .42s cubic-bezier(.2,.9,.25,1),visibility 0s linear .42s;box-shadow:-12px 0 30px rgba(11,46,90,.18)}
.studiohost.on{transform:none;visibility:visible;transition:transform .42s cubic-bezier(.2,.9,.25,1),visibility 0s}
.studiohost iframe{display:block;width:100%;height:100%;border:0}
.apptoast{position:absolute;left:50%;bottom:112px;z-index:90;transform:translate(-50%,16px);opacity:0;padding:12px 18px;border-radius:999px;background:rgba(20,20,25,.88);color:#fff;font:600 15px/20px var(--sf);white-space:nowrap;pointer-events:none;transition:opacity .24s,transform .24s cubic-bezier(.2,.9,.25,1)}
.apptoast.on{opacity:1;transform:translate(-50%,0)}
@media (prefers-reduced-motion: reduce){.studiohost,.studiohost.on{transition:visibility 0s}.irow,.imenu{animation:none}}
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
"client":"cliente","%@ of %@ already invoiced":"%@ de %@ ya facturado","Remaining balance":"Saldo restante","Invoice editor":"Editor de facturas","Document style":"Estilo de documentos","Estimate editor":"Editor de presupuestos"});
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
s = once(s, 'gsOpen:true,overlay:null};', 'gsOpen:true,overlay:null,picker:false,studio:null,inv:{month:"",status:"",q:"",page:0,searching:false,menu:""}};', "picker:false,studio:null")
s = once(s, '  if(S.overlay==="settings") html+=settingsView();', '  if(S.overlay==="invoices") html+=invoicesView();\n  if(S.overlay==="settings") html+=settingsView();', 'html+=invoicesView()')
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
  else if(a==="invStatus"){ S.overlay="invoices"; S.inv={...S.inv,status:el.dataset.f,month:"",q:"",searching:false,menu:""}; }
  else if(a==="invMenu"){ S.inv.menu=S.inv.menu===el.dataset.m?"":el.dataset.m; }
  else if(a==="invSet"){ const k=el.dataset.k; S.inv[k]=k==="page"?+el.dataset.v:el.dataset.v; S.inv.menu=""; }
  else if(a==="invSearch"){ S.inv.searching=!S.inv.searching; if(!S.inv.searching) S.inv.q=""; S.inv.menu=""; }
  else if(a==="invReset"){ S.inv={...S.inv,status:"",month:"",q:"",searching:false,menu:""}; }
  else if(a==="pickProject"){ S.picker=true; }
  else if(a==="closePicker"){ S.picker=false; }
  else if(a==="newInvoice"){ newInvoice(+el.dataset.id); return; }
  else if(a==="openInvoice"){ openInvoice(el.dataset.id); return; }
  else if(a==="openEstimate"){ openEstimate(+el.dataset.id); return; }
  else if(a==="openStyle"){ openStyle(); return; }
  else return;''', 'a==="invStatus"')
# Search field keeps focus while typing
s = once(s, '''  renderStrip();
  startPageAnimations();
}''', '''  const iq=document.getElementById("invq");
  if(iq){ iq.oninput=()=>{S.inv.q=iq.value; const pos=iq.selectionStart; render(); const n=document.getElementById("invq"); n.focus(); n.setSelectionRange(pos,pos);}; if(S.inv.searching&&!S.inv.q&&document.activeElement!==iq) iq.focus(); }
  renderStrip();
  startPageAnimations();
}''', 'getElementById("invq")')
s = once(s, 'const key=[S.mode,S.ob,S.tab,S.project,S.overlay].join("|");', 'const key=[S.mode,S.ob,S.tab,S.project,S.overlay,S.picker].join("|");', "S.overlay,S.picker]")
# Jump strip
s = once(s, '["Project",()=>S.mode==="app"&&!!S.project&&!S.overlay]', '["Project",()=>S.mode==="app"&&!!S.project&&!S.overlay&&!S.studio],["Invoices",()=>S.mode==="app"&&S.overlay==="invoices"&&!S.studio],["Invoice editor",()=>S.studio==="Invoice editor"],["Estimate editor",()=>S.studio==="Estimate editor"],["Document style",()=>S.studio==="Document style"]', '["Invoice editor",')
s = once(s, '''  const b=e.target.closest("[data-jump]"); if(!b) return; const j=b.dataset.jump; S.overlay=null;''', '''  const b=e.target.closest("[data-jump]"); if(!b) return; const j=b.dataset.jump; S.overlay=null; S.picker=false;
  if(S.studio){ S.studio=null; const h=document.getElementById("studioHost"); h.classList.remove("on"); h.setAttribute("aria-hidden","true"); }
  if(j==="Invoices"){ S.mode="app"; S.project=null; S.overlay="invoices"; S.inv={...S.inv,status:"",month:"",q:"",searching:false,menu:""}; render(); return; }
  if(j==="Invoice editor"){ S.mode="app"; S.project=null; S.overlay="invoices"; render(); openInvoice("INV-1042"); return; }
  if(j==="Estimate editor"){ S.mode="app"; S.overlay=null; S.project=2; S.ptab="Estimate"; render(); openEstimate(2); return; }
  if(j==="Document style"){ S.mode="app"; S.project=null; S.overlay="settings"; render(); openStyle(); return; }''', 'if(j==="Invoice editor")')

PREVIEW.write_text(s)
print("built", PREVIEW.name, f"({len(s)//1024} KB, studio {len(studio_b64)//1024} KB)")
