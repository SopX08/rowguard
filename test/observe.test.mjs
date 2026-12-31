import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,cpSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {observeAPI,classifyAPIRoute} from '../src/observe.mjs';
import {openDatabase} from '../src/sqlite.mjs';
import {api} from '../src/api.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const id='00000000-0000-4000-8000-000000000001';
const payload={csv:'order_id,ordered_at,amount,status\nSYNTHETIC_PRIVATE,2026-12-30,1.00,paid',filename:'SYNTHETIC_PRIVATE_FILENAME.csv',idempotencyKey:'SYNTHETIC_PRIVATE_KEY_001'};
const request=(path='/api/runs',body,headers={})=>new Request('http://localhost'+path,body===undefined?{headers}:{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});

test('route classification uses fixed low-cardinality names without run IDs or query strings',()=>{
  for(const path of ['/api/health','/api/contracts','/api/contract','/api/runs'])assert.equal(classifyAPIRoute(request(path+'?SYNTHETIC_SECRET=value')),path);
  assert.equal(classifyAPIRoute(request('/api/runs/SYNTHETIC-PRIVATE-ID')),'/api/runs/:id');
  for(const path of ['/api/SYNTHETIC_PRIVATE_PATH','/api/runs/'+ 'a'.repeat(65),'/api/runs/abc/more'])assert.equal(classifyAPIRoute(request(path)),'/api/*');
});
test('one fixed-schema completion record matches the response ID and preserves status, body and headers',async()=>{
  const records=[],times=[10,12.345];const response=await observeAPI(request(),()=>new Response('{"ok":true}',{status:201,headers:{'content-type':'application/json','cache-control':'no-store','x-request-id':'spoofed'}}),{emit:r=>records.push(r),clock:()=>times.shift(),newId:()=>id});
  assert.equal(response.status,201);assert.equal(await response.text(),'{"ok":true}');assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(response.headers.get('x-request-id'),id);
  assert.equal(records.length,1);assert.deepEqual(Object.keys(records[0]).sort(),['durationMs','event','method','recordedAt','requestId','route','status']);assert.equal(records[0].durationMs,2.345);assert.equal(records[0].status,201);assert.equal(records[0].requestId,id);assert.equal(records[0].route,'/api/runs');assert.equal(new Date(records[0].recordedAt).toISOString(),records[0].recordedAt);
});
test('logs omit caller headers, body, URL/query, filenames, IDs, exception contents and unusual methods',async()=>{
  const records=[],r=new Request('http://SYNTHETIC_PRIVATE_HOST/api/runs/SYNTHETIC-PRIVATE-ID?SYNTHETIC_SECRET_QUERY=yes',{method:'SYNTHETICMETHOD',headers:{authorization:'SYNTHETIC_SECRET_TOKEN',cookie:'SYNTHETIC_SECRET_COOKIE','x-request-id':'SYNTHETIC_SECRET_INBOUND'}});
  const response=await observeAPI(r,()=>new Response('SYNTHETIC_SECRET_RESPONSE'),{emit:r=>records.push(r)});assert.match(response.headers.get('x-request-id'),uuid);const log=JSON.stringify(records);assert.ok(!log.includes('SYNTHETIC'));assert.equal(records[0].method,'OTHER');assert.equal(records[0].route,'/api/runs/:id');
  await observeAPI(request('/api/runs?SYNTHETIC_SECRET_QUERY',payload,{authorization:'SYNTHETIC_SECRET_TOKEN'}),()=>new Response('ok'),{emit:r=>records.push(r)});assert.ok(!JSON.stringify(records).includes('SYNTHETIC'));
});
test('fresh IDs ignore inbound IDs and stay distinct across concurrent requests',async()=>{
  const records=[];const responses=await Promise.all(Array.from({length:12},()=>observeAPI(request('/api/health',undefined,{'x-request-id':id}),()=>new Response('{}'),{emit:r=>records.push(r)})));
  const ids=responses.map(r=>r.headers.get('x-request-id'));assert.equal(new Set(ids).size,12);assert.ok(ids.every(value=>uuid.test(value)&&value!==id));assert.deepEqual(new Set(records.map(r=>r.requestId)),new Set(ids));
});
test('handled validation/internal errors and thrown handlers produce correlated safe results',async()=>{
  const db=openDatabase(),records=[];try{
    const bad=request('/api/runs',{...payload,csv:'bad,header\na,b'});const invalid=await observeAPI(bad,()=>api(bad,db),{emit:r=>records.push(r)});assert.equal(invalid.status,422);assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM runs').get().n,0);
    const missing=request('/api/runs');const failed=await observeAPI(missing,()=>api(missing,undefined),{emit:r=>records.push(r)});assert.equal(failed.status,500);
    const thrown=await observeAPI(request('/api/health'),()=>{throw new Error('SYNTHETIC_SECRET_EXCEPTION');},{emit:r=>records.push(r)});assert.equal(thrown.status,500);assert.ok(!(await thrown.text()).includes('SYNTHETIC'));assert.ok(!JSON.stringify(records).includes('SYNTHETIC'));assert.deepEqual(records.map(r=>r.status),[422,500,500]);
    for(const r of [invalid,failed,thrown])assert.ok(records.some(row=>row.requestId===r.headers.get('x-request-id')));
  }finally{db.close();}
});
test('clock and log sink failures do not change the API result or invent a duration',async()=>{
  for(const emit of [()=>{throw new Error('sink');},()=>Promise.reject(new Error('async sink'))]){const r=await observeAPI(request('/api/health'),()=>new Response('ok'),{emit,clock:()=>{throw new Error('clock');},newId:()=>{throw new Error('id');}});assert.equal(await r.text(),'ok');assert.match(r.headers.get('x-request-id'),uuid);}
  const records=[];let n=2;await observeAPI(request('/api/health'),()=>new Response('{}'),{emit:r=>records.push(r),clock:()=>n--,newId:()=> 'invalid'});assert.equal(records[0].durationMs,null);assert.match(records[0].requestId,uuid);
});
function launch(file){
  const child=spawn(process.execPath,['src/server.mjs','--port','0','--host','127.0.0.1'],{cwd:new URL('../',import.meta.url),env:{...process.env,DATA_FILE:file},stdio:['ignore','pipe','pipe']});let stdout='',stderr='';const records=[];child.stderr.on('data',b=>stderr+=b);let pending='';child.stdout.on('data',b=>{stdout+=b;pending+=b;const lines=pending.split('\n');pending=lines.pop();for(const line of lines)if(line.startsWith('{'))records.push(JSON.parse(line));});
  const closed=new Promise(resolve=>child.once('close',resolve));
  const ready=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('startup timeout')),5000);child.stdout.on('data',()=>{const m=stdout.match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);closed.then(()=>{clearTimeout(timer);reject(new Error('startup failed'));});});
  return {ready,records,text:()=>stdout+stderr,stop:async()=>{if(child.exitCode===null)child.kill('SIGTERM');await closed;}};
}
test('real HTTP requests match response IDs to private-safe logs across create, replay, conflict and errors',{timeout:10000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'rowguard-observe-')),server=launch(join(dir,'synthetic.sqlite'));
  try{
    const url=await server.ready,observed=[];
    const send=async(path,options,expected)=>{const r=await fetch(url+path,options);assert.equal(r.status,expected);const requestId=r.headers.get('x-request-id');assert.match(requestId,uuid);observed.push({requestId,status:r.status});return r.json();};
    const post=body=>({method:'POST',headers:{'content-type':'application/json','x-request-id':'SYNTHETIC_SECRET_INBOUND'},body:JSON.stringify(body)});
    await send('/api/health?SYNTHETIC_SECRET_QUERY',undefined,200);const one=await send('/api/runs',post(payload),201);const two=await send('/api/runs',post(payload),200);assert.equal(one.run.id,two.run.id);
    await send('/api/runs',post({...payload,filename:'changed.csv'}),409);await send('/api/runs',post({...payload,idempotencyKey:'invalid-csv-001',csv:'bad,header\nx,y'}),422);
    await send('/api/runs',{...post(payload),headers:{'content-type':'application/jsonp'}},415);await send('/api/runs/missing',undefined,404);
    const history=await send('/api/runs',undefined,200);assert.equal(history.stats.runs,1);
    for(let i=0;i<100&&server.records.length<observed.length;i++)await new Promise(r=>setTimeout(r,10));
    assert.equal(server.records.length,observed.length);for(const r of observed){const row=server.records.find(item=>item.requestId===r.requestId);assert.equal(row?.status,r.status);assert.ok(Number.isFinite(row.durationMs)&&row.durationMs>=0);}
    assert.ok(!server.text().includes('SYNTHETIC_SECRET'));assert.ok(!server.text().includes('SYNTHETIC_PRIVATE'));assert.equal((await fetch(url)).status,200);
  }finally{await server.stop();rmSync(dir,{recursive:true,force:true});}
});
test('generated Worker uses the same response/log correlation without changing SQL replay',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'rowguard-observe-worker-')),root=new URL('../',import.meta.url);for(const name of ['src','scripts','public','drizzle'])cpSync(new URL(name+'/',root),join(dir,name),{recursive:true});cpSync(new URL('package.json',root),join(dir,'package.json'));mkdirSync(join(dir,'.openai'));cpSync(new URL('.openai/hosting.json',root),join(dir,'.openai','hosting.json'));
  const build=spawnSync(process.execPath,['scripts/build.mjs'],{cwd:dir,encoding:'utf8',timeout:10000});assert.equal(build.status,0,build.stderr);const worker=(await import(pathToFileURL(join(dir,'worker/index.js')).href)).default,db=openDatabase(),logs=[],original=console.log;console.log=line=>logs.push(JSON.parse(line));
  try{const first=await worker.fetch(request('/api/runs',payload),{DB:db});assert.equal(first.status,201);const id=(await first.json()).run.id;const replay=await worker.fetch(request('/api/runs',payload),{DB:db});assert.equal(replay.status,200);assert.equal((await replay.json()).run.id,id);assert.equal(logs.length,2);assert.equal(logs[0].requestId,first.headers.get('x-request-id'));assert.equal(logs[1].requestId,replay.headers.get('x-request-id'));assert.ok(!JSON.stringify(logs).includes('SYNTHETIC'));}finally{console.log=original;db.close();rmSync(dir,{recursive:true,force:true});}
});
test('generated Worker filters the actual SQL history, preserving global totals',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'rowguard-filter-worker-')),root=new URL('../',import.meta.url);
  for(const name of ['src','scripts','public','drizzle'])cpSync(new URL(name+'/',root),join(dir,name),{recursive:true});
  cpSync(new URL('package.json',root),join(dir,'package.json'));mkdirSync(join(dir,'.openai'));cpSync(new URL('.openai/hosting.json',root),join(dir,'.openai','hosting.json'));
  const build=spawnSync(process.execPath,['scripts/build.mjs'],{cwd:dir,encoding:'utf8',timeout:10000});assert.equal(build.status,0,build.stderr);
  const worker=(await import(pathToFileURL(join(dir,'worker/index.js')).href)).default,db=openDatabase(),original=console.log;console.log=()=>{};
  try{
    assert.equal((await worker.fetch(request('/api/runs',payload),{DB:db})).status,201);
    const inventory={csv:'sku,warehouse,quantity,updated_at\nSKU,south,-1,2026-12-31',filename:'inventory.csv',contract:'inventory-v1',idempotencyKey:'worker-filter-inventory'};
    assert.equal((await worker.fetch(request('/api/runs',inventory),{DB:db})).status,201);
    const data=await (await worker.fetch(request('/api/runs?contract=inventory-v1&outcome=blocked'),{DB:db})).json();
    assert.equal(data.runs.length,1);assert.equal(data.runs[0].filename,'inventory.csv');assert.equal(data.stats.runs,2);
    const html=await (await worker.fetch(request('/'),{DB:db})).text();assert.ok(html.includes('id="history-contract"'));assert.ok(html.includes('id="history-outcome"'));
  }finally{console.log=original;db.close();rmSync(dir,{recursive:true,force:true});}
});
