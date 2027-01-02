import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,cpSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {createReportSelection} from '../public/report-selection.js';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function harness(){
  const requests=[],shown=[],errors=[],pending=[];
  const selection=createReportSelection({fetchReport:(id,signal)=>{const d=deferred();requests.push({...d,id,signal});return d.promise;},onSelect:r=>shown.push(r),onError:e=>errors.push(e.message),onPending:v=>pending.push(v)});
  return {selection,requests,shown,errors,pending};
}
test('newest report selection wins even when an aborted older response still resolves',async()=>{
  const h=harness(),older=h.selection.select('older'),latest=h.selection.select('latest');
  assert.equal(h.requests[0].signal.aborted,true);assert.equal(h.requests[1].signal.aborted,false);
  h.requests[1].resolve({id:'latest'});await latest;h.requests[0].resolve({id:'older'});await older;
  assert.deepEqual(h.shown,[{id:'latest'}]);assert.deepEqual(h.errors,[]);assert.equal(h.pending.at(-1),false);
});
test('an obsolete failure does not overwrite the current selection with an error',async()=>{
  const h=harness(),a=h.selection.select('a'),b=h.selection.select('b');
  h.requests[0].reject(new Error('obsolete error'));await a;
  assert.equal(h.pending.at(-1),true);assert.deepEqual(h.errors,[]);
  h.requests[1].resolve({id:'b'});await b;assert.deepEqual(h.shown,[{id:'b'}]);assert.equal(h.pending.at(-1),false);
});
test('starting a new validation invalidates outstanding history details without publishing old state',async()=>{
  const h=harness(),p=h.selection.select('history');h.selection.invalidate();
  assert.equal(h.requests[0].signal.aborted,true);assert.equal(h.pending.at(-1),false);
  h.shown.push({id:'new-validation'});h.requests[0].resolve({id:'history'});await p;
  assert.deepEqual(h.shown,[{id:'new-validation'}]);assert.deepEqual(h.errors,[]);
});
test('obsolete abort rejection is silent and cannot clear the next selection loading state',async()=>{
  const h=harness(),a=h.selection.select('a'),b=h.selection.select('b');
  h.requests[0].reject(new DOMException('Aborted','AbortError'));await a;
  assert.equal(h.pending.at(-1),true);assert.deepEqual(h.errors,[]);
  h.requests[1].resolve({id:'b'});await b;assert.equal(h.pending.at(-1),false);
});
test('current failure is reported once, ends loading and leaves the last valid report intact',async()=>{
  const h=harness(),first=h.selection.select('good');h.requests[0].resolve({id:'good'});await first;
  const failed=h.selection.select('missing');h.requests[1].reject(new Error('Run not found. Reference: synthetic'));await failed;
  assert.deepEqual(h.shown,[{id:'good'}]);assert.deepEqual(h.errors,['Run not found. Reference: synthetic']);assert.equal(h.pending.at(-1),false);
  const next=h.selection.select('next');h.requests[2].resolve({id:'next'});await next;assert.equal(h.shown.at(-1).id,'next');
});
test('three rapid selections and repeated invalidation suppress every obsolete completion',async()=>{
  const h=harness(),a=h.selection.select('a'),b=h.selection.select('b'),c=h.selection.select('c');
  h.requests[1].resolve({id:'b'});await b;h.requests[0].reject(new Error('old'));await a;
  assert.deepEqual(h.shown,[]);assert.equal(h.pending.at(-1),true);
  h.selection.invalidate();h.selection.invalidate();h.requests[2].resolve({id:'c'});await c;
  assert.deepEqual(h.shown,[]);assert.deepEqual(h.errors,[]);assert.equal(h.pending.at(-1),false);
});
function launch(database){
  const child=spawn(process.execPath,['src/server.mjs','--host','127.0.0.1','--port','0'],{cwd:new URL('../',import.meta.url),env:{...process.env,DATA_FILE:database},stdio:['ignore','pipe','pipe']});let stdout='',stderr='';child.stderr.on('data',b=>stderr+=b);
  const closed=new Promise(resolve=>child.once('close',resolve));
  const ready=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('server startup timeout '+stderr)),5000);child.stdout.on('data',b=>{stdout+=b;const m=stdout.match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);closed.then(()=>{clearTimeout(timer);reject(new Error('server stopped '+stderr));});});
  return {ready,stop:async()=>{if(child.exitCode===null)child.kill('SIGTERM');await closed;}};
}
test('actual Node HTTP entry point serves the module and selects real SQL reports despite delayed completion',{timeout:10000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'rowguard-selection-http-')),server=launch(join(dir,'synthetic.sqlite'));
  try{
    const base=await server.ready,html=await(await fetch(base)).text();assert.match(html,/type="module" src="\/app.js"/);assert.match(html,/id="report-loading"/);
    const module=await fetch(base+'/report-selection.js');assert.equal(module.status,200);assert.match(module.headers.get('content-type'),/javascript/);assert.match(await module.text(),/export function createReportSelection/);
    const app=await(await fetch(base+'/app.js')).text();assert.match(app,/import \{createReportSelection\}/);
    const reports=[];for(let i=0;i<2;i++){const r=await fetch(base+'/api/runs',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({csv:'order_id,ordered_at,amount,status\nSYNTHETIC,2027-01-02,1.00,paid',filename:'synthetic-'+i+'.csv',idempotencyKey:'selection-http-'+i})});assert.equal(r.status,201);reports.push((await r.json()).run);}
    const gates=[deferred(),deferred()],arrived=[deferred(),deferred()],shown=[];let index=0;
    const selection=createReportSelection({fetchReport:async id=>{const n=index++;const data=await(await fetch(base+'/api/runs/'+id)).json();arrived[n].resolve();await gates[n].promise;return data;},onSelect:r=>shown.push(r),onError:e=>{throw e;},onPending:()=>{}});
    const a=selection.select(reports[0].id);await arrived[0].promise;const b=selection.select(reports[1].id);await arrived[1].promise;
    gates[1].resolve();await b;gates[0].resolve();await a;assert.deepEqual(shown.map(r=>r.id),[reports[1].id]);
    assert.equal((await(await fetch(base+'/api/runs')).json()).stats.runs,2);
  }finally{await server.stop();rmSync(dir,{recursive:true,force:true});}
});
test('generated Worker serves the same report-selection dependency as the Node adapter',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'rowguard-selection-worker-')),root=new URL('../',import.meta.url);
  for(const name of ['src','scripts','public','drizzle'])cpSync(new URL(name+'/',root),join(dir,name),{recursive:true});
  cpSync(new URL('package.json',root),join(dir,'package.json'));mkdirSync(join(dir,'.openai'));cpSync(new URL('.openai/hosting.json',root),join(dir,'.openai','hosting.json'));
  try{
    const result=spawnSync(process.execPath,['scripts/build.mjs'],{cwd:dir,encoding:'utf8',timeout:10000});assert.equal(result.status,0,result.stderr);
    const worker=(await import(pathToFileURL(join(dir,'worker/index.js')).href)).default;
    const response=await worker.fetch(new Request('http://localhost/report-selection.js'),{});assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/javascript/);assert.match(await response.text(),/export function createReportSelection/);
    const html=await(await worker.fetch(new Request('http://localhost/'),{})).text();assert.match(html,/type="module" src="\/app.js"/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
