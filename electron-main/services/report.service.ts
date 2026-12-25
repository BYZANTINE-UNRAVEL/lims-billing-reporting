import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import ExcelJS from 'exceljs';
const PdfPrinter = require('pdfmake');
type ReportAlignment = 'left' | 'center' | 'right';
import { BrowserWindow, shell } from 'electron';
import { ReportDocumentService } from './report-document.service';

export class ReportService extends ReportDocumentService {  async createBillPdf(billId:number, includeReceipts = false) {
    const b=this.db.getBill(billId); if(!b) throw new Error('Bill not found');
    const org=this.org();
    const setting = (key:string, fallback:string) => String(this.db.getSetting(`billing.pdf.${key}`, fallback) ?? fallback);
    const settingBool = (key:string, fallback=true) => setting(key, String(fallback)).toLowerCase() === 'true';
    const settingNum = (key:string, fallback:number, min=6, max=40) => { const n=Number(setting(key,String(fallback))); return Number.isFinite(n) ? Math.max(min,Math.min(max,n)) : fallback; };
    const settingColor = (key:string, fallback:string) => { const c=setting(key,fallback); return /^#[0-9a-fA-F]{6}$/.test(c) ? c : fallback; };
    const billingName = setting('centreName','').trim() || org.name;
    const billingSubtitle = setting('subtitle','DIAGNOSTIC CENTRE').trim();
    const billingAddress = setting('address','').trim() || org.address;
    const billingPhone = setting('phone','').trim() || org.phone;
    const billingEmail = setting('email','').trim() || org.email;
    const logoEnabled = settingBool('logoEnabled', false);
    const logoPath = setting('logoPath','').trim();
    const logoPlacement = ['left','center','right'].includes(setting('logoPlacement','left')) ? setting('logoPlacement','left') : 'left';
    const logoWidth = settingNum('logoWidth',48,10,160);
    const logoHeight = settingNum('logoHeight',48,10,120);
    const billingLogo = logoEnabled && logoPath && fs.existsSync(logoPath) ? logoPath : '';
    const invoiceTitle = setting('invoiceTitle','BILL / INVOICE').trim() || 'BILL / INVOICE';
    const billingFooter = setting('footerText','').trim() || org.footer || 'This bill is electronically generated.';
    const thankYouText = setting('thankYouText','Thank you for choosing us').trim() || 'Thank you';
    const authorisedLabel = setting('authorisedLabel','Authorised Signatory').trim() || 'Authorised Signatory';
    const billingFont = this.reportFont(setting('fontFamily','Roboto'));
    const centreNameSize = settingNum('centreNameSize',24,10,36);
    const subtitleSize = settingNum('subtitleSize',9,6,20);
    const bodySize = settingNum('bodySize',8.8,6,18);
    const patientSize = settingNum('patientSize',9,6,18);
    const tableHeaderSize = settingNum('tableHeaderSize',8.5,6,18);
    const tableBodySize = settingNum('tableBodySize',8.5,6,18);
    const totalsSize = settingNum('totalsSize',9,6,20);
    const footerSize = settingNum('footerSize',8,6,16);
    const showPhone = settingBool('showPhone');
    const showEmail = settingBool('showEmail');
    const showAddress = settingBool('showAddress');
    const showPatientAddress = settingBool('showPatientAddress');
    const showConsultant = settingBool('showConsultant');
    const showItemDiscount = settingBool('showItemDiscount');
    const showAuthorisedSignature = settingBool('showAuthorisedSignature');
    const showThankYou = settingBool('showThankYou');
    const items = b.items || [];
    const receipts = b.receipts || [];
    const itemDiscounts = items.reduce((sum:number,i:any)=>sum+(+i.discount_amount||0),0);
    const paid = +b.paid || 0;
    const total = +b.total || 0;
    const due = +b.due || 0;
    const excess = Math.max(0, paid - total);
    const isCancelled = String(b.status || '').toUpperCase() === 'CANCELLED';
    const paidStatus = this.statusLabel(b);
    const paymentType = receipts.length > 1 ? 'Multiple' : receipts.length === 1 ? receipts[0].payment_mode : 'Pending';
    const patientName = this.billPatientText([b.title, b.name].filter(Boolean).join(' ') || b.name || '-');
    const ageParts = this.formatAgeForDisplay(b);
    const ageGender = [ageParts || '-', this.billPatientText(b.gender || '-')].join(' / ');
    const patientRegistered = b.patient_registered_at || b.created_at;
    const patientAddress = this.billPatientText(b.address || '');
    const consultantName = this.billPatientText(b.consultant_name || 'Walk-in');

    const navy = settingColor('primaryColor','#0b3a70');
    const blue = settingColor('accentColor','#0f68b7');
    const pale = '#eef7ff';
    const border = settingColor('borderColor','#d6e3f2');
    const bodyTextColor = settingColor('textColor','#0f172a');
    const alternateRowColor = settingColor('alternateRowColor','#f8fbff');
    const green = '#16a34a';
    const red = '#dc2626';
    const amber = '#d97706';
    const statusColor = isCancelled ? red : paidStatus === 'PAID' ? green : paidStatus === 'PARTIAL PAID' ? amber : paidStatus === 'PENDING' ? '#64748b' : '#7c3aed';

    const labelValueRows = (rows:any[]) => rows.map(([label,value]:any[]) => ({
      columns:[
        {text: label, width: 92, color:'#334155'},
        {text: ':', width: 10, color:'#64748b'},
        {text: this.safeText(value), bold:true, color:'#0f172a'}
      ],
      margin:[0,1.6,0,1.6]
    }));

    const billInfoRows = (rows:any[]) => rows.map(([label,value,highlight]:any[]) => [
      {text: label, color:'#334155', margin:[6,3,0,3]},
      {text: ':', color:'#64748b', margin:[0,3,0,3]},
      {text: this.safeText(value), bold:!!highlight, color: highlight ? blue : '#0f172a', margin:[0,3,6,3]}
    ]);

    const receiptNos = receipts.map((r:any) => r.receipt_no).filter(Boolean).join(', ');
    const itemHeader:any[] = [
      {text:'#',bold:true,color:'#fff',alignment:'center',fontSize:tableHeaderSize},
      {text:'Test / Item',bold:true,color:'#fff',fontSize:tableHeaderSize},
      {text:'Qty',bold:true,color:'#fff',alignment:'center',fontSize:tableHeaderSize},
      {text:'Rate (₹)',bold:true,color:'#fff',alignment:'right',fontSize:tableHeaderSize}
    ];
    if (showItemDiscount) itemHeader.push(
      {text:'Disc. %',bold:true,color:'#fff',alignment:'right',fontSize:tableHeaderSize},
      {text:'Disc. ₹',bold:true,color:'#fff',alignment:'right',fontSize:tableHeaderSize}
    );
    itemHeader.push({text:'Net (₹)',bold:true,color:'#fff',alignment:'right',fontSize:tableHeaderSize});
    const itemBody:any[] = [itemHeader, ...items.map((i:any,idx:number)=>{
      const discType = String(i.discount_type || 'VALUE').toUpperCase();
      const discValue = +i.discount_value || 0;
      const row:any[] = [
        {text:String(idx+1),alignment:'center',fontSize:tableBodySize},
        {text:i.name,bold:true,fontSize:tableBodySize},
        {text:String(i.quantity || 1),alignment:'center',fontSize:tableBodySize},
        {text:this.money(i.price),alignment:'right',fontSize:tableBodySize}
      ];
      if (showItemDiscount) row.push(
        {text:discType === 'PERCENT' && discValue > 0 ? `${this.money(discValue)}%` : '-',alignment:'right',fontSize:tableBodySize},
        {text:this.money(i.discount_amount),alignment:'right',fontSize:tableBodySize}
      );
      row.push({text:this.money(i.total),alignment:'right',bold:true,fontSize:tableBodySize});
      return row;
    })];
    const itemWidths:any[] = showItemDiscount ? [28,'*',42,58,50,58,65] : [28,'*',42,65,72];

    const totalsRows:any[] = [
      ['Subtotal', this.inr(b.subtotal)],
      ['Item Discounts', this.inr(itemDiscounts)],
      ['Final Discount', this.inr(b.discount)],
      ['Round Off', this.inr(b.round_off)],
      [{text:'TOTAL',bold:true,fontSize:Math.max(10,totalsSize+2),color:navy}, {text:this.inr(b.total),bold:true,fontSize:Math.max(10,totalsSize+2),color:navy,alignment:'right'}],
      ['Paid', this.inr(b.paid)],
      ['Due', this.inr(b.due), due > 0 ? red : green],
      ['Excess Receipt', this.inr(excess), excess > 0 ? '#7c3aed' : green],
      [{text:'PAID STATUS',bold:true,color:'#fff'}, {text:paidStatus,bold:true,color: isCancelled ? '#fecaca' : '#86efac',alignment:'right'}]
    ].map((r:any, idx:number) => {
      const isTotal = idx === 4;
      const isStatus = idx === 8;
      if (isStatus) return [{...r[0],fillColor:navy,margin:[7,4,0,4]}, {...r[1],fillColor:navy,margin:[0,4,7,4]}];
      const label = typeof r[0] === 'string' ? {text:r[0],margin:[7,3,0,3]} : {...r[0],margin:[7,4,0,4]};
      const value = typeof r[1] === 'string' ? {text:r[1],alignment:'right',bold:true,color:r[2] || '#0f172a',margin:[0,3,7,3]} : {...r[1],margin:[0,4,7,4]};
      if (isTotal) { label.fillColor = '#dbeafe'; value.fillColor = '#dbeafe'; }
      return [label, value];
    });

    const content:any[] = [
      {
        columns:[
          {
            width:'*',
            stack: logoPlacement === 'center' && billingLogo ? [
              {image:billingLogo,fit:[logoWidth,logoHeight],alignment:'center',margin:[0,0,0,5]},
              {text:billingName,bold:true,fontSize:centreNameSize,color:navy,alignment:'center'},
              ...(billingSubtitle ? [{text:billingSubtitle,bold:true,fontSize:subtitleSize,color:blue,characterSpacing:0.8,alignment:'center',margin:[0,1,0,1]}] : []),
              ...(showAddress ? [{text:this.safeText(billingAddress,'Lab address'),fontSize:bodySize,color:'#334155',alignment:'center'}] : [])
            ] : [{
              columns:[
                ...(logoPlacement === 'left' && billingLogo ? [{width:logoWidth + 8,image:billingLogo,fit:[logoWidth,logoHeight],alignment:'left'}] : []),
                {width:'*',stack:[
                  {text:billingName,bold:true,fontSize:centreNameSize,color:navy},
                  ...(billingSubtitle ? [{text:billingSubtitle,bold:true,fontSize:subtitleSize,color:blue,characterSpacing:0.8,margin:[0,1,0,1]}] : []),
                  ...(showAddress ? [{text:this.safeText(billingAddress,'Lab address'),fontSize:bodySize,color:'#334155'}] : []),
                  {canvas:[{type:'line',x1:0,y1:6,x2:48,y2:6,lineWidth:1.2,lineColor:blue}]}
                ]},
                ...(logoPlacement === 'right' && billingLogo ? [{width:logoWidth + 8,image:billingLogo,fit:[logoWidth,logoHeight],alignment:'right'}] : [])
              ],
              columnGap:8
            }]
          },
          {width:1, canvas:[{type:'line',x1:0,y1:0,x2:0,y2:65,lineWidth:0.8,lineColor:'#cbd5e1'}]},
          {width:220, stack:[
            ...(showPhone ? [{text:billingPhone ? `☎  ${billingPhone}` : '☎  Phone number',fontSize:bodySize,margin:[0,0,0,4]}] : []),
            ...(showEmail ? [{text:billingEmail ? `✉  ${billingEmail}` : '✉  Email address',fontSize:bodySize,margin:[0,0,0,4]}] : []),
            ...(showAddress ? [{text:`⌖  ${this.safeText(billingAddress,'Lab address')}`,fontSize:bodySize,color:'#334155'}] : [])
          ]}
        ],
        margin:[0,0,0,14]
      },
      {
        columns:[
          {
            width:250,
            table:{widths:['*'],body:[[{
              stack:[
                {text:'PATIENT DETAILS',bold:true,color:blue,fontSize:11,margin:[0,0,0,8]},
                ...labelValueRows([
                  ['Name', patientName],
                  ['Patient ID', b.patient_no],
                  ['Registered', this.fmtDate(patientRegistered)],
                  ['Mobile', b.mobile],
                  ['Age / Gender', ageGender],
                  ...(showConsultant ? [['Consultant', consultantName]] : [])
                ])
              ], margin:[10,8,10,8]
            }]]},
            layout:{hLineColor:()=>border,vLineColor:()=>border,fillColor:()=>pale,paddingLeft:()=>0,paddingRight:()=>0,paddingTop:()=>0,paddingBottom:()=>0}
          },
          {width:'*', text:''},
          {
            width:270,
            stack:[
              {table:{widths:['*'],body:[[{text:isCancelled ? `CANCELLED ${invoiceTitle}` : invoiceTitle,alignment:'center',bold:true,fontSize:15,color:'#fff',fillColor:isCancelled ? red : navy,margin:[0,5,0,5]}]]},layout:'noBorders',margin:[0,0,0,12]},
              {table:{widths:[88,10,'*'],body:billInfoRows([
                ['Bill No / Date', `${b.bill_no}  •  ${this.fmtDate(b.bill_date)}`, true],
                ...(showPatientAddress && patientAddress ? [['Patient Address', patientAddress]] : [])
              ])},layout:{hLineColor:()=>border,vLineColor:()=>border,fillColor:()=> '#ffffff'}}
            ]
          }
        ],
        margin:[0,0,0,10]
      }
    ];

    if (isCancelled) {
      content.push({
        table:{widths:['*'],body:[[{text:`Bill Status: CANCELLED${b.cancelled_at ? ' | Cancelled on: ' + this.fmtDate(b.cancelled_at) : ''}\nReason: ${b.cancel_reason || '-'}\nRefund: ${(+b.refund_amount || 0) > 0 ? this.inr(b.refund_amount) + ' via ' + (b.refund_mode || '-') : '-'}`,color:'#7f1d1d',bold:true,margin:[10,8,10,8]}]]},
        layout:{hLineColor:()=> '#fecaca',vLineColor:()=> '#fecaca',fillColor:()=> '#fff1f2'},
        margin:[0,0,0,12]
      });
    }

    content.push(
      {table:{headerRows:1,widths:itemWidths,body:itemBody},layout:{
        fillColor:(row:number)=> row===0 ? navy : row % 2 === 0 ? alternateRowColor : '#ffffff',
        hLineColor:()=> '#dbe4ef', vLineColor:()=> '#dbe4ef',
        paddingTop:(row:number)=> row===0 ? 4 : 3, paddingBottom:(row:number)=> row===0 ? 4 : 3, paddingLeft:()=>4, paddingRight:()=>4
      },margin:[0,0,0,9]},
      {
        columns:[
          {width:250, stack:[
            {table:{widths:['*'],body:[[{stack:[{text:thankYouText,bold:true,color:navy,margin:[0,0,0,5]}, {text:'Your health is our priority. We appreciate your trust in our services.',fontSize:9,color:'#334155'}],margin:[9,6,9,6]}]]},layout:{hLineColor:()=>border,vLineColor:()=>border,fillColor:()=> '#eff8ff'},margin:[0,0,0,12]},
            receipts.length ? {table:{widths:[92,10,'*'],body:billInfoRows([
              ['Paid By', paymentType],
              ['Amount Received', this.inr(paid)],
              ['Receipt Count', String(receipts.length)],
              ['Receipt Nos', receiptNos || '-'],
              ['Last Receipt Date', this.fmtDate(receipts[receipts.length-1]?.received_at)]
            ])},layout:{hLineColor:()=>border,vLineColor:()=>border,fillColor:()=> '#ffffff'}} : {table:{widths:['*'],body:[[{text:'Payment status: Pending. No receipt has been generated for this bill.',italics:true,color:'#64748b',margin:[9,6,9,6]}]]},layout:{hLineColor:()=>border,vLineColor:()=>border,fillColor:()=> '#ffffff'}}
          ]},
          {width:'*', text:''},
          {width:270, table:{widths:['*','auto'],body:totalsRows},layout:{hLineColor:()=> '#dbe4ef',vLineColor:()=> '#dbe4ef',fillColor:()=> '#ffffff'}}
        ],
        margin:[0,0,0,10]
      },
      {canvas:[{type:'line',x1:0,y1:0,x2:525,y2:0,lineWidth:0.8,lineColor:'#cbd5e1'}],margin:[0,4,0,12]},
      {columns:[
        {text:billingFooter,fontSize:footerSize,color:'#334155'},
        ...(showAuthorisedSignature ? [{stack:[{canvas:[{type:'line',x1:0,y1:0,x2:90,y2:0,lineWidth:0.8,lineColor:'#94a3b8'}],alignment:'right',margin:[0,18,0,4]},{text:authorisedLabel,alignment:'right',fontSize:footerSize,color:bodyTextColor}],width:160}] : [])
      ]},
      ...(showThankYou ? [{text:thankYouText,alignment:'center',color:'#fff',bold:true,fontSize:Math.max(10,totalsSize+3),fillColor:navy,margin:[0,22,0,0]}] : [])
    );

    if (includeReceipts && receipts.length) {
      content.push({text:'',pageBreak:'before'});
      content.push(
        {columns:[
          {stack:[{text:billingName,bold:true,fontSize:Math.max(18,centreNameSize-2),color:navy},...(billingSubtitle?[{text:billingSubtitle,bold:true,fontSize:subtitleSize,color:blue}]:[]),...(showAddress?[{text:this.safeText(billingAddress,'Lab address'),fontSize:bodySize,color:'#334155'}]:[])]},
          {text:'PAYMENT RECEIPT(S)',alignment:'right',bold:true,fontSize:18,color:navy}
        ],margin:[0,0,0,18]},
        {columns:[
          {text:`Bill No: ${b.bill_no}`,bold:true},
          {text:`Patient: ${patientName} (${b.patient_no})`,alignment:'right'}
        ],margin:[0,0,0,12]},
        {table:{headerRows:1,widths:['auto','*','auto','auto','auto'],body:[
          [{text:'#',bold:true,color:'#fff',alignment:'center'},{text:'Receipt No',bold:true,color:'#fff'},{text:'Date',bold:true,color:'#fff'},{text:'Mode',bold:true,color:'#fff'},{text:'Amount (₹)',bold:true,color:'#fff',alignment:'right'}],
          ...receipts.map((r:any,idx:number)=>[{text:String(idx+1),alignment:'center'},r.receipt_no,this.fmtDate(r.received_at),r.payment_mode,{text:this.money(r.amount),alignment:'right',bold:true}]),
          [{text:'TOTAL RECEIVED',colSpan:4,bold:true,alignment:'right'},'','','',{text:this.money(paid),alignment:'right',bold:true}]
        ]},layout:{fillColor:(row:number)=>row===0?navy:row%2===0?'#f8fbff':'#ffffff',hLineColor:()=> '#dbe4ef',vLineColor:()=> '#dbe4ef'},margin:[0,0,0,10]},
        {table:{widths:['*','auto'],body:[
          ['Bill Total', {text:this.inr(total),alignment:'right',bold:true}],
          ['Total Received', {text:this.inr(paid),alignment:'right',bold:true}],
          ['Balance Due', {text:this.inr(due),alignment:'right',bold:true,color:due>0?red:green}],
          ['Excess Receipt', {text:this.inr(excess),alignment:'right',bold:true,color:excess>0?'#7c3aed':green}],
          [{text:'PAYMENT STATUS',bold:true,color:'#fff',fillColor:navy}, {text:paidStatus,bold:true,color:isCancelled?'#fecaca':'#86efac',alignment:'right',fillColor:navy}]
        ]},layout:{hLineColor:()=> '#dbe4ef',vLineColor:()=> '#dbe4ef'},margin:[260,0,0,30]},
        {text:'This receipt page is generated as part of the bill PDF.',fontSize:8,color:'#64748b',alignment:'center'}
      );
    }

    const doc:any={
      pageMargins:[28,28,28,28],
      background: isCancelled ? (_currentPage:number, pageSize:any) => ({ text:'CANCELLED', color:'#ef4444', opacity:0.10, bold:true, fontSize:90, alignment:'center', absolutePosition:{ x:0, y:pageSize.height/2-70 } }) : undefined,
      defaultStyle:{font:billingFont,fontSize:bodySize,color:bodyTextColor},
      content
    };
    const suffix = includeReceipts && receipts.length ? 'with-receipts' : 'bill-only';
    const file=path.join(this.db.reportsDir,`bill-${suffix}-${b.bill_no}-${Date.now()}.pdf`);
    await this.writePdfFile(doc, file);
    return file;
  }

