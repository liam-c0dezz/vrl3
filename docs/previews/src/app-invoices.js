/* ===================== Invoices + Invoice Studio (InvoicesView.swift, InvoiceDetailView.swift) =====================
   Kept as its own file and inserted into easybid-app-preview.html by src/build-app-preview.py.
   Every invoice and estimate opens in the Invoice Studio (invoice-studio.html), which runs in a frame
   on top of the app at the phone's real size. Business details, logos and the document style are shared
   by all documents, the same as the app's Branding settings. */
const DAY=864e5;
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
function invPill(d){
  if(d.status==="Paid") return ["Paid","#1E7B34","#E5F4E8"];
  if(d.status==="Draft") return ["Draft","var(--itemText)","var(--pill)"];
  if(d.status==="Scheduled") return ["Scheduled","var(--accent)","rgba(29,82,151,.1)"];
  const n=dayDiff(d.dueDate);
  if(n===0) return ["Due today","#8A5A00","#FFF1CC"];
  if(n<0) return ["Overdue","#B42318","#FDECEC"];
  return [F("Due %@",shortDate(d.dueDate)),"var(--accent)","rgba(29,82,151,.1)",true];
}
const pillHTML=d=>{const [l,fg,bg,raw]=invPill(d);return `<span class="ipill" style="color:${fg};background:${bg}">${raw?esc(l):t(l)}</span>`};
function invRow(d,i){
  return `<button type="button" class="irow" data-act="openInvoice" data-id="${d.id}" style="animation-delay:${.04*i}s"><span class="iic">${S_("doc.text",18)}</span>
    <span class="inm"><b>${esc(projOf(d).client)}</b><span>${esc(d.number)}</span></span>
    <span class="iamt"><b>${money(invTotal(d))}</b>${pillHTML(d)}</span></button>`;
}
const counts=()=>({Draft:INVOICES.filter(d=>d.status==="Draft").length,Sent:INVOICES.filter(d=>d.status==="Sent"||d.status==="Scheduled").length,Paid:INVOICES.filter(d=>d.status==="Paid").length});
/* ---------- Invoices screen ---------- */
function invoicesView(){
  const I=S.inv, byMonth=d=>!I.month||monthKey(d.issued)===I.month;
  const q=I.q.trim().toLowerCase();
  const list=INVOICES.filter(byMonth).filter(d=>!I.status||d.status===I.status)
    .filter(d=>!q||[projOf(d).client,d.number,d.title].join(" ").toLowerCase().includes(q)).sort((a,b)=>b.issued.localeCompare(a.issued));
  const inPeriod=INVOICES.filter(byMonth), total=inPeriod.reduce((s,d)=>s+invTotal(d),0);
  const due=inPeriod.filter(d=>d.status!=="Paid"&&d.status!=="Draft").reduce((s,d)=>s+invTotal(d),0);
  const paid=inPeriod.filter(d=>d.status==="Paid"), coll=paid.reduce((s,d)=>s+invTotal(d),0);
  const months=[...new Set(INVOICES.map(d=>monthKey(d.issued)))].sort().reverse();
  const filtered=!!(I.status||I.month||q);
  const statuses=[["","All statuses"],["Draft","Draft"],["Scheduled","Scheduled"],["Sent","Sent"],["Paid","Paid"]];
  return `<div class="full appbg invscreen">
    <div class="invhead"><button type="button" class="circ" data-act="close" aria-label="${esc(T("Back"))}">${S_("arrow.left",16)}</button><h1>${t("Invoices")}</h1></div>
    <div class="scrollv" style="top:132px;bottom:0"><div class="stack" style="gap:16px;padding:4px 20px 124px">
      <div style="display:flex;justify-content:center;position:relative"><button type="button" class="period" data-act="invMenu" data-m="period" aria-haspopup="menu" aria-expanded="${I.menu==="period"}" aria-label="${esc(T("Choose period"))}"><span class="cal"><svg class="ic" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span><b>${I.month?esc(monthName(I.month)):t("All time")}</b>${S_("chevron.down",11)}</button>
        ${I.menu==="period"?`<div class="imenu" role="menu" style="top:48px">${[["","All time"],...months.map(m=>[m,null])].map(([v,l])=>`<button type="button" role="menuitemradio" aria-checked="${I.month===v}" data-act="invSet" data-k="month" data-v="${v}">${I.month===v?S_("checkmark",14):"<i></i>"}${l?t(l):esc(monthName(v))}</button>`).join("")}</div>`:""}</div>
      <div class="isum">${I.page===0
        ?`<span class="lab">${t("Total")}</span><b class="big">${money(total)}</b><span class="det">${t("Balance due")}: <span style="color:${due>0?"#B42318":"var(--itemText)"}">${money(due)}</span></span>`
        :`<span class="lab">${t("Collected")}</span><b class="big">${money(coll)}</b><span class="det">${paid.length===1?t("1 paid invoice"):t("%@ paid invoices",paid.length)}</span>`}</div>
      <div class="ictl"><button type="button" class="circ" data-act="invSearch" aria-label="${esc(T(I.searching?"Close search":"Search invoices"))}">${S_(I.searching?"xmark":"magnifyingglass",17)}</button>
        <div class="dots">${[0,1].map(k=>`<button type="button" data-act="invSet" data-k="page" data-v="${k}" aria-label="${esc(T(k?"Show collected":"Show total"))}" aria-pressed="${I.page===k}"><i></i></button>`).join("")}</div>
        <div style="position:relative"><button type="button" class="circ ${I.status?"on":""}" data-act="invMenu" data-m="status" aria-label="${esc(T("Filter by status"))}" aria-haspopup="menu" aria-expanded="${I.menu==="status"}"><svg class="ic" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M7 12h10M10 17h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
          ${I.menu==="status"?`<div class="imenu" role="menu" style="right:0;top:52px">${statuses.map(([v,l])=>`<button type="button" role="menuitemradio" aria-checked="${I.status===v}" data-act="invSet" data-k="status" data-v="${v}">${I.status===v?S_("checkmark",14):"<i></i>"}${t(l)}</button>`).join("")}</div>`:""}</div></div>
      ${I.searching?`<label class="isearch">${S_("magnifyingglass",16)}<input id="invq" type="search" value="${esc(I.q)}" placeholder="${esc(T("Search client or invoice number"))}" aria-label="${esc(T("Search invoices"))}" autocomplete="off"></label>`:""}
      ${list.length?`<div class="ilist">${list.map(invRow).join("")}</div>`
        :`<div class="iempty"><span class="ie">${S_("doc.text",22)}</span><b>${t(filtered?"No matching invoices":"No invoices yet")}</b><span>${t(filtered?"Try a different period, status or search.":"Create an invoice from a project and it will appear here.")}</span>${filtered?`<button type="button" data-act="invReset">${t("Show all invoices")}</button>`:""}</div>`}
    </div></div>
    ${I.menu?`<div class="menucatch" data-act="invMenu" data-m=""></div>`:""}
    <div class="icreate"><button type="button" class="press" data-act="pickProject">${S_("plus",16)}<span>${t("Create invoice")}</span></button></div>
  </div>`;
}
/* ---------- Choose a project (new invoice) ---------- */
function pickerSheet(){
  return `<div class="dim" data-act="closePicker"></div><div class="sheet picker" role="dialog" aria-modal="true" aria-labelledby="pkh">
    <div class="grab"></div><div class="pkhd"><b id="pkh">${t("Choose a project")}</b><button type="button" class="circ" data-act="closePicker" style="width:36px;height:36px" aria-label="${esc(T("Close"))}">${S_("xmark",13)}</button></div>
    <p class="pksub">${t("The invoice starts from the project's estimate.")}</p>
    <div class="ilist" style="margin:0 20px">${PROJECTS.map(p=>`<button type="button" class="irow" data-act="newInvoice" data-id="${p.id}"><span class="iic">${S_("folder.fill",17)}</span><span class="inm"><b>${esc(p.title)}</b><span>${esc(p.client)} · ${esc(p.num)}</span></span><span class="iamt"><b>${money(estTotal(ESTIMATES[p.id]))}</b><span style="color:var(--muted)">${S_("chevron.right",12)}</span></span></button>`).join("")}</div></div>`;
}
/* ---------- Project tabs ---------- */
function projInvoicesBody(p){
  const list=INVOICES.filter(d=>d.projectId===p.id).sort((a,b)=>b.issued.localeCompare(a.issued));
  const billed=list.reduce((s,d)=>s+invTotal(d),0), est=estTotal(ESTIMATES[p.id]), left=Math.max(0,est-billed);
  const create=`<button type="button" class="actbtn press" data-act="newInvoice" data-id="${p.id}" style="height:50px;border-radius:999px;padding:0 22px;font:600 17px var(--sf);display:flex;align-items:center;justify-content:center;gap:8px">${S_("plus",15)}${t(list.length?"New invoice":"Create from estimate")}</button>`;
  if(!list.length) return `<div class="dcard" style="padding:30px 24px;display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center"><span style="width:56px;height:56px;border-radius:50%;background:var(--pill);display:grid;place-items:center;color:var(--accent)">${S_("doc.plaintext.fill",24)}</span>
    <b style="font:700 20px var(--sf)">${t("Create an invoice")}</b><span style="font:400 15px/20px var(--sf);color:var(--secondary);white-space:pre-line">${t("Turn your estimate into an itemized\ninvoice and send it to your client\nto get paid.")}</span>${create}</div>`;
  return `<div class="dcard" style="padding:18px;display:flex;gap:10px">${[["Estimate",est],["Invoiced",billed],["Left to bill",left]].map(([l,v])=>`<div class="metric"><span>${t(l)}</span><b>${money(v)}</b></div>`).join("")}</div>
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
function openStudio(ctx,jumpLabel){
  S.studio=jumpLabel||"Invoice editor"; S.picker=false; render();
  const host=document.getElementById("studioHost"); host.classList.add("on"); host.setAttribute("aria-hidden","false");
  return studioWin().then(w=>{w.ebStudio.open({...ctx,onLeave:(reason,snap,how)=>studioLeave(ctx,reason,snap,how),onSave:snap=>applySnap(ctx,snap)}); setTimeout(()=>studioFrame.focus(),50)});
}
function closeStudio(){ S.studio=null; const host=document.getElementById("studioHost"); host.classList.remove("on"); host.setAttribute("aria-hidden","true"); render(); }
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
