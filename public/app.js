import {createReportSelection} from './report-selection.js';
const $=id=>document.getElementById(id);let selected=null,cursor=null,runs=[],issuePage=0,busy=false,historyEpoch=0,historyLoading=false;
const node=(tag,text,cls)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;};
async function request(path,options={}){const r=await fetch(path,options);let data;try{data=await r.json();}catch{throw new Error('The server did not return JSON. Check your sign-in and try again.');}if(!r.ok){const id=r.headers.get('x-request-id'),reference=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id||'')?' Reference: '+id:'';throw new Error((data.error||'Request failed.')+reference);}return data;}
function fail(error){$('error').textContent=error.message;$('message').textContent='';}
function setBusy(value){if(value)reportSelection.invalidate();busy=value;for(const button of document.querySelectorAll('.history-button'))button.disabled=value;$('sample').disabled=value;$('validate').disabled=value||!$('csv').value.trim();$('refresh').disabled=value;$('contract-select').disabled=value;$('file').disabled=value;$('sample').textContent=value?'Validating…':'Run sample dataset';}
function time(iso){return new Date(iso).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});}
async function history(older=false){
  if(older&&(!cursor||historyLoading))return;
  const epoch=++historyEpoch,params=new URLSearchParams({limit:'20'});
  const contract=$('history-contract').value,outcome=$('history-outcome').value;
  if(contract)params.set('contract',contract);if(outcome)params.set('outcome',outcome);
  if(older)params.set('before',cursor);else{cursor=null;$('more').hidden=true;$('history').replaceChildren();$('history-status').textContent='Loading history…';runs=[];chart();}
  historyLoading=true;$('more').disabled=true;
  let data;
  try{data=await request('/api/runs?'+params);}
  catch(error){if(epoch===historyEpoch)throw error;return;}
  finally{if(epoch===historyEpoch){historyLoading=false;$('more').disabled=false;}}
  if(epoch!==historyEpoch)return;
  runs=older?[...runs,...data.runs]:data.runs;cursor=data.nextCursor;for(const [id,key] of [['runs-total','runs'],['records-total','records'],['invalid-total','invalidRecords'],['passed-total','passedRuns']])$(id).textContent=Number(data.stats[key]).toLocaleString();$('history').replaceChildren();for(const run of runs){const tr=node('tr'),name=node('td'),button=node('button',run.filename,'history-button');button.setAttribute('aria-label','View run '+run.id+' for '+run.filename);button.disabled=busy;button.addEventListener('click',()=>reportSelection.select(run.id));name.append(button);tr.append(name,node('td',run.contract),node('td',time(run.createdAt)),node('td',run.totalRecords),node('td',run.invalidRecords),node('td',run.score+'%'));const status=node('td');status.append(node('span',run.outcome==='passed'?'Passed':'Blocked','outcome '+run.outcome));tr.append(status);$('history').append(tr);}if(!runs.length){const td=node('td',contract||outcome?'No matching runs. Change or clear the filters.':'No runs yet. Try the synthetic sample to inspect a real report.');td.colSpan=7;const tr=node('tr');tr.append(td);$('history').append(tr);}$('history-status').textContent=runs.length?runs.length+' matching runs loaded':contract||outcome?'No matching runs':'No runs yet';$('more').hidden=!cursor;chart();}
