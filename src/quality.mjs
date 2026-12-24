export const CONTRACT = Object.freeze({version:'orders-v1',fields:['order_id','ordered_at','amount','status'],maxRows:1000,maxBytes:120000});
export class InputError extends Error { constructor(message,status=422){super(message);this.status=status;} }
export function parseCSV(text){
  if(typeof text!=='string'||!text.trim())throw new InputError('Choose a non-empty CSV file.');
  if(new TextEncoder().encode(text).length>CONTRACT.maxBytes)throw new InputError('CSV exceeds the 120 KB limit.',413);
  text=text.replace(/^\uFEFF/,'');
  const rows=[];let row=[],field='',quoted=false,closed=false;
  const cell=()=>{row.push(field);field='';closed=false;};
  const record=()=>{cell();if(!(row.length===1&&row[0].trim()===''))rows.push(row);row=[];if(rows.length>CONTRACT.maxRows+1)throw new InputError('Use at most 1,000 data records.',413);};
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;}
    else if(c===',')cell();
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;record();}
    else if(c==='"'){if(field!==''||closed)throw new InputError('A quote must start a field; escape quotes by doubling them.');quoted=true;}
    else{if(closed)throw new InputError('Unexpected characters after a closing quote.');field+=c;}
    if(field.length>4096)throw new InputError('A field exceeds the 4,096-character limit.',413);
  }
  if(quoted)throw new InputError('CSV has an unclosed quoted field.');
  record();
  return rows;
}
export function validDate(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value+'T00:00:00Z');return Number.isFinite(+date)&&date.toISOString().slice(0,10)===value;
}
export function inspectCSV(text){
  const records=parseCSV(text);const headers=records.shift()?.map(v=>v.trim().toLowerCase());
  if(!headers||headers.length!==4||new Set(headers).size!==4||CONTRACT.fields.some(f=>!headers.includes(f)))throw new InputError('Headers must contain order_id, ordered_at, amount and status exactly once. Column order may vary.');
  if(!records.length)throw new InputError('CSV needs at least one data record.');
  const issues=[],bad=new Set(),ids=new Set();
  const add=(record,field,rule,message)=>{bad.add(record);issues.push({record,field,rule,message});};
  records.forEach((cells,index)=>{
    const record=index+2;const values=Object.fromEntries(headers.map((h,i)=>[h,(cells[i]??'').trim()]));
    if(cells.length!==headers.length)add(record,'record','column_count','Record must have four fields.');
    for(const field of CONTRACT.fields)if(!values[field])add(record,field,'required','A value is required.');
    if(values.order_id){
      if(!/^[A-Za-z0-9_-]{1,64}$/.test(values.order_id))add(record,'order_id','identifier','Use 1–64 letters, digits, underscores or hyphens.');
      if(ids.has(values.order_id))add(record,'order_id','unique','Order ID is duplicated within this upload.');
      ids.add(values.order_id);
    }
    if(values.ordered_at&&!validDate(values.ordered_at))add(record,'ordered_at','calendar_date','Use a real calendar date in YYYY-MM-DD format.');
    if(values.amount&&(!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(values.amount)||Number(values.amount)>1000000))add(record,'amount','money','Use a non-negative decimal up to 1,000,000 with at most two decimal places.');
    if(values.status&&!['paid','pending','refunded'].includes(values.status))add(record,'status','enum','Use paid, pending or refunded.');
  });
  const invalidRecords=bad.size,totalRecords=records.length,validRecords=totalRecords-invalidRecords;
  const rules=Object.entries(issues.reduce((a,i)=>(a[i.rule]=(a[i.rule]||0)+1,a),{})).map(([rule,count])=>({rule,count})).sort((a,b)=>b.count-a.count||a.rule.localeCompare(b.rule));
  return {contract:CONTRACT.version,totalRecords,validRecords,invalidRecords,issueCount:issues.length,score:Math.round(validRecords/totalRecords*100),outcome:invalidRecords?'blocked':'passed',rules,issues};
}
export const SAMPLE_CSV='order_id,ordered_at,amount,status\nRG-101,2026-12-01,49.95,paid\nRG-102,2026-12-02,20.00,pending\nRG-103,2026-12-03,110.00,paid\nRG-102,2026-12-04,18.50,paid\nRG-105,2026-02-30,15.00,paid\nRG-106,2026-12-05,-8.00,refunded\nRG-107,2026-12-06,72.90,shipping\nRG-108,2026-12-07,9.99,paid\nRG-109,2026-12-08,0.00,refunded\nRG-110,2026-12-09,49.00,paid\nRG-111,2026-12-10,12.10,paid\nRG-112,2026-12-11,19.75,pending\n';
