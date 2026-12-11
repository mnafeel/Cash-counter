import{o as e}from"./rolldown-runtime-DAXXjFlN.js";import{c as t,f as n,i as r,l as i,o as a,p as o,r as s,s as c,t as l}from"./vendor-D7tWGQ-x.js";import{Bs as u,Cn as d,Go as f,Gs as p,Jo as m,Rs as h,Sn as ee,Vo as te,_n as g,bn as ne,cs as _,gn as v,gs as y,hn as re,hs as b,mn as ie,os as ae,pn as oe,qo as x,us as se,vn as ce,xn as le,yn as ue}from"./sync-CqN1lLbo.js";import{B as S,D as C,H as w,Ht as T,I as E,L as de,O as fe,R as D,Ut as pe,Wt as me,Y as he,k as O,q as k,z as A,zt as ge}from"./index-B9OoqrtC.js";import{t as _e}from"./useAppPageBack-BtnMTiDI.js";var j=e(o(),1),M=l();function N(){let{data:e,updateAdvanceSalesCountMode:t,setCustomerAdvanceCountInSales:n,unapplyCustomerAdvanceFromSale:r}=pe(),i=f(e)===`on_receive`,[a,o]=(0,j.useState)(``),s=(0,j.useDeferredValue)(a),c=(0,j.useMemo)(()=>m(e),[e]),l=(0,j.useMemo)(()=>x(e),[e]),d=(0,j.useMemo)(()=>{let e=s.trim().toLowerCase();return e?c.filter(t=>`${t.customerName} ${t.payLabel} ${t.note??``} ${t.amount} ${t.remaining}`.toLowerCase().includes(e)):c},[c,s]),h=(0,j.useMemo)(()=>{let e=s.trim().toLowerCase();return e?l.filter(t=>`${t.customerName} ${t.saleLabel} ${t.note??``} ${t.amount}`.toLowerCase().includes(e)):l},[l,s]);return(0,M.jsxs)(`div`,{className:`advance-settings`,children:[(0,M.jsxs)(`header`,{className:`advance-settings-head`,children:[(0,M.jsx)(`h3`,{children:`Advance settings`}),(0,M.jsx)(`p`,{children:`All advance payments are listed here. Toggle Add to sales per advance, and unapply from a bill when needed.`})]}),(0,M.jsxs)(`button`,{type:`button`,className:`advance-sales-toggle ${i?`advance-sales-toggle--on`:``}`,"aria-pressed":i,onClick:()=>t(i?`on_bill`:`on_receive`),children:[(0,M.jsx)(`span`,{className:`advance-sales-toggle__track`,"aria-hidden":`true`,children:(0,M.jsx)(`span`,{className:`advance-sales-toggle__thumb`})}),(0,M.jsxs)(`span`,{className:`advance-sales-toggle__copy`,children:[(0,M.jsx)(`span`,{className:`advance-sales-toggle__title`,children:`Default · Add to sales`}),(0,M.jsx)(`span`,{className:`advance-sales-toggle__detail`,children:i?`ON — new advances count in Sales when received; bills later only take remaining`:`OFF — new advances join the bill total when you generate a sale`})]})]}),(0,M.jsx)(`input`,{className:`advance-settings-search`,type:`search`,value:a,onChange:e=>o(e.target.value),placeholder:`Search customer, amount…`,"aria-label":`Search advances`}),(0,M.jsxs)(`section`,{className:`advance-settings-manage`,"aria-label":`Advance payments`,children:[(0,M.jsx)(`h4`,{className:`advance-settings-manage__title`,children:`Advance payments`}),(0,M.jsx)(`p`,{className:`advance-settings-manage__intro`,children:`Each advance bill — applied amount goes to the sale; remaining stays as open advance.`}),d.length===0?(0,M.jsx)(`p`,{className:`advance-settings-empty`,children:c.length===0?`No advance payments recorded yet.`:`No matches for this search.`}):(0,M.jsx)(`ul`,{className:`advance-settings-list`,children:d.map(e=>(0,M.jsxs)(`li`,{className:`advance-settings-row`,children:[(0,M.jsxs)(`div`,{className:`advance-settings-row__main`,children:[(0,M.jsx)(`strong`,{children:e.customerName}),(0,M.jsx)(`span`,{className:`advance-settings-row__amount`,children:u(e.amount)})]}),(0,M.jsxs)(`div`,{className:`advance-settings-row__meta`,children:[(0,M.jsx)(`span`,{children:e.payLabel}),(0,M.jsx)(`span`,{children:p(e.at)})]}),(0,M.jsxs)(`div`,{className:`advance-settings-row__meta`,children:[(0,M.jsxs)(`span`,{children:[`Applied `,u(e.applied)]}),(0,M.jsxs)(`span`,{children:[`Remaining `,u(e.remaining)]}),(0,M.jsx)(`span`,{className:`advance-settings-status advance-settings-status--${e.remaining<=.01?`applied`:e.applied>.01?`partial`:`open`}`,children:e.remaining<=.01?`Applied`:e.applied>.01?`Partial`:`Open`})]}),e.note?(0,M.jsx)(`p`,{className:`advance-settings-row__note`,children:e.note}):null,(0,M.jsxs)(`button`,{type:`button`,className:`advance-sales-toggle advance-sales-toggle--compact ${e.countInSalesOnReceive?`advance-sales-toggle--on`:``}`,"aria-pressed":e.countInSalesOnReceive,onClick:()=>n(e.id,!e.countInSalesOnReceive),children:[(0,M.jsx)(`span`,{className:`advance-sales-toggle__track`,"aria-hidden":`true`,children:(0,M.jsx)(`span`,{className:`advance-sales-toggle__thumb`})}),(0,M.jsxs)(`span`,{className:`advance-sales-toggle__copy`,children:[(0,M.jsx)(`span`,{className:`advance-sales-toggle__title`,children:`Add to sales`}),(0,M.jsx)(`span`,{className:`advance-sales-toggle__detail`,children:e.countInSalesOnReceive?`ON — in Sales when received; bill uses remaining only`:`OFF — included in the bill total when applied`})]})]})]},e.id))})]}),(0,M.jsxs)(`section`,{className:`advance-settings-manage`,"aria-label":`Manage apply`,children:[(0,M.jsx)(`h4`,{className:`advance-settings-manage__title`,children:`Manage apply`}),(0,M.jsx)(`p`,{className:`advance-settings-manage__intro`,children:`Unapply an advance from a bill if it was applied by mistake.`}),h.length===0?(0,M.jsx)(`p`,{className:`advance-settings-empty`,children:l.length===0?`No advances applied to sales yet.`:`No matches for this search.`}):(0,M.jsx)(`ul`,{className:`advance-settings-list`,children:h.map(e=>(0,M.jsxs)(`li`,{className:`advance-settings-row`,children:[(0,M.jsxs)(`div`,{className:`advance-settings-row__main`,children:[(0,M.jsx)(`strong`,{children:e.customerName}),(0,M.jsx)(`span`,{className:`advance-settings-row__amount`,children:u(e.amount)})]}),(0,M.jsxs)(`div`,{className:`advance-settings-row__meta`,children:[(0,M.jsx)(`span`,{className:`advance-settings-status advance-settings-status--applied`,children:`Applied`}),(0,M.jsx)(`span`,{children:e.saleLabel}),(0,M.jsx)(`span`,{children:p(e.at)})]}),e.note?(0,M.jsx)(`p`,{className:`advance-settings-row__note`,children:e.note}):null,(0,M.jsx)(`button`,{type:`button`,className:`advance-settings-unapply`,onClick:()=>r(e.id),children:`Unapply`})]},e.id))})]})]})}var ve=e(n(),1);function P(e){return e.replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`)}function F(e){return new Intl.DateTimeFormat(`en-IN`,{day:`2-digit`,month:`short`,year:`numeric`}).format(new Date(e))}function ye(e){if(Number.isInteger(e))return String(e);let t=Math.round(e*100)/100;return String(t)}var be=`
  * { box-sizing: border-box; }
  @page {
    size: A4;
    margin: 8mm 10mm 12mm;
  }
  html, body {
    margin: 0;
    padding: 0;
    color: #161616;
    font-family: "Segoe UI", "Helvetica Neue", Helvetica, Arial, sans-serif;
    font-size: 11.5px;
    line-height: 1.3;
    background: #fff;
  }
  .sheet {
    width: 190mm;
    max-width: 190mm;
    margin: 0 auto;
    height: 271mm;
    max-height: 271mm;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .sheet + .sheet { margin-top: 0; }
  .heading {
    margin: 0 0 3px;
    padding: 0;
    flex: 0 0 auto;
    text-align: center;
    font-size: 14px;
    font-weight: 800;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: #111;
  }
  .frame {
    border: 2px solid #1a1a1a;
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
    height: 100%;
    background: #fff;
    overflow: hidden;
  }
  .meta {
    display: grid;
    grid-template-columns: 1.35fr 0.9fr;
    align-items: center;
    flex: 0 0 auto;
    min-height: 42px;
    padding: 0 12px;
    border-bottom: 1.5px solid #1a1a1a;
    background: #fff;
  }
  .meta-left { min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 2px; }
  .meta-right {
    justify-self: end;
    width: max-content;
    max-width: 100%;
    text-align: left;
    padding-right: 20px;
  }
  .meta-line {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: #161616;
    line-height: 1.35;
  }
  .meta-line + .meta-line { margin-top: 2px; }
  .meta-line .lbl,
  .meta-line .val {
    font-size: 12px;
    font-weight: 600;
    color: #111;
  }
  .meta-line .lbl { font-weight: 700; margin-right: 4px; }
  .meta-line--bill .val {
    font-size: 13px;
    font-weight: 800;
    letter-spacing: 0.02em;
    color: #000;
  }
  .items-wrap {
    flex: 1 1 auto;
    min-height: 0;
    position: relative;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .v-rules {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 2;
  }
  .v-rules i {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 0;
    border-left: 1.25px solid #1a1a1a;
  }
  .v-rules i:nth-child(1) { left: 7%; }
  .v-rules i:nth-child(2) { left: 52%; }
  .v-rules i:nth-child(3) { left: 60%; }
  .v-rules i:nth-child(4) { left: 73%; }
  .v-rules i:nth-child(5) { left: 86%; }
  table.items {
    width: 100%;
    height: auto;
    border-collapse: collapse;
    table-layout: fixed;
    position: relative;
    z-index: 1;
    flex: 0 0 auto;
  }
  table.items th,
  table.items td {
    border-right: none;
    border-bottom: none;
    padding: 1px 5px;
    vertical-align: middle;
    background: transparent;
    line-height: 1.25;
  }
  table.items thead th {
    border-bottom: 1.5px solid #1a1a1a;
    background: transparent;
    font-size: 9.5px;
    font-weight: 800;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    text-align: center;
    color: #222;
    padding-top: 3px;
    padding-bottom: 3px;
    line-height: 1.2;
  }
  table.items th.sl,
  table.items td.sl {
    width: 7%;
    text-align: center;
    font-weight: 700;
    white-space: nowrap;
  }
  table.items th.sl {
    font-size: 8.5px;
    letter-spacing: 0.01em;
    padding-left: 2px;
    padding-right: 2px;
  }
  table.items th.item,
  table.items td.item { width: 45%; text-align: left; }
  table.items td.item { font-weight: 600; }
  table.items th.unit,
  table.items td.unit { width: 8%; text-align: center; }
  table.items th.rate,
  table.items td.rate,
  table.items th.qty,
  table.items td.qty,
  table.items th.total,
  table.items td.total {
    width: 13.333%;
    text-align: right;
    white-space: nowrap;
  }
  table.items td.total { font-weight: 800; }
  table.items tr.item-row td {
    height: 5mm;
    max-height: 5mm;
  }
  .items-fill { flex: 1 1 auto; min-height: 0; }
  .footer {
    display: grid;
    grid-template-columns: 1.2fr 0.95fr;
    flex: 0 0 auto;
    border-top: 2px solid #1a1a1a;
    margin-top: 0;
    background: #fff;
  }
  .footer-left {
    padding: 10px 12px 12px;
    border-right: 2px solid #1a1a1a;
  }
  .words-label {
    margin: 0 0 4px;
    font-size: 9.5px;
    font-weight: 800;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: #444;
  }
  .words-value {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: #161616;
    line-height: 1.35;
  }
  .footer-right { padding: 8px 12px 10px; }
  .totals-row {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    padding: 2px 0;
    font-size: 10.5px;
  }
  .totals-row strong { font-weight: 700; }
  .totals-row--discount {
    border-top: 1px solid #1a1a1a;
    margin-top: 2px;
    padding-top: 5px;
  }
  .totals-row--grand {
    margin-top: 5px;
    padding-top: 7px;
    border-top: 1.5px solid #1a1a1a;
    font-size: 14.5px;
  }
  .totals-row--grand span,
  .totals-row--grand strong {
    font-weight: 900;
    color: #000;
  }
  @media print {
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .sheet {
      break-after: page;
      page-break-after: always;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .sheet:last-child {
      break-after: auto;
      page-break-after: auto;
    }
  }
  @media screen {
    .sheet + .sheet {
      margin-top: 16px;
      border-top: 1px dashed #ccc;
      padding-top: 16px;
      height: auto;
      max-height: none;
    }
    .sheet {
      height: auto;
      max-height: none;
      min-height: 271mm;
    }
    .frame { min-height: 255mm; }
  }
`;function xe(e,t){return e.map((e,n)=>{let r=e.amount>0?e.amount:e.quantity*e.rate;return`<tr class="item-row">
        <td class="sl">${t+n+1}</td>
        <td class="item">${P(e.itemName.trim())}</td>
        <td class="unit">${P(v(e.unit))}</td>
        <td class="rate">${P(u(e.rate))}</td>
        <td class="qty">${P(ye(e.quantity))}</td>
        <td class="total">${P(u(r))}</td>
      </tr>`}).join(``)}function I(e){return`<div class="items-wrap">
        <div class="v-rules" aria-hidden="true">
          <i></i><i></i><i></i><i></i><i></i>
        </div>
        <table class="items">
          <thead>
            <tr>
              <th class="sl">SL&nbsp;NO</th>
              <th class="item">Item</th>
              <th class="unit">Unit</th>
              <th class="rate">Rate</th>
              <th class="qty">Qty</th>
              <th class="total">Total</th>
            </tr>
          </thead>
          <tbody>
            ${e||``}
          </tbody>
        </table>
        <div class="items-fill" aria-hidden="true"></div>
      </div>`}function Se(e){let t=(e.billLines??[]).filter(e=>e.itemName.trim()&&e.quantity>0&&e.rate>=0),n=t.reduce((e,t)=>e+(t.amount>0?t.amount:t.quantity*t.rate),0),r=e.discountAmount??0,i=e.gstPercent??0,a=e.cgstAmount??0,o=e.sgstAmount??0,s=a+o,c=e.billAmount,l=e.utilityBillNo==null?`—`:String(e.utilityBillNo),d=e.customerName?.trim()||`Walk-in`,f=e.customerPhone?.trim()||``,p=e.createdAt,m=i>0?i/2:0,h=A(t),ee=Math.max(1,h.length),te=s>.01?`<div class="totals-row"><span>CGST${m?` (${P(String(m))}%)`:``}</span><strong>${P(u(a))}</strong></div>
          <div class="totals-row"><span>SGST${m?` (${P(String(m))}%)`:``}</span><strong>${P(u(o))}</strong></div>`:``,g=r>.01?`<div class="totals-row totals-row--discount"><span>Discount</span><strong>− ${P(u(r))}</strong></div>`:``,ne=`<footer class="footer">
        <div class="footer-left">
          <p class="words-label">Total in Words</p>
          <p class="words-value">${P(he(c))}</p>
        </div>
        <div class="footer-right">
          <div class="totals-row"><span>Total</span><strong>${P(u(n))}</strong></div>
          ${g}
          ${te}
          <div class="totals-row totals-row--grand"><span>Grand Total</span><strong>${P(u(c))}</strong></div>
        </div>
      </footer>`,_=`<section class="meta" aria-label="Customer details">
        <div class="meta-left">
          <p class="meta-line"><span class="lbl">Name :</span><span class="val">${P(d)}</span></p>
          ${f?`<p class="meta-line"><span class="lbl">Phone :</span><span class="val">${P(f)}</span></p>`:``}
        </div>
        <div class="meta-right">
          <p class="meta-line meta-line--bill"><span class="lbl">Bill NO:</span><span class="val">${P(l)}</span></p>
          <p class="meta-line"><span class="lbl">Date :</span><span class="val">${P(F(p))}</span></p>
        </div>
      </section>`,v=0;return`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="author" content="" />
  <title>&#8203;</title>
  <style>${be}</style>
</head>
<body>
  ${h.map((e,t)=>{let n=t===0,r=t===ee-1,i=v;v+=e.length;let a=xe(e,i);return`<div class="sheet">
    <h1 class="heading">Estimate Bill</h1>
    <div class="${r?`frame frame--last`:`frame`}">
      ${n?_:``}
      ${I(a)}
      ${r?ne:``}
    </div>
  </div>`}).join(`
`)}
</body>
</html>`}async function Ce(e){let t=k();return w(Se(e),{autoPrint:t.autoOpenPrintDialog!==!1,preferDirectPrinter:!0,pdfFileName:`estimate-bill-${e.utilityBillNo??e.id.slice(0,6)}.pdf`})}function L(){return{id:crypto.randomUUID(),alias:``,itemName:``,unit:`pieces`,quantity:0,rate:0}}function R(){let{data:e}=pe(),{upsertBillingProduct:t,removeBillingProduct:n,upsertCustomerProfile:r,saveUtilityPendingBill:i}=me(),a=e.billingProducts??[],o=e.customerProfiles??[];(0,j.useEffect)(()=>{d(e.sales)},[e.sales]);let s=(0,j.useMemo)(()=>e.sales.filter(e=>g(e)).sort((e,t)=>new Date(t.createdAt).getTime()-new Date(e.createdAt).getTime()),[e.sales]),c=(0,j.useMemo)(()=>{let t=new Set;for(let e of o)t.add(e.name);for(let n of e.sales){let e=n.customerName?.trim();e&&t.add(e)}return Array.from(t).sort((e,t)=>e.localeCompare(t))},[o,e.sales]),[l,f]=(0,j.useState)(`list`),[p,m]=(0,j.useState)(null),[te,_]=(0,j.useState)(``),[y,b]=(0,j.useState)(``),[x,S]=(0,j.useState)(``),[C,w]=(0,j.useState)([L()]),[T,E]=(0,j.useState)(null),[de,D]=(0,j.useState)(`item`),[he,O]=(0,j.useState)(``),[k,A]=(0,j.useState)(`percent`),[ge,_e]=(0,j.useState)(``),[N,P]=(0,j.useState)(``),[F,ye]=(0,j.useState)(!1),[be,xe]=(0,j.useState)(``),[I,Se]=(0,j.useState)(!1),[R,we]=(0,j.useState)(0),[z,B]=(0,j.useState)(``),[Te,V]=(0,j.useState)(``),[H,U]=(0,j.useState)(`pieces`),[Ee,W]=(0,j.useState)(``),[G,De]=(0,j.useState)(null),K=(0,j.useRef)({}),Oe=(0,j.useRef)({}),q=(0,j.useRef)({}),ke=(0,j.useRef)(null),Ae=(0,j.useRef)(null),J=(0,j.useRef)(null);(0,j.useEffect)(()=>{let e=J.current;if(!e)return;let t=K.current[e];t&&(J.current=null,E(e),D(`item`),t.focus())},[C]);let Y=(0,j.useMemo)(()=>C.reduce((e,t)=>!t.itemName.trim()||!(t.quantity>0)?e:e+Math.max(0,t.quantity)*Math.max(0,t.rate),0),[C]),je=(0,j.useMemo)(()=>{let e=Math.max(0,Number(he)||0);return k===`percent`?Math.round(Math.min(100,e)/100*Y*100)/100:Math.min(Y,e)},[he,k,Y]),X=(0,j.useMemo)(()=>oe(C,je,Math.max(0,Number(ge)||0)),[C,je,ge]),Me=(0,j.useMemo)(()=>{if(!T||de!==`item`)return[];let e=C.find(e=>e.id===T);if(!e)return[];let t=e.itemName.trim()||e.alias.trim();return t?ce(a,t,8):[]},[T,de,C,a]),[Ne,Pe]=(0,j.useState)(null);(0,j.useLayoutEffect)(()=>{if(!T||de!==`item`||Me.length===0){Pe(null);return}let e=()=>{let e=K.current[T];if(!e){Pe(null);return}let t=e.getBoundingClientRect();Pe({top:t.bottom+4,left:t.left,width:Math.max(t.width,220)})};return e(),window.addEventListener(`resize`,e),window.addEventListener(`scroll`,e,!0),()=>{window.removeEventListener(`resize`,e),window.removeEventListener(`scroll`,e,!0)}},[T,de,Me.length,C]);function Fe(){m(null),_(``),b(``),S(``),w([L()]),O(``),A(`percent`),_e(``),P(``),E(null),D(`item`),Se(!1),we(0)}function Ie(){let e=L();m(null),_(``),b(``),S(``),w([e]),O(``),A(`percent`),_e(``),P(``),Se(!1),we(0),E(e.id),D(`item`),f(`editor`),window.setTimeout(()=>K.current[e.id]?.focus(),40)}function Le(t){let n=ee(t,e.sales),r=re(n,e.sales),i=r??(n.status===`pending`?n:void 0),a=ae(n,e.sales),o=se(n),s=Math.max(0,Math.round((o-a)*100)/100),c=n.status===`paid`&&!r&&(a>.01?s<=.01:!0);return{created:n,pending:i,paid:a,gross:o,remaining:s,fullyPaid:c,canEdit:n.status===`pending`||!!r||!c}}function Re(e,t){let n=Le(e),r=n.fullyPaid&&n.created.status===`paid`&&!t?.forceEdit;r&&P(`This bill is settled and cannot be edited.`),m(n.created.id),_(n.created.customerName??``),b(n.created.customerPhone??``),S(n.created.customerAddress??``),A(`amount`),O(n.created.discountAmount?String(n.created.discountAmount):``),_e(n.created.gstPercent?String(n.created.gstPercent):``);let i=(n.created.billLines??[]).map(e=>({id:e.id,productId:e.productId,alias:e.alias??``,itemName:e.itemName,unit:e.unit,quantity:e.quantity,rate:e.rate}))??[];w(i.length>0?Be(i):[L()]),Se(r),we(n.paid),P(r?`Settled bill — view / print only.`:n.paid>.01?`Received ${u(n.paid)} kept. Only the remaining balance updates on save.`:``),f(`editor`)}function Z(e,t){w(n=>n.map(n=>n.id===e?{...n,...t}:n))}function Q(e){return!e.itemName.trim()&&!e.alias.trim()&&!e.productId&&!(e.quantity>0)&&!(e.rate>0)}function ze(e){let t=e.filter(e=>!Q(e));return t.length>0?t:[L()]}function Be(e){let t=e.filter(e=>!Q(e));if(t.length===0)return[L()];let n=e.find(e=>Q(e)&&!t.some(t=>t.id===e.id));return n?[...t,n]:[...t,L()]}function Ve(e){E(e),D(`rate`),window.setTimeout(()=>{let t=Oe.current[e];t?.focus(),t?.select()},0)}function He(e){E(e),D(`qty`),window.setTimeout(()=>{let t=q.current[e];t?.focus(),t?.select()},0)}function Ue(e){J.current=e,E(e),D(`item`),window.requestAnimationFrame(()=>{let t=K.current[e];t&&(J.current=null,t.focus())})}function We(){J.current=null,w(e=>ze(e)),E(null),D(`item`),window.setTimeout(()=>ke.current?.focus(),0)}function Ge(e,t,n,r){return e.productId&&e.productId===t||ue(e.alias)&&ue(e.alias)===ue(n)?!0:e.itemName.trim().toLowerCase()===r.trim().toLowerCase()}function Ke(e,t){let n=le(a,t);if(!n)return!1;let r=C.find(t=>t.id===e);return r&&Ge(r,n.id,n.alias,n.name)&&r?Z(e,{productId:n.id,alias:n.alias,itemName:n.name,unit:n.unit}):Z(e,{productId:n.id,alias:n.alias,itemName:n.name,unit:n.unit,rate:n.defaultRate&&n.defaultRate>0?n.defaultRate:0,quantity:0}),Ve(e),!0}function qe(e){let t=C.find(t=>t.id===e);if(!t)return;let n=t.itemName.trim();if(!n){We();return}Ke(e,n)||P(`No product for “${n}”. Add it under Products, or pick a suggestion.`)}function Je(e){He(e)}function Ye(e){let t=C.find(t=>t.id===e);if(!t||!t.itemName.trim()){We();return}if(!(t.quantity>0)){P(`Enter quantity, then press Enter for the next line.`);return}let n=L(),r=n.id;w(t=>{let i=t.findIndex(t=>t.id===e);if(i<0)return t;let a=t.filter(t=>!Q(t)||t.id===e);for(let e=i+1;e<t.length;e+=1){let n=t[e];if(n){if(Q(n))return r=n.id,Be(a);if(!Q(n))return r=n.id,Be(t)}}return r=n.id,[...a.filter(t=>!Q(t)||t.id===e),n]}),Ue(r)}function Xe(){let e=Math.max(0,Number(he)||0);if(k===`percent`){let t=Math.round(Math.min(100,e)/100*Y*100)/100;O(t>0?String(t):``),A(`amount`)}else{let t=Y>0?Math.round(e/Y*1e4)/100:0;O(t>0?String(t):``),A(`percent`)}}function Ze(){let e=ue(z),n=Te.trim();if(!e||!n){P(`Product alias and name are required.`);return}t({id:G??void 0,alias:e,name:n,unit:H,defaultRate:Ee.trim()?Number(Ee):void 0}),B(``),V(``),U(`pieces`),W(``),De(null),P(`Saved product ${e} → ${n}`)}async function $(t){if(I){P(`Settled bill cannot be edited.`);return}let n=te.trim();if(!n){P(`Customer name is required.`);return}let a=ie(C);if(a.length===0){P(`Add at least one item.`);return}if(!(X.grandTotal>0)){P(`Grand total must be greater than zero.`);return}if(R>.01&&X.grandTotal+.01<R){P(`Grand total cannot be below received payment (${u(R)}).`);return}ye(!0),P(``);try{r({name:n,phone:y,address:x});let o=p?e.sales.find(e=>e.id===p):void 0,s=i({id:p??void 0,customerName:n,customerPhone:y,customerAddress:x,billLines:a,discountAmount:X.discountAmount,gstPercent:X.gstPercent,cgstAmount:X.cgstAmount,sgstAmount:X.sgstAmount,grandTotal:X.grandTotal,utilityBillNo:o?.utilityBillNo,asPending:t.asPending});t.andPrint&&s&&await Ce({id:s.id,billAmount:X.grandTotal,originalBillAmount:X.grandTotal,paidAmount:0,changeAmount:0,payType:`cash`,status:`pending`,customerName:n,customerPhone:y.trim()||void 0,customerAddress:x.trim()||void 0,billLines:a,discountAmount:X.discountAmount||void 0,gstPercent:X.gstPercent||void 0,cgstAmount:X.cgstAmount||void 0,sgstAmount:X.sgstAmount||void 0,utilityBillNo:s.utilityBillNo??o?.utilityBillNo,source:`utilities`,utilityDocKind:`created`,createdAt:o?.createdAt??new Date().toISOString()}),P(t.andPrint?`Saved to pending and sent to print/PDF.`:t.asPending?`Saved to pending.`:`Bill settled (not sent to pending).`),f(`list`),Fe()}catch{P(`Could not save bill.`)}finally{ye(!1)}}(0,j.useEffect)(()=>{if(l!==`editor`||I||F)return;function e(e){if(!(e.altKey||e.metaKey))return;let t=e.key.toLowerCase();if(t===`b`){e.preventDefault(),$({asPending:!0,andPrint:!1});return}if(t===`s`){e.preventDefault(),$({asPending:!1,andPrint:!1});return}t===`p`&&(e.preventDefault(),$({asPending:!0,andPrint:!0}))}return window.addEventListener(`keydown`,e),()=>window.removeEventListener(`keydown`,e)},[l,I,F,te,y,x,C,X,p,R]);let Qe=(0,j.useMemo)(()=>{let e=be.trim().toLowerCase();return e?s.filter(t=>[t.customerName,t.customerPhone,t.utilityBillNo,...(t.billLines??[]).map(e=>e.itemName)].join(` `).toLowerCase().includes(e)):s},[s,be]);if(l===`products`)return(0,M.jsxs)(`div`,{className:`billing-workspace billing-product-panel`,children:[(0,M.jsxs)(`header`,{className:`billing-workspace__bar`,children:[(0,M.jsx)(`button`,{type:`button`,className:`billing-workspace__back`,onClick:()=>f(`list`),children:`← Billing`}),(0,M.jsx)(`h2`,{children:`Products & aliases`}),(0,M.jsx)(`span`,{className:`billing-workspace__hint`,children:`Type FR / FRO / frock in Item → Enter`})]}),(0,M.jsxs)(`form`,{className:`billing-product-form`,onSubmit:e=>{e.preventDefault(),Ze()},children:[(0,M.jsx)(`p`,{className:`billing-product-form__title`,children:G?`Edit product`:`Add product`}),(0,M.jsxs)(`label`,{className:`billing-product-form__alias`,children:[`Alias`,(0,M.jsx)(`input`,{value:z,onChange:e=>B(e.target.value.toUpperCase()),placeholder:`FR`,autoComplete:`off`})]}),(0,M.jsxs)(`label`,{className:`billing-product-form__name`,children:[`Full name`,(0,M.jsx)(`input`,{value:Te,onChange:e=>V(e.target.value),placeholder:`Frock`,autoComplete:`off`})]}),(0,M.jsxs)(`label`,{className:`billing-product-form__unit`,children:[`Unit`,(0,M.jsxs)(`div`,{className:`billing-unit-toggle`,role:`group`,"aria-label":`Product unit`,children:[(0,M.jsx)(`button`,{type:`button`,className:H===`pieces`?`is-active`:void 0,onClick:()=>U(`pieces`),children:`Pieces`}),(0,M.jsx)(`button`,{type:`button`,className:H===`boxes`?`is-active`:void 0,onClick:()=>U(`boxes`),children:`Boxes`})]})]}),(0,M.jsxs)(`label`,{className:`billing-product-form__rate`,children:[`Default rate`,(0,M.jsx)(`input`,{value:Ee,onChange:e=>W(e.target.value),placeholder:`Optional`,inputMode:`decimal`})]}),(0,M.jsxs)(`div`,{className:`billing-product-form__actions`,children:[G?(0,M.jsx)(`button`,{type:`button`,className:`billing-workspace__ghost`,onClick:()=>{De(null),B(``),V(``),U(`pieces`),W(``),P(``)},children:`Cancel`}):null,(0,M.jsx)(`button`,{type:`submit`,className:`billing-workspace__primary`,children:G?`Save changes`:`Add product`})]})]}),N?(0,M.jsx)(`p`,{className:`billing-workspace__status`,children:N}):null,a.length===0?(0,M.jsxs)(`p`,{className:`billing-workspace__empty`,children:[`No products yet. Add an alias like `,(0,M.jsx)(`strong`,{children:`FR`}),` for `,(0,M.jsx)(`strong`,{children:`Frock`}),`.`]}):(0,M.jsx)(`ul`,{className:`billing-product-list`,children:a.map(e=>(0,M.jsxs)(`li`,{className:`billing-product-card${G===e.id?` is-editing`:``}`,children:[(0,M.jsxs)(`div`,{children:[(0,M.jsx)(`span`,{className:`billing-product-card__alias`,children:e.alias}),(0,M.jsx)(`p`,{className:`billing-product-card__name`,children:e.name}),(0,M.jsxs)(`p`,{className:`billing-product-card__meta`,children:[v(e.unit),e.defaultRate==null?``:` · ₹${u(e.defaultRate)}`]})]}),(0,M.jsxs)(`div`,{className:`billing-product-card__actions`,children:[(0,M.jsx)(`button`,{type:`button`,className:`billing-workspace__ghost`,onClick:()=>{De(e.id),B(e.alias),V(e.name),U(e.unit),W(e.defaultRate==null?``:String(e.defaultRate)),P(`Editing ${e.alias}`)},children:`Edit`}),(0,M.jsx)(`button`,{type:`button`,className:`billing-workspace__danger`,onClick:()=>{window.confirm(`Delete product “${e.alias} — ${e.name}”?`)&&(n(e.id),G===e.id&&(De(null),B(``),V(``),U(`pieces`),W(``)))},children:`Delete`})]})]},e.id))})]});if(l===`editor`){let t=(p?e.sales.find(e=>e.id===p):void 0)?.utilityBillNo??ne();return(0,M.jsxs)(`div`,{className:`billing-workspace billing-workspace--editor`,children:[(0,M.jsxs)(`header`,{className:`billing-workspace__bar billing-workspace__bar--compact`,children:[(0,M.jsx)(`button`,{type:`button`,className:`billing-workspace__back`,onClick:()=>{f(`list`),Fe()},children:`← Bills`}),(0,M.jsx)(`div`,{className:`billing-workspace__bar-actions`,children:(0,M.jsx)(`button`,{type:`button`,className:`billing-workspace__ghost`,onClick:()=>f(`products`),children:`Products`})})]}),(0,M.jsxs)(`div`,{className:`billing-editor${I?` billing-editor--locked`:``}`,children:[(0,M.jsx)(`span`,{className:`billing-bill-corner`,title:`Bill number`,children:t}),(0,M.jsx)(`h2`,{className:`billing-editor__title`,children:p?I?`View bill`:`Edit bill`:`New bill`}),R>.01?(0,M.jsxs)(`p`,{className:`billing-workspace__status billing-workspace__status--paid`,children:[`Received `,u(R),X.grandTotal>R?` · Remaining pending ${u(Math.max(0,X.grandTotal-R))}`:` · Settled`]}):null,(0,M.jsxs)(`section`,{className:`billing-customer`,"aria-label":`Customer details`,children:[(0,M.jsx)(fe,{value:te,suggestions:c,onChange:e=>{_(e);let t=o.find(t=>t.name.toLowerCase()===e.trim().toLowerCase());t?.phone&&b(t.phone),t?.address&&S(t.address)},placeholder:`Type or select customer`}),(0,M.jsxs)(`label`,{className:`billing-field`,children:[(0,M.jsx)(`span`,{children:`Phone`}),(0,M.jsx)(`input`,{value:y,onChange:e=>b(e.target.value),placeholder:`Phone number`,inputMode:`tel`,autoComplete:`tel`})]}),(0,M.jsxs)(`label`,{className:`billing-field`,children:[(0,M.jsx)(`span`,{children:`Address (optional)`}),(0,M.jsx)(`input`,{value:x,onChange:e=>S(e.target.value),placeholder:`Address`,autoComplete:`street-address`})]})]}),(0,M.jsxs)(`div`,{className:`billing-grid-wrap`,children:[(0,M.jsx)(`div`,{className:`billing-grid-scroll`,children:(0,M.jsxs)(`table`,{className:`billing-grid`,children:[(0,M.jsx)(`thead`,{children:(0,M.jsxs)(`tr`,{children:[(0,M.jsx)(`th`,{className:`billing-grid__sl`,children:`SL`}),(0,M.jsx)(`th`,{className:`billing-grid__item`,children:`Item`}),(0,M.jsx)(`th`,{className:`billing-grid__unit`,children:`Unit`}),(0,M.jsx)(`th`,{className:`billing-grid__rate`,children:`Rate`}),(0,M.jsx)(`th`,{className:`billing-grid__qty`,children:`Qty`}),(0,M.jsx)(`th`,{className:`billing-grid__amt`,children:`Amount`})]})}),(0,M.jsx)(`tbody`,{children:C.map((e,t)=>{let n=e.itemName&&e.quantity>0?e.quantity*e.rate:0,r=!!e.productId,i=t+1;return(0,M.jsxs)(`tr`,{children:[(0,M.jsx)(`td`,{className:`billing-grid__sl-cell`,children:(0,M.jsx)(`span`,{className:`billing-grid__sl-icon${Q(e)?` billing-grid__sl-icon--empty`:``}`,title:`Serial from bill list`,children:i})}),(0,M.jsx)(`td`,{children:(0,M.jsx)(`input`,{ref:t=>{K.current[e.id]=t},value:e.itemName,onFocus:()=>{E(e.id),D(`item`),w(e=>e.some(e=>Q(e))||!e.some(e=>!Q(e))?e:Be(e))},onChange:t=>{let n=t.target.value;Z(e.id,{itemName:n,productId:void 0,alias:``,unit:`pieces`,quantity:0,rate:0}),E(e.id),D(`item`)},onKeyDown:t=>{t.key===`Enter`&&(t.preventDefault(),qe(e.id))},placeholder:`FR / FRO / frock…`,autoComplete:`off`})}),(0,M.jsx)(`td`,{className:`billing-grid__unit-cell`,children:r?v(e.unit):`—`}),(0,M.jsx)(`td`,{children:(0,M.jsx)(`input`,{ref:t=>{Oe.current[e.id]=t},type:`number`,inputMode:`decimal`,min:0,step:`any`,value:r&&e.rate>0?e.rate:``,disabled:!r,onFocus:t=>{E(e.id),D(`rate`),t.currentTarget.select()},onChange:t=>{let n=t.target.value;Z(e.id,{rate:n===``?0:Math.max(0,Number(n)||0)})},onKeyDown:t=>{t.key===`Enter`&&(t.preventDefault(),Je(e.id))}})}),(0,M.jsx)(`td`,{children:(0,M.jsx)(`input`,{ref:t=>{q.current[e.id]=t},type:`number`,inputMode:`decimal`,min:0,step:`any`,value:r&&e.quantity>0?e.quantity:``,disabled:!r,onFocus:t=>{E(e.id),D(`qty`),t.currentTarget.select()},onChange:t=>{let n=t.target.value;Z(e.id,{quantity:n===``?0:Math.max(0,Number(n)||0)})},onKeyDown:t=>{t.key===`Enter`&&(t.preventDefault(),Ye(e.id))}})}),(0,M.jsx)(`td`,{className:`billing-grid__amt-cell`,children:n>0?u(n):`—`})]},e.id)})})]})}),Me.length>0&&Ne?(0,ve.createPortal)((0,M.jsx)(`ul`,{className:`billing-alias-suggest billing-alias-suggest--portal`,role:`listbox`,style:{top:Ne.top,left:Ne.left,width:Ne.width},children:Me.map(e=>(0,M.jsx)(`li`,{children:(0,M.jsxs)(`button`,{type:`button`,onMouseDown:t=>{t.preventDefault(),T&&(Z(T,{itemName:e.alias||e.name,productId:void 0,alias:``,unit:`pieces`,quantity:0,rate:0}),E(T),D(`item`),window.setTimeout(()=>K.current[T]?.focus(),0))},children:[(0,M.jsx)(`strong`,{children:e.alias}),(0,M.jsx)(`span`,{children:e.name}),(0,M.jsx)(`small`,{children:v(e.unit)})]})},e.id))}),document.body):null]}),(0,M.jsxs)(`section`,{className:`billing-footer`,children:[(0,M.jsxs)(`div`,{className:`billing-footer-fields`,children:[(0,M.jsxs)(`label`,{className:`billing-field`,children:[(0,M.jsxs)(`span`,{className:`billing-field__label-row`,children:[`Discount`,(0,M.jsx)(`button`,{type:`button`,className:`billing-mode-toggle`,onClick:e=>{e.preventDefault(),Xe()},title:k===`percent`?`Percentage — click for ₹`:`Amount — click for %`,"aria-label":k===`percent`?`Discount as percentage. Click for amount.`:`Discount as amount. Click for percentage.`,children:k===`percent`?`%`:`₹`})]}),(0,M.jsxs)(`div`,{className:`billing-field__compact`,children:[(0,M.jsx)(`input`,{ref:ke,value:he,onChange:e=>O(e.target.value),inputMode:`decimal`,placeholder:`0`,onKeyDown:e=>{e.key===`Enter`&&(e.preventDefault(),Ae.current?.focus())}}),(0,M.jsx)(`span`,{className:`billing-field__unit`,"aria-hidden":`true`,children:k===`percent`?`%`:`₹`}),k===`percent`&&X.discountAmount>0?(0,M.jsxs)(`span`,{className:`billing-field__rupee`,children:[`₹`,u(X.discountAmount)]}):null]})]}),(0,M.jsxs)(`label`,{className:`billing-field`,children:[(0,M.jsx)(`span`,{children:`GST %`}),(0,M.jsx)(`input`,{ref:Ae,value:ge,onChange:e=>_e(e.target.value),inputMode:`decimal`,placeholder:`5`,onKeyDown:e=>{e.key===`Enter`&&(e.preventDefault(),document.getElementById(`billing-action-pending`)?.focus())}})]})]}),(0,M.jsxs)(`div`,{className:`billing-totals`,children:[(0,M.jsxs)(`div`,{children:[(0,M.jsx)(`span`,{children:`Items`}),(0,M.jsx)(`strong`,{children:u(X.itemsSubtotal)})]}),X.discountAmount>.01?(0,M.jsxs)(`div`,{children:[(0,M.jsx)(`span`,{children:`Discount`}),(0,M.jsxs)(`strong`,{children:[`−`,u(X.discountAmount)]})]}):null,X.taxAmount>.01?(0,M.jsxs)(M.Fragment,{children:[(0,M.jsxs)(`div`,{children:[(0,M.jsxs)(`span`,{children:[`CGST (`,X.gstPercent/2,`%)`]}),(0,M.jsx)(`strong`,{children:u(X.cgstAmount)})]}),(0,M.jsxs)(`div`,{children:[(0,M.jsxs)(`span`,{children:[`SGST (`,X.gstPercent/2,`%)`]}),(0,M.jsx)(`strong`,{children:u(X.sgstAmount)})]})]}):null,(0,M.jsxs)(`div`,{className:`billing-totals__grand`,children:[(0,M.jsx)(`span`,{children:`Grand Total`}),(0,M.jsx)(`strong`,{children:u(X.grandTotal)})]})]})]}),N?(0,M.jsx)(`p`,{className:`billing-workspace__status`,children:N}):null,(0,M.jsx)(`div`,{className:`billing-actions`,children:I?(0,M.jsx)(`button`,{type:`button`,className:`billing-workspace__primary`,disabled:F,onClick:()=>{let t=p?e.sales.find(e=>e.id===p):void 0;t&&Ce(t)},children:`Print`}):(0,M.jsxs)(M.Fragment,{children:[(0,M.jsxs)(`button`,{type:`button`,id:`billing-action-settled`,className:`billing-workspace__ghost`,disabled:F,onClick:()=>void $({asPending:!1,andPrint:!1}),children:[`Settled`,(0,M.jsx)(`span`,{className:`billing-action-shortcut`,children:`Alt+S`})]}),(0,M.jsxs)(`button`,{type:`button`,id:`billing-action-pending`,className:`billing-workspace__primary`,disabled:F,onClick:()=>void $({asPending:!0,andPrint:!1}),children:[F?`Saving…`:`Save pending`,F?null:(0,M.jsx)(`span`,{className:`billing-action-shortcut`,children:`Alt+B`})]}),(0,M.jsxs)(`button`,{type:`button`,className:`billing-workspace__ghost`,disabled:F,onClick:()=>void $({asPending:!0,andPrint:!0}),children:[`Save pending & print`,(0,M.jsx)(`span`,{className:`billing-action-shortcut`,children:`Alt+P`})]})]})})]})]})}return(0,M.jsxs)(`div`,{className:`billing-workspace`,children:[(0,M.jsxs)(`header`,{className:`billing-workspace__bar billing-workspace__bar--compact`,children:[(0,M.jsx)(`h2`,{children:`Billing`}),(0,M.jsxs)(`div`,{className:`billing-workspace__bar-actions`,children:[(0,M.jsx)(`button`,{type:`button`,className:`billing-workspace__ghost`,onClick:()=>f(`products`),children:`Products`}),(0,M.jsx)(`button`,{type:`button`,className:`billing-workspace__primary`,onClick:Ie,children:`New bill`})]})]}),(0,M.jsx)(`input`,{className:`billing-workspace__search`,type:`search`,value:be,onChange:e=>xe(e.target.value),placeholder:`Search bills`,"aria-label":`Search bills`}),N?(0,M.jsx)(`p`,{className:`billing-workspace__status`,children:N}):null,Qe.length===0?(0,M.jsx)(`p`,{className:`billing-workspace__empty`,children:`No Utilities bills yet.`}):(0,M.jsx)(`ul`,{className:`billing-pending-list`,children:Qe.map(e=>{let t=Le(e),n=t.pending,r=!n&&e.status===`pending`&&!e.utilityDocKind?e:void 0,i=n??r,a=e.customerName||`Walk-in`;return(0,M.jsxs)(`li`,{className:`billing-pending-list__card`,children:[(0,M.jsxs)(`div`,{className:`billing-pending-list__head`,children:[(0,M.jsxs)(`strong`,{children:[e.utilityBillNo==null?null:(0,M.jsx)(`span`,{className:`billing-pending-list__no`,title:`Bill number`,children:e.utilityBillNo}),a]}),(0,M.jsxs)(`span`,{className:`billing-pending-list__meta`,children:[h(e.createdAt),` · `,u(t.gross),i||e.status===`pending`?` · Pending ${u(i?.billAmount??t.remaining)}`:` · Settled`]})]}),(0,M.jsxs)(`div`,{className:`billing-pending-list__actions`,children:[t.canEdit?(0,M.jsx)(`button`,{type:`button`,onClick:()=>Re(e),children:`Edit`}):(0,M.jsx)(`button`,{type:`button`,disabled:!0,title:`Paid bills cannot be edited`,children:`Edit`}),(0,M.jsx)(`button`,{type:`button`,onClick:()=>{Ce(t.created)},children:`Print`})]})]},e.id)})})]})}function we(e){return e.map(e=>{let t=e.returnEntries??[];return{key:`${e.source}-${e.id}`,customerName:e.customerName,at:e.at,amount:e.amount,itemCount:t.length>0?t.length:1,source:e.source,saleId:e.saleId,advanceId:e.advanceId,searchText:[e.customerName,e.itemLabel,...t.map(e=>e.itemName)??[]].join(` `).toLowerCase(),returnEntries:t.length>0?t:void 0}})}function z(e,t,n){if(t.length===0)return null;let{entries:r,returnBillNumber:i}=D(t),{rows:a,discountAmount:o,taxAmount:s,gstPercent:c,cgstAmount:l,sgstAmount:u}=b(r),d=y(a,{discountAmount:o,taxAmount:s,cgstAmount:l,sgstAmount:u}),f=n??[...r].sort((e,t)=>new Date(e.createdAt).getTime()-new Date(t.createdAt).getTime())[0]?.createdAt;return{customerName:e,returnNumber:i,rows:a,itemsSubtotal:d.itemsSubtotal,discountAmount:d.discountAmount,taxAmount:d.taxAmount,gstPercent:c,cgstAmount:d.cgstAmount,sgstAmount:d.sgstAmount,grandTotal:d.grandTotal,printedAt:f}}function B(e,t){let n=e.sales.find(e=>e.id===t),r=n?.returns??[];return!n||r.length===0?null:z(n.customerName??`Walk-in`,r,n.updatedAt)}function Te(e){let t={id:e.key,itemName:`Return`,quantity:1,rate:e.amount,createdAt:e.at},{returnBillNumber:n}=D([]);return{customerName:e.customerName,returnNumber:n,rows:[t],itemsSubtotal:e.amount,discountAmount:0,taxAmount:0,grandTotal:e.amount,printedAt:e.at}}function V(e,t){if(t.returnEntries&&t.returnEntries.length>0)return z(t.customerName,t.returnEntries,t.at);if(t.source===`bill`&&t.saleId)return B(e,t.saleId);if(t.advanceId){let n=(e.customerAdvances??[]).find(e=>e.id===t.advanceId);if(n?.returnEntries&&n.returnEntries.length>0)return z(n.customerName,n.returnEntries,n.at)}return Te(t)}function H(e,t){return t.source===`bill`&&t.saleId?e.sales.find(e=>e.id===t.saleId)?.returns??t.returnEntries??[]:t.advanceId?(e.customerAdvances??[]).find(e=>e.id===t.advanceId)?.returnEntries??t.returnEntries??[]:t.returnEntries??[]}function U(){return(0,M.jsxs)(`svg`,{viewBox:`0 0 24 24`,width:`16`,height:`16`,"aria-hidden":`true`,fill:`none`,children:[(0,M.jsx)(`path`,{d:`M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z`,stroke:`currentColor`,strokeWidth:`1.6`,strokeLinejoin:`round`}),(0,M.jsx)(`circle`,{cx:`12`,cy:`12`,r:`2.6`,stroke:`currentColor`,strokeWidth:`1.6`})]})}function Ee(){return(0,M.jsxs)(`svg`,{viewBox:`0 0 24 24`,width:`16`,height:`16`,"aria-hidden":`true`,fill:`none`,children:[(0,M.jsx)(`path`,{d:`M7 8V4.8A1.8 1.8 0 0 1 8.8 3h6.4A1.8 1.8 0 0 1 17 4.8V8`,stroke:`currentColor`,strokeWidth:`1.6`,strokeLinecap:`round`}),(0,M.jsx)(`path`,{d:`M7 16H5.5A2.5 2.5 0 0 1 3 13.5v-3A2.5 2.5 0 0 1 5.5 8h13A2.5 2.5 0 0 1 21 10.5v3a2.5 2.5 0 0 1-2.5 2.5H17`,stroke:`currentColor`,strokeWidth:`1.6`,strokeLinejoin:`round`}),(0,M.jsx)(`rect`,{x:`7`,y:`14`,width:`10`,height:`7`,rx:`1.4`,stroke:`currentColor`,strokeWidth:`1.6`})]})}function W({compact:e=!1}){let{data:t,replaceSaleReturns:n,replaceAdvanceReturnEntries:r}=pe(),[i,a]=(0,j.useState)(``),o=(0,j.useDeferredValue)(i),[s,c]=(0,j.useState)(null),[l,d]=(0,j.useState)(null),f=(0,j.useMemo)(()=>te(t),[t]),p=(0,j.useMemo)(()=>we(f),[f]),m=(0,j.useMemo)(()=>{let e=o.trim().toLowerCase();return e?p.filter(t=>t.searchText.includes(e)||String(t.amount).includes(e)||(t.saleId??``).toLowerCase().includes(e)):p},[p,o]),ee=e?40:200,g=l?.card.source===`bill`&&l.card.saleId?t.sales.find(e=>e.id===l.card.saleId):void 0,ne=l?H(t,l.card):[];async function v(e){if(s)return;let i=H(t,e),a=i.some(e=>typeof e.returnBillNumber==`number`&&e.returnBillNumber>=1),o=null;if(i.length>0){let{entries:t}=D(i);a||(e.source===`bill`&&e.saleId?n(e.saleId,t):e.advanceId&&r(e.advanceId,t)),o=z(e.customerName,t,e.at)}else o=V(t,e);if(!o||o.rows.length===0){window.alert(`Could not load this return bill.`);return}c(`${e.key}:print`);try{await S(o)}catch{window.alert(`Print failed.`)}finally{c(null)}}function y(e){if(H(t,e).length===0){window.alert(`Item details are not available for this older return. Use Print if needed.`);return}d({card:e,mode:`view`})}return(0,M.jsxs)(`div`,{className:`return-lookup ${e?`return-lookup--compact`:``}`,children:[e?null:(0,M.jsx)(`p`,{className:`return-lookup-hint`,children:`Search return bills. View opens the return in read-only form; Edit unlocks changes. Print uses the return bill layout.`}),(0,M.jsxs)(`div`,{className:`return-lookup-search-wrap`,children:[(0,M.jsx)(`label`,{className:`return-lookup-search-label`,htmlFor:`return-lookup-search`,children:`Search returns`}),(0,M.jsx)(`input`,{id:`return-lookup-search`,className:`return-lookup-search`,type:`search`,value:i,onChange:e=>a(e.target.value),placeholder:`Customer, item, or amount`,autoComplete:`off`})]}),(0,M.jsxs)(`p`,{className:`return-lookup-count`,"aria-live":`polite`,children:[m.length,` `,m.length===1?`return bill`:`return bills`]}),m.length===0?(0,M.jsx)(`p`,{className:`return-lookup-empty`,children:p.length===0?`No returns recorded yet.`:`No returns match this search.`}):(0,M.jsx)(`ul`,{className:`return-lookup-list`,children:m.slice(0,ee).map(e=>{let t=s===`${e.key}:print`,n=e.source===`advance`?e.itemCount===1?`Credited to advance · 1 item`:`Credited to advance · ${e.itemCount} items`:e.itemCount===1?`Return bill · 1 item`:`Return bill · ${e.itemCount} items`;return(0,M.jsx)(`li`,{className:`return-lookup-card`,children:(0,M.jsxs)(`div`,{className:`return-lookup-card__body`,children:[(0,M.jsxs)(`div`,{className:`return-lookup-card__main`,children:[(0,M.jsx)(`strong`,{children:e.customerName}),(0,M.jsx)(`span`,{className:`return-lookup-meta`,children:n}),(0,M.jsx)(`span`,{className:`return-lookup-date`,children:h(e.at)})]}),(0,M.jsxs)(`div`,{className:`return-lookup-card__side`,children:[(0,M.jsx)(`strong`,{className:`return-lookup-amount`,children:u(e.amount)}),(0,M.jsxs)(`div`,{className:`return-lookup-actions`,children:[(0,M.jsxs)(`button`,{type:`button`,className:`return-lookup-icon-btn`,title:`View bill`,"aria-label":`View return bill for ${e.customerName}`,disabled:!!s,onClick:()=>y(e),children:[(0,M.jsx)(U,{}),(0,M.jsx)(`span`,{className:`return-lookup-icon-btn__label`,children:`View`})]}),(0,M.jsxs)(`button`,{type:`button`,className:`return-lookup-icon-btn`,title:`Print bill`,"aria-label":`Print return bill for ${e.customerName}`,disabled:!!s,onClick:()=>void v(e),children:[(0,M.jsx)(Ee,{}),(0,M.jsx)(`span`,{className:`return-lookup-icon-btn__label`,children:t?`…`:`Print`})]})]})]})]})},e.key)})}),l?(0,M.jsx)(E,{open:!0,fullPage:!0,readOnly:l.mode===`view`,onRequestEdit:()=>d({...l,mode:`edit`}),onClose:()=>d(null),customerName:l.card.customerName,estimateName:l.card.customerName,billNumber:g?de(g):void 0,returnNumberScope:l.card.saleId||l.card.advanceId||l.card.customerName||`general`,originalBill:g?se(g):0,paidSoFar:g?ae(g,t.sales):0,paymentLines:g?_(g,t.sales):[],existingReturns:ne,maxReturnable:g?Math.max(0,se(g)-ae(g,t.sales)):Math.max(l.card.amount*20,1e6),creditToAdvancePrompt:!1,onChangeReturns:e=>{if(l.card.source===`bill`&&l.card.saleId){n(l.card.saleId,e),d(null);return}if(l.card.advanceId){r(l.card.advanceId,e),d(null);return}d(null)}}):null]})}function G({className:e}){return(0,M.jsxs)(`svg`,{className:e,viewBox:`0 0 48 48`,fill:`none`,"aria-hidden":`true`,children:[(0,M.jsx)(`defs`,{children:(0,M.jsxs)(`linearGradient`,{id:`util-bill-face`,x1:`8`,y1:`6`,x2:`40`,y2:`42`,children:[(0,M.jsx)(`stop`,{stopColor:`#3f5d4a`}),(0,M.jsx)(`stop`,{offset:`1`,stopColor:`#1d2f24`})]})}),(0,M.jsx)(`rect`,{x:`10`,y:`6`,width:`28`,height:`36`,rx:`4`,fill:`url(#util-bill-face)`}),(0,M.jsx)(`path`,{d:`M16 14h16M16 20h16M16 26h10M16 32h12`,stroke:`rgba(255,255,255,0.55)`,strokeWidth:`2`,strokeLinecap:`round`}),(0,M.jsx)(`circle`,{cx:`33`,cy:`33`,r:`7`,fill:`#c9a227`}),(0,M.jsx)(`path`,{d:`M33 29.5v7M30.5 33h5`,stroke:`#1a1510`,strokeWidth:`1.6`,strokeLinecap:`round`})]})}function De({className:e}){return(0,M.jsxs)(`svg`,{className:e,viewBox:`0 0 24 24`,fill:`none`,"aria-hidden":`true`,children:[(0,M.jsx)(`circle`,{cx:`12`,cy:`12`,r:`3`,stroke:`currentColor`,strokeWidth:`1.8`}),(0,M.jsx)(`path`,{d:`M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M5.9 5.9l1.6 1.6M16.5 16.5l1.6 1.6M5.9 18.1l1.6-1.6M16.5 7.5l1.6-1.6`,stroke:`currentColor`,strokeWidth:`1.8`,strokeLinecap:`round`})]})}function K({className:e}){return(0,M.jsxs)(`svg`,{className:e,viewBox:`0 0 48 48`,fill:`none`,"aria-hidden":`true`,children:[(0,M.jsxs)(`defs`,{children:[(0,M.jsxs)(`linearGradient`,{id:`util-adv-face`,x1:`8`,y1:`6`,x2:`40`,y2:`42`,children:[(0,M.jsx)(`stop`,{stopColor:`#3d4f6a`}),(0,M.jsx)(`stop`,{offset:`1`,stopColor:`#1e2838`})]}),(0,M.jsxs)(`linearGradient`,{id:`util-adv-shine`,x1:`12`,y1:`8`,x2:`36`,y2:`28`,children:[(0,M.jsx)(`stop`,{stopColor:`#fff`,stopOpacity:`0.35`}),(0,M.jsx)(`stop`,{offset:`1`,stopColor:`#fff`,stopOpacity:`0`})]})]}),(0,M.jsx)(`rect`,{x:`6`,y:`10`,width:`36`,height:`26`,rx:`6`,fill:`url(#util-adv-face)`}),(0,M.jsx)(`rect`,{x:`6`,y:`10`,width:`36`,height:`12`,rx:`6`,fill:`url(#util-adv-shine)`}),(0,M.jsx)(`rect`,{x:`8`,y:`34`,width:`32`,height:`4`,rx:`2`,fill:`#0d1118`,opacity:`0.5`}),(0,M.jsx)(`circle`,{cx:`34`,cy:`22`,r:`5`,fill:`#c9a227`}),(0,M.jsx)(`path`,{d:`M32 22h4M34 20v4`,stroke:`#1a1510`,strokeWidth:`1.2`,strokeLinecap:`round`})]})}function Oe({className:e}){return(0,M.jsxs)(`svg`,{className:e,viewBox:`0 0 48 48`,fill:`none`,"aria-hidden":`true`,children:[(0,M.jsx)(`defs`,{children:(0,M.jsxs)(`linearGradient`,{id:`util-ret-ring`,x1:`10`,y1:`8`,x2:`38`,y2:`40`,children:[(0,M.jsx)(`stop`,{stopColor:`#5eead4`}),(0,M.jsx)(`stop`,{offset:`1`,stopColor:`#0d9488`})]})}),(0,M.jsx)(`path`,{d:`M14 24a10 10 0 0 1 17.3-7.3`,stroke:`url(#util-ret-ring)`,strokeWidth:`3.5`,strokeLinecap:`round`}),(0,M.jsx)(`path`,{d:`M28 12l4 4-4 4`,stroke:`#5eead4`,strokeWidth:`2.5`,strokeLinecap:`round`,strokeLinejoin:`round`}),(0,M.jsx)(`rect`,{x:`12`,y:`26`,width:`24`,height:`14`,rx:`4`,fill:`#1e2838`,stroke:`rgba(255,255,255,0.12)`}),(0,M.jsx)(`path`,{d:`M16 32h16M16 36h10`,stroke:`rgba(255,255,255,0.45)`,strokeWidth:`1.5`,strokeLinecap:`round`})]})}function q({children:e,showBack:t}){return(0,M.jsxs)(`div`,{className:`utilities-page`,children:[t?(0,M.jsx)(`div`,{className:`utilities-subnav`,children:(0,M.jsx)(s,{to:`/utilities`,className:`utilities-back`,children:`← Utilities`})}):null,e]})}function ke(){let e=i();return(0,M.jsx)(q,{children:(0,M.jsxs)(`div`,{className:`utilities-hub utilities-animate-in`,children:[(0,M.jsxs)(`header`,{className:`utilities-hero`,children:[(0,M.jsx)(`div`,{className:`utilities-hero-icon`,"aria-hidden":`true`,children:(0,M.jsx)(T,{className:`utilities-hero-icon__svg`})}),(0,M.jsxs)(`div`,{children:[(0,M.jsx)(`h1`,{className:`utilities-hero-title`,children:`Utilities`}),(0,M.jsx)(`p`,{className:`utilities-hero-sub`,children:`Tools and records — more modules coming soon`})]})]}),(0,M.jsxs)(`div`,{className:`utilities-hub-grid`,children:[(0,M.jsxs)(`button`,{type:`button`,className:`utilities-hub-card utilities-hub-card--billing`,onClick:()=>e(`billing`),children:[(0,M.jsx)(`span`,{className:`utilities-hub-card__glow`,"aria-hidden":`true`}),(0,M.jsx)(G,{className:`utilities-hub-card__icon-svg`}),(0,M.jsx)(`span`,{className:`utilities-hub-card__title`,children:`Billing`}),(0,M.jsx)(`span`,{className:`utilities-hub-card__sub`,children:`Create · pending · print`})]}),(0,M.jsxs)(`button`,{type:`button`,className:`utilities-hub-card utilities-hub-card--advance`,onClick:()=>e(`advance`),children:[(0,M.jsx)(`span`,{className:`utilities-hub-card__glow`,"aria-hidden":`true`}),(0,M.jsx)(K,{className:`utilities-hub-card__icon-svg`}),(0,M.jsx)(`span`,{className:`utilities-hub-card__title`,children:`Advance`}),(0,M.jsx)(`span`,{className:`utilities-hub-card__sub`,children:`Balances · history · record`})]}),(0,M.jsxs)(`button`,{type:`button`,className:`utilities-hub-card utilities-hub-card--return`,onClick:()=>e(`return`),children:[(0,M.jsx)(`span`,{className:`utilities-hub-card__glow`,"aria-hidden":`true`}),(0,M.jsx)(Oe,{className:`utilities-hub-card__icon-svg`}),(0,M.jsx)(`span`,{className:`utilities-hub-card__title`,children:`Return`}),(0,M.jsx)(`span`,{className:`utilities-hub-card__sub`,children:`Search · view · print`})]})]})]})})}var Ae=[{id:`all`,label:`All advance`},{id:`today`,label:`Today's advance`},{id:`yesterday`,label:`Yesterday`},{id:`week`,label:`This week`},{id:`date`,label:`Pick date…`}];function J(){let[e,t]=(0,j.useState)(`open`),[n,r]=(0,j.useState)(``),[i,a]=(0,j.useState)(`all`),[o,s]=(0,j.useState)(``),[c,l]=(0,j.useState)(!1),[u,d]=(0,j.useState)(!1),f=(0,j.useDeferredValue)(n);return(0,M.jsx)(q,{showBack:!0,children:(0,M.jsxs)(`section`,{className:`utilities-pane utilities-pane--full utilities-pane--advance utilities-animate-in`,children:[(0,M.jsxs)(`div`,{className:`utilities-pane-toolbar`,children:[(0,M.jsx)(`h2`,{className:`utilities-pane-title`,children:`Advance`}),(0,M.jsxs)(`div`,{className:`utilities-pane-actions`,children:[(0,M.jsx)(`button`,{type:`button`,className:`utilities-icon-btn`,"aria-label":`Advance settings`,title:`Advance settings`,onClick:()=>d(!0),children:(0,M.jsx)(De,{className:`utilities-icon-btn__svg`})}),(0,M.jsx)(`button`,{type:`button`,className:`utilities-create-btn`,onClick:()=>l(!0),children:`Create advance`})]})]}),(0,M.jsxs)(`div`,{className:`utilities-tabs utilities-tabs--advance`,role:`tablist`,"aria-label":`Advance views`,children:[(0,M.jsx)(`button`,{type:`button`,role:`tab`,className:`utilities-tab`,"aria-selected":e===`open`,onClick:()=>t(`open`),children:`Open`}),(0,M.jsx)(`button`,{type:`button`,role:`tab`,className:`utilities-tab`,"aria-selected":e===`history`,onClick:()=>t(`history`),children:`History`})]}),c?(0,M.jsx)(`div`,{className:`utilities-modal-overlay`,role:`presentation`,onMouseDown:()=>l(!1),children:(0,M.jsxs)(`div`,{className:`utilities-modal-sheet`,role:`dialog`,"aria-label":`Create advance`,onMouseDown:e=>e.stopPropagation(),children:[(0,M.jsxs)(`div`,{className:`utilities-modal-head`,children:[(0,M.jsx)(`h3`,{children:`Create advance`}),(0,M.jsx)(`button`,{type:`button`,className:`utilities-modal-close`,"aria-label":`Close`,onClick:()=>l(!1),children:`×`})]}),(0,M.jsx)(C,{compact:!0,formOnly:!0,numpadRoutePrefix:`/utilities`,onSaved:()=>l(!1)})]})}):null,u?(0,M.jsx)(`div`,{className:`utilities-modal-overlay`,role:`presentation`,onMouseDown:()=>d(!1),children:(0,M.jsxs)(`div`,{className:`utilities-modal-sheet utilities-modal-sheet--settings`,role:`dialog`,"aria-label":`Advance settings`,onMouseDown:e=>e.stopPropagation(),children:[(0,M.jsxs)(`div`,{className:`utilities-modal-head`,children:[(0,M.jsx)(`h3`,{children:`Advance settings`}),(0,M.jsx)(`button`,{type:`button`,className:`utilities-modal-close`,"aria-label":`Close`,onClick:()=>d(!1),children:`×`})]}),(0,M.jsx)(N,{})]})}):null,e===`history`?(0,M.jsxs)(`div`,{className:`utilities-advance-history-filters`,children:[(0,M.jsx)(`div`,{className:`utilities-tabs utilities-tabs--advance-sub`,role:`tablist`,"aria-label":`Advance history period`,children:Ae.map(e=>(0,M.jsx)(`button`,{type:`button`,role:`tab`,className:`utilities-tab utilities-tab--sub`,"aria-selected":i===e.id,onClick:()=>a(e.id),children:e.label},e.id))}),i===`date`?(0,M.jsx)(`input`,{className:`utilities-advance-date-input`,type:`date`,value:o,onChange:e=>s(e.target.value),"aria-label":`Advance history date`}):null]}):null,(0,M.jsx)(`input`,{className:`utilities-search`,type:`search`,value:n,onChange:e=>r(e.target.value),placeholder:e===`open`?`Filter open balances`:`Filter by customer`,"aria-label":`Filter advance list`}),(0,M.jsx)(O,{mode:e,search:f,historyDateFilter:i,historySelectedDate:o})]})})}function Y(){return(0,M.jsx)(q,{showBack:!0,children:(0,M.jsx)(`section`,{className:`utilities-pane utilities-pane--full utilities-pane--billing utilities-animate-in`,children:(0,M.jsx)(R,{})})})}function je(){return(0,M.jsx)(q,{showBack:!0,children:(0,M.jsxs)(`section`,{className:`utilities-pane utilities-pane--full utilities-animate-in`,children:[(0,M.jsx)(`h2`,{className:`utilities-pane-title`,children:`Return lookup`}),(0,M.jsx)(W,{})]})})}function X(){return(0,M.jsx)(r,{to:t().pathname.replace(/^\/adjustments/,`/utilities`)||`/utilities`,replace:!0})}function Me(){ge(`Utilities`,!0,!1);let e=t();return _e(`/`,{route:`/utilities`}),e.pathname.startsWith(`/adjustments`)?(0,M.jsx)(X,{}):(0,M.jsxs)(c,{children:[(0,M.jsx)(a,{index:!0,element:(0,M.jsx)(ke,{})}),(0,M.jsx)(a,{path:`billing`,element:(0,M.jsx)(Y,{})}),(0,M.jsx)(a,{path:`advance`,element:(0,M.jsx)(J,{})}),(0,M.jsx)(a,{path:`return`,element:(0,M.jsx)(je,{})}),(0,M.jsx)(a,{path:`*`,element:(0,M.jsx)(r,{to:`/utilities`,replace:!0})})]})}export{Me as default};