function chart(){$('trend-chart').replaceChildren();if(!runs.length){$('trend-chart').append(node('p','Your quality history will appear after a run.','empty-small'));return;}const bars=node('div',undefined,'bars');for(const run of runs.slice(0,8).reverse()){const item=node('div',undefined,'bar-item');item.title=run.filename+': '+run.score+'% valid';item.append(node('b',run.score+'%'));const bar=node('i');bar.className=run.outcome;bar.style.height=Math.max(3,run.score*.8)+'px';item.append(bar);bars.append(item);}$('trend-chart').append(bars);}
function showReport(report){selected=report;issuePage=0;$('report-empty').hidden=true;$('report-content').hidden=false;$('download').disabled=false;$('report-name').textContent=report.filename;$('report-meta').textContent=time(report.createdAt)+' · '+report.contract;$('outcome').textContent=report.outcome==='passed'?'Passed contract':'Blocked by contract';$('outcome').className='outcome '+report.outcome;$('report-score').textContent=report.score+'%';$('valid-count').textContent=report.validRecords;$('invalid-count').textContent=report.invalidRecords;$('issue-count').textContent=report.issueCount;$('rule-summary').replaceChildren();$('rule-filter').replaceChildren(new Option('All rules',''));for(const {rule,count} of report.rules){$('rule-summary').append(node('span',rule+' · '+count,'rule-tag'));$('rule-filter').append(new Option(rule,rule));}renderIssues();}
const reportSelection=createReportSelection({
  fetchReport:(id,signal)=>request('/api/runs/'+encodeURIComponent(id),{signal}),
  onSelect:showReport,onError:fail,
  onPending:loading=>{
    if(loading)$('error').textContent='';
    $('report-panel').setAttribute('aria-busy',String(loading));
    $('report-loading').hidden=!loading;
    $('download').disabled=loading||!selected;
  }
});
function renderIssues(){const filtered=selected.issues.filter(i=>!$('rule-filter').value||i.rule===$('rule-filter').value);issuePage=Math.min(issuePage,Math.max(0,Math.ceil(filtered.length/8)-1));const start=issuePage*8;$('issues').replaceChildren();for(const issue of filtered.slice(start,start+8)){const tr=node('tr'),field=node('td',issue.field);field.append(node('small',issue.rule));tr.append(node('td',issue.record),field,node('td',issue.message));$('issues').append(tr);}if(!filtered.length){const td=node('td','No issues. Every record passed the contract.');td.colSpan=3;const tr=node('tr');tr.append(td);$('issues').append(tr);}$('issue-range').textContent=filtered.length?`${start+1}–${Math.min(start+8,filtered.length)} of ${filtered.length} issues`:'0 issues';$('issue-prev').disabled=issuePage===0;$('issue-next').disabled=start+8>=filtered.length;}
let pending=null;
async function validate(csv,filename,contract=$('contract-select').value){if(busy)return;$('error').textContent='';$('message').textContent='';setBusy(true);if(!pending||pending.csv!==csv||pending.filename!==filename||pending.contract!==contract)pending={csv,filename,contract,idempotencyKey:crypto.randomUUID()};try{const data=await request('/api/runs',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(pending)});showReport(data.run);await history();$('message').textContent=data.replayed?'Previous result recovered. No duplicate run was created.':`Inspection saved: ${data.run.totalRecords} records checked, ${data.run.invalidRecords} flagged.`;pending=null;}catch(error){fail(error);}finally{setBusy(false);}}
$('sample').addEventListener('click',async()=>{
  if(busy)return;
  const contract=$('contract-select').value;setBusy(true);
  try{const data=await request('/api/contract?version='+encodeURIComponent(contract));setBusy(false);await validate(data.sample,contract==='orders-v1'?'sample-orders.csv':'sample-inventory.csv',contract);}
  catch(e){fail(e);setBusy(false);}
});
$('validate').addEventListener('click',()=>validate($('csv').value,$('filename').value));$('csv').addEventListener('input',()=>{$('validate').disabled=busy||!$('csv').value.trim();});
$('paste-toggle').addEventListener('click',()=>{const open=$('paste-panel').hidden;$('paste-panel').hidden=!open;$('paste-toggle').setAttribute('aria-expanded',String(open));if(open)$('csv').focus();});
async function loadFile(file){if(!file)return;try{if(file.size>120000)throw new Error('CSV exceeds the 120 KB limit.');const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());$('csv').value=text;$('filename').value=file.name;$('file-label').textContent=file.name;$('validate').disabled=busy||!text.trim();$('error').textContent='';}catch(e){fail(e);}}
$('file').addEventListener('change',e=>loadFile(e.target.files[0]));for(const event of ['dragenter','dragover'])$('drop-zone').addEventListener(event,e=>{e.preventDefault();$('drop-zone').classList.add('drag');});for(const event of ['dragleave','drop'])$('drop-zone').addEventListener(event,e=>{e.preventDefault();$('drop-zone').classList.remove('drag');if(event==='drop')loadFile(e.dataTransfer.files[0]);});
$('refresh').addEventListener('click',()=>history().catch(fail));for(const id of ['history-contract','history-outcome'])$(id).addEventListener('change',()=>history().catch(fail));$('more').addEventListener('click',()=>history(true).catch(fail));$('rule-filter').addEventListener('change',()=>{issuePage=0;renderIssues();});$('issue-prev').addEventListener('click',()=>{issuePage--;renderIssues();});$('issue-next').addEventListener('click',()=>{issuePage++;renderIssues();});
$('download').addEventListener('click',()=>{if(!selected)return;const blob=new Blob([JSON.stringify(selected,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=node('a');a.href=url;a.download='rowguard-'+selected.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
for(const button of document.querySelectorAll('[data-view]'))button.addEventListener('click',()=>{for(const view of document.querySelectorAll('.view'))view.hidden=view.id!==button.dataset.view;for(const nav of document.querySelectorAll('[data-view]')){nav.classList.toggle('active',nav===button);if(nav===button)nav.setAttribute('aria-current','page');else nav.removeAttribute('aria-current');}$('breadcrumb').textContent=button.textContent.replace(/[▦≋◇]/g,'').trim();});
let catalog=[];
function showContract(){
  const current=catalog.find(c=>c.version===$('contract-select').value);if(!current)return;
  $('active-contract').textContent=current.name;$('contract-title').textContent=current.name;
  $('active-fields').replaceChildren(...current.fields.map(field=>node('code',field)));
  $('csv').placeholder=current.fields.join(',');
  $('empty-contract-fields').replaceChildren(...current.fields.map(field=>{const row=node('div');row.append(node('code',field),node('span','Required'));return row;}));
  $('contract-fields').replaceChildren(...current.fields.map(field=>{const tr=node('tr'),td=node('td');td.append(node('code',field));tr.append(td,node('td',current.fieldRules[field]));return tr;}));
}
async function loadContracts(){
  const data=await request('/api/contracts');catalog=data.contracts;
  $('contract-select').replaceChildren(...catalog.map(c=>new Option(c.name,c.version)));$('history-contract').replaceChildren(new Option('All contracts',''),...catalog.map(c=>new Option(c.name,c.version)));
  $('contract-select').value=data.defaultContract;showContract();
}
$('contract-select').addEventListener('change',showContract);
Promise.all([loadContracts(),history()]).catch(fail);
