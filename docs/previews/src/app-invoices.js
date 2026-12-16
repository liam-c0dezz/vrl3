/* ===================== Invoices + Invoice Studio (InvoicesView.swift, InvoiceDetailView.swift) =====================
   Kept as its own file and inserted into easybid-app-preview.html by src/build-app-preview.py.
   Every invoice and estimate opens in the Invoice Studio (invoice-studio.html), which runs in a frame
   on top of the app at the phone's real size. Business details, logos and the document style are shared
   by all documents, the same as the app's Branding settings. */
const DAY=864e5;
Object.assign(SYM,{"exclamationmark.circle":'<circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7.4v5.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="16.3" r="1.25" fill="currentColor"/>'});
const isoOff=d=>{const x=new Date(Date.now()+d*DAY);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,"0")}-${String(x.getDate()).padStart(2,"0")}`};
const it=(title,note,qty,unit,price)=>({id:"i"+Math.random().toString(36).slice(2,9),title,note,qty,unit,price});
const CLIENT_INFO={
  "Laura Chen":{email:"laura@chendesign.example",phone:"(505) 555-0142"},
  "Daniel Ortiz":{email:"daniel.ortiz@example.com",phone:"(505) 555-0187"},
  "Priya Shah":{email:"priya@shahproperties.example",phone:"(505) 555-0110"},
  "Sam Whitaker":{email:"",phone:"(505) 555-0163"}};
/* One estimate per project; its items add up to the project value shown elsewhere in the app. */
const ESTIMATES={
  1:{number:"EST-48213",title:"Kitchen Cabinets & Countertops",description:"Replace the kitchen cabinets and countertops.<ul><li>Remove existing cabinets</li><li>Install shaker cabinets and quartz counters</li></ul>",markupPercent:0,contingencyPercent:0,
     items:[it("Shaker cabinets","Painted, soft-close",18,"lin ft",520),it("Quartz countertop","3 cm, eased edge",52,"sq ft",72.5),it("Removal and install","Crew of 2",1,"job",5270)]},
  2:{number:"EST-51877",title:"Primary Bathroom Remodel",description:"Full remodel of the primary bathroom.",markupPercent:0,contingencyPercent:0,
     items:[it("Demolition and haul-away","Tub, surround and floor tile",1,"job",1250),it("Porcelain floor tile","12 x 24 in, installed",120,"sq ft",14.5),it("Vanity and quartz top","48 in, undermount sink",1,"ea",2450),it("Shower waterproofing and tile","Walls to ceiling",1,"job",9795)]},
  3:{number:"EST-50642",title:"Deck Rebuild & Stain",description:"Rebuild the back deck and stain it.",markupPercent:0,contingencyPercent:0,
     items:[it("Composite decking","Including fasteners",320,"sq ft",21.25),it("Framing repairs","Joists and ledger",1,"job",1650),it("Stain and seal railings","Two coats",1,"job",1200)]},
  4:{number:"EST-47120",title:"Tankless Water Heater Install",description:"Replace the tank heater with a tankless unit.",markupPercent:0,contingencyPercent:0,
     items:[it("Tankless water heater","199,000 BTU, condensing",1,"ea",1890),it("Install labor","",8,"hr",115),it("Venting and gas line","",1,"job",310)]}};
for(const [id,e] of Object.entries(ESTIMATES)){const p=PROJECTS.find(x=>x.id===+id);e.issued=isoOff(-20-id*3);e.validUntil=isoOff(10+id);e.exclusions="Permits unless listed\nHidden water or mold damage";e.paymentTerms="30% deposit, 40% at rough-in, 30% on completion.";e.status=p.status==="Draft"?"Draft":"Sent"}
const inv=(num,pid,status,issuedOff,dueOff,items,extra={})=>({id:num,projectId:pid,status,number:num,title:PROJECTS.find(p=>p.id===pid).title,
  description:"",issued:isoOff(issuedOff),due:"Custom",dueDate:isoOff(dueOff),discount:0,taxPercent:0,items,payments:[{id:"p1",type:"Check",details:"Payable to Northside Builders"},{id:"p2",type:"ACH transfer",details:"Routing and account on request"}],
  attachments:[],render:{include:false,before:null,after:null},terms:"Payment due by the due date. A 1.5% monthly late fee applies to unpaid balances.",...extra});
let INVOICES=[
  inv("INV-1036",4,"Paid",-44,-30,[it("Tankless water heater","199,000 BTU, condensing",1,"ea",1890),it("Install labor","",8,"hr",115),it("Venting and gas line","",1,"job",310)]),
  inv("INV-1037",1,"Paid",-40,-26,[it("Deposit","30% of the kitchen estimate",1,"job",4600)]),
  inv("INV-1038",2,"Paid",-36,-22,[it("Deposit","30% of the bathroom estimate",1,"job",4570.5)]),
  inv("INV-1039",3,"Paid",-33,-19,[it("Site survey and design","Deck plan and permit drawings",1,"job",650)]),
  inv("INV-1040",2,"Sent",-21,-6,[it("Progress billing","Demolition and rough-in complete",1,"job",6094)]),
  inv("INV-1041",1,"Sent",-4,11,[it("Cabinet delivery","Shaker cabinets on site",1,"job",6440)]),
  inv("INV-1042",2,"Draft",-1,14,[it("Final balance","Tile, vanity and fixtures",1,"job",4570.5)],{description:"<b>Final invoice</b> for the primary bathroom."})];
let nextInv=1043;
const invTotal=d=>{const sub=d.items.reduce((s,x)=>s+(+x.qty||0)*(+x.price||0),0),disc=Math.min(+d.discount||0,sub);return (sub-disc)*(1+(+d.taxPercent||0)/100)};
const estTotal=e=>{const sub=e.items.reduce((s,x)=>s+(+x.qty||0)*(+x.price||0),0),m=sub*(+e.markupPercent||0)/100;return sub+m+(sub+m)*(+e.contingencyPercent||0)/100};
const projOf=d=>PROJECTS.find(p=>p.id===d.projectId);
const clientOf=p=>({name:p.client,address:p.addr,...CLIENT_INFO[p.client]});
const dayDiff=iso=>{const [y,m,d]=iso.split("-").map(Number);const a=new Date(y,m-1,d),n=new Date();n.setHours(0,0,0,0);return Math.round((a-n)/DAY)};
const shortDate=iso=>{const [y,m,d]=iso.split("-").map(Number);return new Date(y,m-1,d).toLocaleDateString(lang==="es"?"es-US":"en-US",{month:"short",day:"numeric"})};
const monthKey=iso=>iso.slice(0,7);
const monthName=k=>{const [y,m]=k.split("-").map(Number);return new Date(y,m-1,1).toLocaleDateString(lang==="es"?"es-US":"en-US",{month:"long",year:"numeric"})};
/* One money format everywhere: two decimals. In the compact metric rows the cents are set smaller so three amounts fit one line. */
const moneyHTML=n=>{const s=money(n),i=s.lastIndexOf(".");return `${s.slice(0,i)}<small>${s.slice(i)}</small>`};
const metricHTML=(label,v,color)=>`<div class="metric"><span>${t(label)}</span><b${color?` style="color:${color}"`:""}>${moneyHTML(v)}</b></div>`;
/* Rows inside a project or a client page: the page already names the client, so the row leads with what tells invoices apart. */
function invRow(d,i,ctx){
  const [dt]=dueText(d), head=ctx==="client"?d.title:d.number, sub=ctx==="client"?`${d.number} · ${dt}`:dt;
  return `<button type="button" class="irow" data-act="openInvoice" data-id="${d.id}" style="animation-delay:${.04*i}s"><span class="iic">${S_("doc.text",18)}</span>
    <span class="inm"><b>${esc(head)}</b><span>${esc(sub)}</span></span>
    <span class="iamt"><b>${money(invTotal(d))}</b>${pillHTML(d)}</span></button>`;
}
const counts=()=>({Draft:INVOICES.filter(d=>d.status==="Draft").length,Sent:INVOICES.filter(d=>d.status==="Sent"||d.status==="Scheduled").length,Paid:INVOICES.filter(d=>d.status==="Paid").length});
/* ---------- Invoices tab (main tab 2): same layout as Projects ---------- */
const isOverdue=d=>d.status!=="Paid"&&d.status!=="Draft"&&dayDiff(d.dueDate)<0;
const inPeriod=(d,p)=>!p||d.issued>=isoOff(-365);
const matchStatus=(d,f)=>!f||(f==="Overdue"?isOverdue(d):d.status===f);
const RED="#B42318", GREEN="#1E7B34";
const pillHTML=d=>{const [l,fg,bg]=tabPill(d);return `<span class="ipill" style="color:${fg};background:${bg}">${t(l)}</span>`};
function tabPill(d){
  if(d.status==="Paid") return ["Paid","#1E7B34","#E5F4E8"];
  if(d.status==="Draft") return ["Draft","var(--itemText)","var(--pill)"];
  if(d.status==="Scheduled") return ["Scheduled","var(--accent)","rgba(29,82,151,.1)"];
  const n=dayDiff(d.dueDate);
  if(n<0) return ["Overdue",RED,"#FDECEC"];
  if(n===0) return ["Due today","#8A5A00","#FFF1CC"];
  return ["Sent","var(--accent)","rgba(29,82,151,.1)"];
}
function dueText(d){
  if(d.status==="Paid") return [F("Issued %@",shortDate(d.issued)),"var(--secondary)"];
  const n=dayDiff(d.dueDate);
  if(d.status!=="Draft"&&n<0) return [n===-1?T("1 day overdue"):F("%@ days overdue",-n),RED];
  if(n===0) return [T("Due today"),"#8A5A00"];
  return [F("Due %@",shortDate(d.dueDate)),"var(--secondary)"];
}
function invCard(d,i){
  const [dt,dc]=dueText(d);
  return `<button type="button" class="pcard icard" data-act="openInvoice" data-id="${d.id}" style="animation-delay:${.04*i}s"><span class="num">${esc(d.number)}${pillHTML(d)}</span>
    <span class="t">${esc(projOf(d).client)}</span><span class="pt">${esc(d.title)}</span>
    <span class="bot"><b class="p">${money(invTotal(d))}</b><span class="due" style="color:${dc}">${esc(dt)}</span></span></button>`;
}
function invoicesTab(){
  const I=S.inv, q=I.q.trim().toLowerCase(), base=INVOICES.filter(d=>inPeriod(d,I.period));
  const chips=["All","Draft","Scheduled","Sent","Overdue","Paid"], cnt=f=>base.filter(d=>matchStatus(d,f==="All"?"":f)).length;
  const list=base.filter(d=>matchStatus(d,I.status)).filter(d=>!q||[projOf(d).client,d.number,d.title].join(" ").toLowerCase().includes(q)).sort((a,b)=>b.issued.localeCompare(a.issued));
  const sum=a=>a.reduce((s,d)=>s+invTotal(d),0);
  const out=sum(base.filter(d=>d.status!=="Paid"&&d.status!=="Draft")), over=sum(base.filter(isOverdue)), coll=sum(base.filter(d=>d.status==="Paid"));
  const filtered=!!(I.status||I.period||q);
  const periods=[["","All time"],["12m","Last 12 months"]];
  return `<div class="ptitle" style="top:132px">${t("Invoices")}</div>
   <div class="chips" style="top:186px">${chips.map(x=>`<button type="button" class="chip ${(I.status||"All")===x?"on":""}" data-act="invSet" data-k="status" data-v="${x==="All"?"":x}">${t(x)}<i>${cnt(x)}</i></button>`).join("")}</div>
   <div class="scrollv" style="top:244px"><div class="stack" style="gap:12px;padding:0 20px 140px">
    <div class="dcard isumm"><div class="ish"><b>${t("Summary")}</b><span style="position:relative"><button type="button" class="pmenu" data-act="invMenu" data-m="period" aria-haspopup="menu" aria-expanded="${I.menu==="period"}" aria-label="${esc(T("Choose period"))}">${t(I.period?"Last 12 months":"All time")}${S_("chevron.down",10)}</button>
      ${I.menu==="period"?`<div class="imenu" role="menu" style="right:0;top:40px">${periods.map(([v,l])=>`<button type="button" role="menuitemradio" aria-checked="${I.period===v}" data-act="invSet" data-k="period" data-v="${v}">${I.period===v?S_("checkmark",14):"<i></i>"}${t(l)}</button>`).join("")}</div>`:""}</span></div>
      <div class="mrow">${metricHTML("Outstanding",out)}${metricHTML("Overdue",over,over>0?RED:"")}${metricHTML("Collected",coll,GREEN)}</div></div>
    <label class="isearch">${S_("magnifyingglass",16)}<input id="invq" type="search" value="${esc(I.q)}" placeholder="${esc(T("Search client or invoice number"))}" aria-label="${esc(T("Search invoices"))}" autocomplete="off" enterkeyhint="search">${I.q?`<button type="button" class="iclear" data-act="invClear" aria-label="${esc(T("Clear search"))}">${S_("xmark",10)}</button>`:""}</label>
    ${list.length?list.map(invCard).join("")
      :`<div class="iempty"><span class="ie">${S_("doc.text",22)}</span><b>${t(filtered?"Nothing matches":"No invoices yet")}</b><span>${t(filtered?"Try a different status, period or search.":"Create an invoice from a project and it will appear here.")}</span>${filtered?`<button type="button" class="press" data-act="invReset">${t("Show all invoices")}</button>`:`<button type="button" class="press" data-act="pickProject">${S_("plus",13)}${t("Create invoice")}</button>`}</div>`}
   </div></div>${I.menu?`<div class="menucatch" data-act="invMenu" data-m=""></div>`:""}`;
}
/* ---------- Client detail (ClientDetailView.swift) ---------- */
const clientProjects=name=>PROJECTS.filter(p=>p.client===name);
const clientInvoices=name=>INVOICES.filter(d=>projOf(d).client===name).sort((a,b)=>b.issued.localeCompare(a.issued));
function clientView(){
  const [name,company,phone]=CLIENTS[S.client], info=CLIENT_INFO[name]||{}, projs=clientProjects(name), invs=clientInvoices(name);
  const billed=invs.filter(d=>d.status!=="Draft").reduce((s,d)=>s+invTotal(d),0), paid=invs.filter(d=>d.status==="Paid").reduce((s,d)=>s+invTotal(d),0);
  const overdue=invs.filter(isOverdue).length, owed=billed-paid;
  const acts=[["call","phone.fill","Call"],["text","message.fill","Text"],["email","envelope.fill","Email"]];
  const count=n=>`<i class="hcount">${n}</i>`;
  return `<div class="full fade clientscr" style="background:var(--bgPale)">
    <div class="cbar"><button type="button" class="circ" data-act="closeClient" aria-label="${esc(T("Back"))}">${S_("arrow.left",16)}</button></div>
    <div class="scrollv" style="top:126px;bottom:0"><div class="chead"><span class="cav" aria-hidden="true">${name.split(" ").map(x=>x[0]).join("")}</span><b class="cname">${esc(name)}</b>${company?`<span class="ccomp">${esc(company)}</span>`:""}
      <span class="csub">${esc(phone)}${info.email?`<i aria-hidden="true"></i>`+esc(info.email):""}</span>
      <div class="cacts">${acts.map(([k,ic,l])=>`<button type="button" class="cact press" data-act="clientAct" data-k="${k}"${k==="email"&&!info.email?' data-off="1"':""}><span class="cai">${S_(ic,17)}</span>${t(l)}</button>`).join("")}</div></div>
      <div class="stack" style="gap:24px;padding:20px 20px 60px">
        <div class="dcard isumm"><div class="mrow">${metricHTML("Billed",billed)}${metricHTML("Paid",paid,GREEN)}${metricHTML("Outstanding",owed,overdue?RED:"")}</div>
          ${overdue?`<div class="cnote">${S_("exclamationmark.circle",15)}${overdue===1?t("1 invoice overdue"):t("%@ invoices overdue",overdue)}</div>`:""}</div>
        <section class="stack" style="gap:12px"><span class="h20">${t("Projects")}${count(projs.length)}</span>
          ${projs.length?`<div class="ilist">${projs.map((p,i)=>`<button type="button" class="irow" data-act="openProject" data-id="${p.id}" style="animation-delay:${.04*i}s"><span class="iic">${S_("folder.fill",17)}</span><span class="inm"><b class="wrap2">${esc(p.title)}</b><span>${esc(p.num)} · ${t(p.status)}</span></span><span class="iamt"><b>${money(p.price)}</b></span><span class="ichev">${S_("chevron.right",12)}</span></button>`).join("")}</div>`:`<div class="dcard cnone">${t("No projects yet")}</div>`}</section>
        <section class="stack" style="gap:12px"><span class="h20">${t("Invoices")}${count(invs.length)}</span>
          ${invs.length?`<div class="ilist">${invs.map((d,i)=>invRow(d,i,"client")).join("")}</div>`:`<div class="dcard cnone">${t("No invoices yet")}</div>`}</section>
        ${projs.length?`<button type="button" class="actbtn press cnew" data-act="newClientInvoice">${S_("plus",15)}${t("New invoice")}</button>`:""}
      </div></div></div>`;
}
function clientAct(k){
  const [name,,phone]=CLIENTS[S.client], info=CLIENT_INFO[name]||{};
  appToast(k==="call"?F("Calling %@",name):k==="text"?F("Texting %@",name):info.email?F("Emailing %@",info.email):T("No email on file"));
}
function clientNewInvoice(){
  const [name]=CLIENTS[S.client], projs=clientProjects(name);
  if(projs.length===1){ newInvoice(projs[0].id); return; }
  S.picker=true; S.pickerClient=name; render();
}
/* ---------- Choose a project (new invoice) ---------- */
function pickerSheet(){
  return `<div class="dim" data-act="closePicker"></div><div class="sheet picker" role="dialog" aria-modal="true" aria-labelledby="pkh">
    <div class="grab"></div><div class="pkhd"><b id="pkh">${t("Choose a project")}</b><button type="button" class="circ" data-act="closePicker" style="width:36px;height:36px" aria-label="${esc(T("Close"))}">${S_("xmark",13)}</button></div>
    <p class="pksub">${t("The invoice starts from the project's estimate.")}</p>
    <div class="ilist" style="margin:0 20px">${PROJECTS.filter(p=>!S.pickerClient||p.client===S.pickerClient).map(p=>`<button type="button" class="irow" data-act="newInvoice" data-id="${p.id}"><span class="iic">${S_("folder.fill",17)}</span><span class="inm"><b>${esc(p.title)}</b><span>${esc(p.client)} · ${esc(p.num)}</span></span><span class="iamt"><b>${money(estTotal(ESTIMATES[p.id]))}</b></span><span class="ichev">${S_("chevron.right",12)}</span></button>`).join("")}</div></div>`;
}
/* ---------- Project tabs ---------- */
function projInvoicesBody(p){
  const list=INVOICES.filter(d=>d.projectId===p.id).sort((a,b)=>b.issued.localeCompare(a.issued));
  const billed=list.reduce((s,d)=>s+invTotal(d),0), est=estTotal(ESTIMATES[p.id]), left=Math.max(0,est-billed);
  const create=`<button type="button" class="actbtn press" data-act="newInvoice" data-id="${p.id}" style="height:50px;border-radius:999px;padding:0 22px;font:600 17px var(--sf);display:flex;align-items:center;justify-content:center;gap:8px">${S_("plus",15)}${t(list.length?"New invoice":"Create from estimate")}</button>`;
  if(!list.length) return `<div class="dcard" style="padding:30px 24px;display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center"><span style="width:56px;height:56px;border-radius:50%;background:var(--pill);display:grid;place-items:center;color:var(--accent)">${S_("doc.plaintext.fill",24)}</span>
    <b style="font:700 20px var(--sf)">${t("Create an invoice")}</b><span style="font:400 15px/20px var(--sf);color:var(--secondary);white-space:pre-line">${t("Turn your estimate into an itemized\ninvoice and send it to your client\nto get paid.")}</span>${create}</div>`;
  return `<div class="dcard isumm"><div class="mrow">${[["Estimate",est],["Invoiced",billed],["Left to bill",left]].map(([l,v])=>metricHTML(l,v)).join("")}</div></div>
    <div class="ilist">${list.map(invRow).join("")}</div>${create}`;
}
function projEstimateBody(p){
  const e=ESTIMATES[p.id];
  return `<button type="button" class="dcard estcard" data-act="openEstimate" data-id="${p.id}" style="padding:18px;display:flex;flex-direction:column;gap:6px;text-align:left;width:100%"><span style="font:400 13px var(--sf);color:var(--secondary)">${esc(e.number)}</span><b style="font:600 17px/22px var(--sf)">${esc(e.title)}</b>
    <span style="display:flex;justify-content:space-between;align-items:center;margin-top:6px"><b style="font:700 20px var(--sf)">${money(estTotal(e))}</b><span class="tagp">${S_("circle.dotted",12)}${t(e.status)}</span></span>
    <span style="display:flex;align-items:center;gap:6px;margin-top:8px;font:600 15px var(--sf);color:var(--accent)">${t("Open estimate")}${S_("chevron.right",11)}</span></button>`;
}
/* ---------- Studio host ---------- */
let studioFrame=null, studioReady=null;
function studioWin(){
  if(!studioFrame){
    const host=document.getElementById("studioHost");
    studioFrame=document.createElement("iframe"); studioFrame.title="Invoice editor";
    const src=new TextDecoder().decode(Uint8Array.from(atob(document.getElementById("studioSrc").textContent.trim()),c=>c.charCodeAt(0)));
    studioReady=new Promise(res=>studioFrame.addEventListener("load",res,{once:true}));
    studioFrame.srcdoc=src.replace("<head>","<head><script>window.EB_EMBED=true<\/script>");
    host.appendChild(studioFrame);
  }
  return studioReady.then(()=>studioFrame.contentWindow);
}
/* ---- Tab bar <-> editor dock: one glass capsule whose buttons change ----
   The studio's dock sits on the tab bar's exact frame. While the editor is pushed in, a host-level capsule (#morphDock, above the
   editor) takes over from the tab bar: the white selection pill glides from the app's tab to the editor's section while the 4 tab
   icons blur out and the 5 section icons blur in. When it settles, the editor's own dock (same frame, same glass, same pill) is
   shown and the host capsule is removed, so only one capsule is ever visible.
   The page itself is a plain push: the editor comes in from the right with a soft shadow on its leading edge, the app page moves
   30% left and dims, the app's title fades out early and the editor's title fades in late, so two headers are never both solid.
   Motion tokens (one place): */
const MOTION={open:480,close:420,reduced:150,ease:"cubic-bezier(.32,.72,0,1)",out:"cubic-bezier(.4,0,1,1)",stagger:40,iconOut:130,iconIn:260,iconDelay:70,headOut:130,rise:12};
const XEASE=MOTION.ease, XSTAG=MOTION.stagger;
const reduceMotion=()=>matchMedia("(prefers-reduced-motion: reduce)").matches;
let xferBusy=Promise.resolve();
const $id=i=>document.getElementById(i);
function xferEls(){
  const host=$id("studioHost"), root=$id("root");
  let dim=$id("appdim"); if(!dim){dim=document.createElement("div"); dim.id="appdim"; dim.className="appdim"; host.before(dim);}
  let morph=$id("morphDock"); if(!morph){morph=document.createElement("div"); morph.id="morphDock"; morph.className="tabbar mdock"; morph.setAttribute("aria-hidden","true"); host.after(morph);}
  return {host,root,dim,morph};
}
const blurOut={opacity:0,transform:"translateY(6px) scale(.92)",filter:"blur(4px)"}, blurIn={opacity:1,transform:"translateY(0) scale(1)",filter:"blur(0px)"};
function stagger(list,from,to,o){return [...list].map((el,i)=>el.animate([from,to],{easing:XEASE,fill:"both",...o,delay:(o.delay||0)+i*XSTAG}))}
/* Outgoing icons leave together and quickly; only the incoming set is staggered, so the capsule is never a row of leftovers. */
const together=(list,from,to)=>[...list].map(el=>el.animate([from,to],{duration:MOTION.iconOut,easing:MOTION.out,fill:"both"}));
function xferEnd(anims,done){return Promise.all(anims.map(a=>a.finished.catch(()=>0))).then(()=>{anims.forEach(a=>{try{a.cancel()}catch(e){}}); done&&done()})}
/* Fills the host capsule with both icon sets and returns where the selection pill sits for each (x and width inside the capsule). */
function morphSetup(morph,root,idock,withBar){
  morph.innerHTML=`<span class="mpill"></span>`+(withBar?`<div class="mg a">${[...root.querySelectorAll(".tabbar button")].map(b=>b.outerHTML).join("")}</div>`:"")+`<div class="mg b">${idock.innerHTML}</div>`;
  morph.classList.add("on");
  const at=el=>el?{x:el.offsetLeft+el.parentNode.offsetLeft,w:el.offsetWidth}:null;
  const b=at(morph.querySelector('.mg.b [aria-current="page"]'))||at(morph.querySelector(".mg.b button")), a=at(morph.querySelector(".mg.a button.on"))||b;
  return {pill:morph.querySelector(".mpill"),a,b,as:morph.querySelectorAll(".mg.a button"),bs:morph.querySelectorAll(".mg.b button")};
}
const pillAt=r=>({transform:`translateX(${r.x}px)`,width:r.w+"px"});
const fadeKF=(a,b)=>[{opacity:a},{opacity:b}];
function xferIn(w,withBar){
  const R=reduceMotion(), D=R?MOTION.reduced:MOTION.open, {host,root,dim,morph}=xferEls(), doc=w.document, de=doc.documentElement;
  const app=doc.querySelector(".app"), actions=doc.querySelector(".actions"), wrap=doc.querySelector(".dock-wrap"), idock=doc.getElementById("dock");
  const ttl=doc.querySelector(".bar .ttl"), back=doc.getElementById("backBtn"), heads=root.querySelectorAll(".appbg>.topnav,.appbg .ptitle");
  const {pill,a,b,as,bs}=morphSetup(morph,root,idock,withBar);
  root.classList.add("morphing"); de.classList.add("xfer"); host.classList.add("on","busy"); host.setAttribute("aria-hidden","false"); dim.classList.add("show");
  const A=[], opt={duration:D,easing:XEASE,fill:"both"}, lin={duration:D,fill:"both"};
  if(R){
    Object.assign(pill.style,pillAt(b));
    A.push(app.animate(fadeKF(0,1),lin),actions.animate(fadeKF(0,1),lin),wrap.animate(fadeKF(0,1),{...lin,pseudoElement:"::before"}));
    A.push(...[...bs].map(x=>x.animate(fadeKF(0,1),lin)),...[...as].map(x=>x.animate(fadeKF(1,0),lin)));
    if(!withBar) A.push(morph.animate(fadeKF(0,1),lin));
  } else {
    // the push
    A.push(app.animate([{transform:"translateX(100%)"},{transform:"translateX(0)"}],opt));
    A.push(root.animate([{transform:"translateX(0)"},{transform:"translateX(-30%)"}],opt),dim.animate(fadeKF(0,1),opt));
    // header cross-fade: the app's title is gone before the editor's title is solid
    A.push(...[...heads].map(x=>x.animate(fadeKF(1,0),{duration:MOTION.headOut,fill:"both"})));
    A.push(ttl.animate([{opacity:0,transform:"translateX(40px)"},{opacity:1,transform:"translateX(0)"}],{...opt,duration:D*.7,delay:D*.3}));
    A.push(back.animate([{opacity:0,transform:"scale(.8)"},{opacity:1,transform:"scale(1)"}],{...opt,duration:D*.55,delay:D*.3}));
    A.push(wrap.animate(fadeKF(0,1),{...opt,duration:D*.8,pseudoElement:"::before"}));
    // the capsule: pill glides, icons swap
    Object.assign(pill.style,pillAt(b));
    if(withBar) A.push(pill.animate([pillAt(a),pillAt(b)],{...opt,duration:D*.9}));
    A.push(...together(as,blurIn,blurOut));
    A.push(...stagger(bs,blurOut,blurIn,{duration:MOTION.iconIn,delay:MOTION.iconDelay}));
    A.push(actions.animate([{opacity:0,transform:`translateY(${MOTION.rise}px)`},{opacity:1,transform:"translateY(0)"}],{...opt,duration:260,delay:210}));
    if(!withBar) A.push(morph.animate([{opacity:0,transform:"translateY(22px)"},{opacity:1,transform:"translateY(0)"}],{...opt,duration:D*.8}));
  }
  return xferEnd(A,()=>{ root.classList.add("xshift"); dim.classList.add("on"); de.classList.remove("xfer"); morph.classList.remove("on"); morph.innerHTML=""; host.classList.remove("busy"); });
}
function xferOut(withBar){
  const w=studioFrame.contentWindow, R=reduceMotion(), D=R?MOTION.reduced:MOTION.close, {host,root,dim,morph}=xferEls(), doc=w.document, de=doc.documentElement;
  const app=doc.querySelector(".app"), actions=doc.querySelector(".actions"), wrap=doc.querySelector(".dock-wrap"), idock=doc.getElementById("dock");
  const ttl=doc.querySelector(".bar .ttl"), back=doc.getElementById("backBtn"), heads=root.querySelectorAll(".appbg>.topnav,.appbg .ptitle");
  const {pill,a,b,as,bs}=morphSetup(morph,root,idock,withBar);
  root.classList.add("morphing"); de.classList.add("xfer"); host.classList.add("busy");
  root.classList.remove("xshift"); dim.classList.remove("on");
  const A=[], opt={duration:D,easing:XEASE,fill:"both"}, lin={duration:D,fill:"both"};
  if(R){
    Object.assign(pill.style,pillAt(withBar?a:b));
    A.push(app.animate(fadeKF(1,0),lin),actions.animate(fadeKF(1,0),lin),wrap.animate(fadeKF(1,0),{...lin,pseudoElement:"::before"}),dim.animate(fadeKF(1,0),lin));
    A.push(...[...bs].map(x=>x.animate(fadeKF(1,0),lin)),...[...as].map(x=>x.animate(fadeKF(0,1),lin)));
    if(!withBar) A.push(morph.animate(fadeKF(1,0),lin));
  } else {
    A.push(app.animate([{transform:"translateX(0)"},{transform:"translateX(100%)"}],opt));
    A.push(root.animate([{transform:"translateX(-30%)"},{transform:"translateX(0)"}],opt),dim.animate(fadeKF(1,0),opt));
    A.push(ttl.animate(fadeKF(1,0),{duration:MOTION.headOut,fill:"both"}),back.animate(fadeKF(1,0),{duration:MOTION.headOut,fill:"both"}));
    A.push(...[...heads].map(x=>x.animate(fadeKF(0,1),{...opt,duration:D*.7,delay:D*.25})));
    A.push(wrap.animate(fadeKF(1,0),{...opt,duration:D*.7,pseudoElement:"::before"}));
    A.push(actions.animate([{opacity:1,transform:"translateY(0)"},{opacity:0,transform:`translateY(${MOTION.rise}px)`}],{...opt,duration:170}));
    Object.assign(pill.style,pillAt(withBar?a:b));
    if(withBar) A.push(pill.animate([pillAt(b),pillAt(a)],{...opt,duration:D*.9}));
    A.push(...together(bs,blurIn,blurOut));
    A.push(...stagger(as,blurOut,blurIn,{duration:MOTION.iconIn,delay:MOTION.iconDelay}));
    if(!withBar) A.push(morph.animate([{opacity:1,transform:"translateY(0)"},{opacity:0,transform:"translateY(22px)"}],{...opt,duration:D*.8,delay:D*.2}));
  }
  return xferEnd(A,()=>{ resetStudioUI(); });
}
function resetStudioUI(){
  const {host,root,dim,morph}=xferEls();
  host.classList.remove("on","busy"); host.setAttribute("aria-hidden","true"); root.classList.remove("morphing","xshift"); dim.classList.remove("show","on"); morph.classList.remove("on"); morph.innerHTML="";
  if(studioFrame){try{const de=studioFrame.contentDocument.documentElement; de.classList.remove("xfer"); studioFrame.contentDocument.getAnimations({subtree:true}).forEach(a=>a.cancel())}catch(e){}}
}
let studioBar=false;
function barVisible(){return S.mode==="app"&&!S.project&&S.client==null&&!S.overlay}
function openStudio(ctx,jumpLabel){
  studioBar=barVisible();
  S.studio=jumpLabel||"Invoice editor"; const hadPicker=S.picker; S.picker=false; S.pickerClient=null; render();
  return xferBusy=xferBusy.then(()=>studioWin()).then(w=>{
    w.ebStudio.open({...ctx,onLeave:(reason,snap,how)=>studioLeave(ctx,reason,snap,how),onSave:snap=>applySnap(ctx,snap)});
    return xferIn(w,studioBar).then(()=>{studioFrame.focus()});
  });
}
function closeStudio(){
  S.studio=null; render();
  return xferBusy=xferBusy.then(()=>xferOut(barVisible()));
}
function applySnap(ctx,snap){
  if(ctx.mode!=="doc") return;
  let pid=ctx.projectId;
  if(ctx.kind==="invoice"){const d=INVOICES.find(x=>x.id===ctx.id); pid=d.projectId; Object.assign(d,snap.doc,{id:d.id,projectId:d.projectId,status:d.status});}
  else {const e=ESTIMATES[pid]; Object.assign(e,snap.doc,{status:e.status});}
  const p=PROJECTS.find(x=>x.id===pid);
  if(snap.client.name){p.client=snap.client.name; CLIENT_INFO[p.client]={email:snap.client.email,phone:snap.client.phone};}
  if(snap.serviceAddress) p.addr=snap.serviceAddress;
  if(ctx.kind==="estimate") p.price=Math.round(estTotal(ESTIMATES[p.id]));
}
function studioLeave(ctx,reason,snap,how){
  applySnap(ctx,snap);
  if(reason==="sent"){
    if(ctx.kind==="invoice"){INVOICES.find(x=>x.id===ctx.id).status="Sent";}
    else {ESTIMATES[ctx.projectId].status="Sent"; const p=PROJECTS.find(x=>x.id===ctx.projectId); if(p.status==="Draft"){p.status="Sent";p.stage="sent";}}
    appToast(how==="link"?T("Link copied"):F(how==="text"?"Texted to %@":"Emailed to %@",snap.client.name||T("client")));
  }
  closeStudio();
}
function openInvoice(id){const d=INVOICES.find(x=>x.id===id),p=projOf(d);
  return openStudio({mode:"doc",kind:"invoice",id,doc:d,client:clientOf(p),serviceAddress:p.addr})}
function newInvoice(pid){
  const p=PROJECTS.find(x=>x.id===pid),e=ESTIMATES[pid],num="INV-"+(nextInv++);
  const billed=INVOICES.filter(d=>d.projectId===pid).reduce((s,d)=>s+invTotal(d),0);
  // The first invoice copies the estimate's items; later ones bill what is left as one line, so nothing is billed twice.
  const items=billed>0?[it("Remaining balance",F("%@ of %@ already invoiced",money(billed),money(estTotal(e))),1,"job",Math.max(0,Math.round((estTotal(e)-billed)*100)/100))]
    :e.items.map(x=>({...x,id:"i"+Math.random().toString(36).slice(2,9)}));
  INVOICES.push(inv(num,pid,"Draft",0,15,items,{due:"Net 15",title:e.title,description:e.description}));
  return openInvoice(num);
}
function openEstimate(pid){const p=PROJECTS.find(x=>x.id===pid);
  return openStudio({mode:"doc",kind:"estimate",projectId:pid,doc:ESTIMATES[pid],client:clientOf(p),serviceAddress:p.addr},"Estimate editor")}
function openStyle(){return openStudio({mode:"style",kind:"invoice"},"Document style")}
function appToast(msg){const el=document.getElementById("apptoast"); el.textContent=msg; el.classList.add("on"); clearTimeout(appToast.t); appToast.t=setTimeout(()=>el.classList.remove("on"),2600)}

setTimeout(()=>{try{studioWin()}catch(e){}},900);