  async createReceiptPdf(billId:number, receiptId?:number) {
    const b=this.db.getBill(billId); if(!b) throw new Error('Bill not found');
    const receipt = receiptId ? (b.receipts || []).find((r:any)=>Number(r.id)===Number(receiptId)) : (b.receipts || [])[0];
    if(!receipt) throw new Error('Receipt not found');
    const org=this.org();
    const setting = (key:string, fallback:string) => String(this.db.getSetting(`billing.pdf.${key}`, fallback) ?? fallback);
    const settingBool = (key:string, fallback=true) => setting(key, String(fallback)).toLowerCase() === 'true';
    const settingNum = (key:string, fallback:number, min=6, max=40) => { const n=Number(setting(key,String(fallback))); return Number.isFinite(n) ? Math.max(min,Math.min(max,n)) : fallback; };
    const settingColor = (key:string, fallback:string) => { const c=setting(key,fallback); return /^#[0-9a-fA-F]{6}$/.test(c) ? c : fallback; };

    const billingName = setting('centreName','').trim() || org.name;
    const billingSubtitle = setting('subtitle','DIAGNOSTIC CENTRE').trim();
    const billingAddress = setting('address','').trim() || org.address;
    const billingPhone = setting('phone','').trim() || org.phone;
    const billingEmail = setting('email','').trim() || org.email;
    const billingFooter = setting('footerText','').trim() || org.footer || 'This receipt is electronically generated.';
    const thankYouText = setting('thankYouText','Thank you for choosing us').trim() || 'Thank you';
    const authorisedLabel = setting('authorisedLabel','Authorised Signatory').trim() || 'Authorised Signatory';
    const billingFont = this.reportFont(setting('fontFamily','Roboto'));
    const centreNameSize = settingNum('centreNameSize',24,10,36);
    const subtitleSize = settingNum('subtitleSize',9,6,20);
    const bodySize = settingNum('bodySize',8.8,6,18);
    const patientSize = settingNum('patientSize',9,6,18);
    const tableHeaderSize = settingNum('tableHeaderSize',8.5,6,18);
    const tableBodySize = settingNum('tableBodySize',8.5,6,18);
    const totalsSize = settingNum('totalsSize',9,6,20);
    const footerSize = settingNum('footerSize',8,6,16);
    const showPhone = settingBool('showPhone');
    const showEmail = settingBool('showEmail');
    const showAddress = settingBool('showAddress');
    const showConsultant = settingBool('showConsultant');
    const showAuthorisedSignature = settingBool('showAuthorisedSignature');
    const showThankYou = settingBool('showThankYou');
    const logoEnabled = settingBool('logoEnabled', false);
    const logoPath = setting('logoPath','').trim();
    const logoPlacement = ['left','center','right'].includes(setting('logoPlacement','left')) ? setting('logoPlacement','left') : 'left';
    const logoWidth = settingNum('logoWidth',48,10,160);
    const logoHeight = settingNum('logoHeight',48,10,120);
    const billingLogo = logoEnabled && logoPath && fs.existsSync(logoPath) ? logoPath : '';
    const primary = settingColor('primaryColor','#0b3a70');
    const accent = settingColor('accentColor','#0f68b7');
    const textColor = settingColor('textColor','#0f172a');
    const border = settingColor('borderColor','#d6e3f2');

    const sorted=(b.receipts || []).slice().sort((a:any,b:any)=>Number(a.id)-Number(b.id));
    let paidBefore=0;
    for (const r of sorted) { paidBefore += +r.amount || 0; if (Number(r.id)===Number(receipt.id)) break; }
    const dueAfter = Math.max(0,(+b.total||0)-paidBefore);
    const excessAfter = Math.max(0, paidBefore-(+b.total||0));
    const patientName = this.billPatientText([b.title,b.name].filter(Boolean).join(' ') || b.name || '-');
    const consultantName = this.billPatientText(b.consultant_name || 'Walk-in');

    const identityText:any[] = [
      {text:billingName,bold:true,fontSize:centreNameSize,color:primary},
      ...(billingSubtitle ? [{text:billingSubtitle,bold:true,fontSize:subtitleSize,color:accent,characterSpacing:0.8,margin:[0,1,0,1]}] : []),
      ...(showAddress ? [{text:this.safeText(billingAddress,'Lab address'),fontSize:bodySize,color:'#334155'}] : [])
    ];
    const identity:any = logoPlacement === 'center' && billingLogo
      ? {stack:[{image:billingLogo,fit:[logoWidth,logoHeight],alignment:'center',margin:[0,0,0,5]},...identityText.map(x=>({...x,alignment:'center'}))]}
      : {columns:[
          ...(logoPlacement === 'left' && billingLogo ? [{width:logoWidth+8,image:billingLogo,fit:[logoWidth,logoHeight],alignment:'left'}] : []),
          {width:'*',stack:identityText},
          ...(logoPlacement === 'right' && billingLogo ? [{width:logoWidth+8,image:billingLogo,fit:[logoWidth,logoHeight],alignment:'right'}] : [])
        ],columnGap:8};

    const content:any[] = [
      {
        columns:[
          {width:'*',stack:[identity]},
          {width:190,stack:[
            ...(showPhone ? [{text:billingPhone ? `☎  ${billingPhone}` : '☎  Phone number',fontSize:bodySize,alignment:'right',margin:[0,0,0,4]}] : []),
            ...(showEmail ? [{text:billingEmail ? `✉  ${billingEmail}` : '✉  Email address',fontSize:bodySize,alignment:'right'}] : [])
          ]}
        ],
        margin:[0,0,0,12]
      },
      {table:{widths:['*'],body:[[{text:'PAYMENT RECEIPT',bold:true,alignment:'center',fontSize:Math.max(13,tableHeaderSize+4),color:'#fff',fillColor:primary,margin:[0,5,0,5]}]]},layout:'noBorders',margin:[0,0,0,12]},
      {
        table:{widths:['*','*'],body:[
          [{text:`Receipt No: ${receipt.receipt_no}`,bold:true,fontSize:patientSize},{text:`Date: ${this.fmtDate(receipt.received_at)}`,alignment:'right',fontSize:patientSize}],
          [{text:`Bill No: ${b.bill_no}`,fontSize:patientSize},{text:`Mode: ${receipt.payment_mode}`,alignment:'right',fontSize:patientSize}],
          [{text:`Patient: ${patientName} (${b.patient_no || '-'})`,colSpan:2,bold:true,fontSize:patientSize},{}],
          ...(showConsultant ? [[{text:`Consultant: ${consultantName}`,colSpan:2,fontSize:patientSize},{ }]] : [])
        ]},
        layout:{hLineColor:()=>border,vLineColor:()=>border,paddingLeft:()=>8,paddingRight:()=>8,paddingTop:()=>5,paddingBottom:()=>5},
        margin:[0,0,0,12]
      },
      {
        table:{widths:['*',120],body:[
          [{text:'Particulars',bold:true,color:'#fff',fillColor:primary,fontSize:tableHeaderSize},{text:'Amount (₹)',bold:true,color:'#fff',fillColor:primary,alignment:'right',fontSize:tableHeaderSize}],
          [{text:'Bill Total',fontSize:tableBodySize},{text:this.money(b.total),alignment:'right',fontSize:tableBodySize}],
          [{text:'Receipt Amount',bold:true,fontSize:tableBodySize},{text:this.money(receipt.amount),alignment:'right',bold:true,color:accent,fontSize:totalsSize}],
          [{text:'Paid Till This Receipt',fontSize:tableBodySize},{text:this.money(paidBefore),alignment:'right',fontSize:tableBodySize}],
          [{text:'Balance Due After Receipt',fontSize:tableBodySize},{text:this.money(dueAfter),alignment:'right',bold:true,fontSize:tableBodySize}],
          [{text:'Excess After Receipt',fontSize:tableBodySize},{text:this.money(excessAfter),alignment:'right',fontSize:tableBodySize}]
        ]},
        layout:{hLineColor:()=>border,vLineColor:()=>border,paddingLeft:()=>8,paddingRight:()=>8,paddingTop:()=>6,paddingBottom:()=>6}
      },
      {
        columns:[
          {width:'*',text:billingFooter,fontSize:footerSize,color:'#64748b',margin:[0,22,0,0]},
          ...(showAuthorisedSignature ? [{width:160,stack:[{text:'',margin:[0,22,0,18]},{canvas:[{type:'line',x1:0,y1:0,x2:130,y2:0,lineWidth:0.7,lineColor:border}]},{text:authorisedLabel,bold:true,alignment:'center',fontSize:footerSize,margin:[0,4,0,0]}]}] : [])
        ]
      },
      ...(showThankYou ? [{text:thankYouText,bold:true,alignment:'center',color:'#fff',fillColor:accent,fontSize:footerSize+1,margin:[0,14,0,0]}] : [])
    ];

    const doc:any={
      pageMargins:[28,28,28,28],
      defaultStyle:{font:billingFont,fontSize:bodySize,color:textColor},
      content
    };
    const file=path.join(this.db.reportsDir,`receipt-${receipt.receipt_no}-${b.bill_no}-${Date.now()}.pdf`);
    await this.writePdfFile(doc, file);
    return file;
  }


  /** When patient.fieldsCaps=upper, force uppercase on bill/receipt patient display text. */
  protected patientFieldsCapsEnabled(): boolean {
    const mode = String(this.db.getSetting('patient.fieldsCaps', 'off') || 'off').trim().toLowerCase();
    return mode === 'upper' || mode === 'uppercase' || mode === 'caps' || mode === 'true' || mode === '1' || mode === 'on';
  }
  protected billPatientText(value: any): string {
    const text = String(value ?? '');
    if (!this.patientFieldsCapsEnabled()) return text;
    const trimmed = text.trim();
    return trimmed ? text.toUpperCase() : text;
  }

  /** The bills on the Bills page (every page of them, or the ticked ones) as a PDF, Excel or CSV file. */
  async exportBillsRegister(filters:any={}, format:string='pdf') {
    const data = this.db.billsRegister({ ...filters, all: true });
    const rows = data.rows as any[];
    if (!rows.length) throw new Error('There are no bills to export.');
    const picked = Array.isArray(filters?.ids) && filters.ids.length > 0;
    const period = picked ? `${rows.length} selected bills` : `${this.fmtDateOnly(filters.from)} to ${this.fmtDateOnly(filters.to)}`;
    const notes = String(filters?.filters_line || '').slice(0, 300);
    const state = (r:any) => r.cancelled ? (r.refund > 0 ? 'Cancelled, refunded' : 'Cancelled') : ({ paid:'Paid', part:'Part paid', none:'Not paid', over:'Over-collected' } as any)[r.state];
    const paidBy = (r:any) => r.receipts.length ? r.receipts.map((x:any) => `${x.payment_mode} ${this.inr(x.amount)}`).join(' + ') : r.modes.join(', ');
    const file = path.join(this.db.reportsDir, `bills-${Date.now()}.${format === 'excel' ? 'xlsx' : format === 'csv' ? 'csv' : 'pdf'}`);

    if (format === 'excel' || format === 'csv') {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Bills');
      const columns:Array<[string, number, (r:any) => any]> = [
        ['Bill no', 14, r => r.bill_no], ['Date', 20, r => this.fmtDate(r.bill_date)], ['Patient', 28, r => r.patient], ['Patient ID', 14, r => r.patient_no],
        ['Age / sex', 16, r => r.age_sex], ['Mobile', 15, r => r.mobile], ['Referred by', 24, r => r.referrer || 'Walk-in'], ['Tests', 8, r => r.tests.length],
        ['Test names', 40, r => r.tests.join(', ')], ['Subtotal', 12, r => r.subtotal], ['Discount', 12, r => r.discount], ['Total', 12, r => r.total],
        ['Collected', 12, r => r.paid], ['Due', 12, r => r.due], ['Status', 20, state], ['Paid by', 32, paidBy], ['Refunded', 12, r => r.refund], ['Refund mode', 14, r => r.refund_mode]
      ];
      if (format === 'excel') {
        ws.addRow([`Bills: ${period}${notes ? ` (${notes})` : ''}`]).font = { bold: true, size: 13 };
        ws.views = [{ state: 'frozen', ySplit: 2 }];
      }
      ws.addRow(columns.map(c => c[0])).font = { bold: true };
      columns.forEach((c, i) => { ws.getColumn(i + 1).width = c[1]; });
      for (const r of rows) {
        const row = ws.addRow(columns.map(c => c[2](r)));
        if (format === 'excel') [10, 11, 12, 13, 14, 17].forEach(c => { row.getCell(c).numFmt = '#,##0.00'; });
        if (r.cancelled) row.font = { color: { argb: 'FF94A3B8' }, strike: true };
      }
      if (format === 'csv') {
        // The mark at the start lets Excel read Indian names and the rupee sign correctly.
        fs.writeFileSync(file, '\uFEFF' + Buffer.from(await wb.csv.writeBuffer() as any).toString('utf8'));
        return file;
      }
      const total = ws.addRow([]);
      total.getCell(9).value = 'TOTAL (not cancelled)';
      [[12, data.shownTotals.total], [13, data.shownTotals.paid], [14, data.shownTotals.due]].forEach(([c, v]) => { total.getCell(c).value = v; total.getCell(c).numFmt = '#,##0.00'; });
      total.font = { bold: true };
      await wb.xlsx.writeFile(file);
      return file;
    }

    const org = this.org();
    const byMode = new Map<string, number>();
    for (const r of rows) {
      if (r.cancelled) continue;
      if (r.receipts.length) for (const x of r.receipts) byMode.set(x.payment_mode, (byMode.get(x.payment_mode) || 0) + x.amount);
      else if (r.paid > 0) byMode.set(r.modes[0] || 'Cash', (byMode.get(r.modes[0] || 'Cash') || 0) + r.paid);
    }
    const refunds = rows.reduce((t, r) => t + r.refund, 0);
    const cancelled = rows.filter(r => r.cancelled).length;
    const right = (text:any, extra:any = {}) => ({ text, alignment: 'right', ...extra });
    const small = (text:string) => ({ text, fontSize: 7.5, color: '#475569' });
    const doc:any = {
      pageOrientation: 'landscape', pageMargins: [28, 28, 28, 34], defaultStyle: { fontSize: 9 },
      footer: (current:number, count:number) => ({ margin: [28, 0, 28, 12], text: `Page ${current} / ${count}`, alignment: 'right', fontSize: 8 }),
      content: [
        { text: org.name, bold: true, fontSize: 16, alignment: 'center' },
        { text: org.address, alignment: 'center', fontSize: 9 },
        { text: `BILLS: ${period}`, bold: true, fontSize: 11, alignment: 'center', margin: [0, 8, 0, notes ? 2 : 8] },
        ...(notes ? [{ text: notes, alignment: 'center', fontSize: 8, margin: [0, 0, 0, 8] }] : []),
        { layout: 'lightHorizontalLines', table: {
          headerRows: 1, dontBreakRows: true, widths: [62, 72, '*', 110, 62, 62, 58, 74],
          body: [
            ['Bill no', 'Date', 'Patient', 'Referred by'].map(text => ({ text, bold: true })).concat([right('Total', { bold: true }), right('Collected', { bold: true }), right('Due', { bold: true }), { text: 'Status', bold: true }] as any),
            ...rows.map(r => [
              r.bill_no, this.fmtDate(r.bill_date),
              { stack: [this.billPatientText(r.patient), small([r.patient_no, r.age_sex, r.mobile].filter(Boolean).join(' | ')), ...(r.receipts.length || r.paid > 0 ? [small(`Paid by ${paidBy(r)}`)] : [])] },
              this.billPatientText(r.referrer || 'Walk-in'), right(this.money(r.total)), right(this.money(r.paid)), right(r.excess > 0 ? `+${this.money(r.excess)}` : this.money(r.due)), state(r)
            ]),
            [{ text: `TOTAL of ${rows.length - cancelled} bills (cancelled not counted)`, bold: true, colSpan: 4 }, '', '', '', right(this.money(data.shownTotals.total), { bold: true }), right(this.money(data.shownTotals.paid), { bold: true }), right(this.money(data.shownTotals.due), { bold: true }), '']
          ]
        } },
        { margin: [0, 10, 0, 0], text: [
          { text: 'Collected by: ', bold: true }, [...byMode].map(([m, v]) => `${m} ${this.inr(v)}`).join('   ') || 'Nothing collected',
          ...(cancelled ? [{ text: '     Cancelled: ', bold: true }, String(cancelled)] : []), ...(refunds > 0 ? [{ text: '     Refunded: ', bold: true }, this.inr(refunds)] : [])
        ] }
      ]
    };
    await this.writePdfFile(doc, file);
    return file;
  }

  /** One line per day and referrer. Cancelled bills are counted beside the amounts, never in them, as on the Bills page. */
  protected consolidatedBills(rows:any[]) {
    const groups = new Map<string, any>();
    for (const r of rows) {
      const day = String(r.bill_date || '').slice(0, 10), key = `${day}|${r.consultant_id}`;
      const g = groups.get(key) || { day, referrer: r.referrer || 'Walk-in', bills: 0, total: 0, paid: 0, due: 0, cancelled: 0 };
      if (r.cancelled) g.cancelled += 1;
      else { g.bills += 1; g.total += r.total; g.paid += r.paid; g.due += r.due; }
      groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => a.day.localeCompare(b.day) || a.referrer.localeCompare(b.referrer));
  }

  /** Consolidated statement: the bills matching the Bills page filters, added up by day and referrer. */
  async createConsolidatedStatementPdf(filters:any={}) {
    const data = this.db.billsRegister({ ...filters, all: true });
    const rows = data.rows as any[];
    if (!rows.length) throw new Error('There are no bills to export.');
    const groups = this.consolidatedBills(rows);
    const count = (key:string) => groups.reduce((t, g) => t + g[key], 0);
    const org = this.org(), notes = String(filters?.filters_line || '').slice(0, 300);
    const right = (text:any, bold = false) => ({ text: String(text), alignment: 'right', bold });
    const doc:any = {
      pageMargins: [28, 28, 28, 34], defaultStyle: { fontSize: 9 },
      footer: (current:number, total:number) => ({ margin: [28, 0, 28, 12], text: `Page ${current} / ${total}`, alignment: 'right', fontSize: 8 }),
      content: [
        { text: org.name, bold: true, fontSize: 16, alignment: 'center' },
        { text: org.address, alignment: 'center', fontSize: 9 },
        { text: `CONSOLIDATED STATEMENT: ${this.fmtDateOnly(filters.from)} to ${this.fmtDateOnly(filters.to)}`, bold: true, fontSize: 11, alignment: 'center', margin: [0, 8, 0, notes ? 2 : 8] },
        ...(notes ? [{ text: notes, alignment: 'center', fontSize: 8, margin: [0, 0, 0, 8] }] : []),
        { layout: 'lightHorizontalLines', table: {
          headerRows: 1, dontBreakRows: true, widths: [58, '*', 32, 66, 66, 62, 50],
          body: [
            [{ text: 'Date', bold: true }, { text: 'Referred by', bold: true }, ...['Bills', 'Total', 'Collected', 'Due', 'Cancelled'].map(x => right(x, true))],
            ...groups.map(g => [this.fmtDateOnly(g.day), this.billPatientText(g.referrer), right(g.bills), right(this.money(g.total)), right(this.money(g.paid)), right(this.money(g.due)), right(g.cancelled || '')]),
            [{ text: 'TOTAL (cancelled not counted)', bold: true, colSpan: 2 }, '', right(count('bills'), true), right(this.money(data.shownTotals.total), true), right(this.money(data.shownTotals.paid), true), right(this.money(data.shownTotals.due), true), right(count('cancelled') || '', true)]
          ]
        } }
      ]
    };
    const file = path.join(this.db.reportsDir, `statement-consolidated-${Date.now()}.pdf`);
    await this.writePdfFile(doc, file);
    return file;
  }

  /** The ticked bills joined into one PDF for printing. */
  async createBillsPdf(billIds:any[], includeReceipts = false) {
    const ids = [...new Set((Array.isArray(billIds) ? billIds : []).map(Number).filter(n => n > 0))];
    if (!ids.length) throw new Error('Tick at least one bill.');
    if (ids.length > 100) throw new Error('Print 100 bills or fewer at a time.');
    const { PDFDocument } = require('pdf-lib');
    const joined = await PDFDocument.create();
    for (const id of ids) {
      const one = await this.createBillPdf(id, includeReceipts);
      const source = await PDFDocument.load(fs.readFileSync(one));
      (await joined.copyPages(source, source.getPageIndices())).forEach((p:any) => joined.addPage(p));
      fs.rmSync(one, { force: true });
    }
    const file = path.join(this.db.reportsDir, `bills-print-${Date.now()}.pdf`);
    fs.writeFileSync(file, await joined.save());
    return file;
  }

  async createReportExcel(reportOrBillId:number) { const r=this.db.getReport(reportOrBillId); if(!r) throw new Error('Report not found'); const wb=new ExcelJS.Workbook(); const ws=wb.addWorksheet('Report'); ws.addRow(['Patient',r.patient_name,'Bill',r.bill_no]); ws.addRow(['Test','Result','Unit','Reference','Method']); r.items.forEach((i:any)=>ws.addRow([i.test_name,i.result_value||'',i.unit||'',i.normal_range||'',i.method||''])); const file=path.join(this.db.reportsDir,`report-${r.bill_no}-${Date.now()}.xlsx`); await wb.xlsx.writeFile(file); return file; }

  async createCommissionSettlementPdf(settlementId:number) {
    const s = this.db.getCommissionSettlement(Number(settlementId));
    const org = this.org();
    const items = s.items || [];
    const deductions: any[] = [];
    if (s.adjustment_amount > 0) deductions.push(['Less: commission taken back on cancelled bills', -s.adjustment_amount]);
    if (s.tds_amount > 0) deductions.push([`Less: TDS (${s.tds_percent}%)`, -s.tds_amount]);
    if (deductions.length) deductions.push(['NET PAID', s.amount]);
    const meta = [
      [{ text: 'Settlement No', bold: true }, s.settlement_no || '-', { text: 'Date', bold: true }, this.fmtDate(s.settlement_date) ],
      [{ text: 'Consultant', bold: true }, s.consultant_name || '-', { text: 'Clinic', bold: true }, s.consultant_clinic || '-' ],
      [{ text: 'Payment mode', bold: true }, s.payment_mode || 'Cash', { text: 'Reference', bold: true }, s.reference_no || '-' ],
      [{ text: 'Phone', bold: true }, s.consultant_phone || '-', { text: 'Items', bold: true }, String(items.length) ]
    ];
    const body = [
      [
        { text: '#', bold: true },
        { text: 'Bill No', bold: true },
        { text: 'Date', bold: true },
        { text: 'Patient', bold: true },
        { text: 'Item', bold: true },
        { text: 'Rule', bold: true },
        { text: 'Net', bold: true, alignment: 'right' },
        { text: 'Commission', bold: true, alignment: 'right' }
      ],
      ...items.map((it: any, idx: number) => [
        String(idx + 1),
        it.bill_no || '-',
        this.fmtDateOnly(it.bill_date),
        it.patient_name || '-',
        `${it.item_name || '-'}${it.item_type ? `\n${it.item_type}` : ''}`,
        `${it.commission_profile_name || '-'}${it.commission_rule_source ? `\n${it.commission_rule_source}` : ''}`,
        { text: this.money(it.net_amount), alignment: 'right' },
        { text: this.money(it.amount), alignment: 'right' }
      ]),
      [
        { text: deductions.length ? 'COMMISSION' : 'TOTAL', bold: true, colSpan: 7 }, '', '', '', '', '', '',
        { text: this.money(deductions.length ? s.gross_amount : s.amount), bold: true, alignment: 'right' }
      ],
      ...deductions.map(([label, value]: any) => [{ text: label, bold: label === 'NET PAID', colSpan: 7 }, '', '', '', '', '', '', { text: this.money(value), bold: label === 'NET PAID', alignment: 'right' }])
    ];
    const content: any[] = [
      { text: org.name, bold: true, fontSize: 18, alignment: 'center' },
      { text: org.address, alignment: 'center', fontSize: 9, margin: [0, 0, 0, 8] },
      { text: s.status === 'VOID' ? 'COMMISSION SETTLEMENT VOUCHER (VOID)' : 'COMMISSION SETTLEMENT VOUCHER', bold: true, alignment: 'center', fontSize: 13, margin: [0, 2, 0, 12] },
      { table: { widths: [90, '*', 70, '*'], body: meta }, layout: 'noBorders', margin: [0, 0, 0, 12] },
      { table: { headerRows: 1, widths: [14, 58, 72, '*', '*', 84, 50, 70], body }, layout: 'lightHorizontalLines' }
    ];
    if (String(s.notes || '').trim()) {
      content.push({ text: `Notes: ${s.notes}`, fontSize: 9, margin: [0, 12, 0, 0], color: '#444' });
    }
    content.push({
      columns: [
        { text: '\n\n________________________\nPrepared by', alignment: 'center', fontSize: 9, margin: [0, 28, 0, 0] },
        { text: '\n\n________________________\nConsultant acknowledgement', alignment: 'center', fontSize: 9, margin: [0, 28, 0, 0] }
      ]
    });
    const doc: any = {
      pageOrientation: 'portrait',
      pageMargins: [30, 30, 30, 40],
      footer: (current: number, count: number) => ({
        margin: [30, 0, 30, 14],
        columns: [
          { text: org.footer || 'Commission settlement voucher', fontSize: 8 },
          { text: `Page ${current} / ${count}`, alignment: 'right', fontSize: 8 }
        ]
      }),
      content
    };
    const safeNo = String(s.settlement_no || settlementId).replace(/[^\w.-]+/g, '_');
    const file = path.join(this.db.reportsDir, `commission-settlement-${safeNo}-${Date.now()}.pdf`);
    await this.writePdfFile(doc, file);
    return file;
  }

  async createCommissionSettlementExcel(settlementId: number) {
    const s = this.db.getCommissionSettlement(Number(settlementId));
    const wb = new ExcelJS.Workbook();
    const summary = wb.addWorksheet('Voucher');
    summary.columns = [
      { header: 'Field', key: 'field', width: 22 },
      { header: 'Value', key: 'value', width: 40 }
    ];
    [
      ['Settlement No', s.settlement_no],
      ['Settlement Date', s.settlement_date],
      ['Consultant', s.consultant_name],
      ['Clinic', s.consultant_clinic || ''],
      ['Phone', s.consultant_phone || ''],
      ['Payment Mode', s.payment_mode || 'Cash'],
      ['Reference No', s.reference_no || ''],
      ['Status', s.status || 'PAID'],
      ['Commission', +(s.gross_amount || s.amount) || 0],
      ['Taken Back', +s.adjustment_amount || 0],
      ['TDS', +s.tds_amount || 0],
      ['Net Paid', +s.amount || 0],
      ['Item Count', (s.items || []).length],
      ['Notes', s.notes || '']
    ].forEach(([field, value]) => summary.addRow({ field, value }));

    const lines = wb.addWorksheet('Line Items');
    lines.columns = [
      { header: 'Bill No', key: 'bill_no', width: 14 },
      { header: 'Bill Date', key: 'bill_date', width: 18 },
      { header: 'Patient', key: 'patient_name', width: 26 },
      { header: 'Item', key: 'item_name', width: 28 },
      { header: 'Type', key: 'item_type', width: 10 },
      { header: 'Qty', key: 'quantity', width: 8 },
      { header: 'Net', key: 'net_amount', width: 12 },
      { header: 'Running Cost', key: 'running_cost', width: 12 },
      { header: 'Profit', key: 'profit_amount', width: 12 },
      { header: 'Rule', key: 'commission_rule_source', width: 18 },
      { header: 'Profile', key: 'commission_profile_name', width: 18 },
      { header: 'Commission', key: 'amount', width: 12 }
    ];
    (s.items || []).forEach((it: any) => lines.addRow(it));
    lines.addRow({ patient_name: 'TOTAL', amount: +(s.gross_amount || s.amount) || 0 });

    const safeNo = String(s.settlement_no || settlementId).replace(/[^\w.-]+/g, '_');
    const file = path.join(this.db.reportsDir, `commission-settlement-${safeNo}-${Date.now()}.xlsx`);
    await wb.xlsx.writeFile(file);
    return file;
  }

  private commissionReportTable(report: any): { widths: any[]; body: any[][] } {
    const type = String(report.report_type || '').toUpperCase();
    const rows = report.rows || [];
    if (type === 'SETTLEMENT_HISTORY') {
      return {
        widths: [90, 70, '*', 40, 70, 70, 65],
        body: [
          [{ text: 'Settlement No', bold: true }, { text: 'Date', bold: true }, { text: 'Consultant', bold: true }, { text: 'Items', bold: true }, { text: 'Mode', bold: true }, { text: 'Reference', bold: true }, { text: 'Amount', bold: true, alignment: 'right' }],
          ...rows.map((r: any) => [r.settlement_no, this.fmtDate(r.settlement_date), r.consultant_name, String(r.item_count || 0), r.payment_mode || '-', r.reference_no || '-', { text: this.money(r.amount), alignment: 'right' }]),
          [{ text: 'TOTAL', bold: true, colSpan: 6 }, '', '', '', '', '', { text: this.money(report.totals?.amount || 0), bold: true, alignment: 'right' }]
        ]
      };
    }
    if (type === 'CONSULTANT_SUMMARY') {
      return {
        widths: ['*', 70, 40, 35, 50, 50, 55, 50, 45, 45, 40, 45],
        body: [
          [{ text: 'Consultant', bold: true }, { text: 'Clinic', bold: true }, { text: 'Entries', bold: true }, { text: 'Bills', bold: true }, { text: 'Net', bold: true, alignment: 'right' }, { text: 'Cost', bold: true, alignment: 'right' }, { text: 'Commission', bold: true, alignment: 'right' }, { text: 'Profit', bold: true, alignment: 'right' }, { text: 'Pending', bold: true, alignment: 'right' }, { text: 'Approved', bold: true, alignment: 'right' }, { text: 'Held', bold: true, alignment: 'right' }, { text: 'Paid', bold: true, alignment: 'right' }],
          ...rows.map((r: any) => [r.consultant_name, r.clinic || '-', String(r.entries), String(r.bill_count), { text: this.money(r.net_amount), alignment: 'right' }, { text: this.money(r.running_cost), alignment: 'right' }, { text: this.money(r.commission_amount), alignment: 'right' }, { text: this.money(r.profit_amount), alignment: 'right' }, { text: this.money(r.generated), alignment: 'right' }, { text: this.money(r.approved), alignment: 'right' }, { text: this.money(r.held), alignment: 'right' }, { text: this.money(r.paid), alignment: 'right' }]),
          [{ text: 'TOTAL', bold: true, colSpan: 4 }, '', '', '', { text: this.money(report.totals?.net_amount || 0), bold: true, alignment: 'right' }, { text: this.money(report.totals?.running_cost || 0), bold: true, alignment: 'right' }, { text: this.money(report.totals?.commission || 0), bold: true, alignment: 'right' }, { text: this.money(report.totals?.profit_amount || 0), bold: true, alignment: 'right' }, '', '', '', '']
        ]
      };
    }
    if (type === 'BILL_DETAILS') {
      return {
        widths: [70, 55, '*', '*', 35, 55, 50, 55, 55],
        body: [
          [{ text: 'Bill No', bold: true }, { text: 'Date', bold: true }, { text: 'Patient', bold: true }, { text: 'Consultant', bold: true }, { text: 'Items', bold: true }, { text: 'Net', bold: true, alignment: 'right' }, { text: 'Cost', bold: true, alignment: 'right' }, { text: 'Commission', bold: true, alignment: 'right' }, { text: 'Profit', bold: true, alignment: 'right' }],
          ...rows.map((r: any) => [r.bill_no, this.fmtDateOnly(r.bill_date), r.patient_name || '-', r.consultant_name || '-', String(r.items || 0), { text: this.money(r.net_amount), alignment: 'right' }, { text: this.money(r.running_cost), alignment: 'right' }, { text: this.money(r.commission_amount), alignment: 'right' }, { text: this.money(r.profit_amount), alignment: 'right' }]),
          [{ text: 'TOTAL', bold: true, colSpan: 5 }, '', '', '', '', { text: this.money(report.totals?.net_amount || 0), bold: true, alignment: 'right' }, '', { text: this.money(report.totals?.commission || 0), bold: true, alignment: 'right' }, { text: this.money(report.totals?.profit_amount || 0), bold: true, alignment: 'right' }]
        ]
      };
    }
    if (type === 'PROFIT') {
      return {
        widths: [65, 50, '*', '*', '*', 50, 50, 55, 50, 55],
        body: [
          [{ text: 'Bill No', bold: true }, { text: 'Date', bold: true }, { text: 'Patient', bold: true }, { text: 'Consultant', bold: true }, { text: 'Item', bold: true }, { text: 'Net', bold: true, alignment: 'right' }, { text: 'Cost', bold: true, alignment: 'right' }, { text: 'Commission', bold: true, alignment: 'right' }, { text: 'Profit', bold: true, alignment: 'right' }, { text: 'Status', bold: true }],
          ...rows.map((r: any) => [r.bill_no, this.fmtDateOnly(r.bill_date), r.patient_name || '-', r.consultant_name || '-', r.item_name || '-', { text: this.money(r.net_amount), alignment: 'right' }, { text: this.money(r.running_cost), alignment: 'right' }, { text: this.money(r.commission_amount), alignment: 'right' }, { text: this.money(r.profit_amount), alignment: 'right' }, r.commission_status || '-']),
          [{ text: 'TOTAL', bold: true, colSpan: 5 }, '', '', '', '', { text: this.money(report.totals?.net_amount || 0), bold: true, alignment: 'right' }, { text: this.money(report.totals?.running_cost || 0), bold: true, alignment: 'right' }, { text: this.money(report.totals?.commission || 0), bold: true, alignment: 'right' }, { text: this.money(report.totals?.profit_amount || 0), bold: true, alignment: 'right' }, '']
        ]
      };
    }
    return {
      widths: [65, 50, '*', '*', '*', 50, 55, 70, 55],
      body: [
        [{ text: 'Bill No', bold: true }, { text: 'Date', bold: true }, { text: 'Patient', bold: true }, { text: 'Consultant', bold: true }, { text: 'Item', bold: true }, { text: 'Net', bold: true, alignment: 'right' }, { text: 'Commission', bold: true, alignment: 'right' }, { text: 'Rule', bold: true }, { text: 'Status', bold: true }],
        ...rows.map((r: any) => [r.bill_no, this.fmtDateOnly(r.bill_date), r.patient_name || '-', r.consultant_name || '-', r.item_name || '-', { text: this.money(r.net_amount), alignment: 'right' }, { text: this.money(r.commission_amount), alignment: 'right' }, r.commission_rule_source || r.commission_profile_name || '-', r.commission_status || '-']),
        [{ text: 'TOTAL', bold: true, colSpan: 5 }, '', '', '', '', { text: this.money(report.totals?.net_amount || 0), bold: true, alignment: 'right' }, { text: this.money(report.totals?.commission || 0), bold: true, alignment: 'right' }, '', '']
      ]
    };
  }

  async createCommissionReportPdf(filters: any = {}) {
    const report = this.db.getCommissionReport(filters || {});
    const org = this.org();
    const table = this.commissionReportTable(report);
    const doc: any = {
      pageOrientation: 'landscape',
      pageMargins: [24, 28, 24, 36],
      footer: (current: number, count: number) => ({
        margin: [24, 0, 24, 12],
        columns: [
          { text: org.footer || 'Commission report', fontSize: 8 },
          { text: `Page ${current} / ${count}`, alignment: 'right', fontSize: 8 }
        ]
      }),
      content: [
        { text: org.name, bold: true, fontSize: 16, alignment: 'center' },
        { text: org.address, alignment: 'center', fontSize: 8, margin: [0, 0, 0, 6] },
        { text: String(report.title || 'Commission Report').toUpperCase(), bold: true, alignment: 'center', fontSize: 12, margin: [0, 2, 0, 4] },
        { text: `Period: ${report.period || '-'}`, alignment: 'center', fontSize: 9, margin: [0, 0, 0, 10] },
        { table: { headerRows: 1, widths: table.widths, body: table.body }, layout: 'lightHorizontalLines' }
      ]
    };
    const safe = String(report.report_type || 'report').toLowerCase().replace(/[^\w.-]+/g, '_');
    const file = path.join(this.db.reportsDir, `commission-report-${safe}-${Date.now()}.pdf`);
    await this.writePdfFile(doc, file);
    return file;
  }

  async createCommissionReportExcel(filters: any = {}) {
    const report = this.db.getCommissionReport(filters || {});
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Report');
    const type = String(report.report_type || '').toUpperCase();
    const rows = report.rows || [];

    if (type === 'SETTLEMENT_HISTORY') {
      ws.columns = [
        { header: 'Settlement No', key: 'settlement_no', width: 18 },
        { header: 'Date', key: 'settlement_date', width: 20 },
        { header: 'Consultant', key: 'consultant_name', width: 24 },
        { header: 'Items', key: 'item_count', width: 10 },
        { header: 'Mode', key: 'payment_mode', width: 14 },
        { header: 'Reference', key: 'reference_no', width: 16 },
        { header: 'Amount', key: 'amount', width: 12 }
      ];
      rows.forEach((r: any) => ws.addRow(r));
      ws.addRow({ consultant_name: 'TOTAL', amount: report.totals?.amount || 0 });
    } else if (type === 'CONSULTANT_SUMMARY') {
      ws.columns = [
        { header: 'Consultant', key: 'consultant_name', width: 24 },
        { header: 'Clinic', key: 'clinic', width: 20 },
        { header: 'Entries', key: 'entries', width: 10 },
        { header: 'Bills', key: 'bill_count', width: 10 },
        { header: 'Net', key: 'net_amount', width: 12 },
        { header: 'Running Cost', key: 'running_cost', width: 12 },
        { header: 'Commission', key: 'commission_amount', width: 12 },
        { header: 'Profit', key: 'profit_amount', width: 12 },
        { header: 'Pending', key: 'generated', width: 12 },
        { header: 'Approved', key: 'approved', width: 12 },
        { header: 'Held', key: 'held', width: 12 },
        { header: 'Paid', key: 'paid', width: 12 }
      ];
      rows.forEach((r: any) => ws.addRow(r));
      ws.addRow({
        consultant_name: 'TOTAL',
        net_amount: report.totals?.net_amount || 0,
        running_cost: report.totals?.running_cost || 0,
        commission_amount: report.totals?.commission || 0,
        profit_amount: report.totals?.profit_amount || 0
      });
    } else if (type === 'BILL_DETAILS') {
      ws.columns = [
        { header: 'Bill No', key: 'bill_no', width: 14 },
        { header: 'Date', key: 'bill_date', width: 18 },
        { header: 'Patient', key: 'patient_name', width: 24 },
        { header: 'Consultant', key: 'consultant_name', width: 22 },
        { header: 'Items', key: 'items', width: 10 },
        { header: 'Net', key: 'net_amount', width: 12 },
        { header: 'Running Cost', key: 'running_cost', width: 12 },
        { header: 'Commission', key: 'commission_amount', width: 12 },
        { header: 'Profit', key: 'profit_amount', width: 12 }
      ];
      rows.forEach((r: any) => ws.addRow(r));
      ws.addRow({
        patient_name: 'TOTAL',
        net_amount: report.totals?.net_amount || 0,
        commission_amount: report.totals?.commission || 0,
        profit_amount: report.totals?.profit_amount || 0
      });
      if ((report.detail_rows || []).length) {
        const detail = wb.addWorksheet('Line Items');
        detail.columns = [
          { header: 'Bill No', key: 'bill_no', width: 14 },
          { header: 'Date', key: 'bill_date', width: 18 },
          { header: 'Patient', key: 'patient_name', width: 22 },
          { header: 'Consultant', key: 'consultant_name', width: 20 },
          { header: 'Item', key: 'item_name', width: 26 },
          { header: 'Type', key: 'item_type', width: 10 },
          { header: 'Net', key: 'net_amount', width: 12 },
          { header: 'Running Cost', key: 'running_cost', width: 12 },
          { header: 'Commission', key: 'commission_amount', width: 12 },
          { header: 'Profit', key: 'profit_amount', width: 12 },
          { header: 'Rule', key: 'commission_rule_source', width: 18 },
          { header: 'Status', key: 'commission_status', width: 14 }
        ];
        report.detail_rows.forEach((r: any) => detail.addRow(r));
      }
    } else {
      ws.columns = [
        { header: 'Bill No', key: 'bill_no', width: 14 },
        { header: 'Date', key: 'bill_date', width: 18 },
        { header: 'Patient', key: 'patient_name', width: 22 },
        { header: 'Consultant', key: 'consultant_name', width: 20 },
        { header: 'Item', key: 'item_name', width: 26 },
        { header: 'Type', key: 'item_type', width: 10 },
        { header: 'Net', key: 'net_amount', width: 12 },
        { header: 'Running Cost', key: 'running_cost', width: 12 },
        { header: 'Commission', key: 'commission_amount', width: 12 },
        { header: 'Profit', key: 'profit_amount', width: 12 },
        { header: 'Rule', key: 'commission_rule_source', width: 16 },
        { header: 'Profile', key: 'commission_profile_name', width: 16 },
        { header: 'Status', key: 'commission_status', width: 14 },
        { header: 'Hold Reason', key: 'hold_reason', width: 22 }
      ];
      rows.forEach((r: any) => ws.addRow(r));
      ws.addRow({
        patient_name: 'TOTAL',
        net_amount: report.totals?.net_amount || 0,
        running_cost: report.totals?.running_cost || 0,
        commission_amount: report.totals?.commission || 0,
        profit_amount: report.totals?.profit_amount || 0
      });
    }

    const meta = wb.addWorksheet('Meta');
    meta.addRow(['Title', report.title || '']);
    meta.addRow(['Period', report.period || '']);
    meta.addRow(['Type', report.report_type || '']);
    meta.addRow(['Records', report.totals?.records || rows.length]);

    const safe = String(report.report_type || 'report').toLowerCase().replace(/[^\w.-]+/g, '_');
    const file = path.join(this.db.reportsDir, `commission-report-${safe}-${Date.now()}.xlsx`);
    await wb.xlsx.writeFile(file);
    return file;
  }

  /** Commission statement export with optional field picker + selected bills/overrides. */
  async createCommissionStatementExport(payload: any = {}, format: 'pdf' | 'excel' = 'excel') {
    const filters = payload.filters || {};
    const fields: string[] = Array.isArray(payload.fields) && payload.fields.length
      ? payload.fields
      : ['bill_no','bill_date','patient_name','bill_total','bill_discount','commission_total','commission_status','method_summary'];
    const detailed = !!payload.detailed || fields.some((f: string) => ['item_name','price','qty','item_discount','net_amount','commission_amount','profile_name'].includes(f));
    const data = this.db.listCommissionStatementBills({ ...filters, skipGenerate: true });
    const selectedBillIds = new Set((payload.bill_ids || []).map((x: any) => Number(x)).filter(Boolean));
    const selectedItemIds = new Set((payload.item_ids || []).map((x: any) => Number(x)).filter(Boolean));
    const overrideMap = new Map<number, number>();
    for (const o of (payload.overrides || [])) {
      const id = Number(o.bill_item_id || o.id || 0);
      if (id) overrideMap.set(id, Math.max(0, +Number(o.commission_amount ?? o.override_commission ?? 0).toFixed(2)));
    }
    let bills = data.bills || [];
    if (selectedBillIds.size) bills = bills.filter((b: any) => selectedBillIds.has(Number(b.bill_id)));
    bills = bills.map((b: any) => {
      const items = (b.items || [])
        .filter((it: any) => !selectedItemIds.size || selectedItemIds.has(Number(it.id)))
        .map((it: any) => {
          const payable = overrideMap.has(Number(it.id)) ? overrideMap.get(Number(it.id))! : Number(it.commission_amount || 0);
          return { ...it, payable_commission: payable, override_commission: overrideMap.has(Number(it.id)) ? overrideMap.get(Number(it.id)) : null };
        });
      const commission_total = +items.reduce((s: number, it: any) => s + Number(it.payable_commission || 0), 0).toFixed(2);
      return { ...b, items, commission_total };
    });
    const consultantName = bills[0]?.consultant_name || 'Consultant';
    const period = `${filters.from || '-'} to ${filters.to || '-'}`;
    const fieldLabel: Record<string, string> = {
      bill_no: 'Bill No', bill_date: 'Date', patient_name: 'Patient', bill_total: 'Billed', bill_discount: 'Discount',
      commission_total: 'Commission', commission_status: 'Status', method_summary: 'Method / Profile',
      item_name: 'Item', qty: 'Qty', price: 'Billed Rate', item_discount: 'Item Discount', net_amount: 'Net',
      commission_amount: 'Commission', profile_name: 'Profile', rule_source: 'Rule'
    };

    if (format === 'excel') {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Statement');
      const billFields = fields.filter(f => !['item_name','qty','price','item_discount','net_amount','commission_amount','profile_name','rule_source'].includes(f));
      ws.columns = billFields.map(f => ({ header: fieldLabel[f] || f, key: f, width: 16 }));
      for (const b of bills) {
        const row: any = {};
        for (const f of billFields) {
          if (f === 'bill_date') row[f] = b.bill_date;
          else if (f === 'commission_total') row[f] = b.commission_total;
          else row[f] = b[f];
        }
        ws.addRow(row);
      }
      ws.addRow({
        [billFields[0] || 'bill_no']: 'TOTAL',
        bill_total: +bills.reduce((s: number, b: any) => s + Number(b.bill_total || 0), 0).toFixed(2),
        bill_discount: +bills.reduce((s: number, b: any) => s + Number(b.bill_discount || 0), 0).toFixed(2),
        commission_total: +bills.reduce((s: number, b: any) => s + Number(b.commission_total || 0), 0).toFixed(2)
      });
      if (detailed) {
        const detail = wb.addWorksheet('Line Items');
        const itemFields = ['bill_no','bill_date','patient_name','item_name','qty','price','item_discount','net_amount','profile_name','rule_source','commission_amount']
          .filter(f => fields.includes(f) || ['bill_no','item_name','commission_amount'].includes(f));
        detail.columns = itemFields.map(f => ({ header: fieldLabel[f] || f, key: f, width: 14 }));
        for (const b of bills) {
          for (const it of b.items || []) {
            const row: any = {
              bill_no: b.bill_no,
              bill_date: b.bill_date,
              patient_name: b.patient_name,
              item_name: it.item_name,
              qty: it.quantity,
              price: it.price,
              item_discount: +(Number(it.discount_amount || 0) + Number(it.bill_discount_share || 0)).toFixed(2),
              net_amount: it.net_amount,
              profile_name: it.commission_profile_name,
              rule_source: it.commission_rule_source,
              commission_amount: it.payable_commission
            };
            detail.addRow(row);
          }
        }
      }
      const meta = wb.addWorksheet('Meta');
      meta.addRow(['Consultant', consultantName]);
      meta.addRow(['Period', period]);
      meta.addRow(['Bills', bills.length]);
      const file = path.join(this.db.reportsDir, `commission-statement-${Date.now()}.xlsx`);
      await wb.xlsx.writeFile(file);
      return file;
    }

    const body: any[] = [[
      { text: '#', bold: true },
      { text: 'Bill No', bold: true },
      { text: 'Bill Date / Time', bold: true },
      { text: 'Patient', bold: true },
      { text: 'Settlement', bold: true },
      { text: 'Billed', bold: true, alignment: 'right' },
      { text: 'Discount', bold: true, alignment: 'right' },
      { text: 'Payable', bold: true, alignment: 'right' }
    ]];
    bills.forEach((b: any, idx: number) => {
      body.push([
        String(idx + 1),
        b.bill_no || '-',
        this.fmtStatementDateTimeIst(b.bill_date),
        b.patient_name || '-',
        this.commissionSettlementLabel(b.commission_status),
        { text: this.money(b.bill_total), alignment: 'right' },
        { text: this.money(b.bill_discount), alignment: 'right' },
        { text: this.money(b.commission_total), alignment: 'right' }
      ]);
      if (detailed) {
        for (const it of b.items || []) {
          body.push([
            '',
            { text: it.item_name || '-', colSpan: 3, fontSize: 8, color: '#444' }, '', '',
            { text: this.commissionSettlementLabel(it.commission_status), fontSize: 8, color: '#444' },
            { text: `Qty ${it.quantity || 1} · Rate ${this.money(it.price)}`, colSpan: 2, fontSize: 8, color: '#444' }, '',
            { text: this.money(it.payable_commission), alignment: 'right', fontSize: 8 }
          ]);
        }
      }
    });
    body.push([
      { text: 'TOTAL', bold: true, colSpan: 5 }, '', '', '', '',
      { text: this.money(bills.reduce((s: number, b: any) => s + Number(b.bill_total || 0), 0)), bold: true, alignment: 'right' },
      { text: this.money(bills.reduce((s: number, b: any) => s + Number(b.bill_discount || 0), 0)), bold: true, alignment: 'right' },
      { text: this.money(bills.reduce((s: number, b: any) => s + Number(b.commission_total || 0), 0)), bold: true, alignment: 'right' }
    ]);
    const org = this.org();
    const doc: any = {
      pageOrientation: 'landscape',
      pageMargins: [24, 28, 24, 36],
      footer: (current: number, count: number) => ({
        margin: [24, 0, 24, 12],
        columns: [
          { text: org.footer || 'Consultant statement', fontSize: 8 },
          { text: `Page ${current} / ${count}`, alignment: 'right', fontSize: 8 }
        ]
      }),
      content: [
        { text: org.name, bold: true, fontSize: 16, alignment: 'center' },
        { text: org.address, alignment: 'center', fontSize: 8, margin: [0, 0, 0, 6] },
        { text: 'CONSULTANT STATEMENT', bold: true, alignment: 'center', fontSize: 12, margin: [0, 2, 0, 4] },
        { text: `${consultantName} · Period: ${period}`, alignment: 'center', fontSize: 9, margin: [0, 0, 0, 10] },
        { table: { headerRows: 1, widths: [22, 72, 100, '*', 68, 58, 54, 64], body }, layout: 'lightHorizontalLines' }
      ]
    };
    const file = path.join(this.db.reportsDir, `commission-statement-${Date.now()}.pdf`);
    await this.writePdfFile(doc, file);
    return file;
  }

  async openFile(file:string) { await shell.openPath(file); return file; }
  async printReport(reportOrBillId:number, win:BrowserWindow, options:any = {}) { const file=await this.createReportPdf(reportOrBillId, options?.withBackground !== false, {...options, pdfOutputMode:'print'}); await shell.openPath(file); return file; }

  private commissionSettlementLabel(status: any) {
    const key = String(status || 'GENERATED').toUpperCase();
    const labels: Record<string, string> = {
      GENERATED: 'Pending',
      APPROVED: 'Approved',
      HELD: 'Held',
      PAID: 'Paid',
      CANCELLED: 'Cancelled',
      REVERSAL_PENDING: 'Reversal'
    };
    return labels[key] || key;
  }

  /** Bill datetime for consultant statement PDF — IST wall clock with AM/PM. */
  private fmtStatementDateTimeIst(value: any) {
    const p = this.dateParts(value);
    if (!p) return '-';
    const date = this.fmtDateOnly(value);
    const h = Number(p.h);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour12 = String((h % 12) || 12).padStart(2, '0');
    return `${date} ${hour12}:${p.mi} ${ampm}`;
  }
}
