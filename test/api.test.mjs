import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {api} from '../src/api.mjs';import {openDatabase} from '../src/sqlite.mjs';import {SAMPLE_CSV} from '../src/quality.mjs';
const valid='order_id,ordered_at,amount,status\nA,2026-12-01,2.00,paid';
const req=(path='/api/runs',body,headers={})=>new Request('http://localhost'+path,body===undefined?{headers}:{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
const payload=(id='test-key-0001',csv=valid)=>({csv,filename:'orders.csv',idempotencyKey:id});
const withDb=fn=>async()=>{const db=openDatabase();try{await fn(db);}finally{db.close();}};
test('health and contract work without a database',async()=>{assert.equal((await api(req('/api/health'))).status,200);const contract=await (await api(req('/api/contract'))).json();assert.equal(contract.version,'orders-v1');assert.ok(contract.sample.includes('RG-101'));});
test('valid POST persists, detail and SQL aggregates agree',withDb(async db=>{const r=await api(req('/api/runs',payload()),db);assert.equal(r.status,201);const {run}=await r.json();assert.equal(run.score,100);assert.equal((await (await api(req('/api/runs/'+run.id),db)).json()).id,run.id);const listing=await (await api(req(),db)).json();assert.equal(listing.stats.runs,1);assert.equal(listing.stats.records,1);assert.equal(listing.stats.passedRuns,1);assert.equal(listing.runs[0].id,run.id);}));
test('idempotent replay recovers same result without duplicate rows',withDb(async db=>{const one=await (await api(req('/api/runs',payload()),db)).json();const again=await api(req('/api/runs',payload()),db);assert.equal(again.status,200);const two=await again.json();assert.equal(two.replayed,true);assert.equal(two.run.id,one.run.id);assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get().n,1);}));
test('same idempotency key with changed CSV or filename conflicts',withDb(async db=>{await api(req('/api/runs',payload()),db);for(const p of [{...payload(),csv:SAMPLE_CSV},{...payload(),filename:'different.csv'}])assert.equal((await api(req('/api/runs',p),db)).status,409);assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get().n,1);}));
test('concurrent same-key requests have one durable result',withDb(async db=>{const results=await Promise.all(Array.from({length:8},()=>api(req('/api/runs',payload()),db)));assert.equal(results.filter(r=>r.status===201).length,1);const ids=await Promise.all(results.map(async r=>(await r.json()).run.id));assert.equal(new Set(ids).size,1);assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get().n,1);}));
test('invalid CSV does not create a history record',withDb(async db=>{const r=await api(req('/api/runs',payload('bad-csv-key','a,b\nx,y')),db);assert.equal(r.status,422);assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get().n,0);}));
test('blocked quality report is persisted with exact issue totals',withDb(async db=>{const r=await (await api(req('/api/runs',payload('sample-key-001',SAMPLE_CSV)),db)).json();assert.equal(r.run.outcome,'blocked');assert.equal(r.run.invalidRecords,4);const list=await (await api(req(),db)).json();assert.equal(list.stats.invalidRecords,4);assert.equal(list.stats.passedRuns,0);}));
test('cursor pagination does not duplicate rows',withDb(async db=>{for(let i=0;i<5;i++)await api(req('/api/runs',payload('cursor-key-'+i)),db);const first=await (await api(req('/api/runs?limit=2'),db)).json();const second=await (await api(req('/api/runs?limit=2&before='+first.nextCursor),db)).json();const last=await (await api(req('/api/runs?limit=2&before='+second.nextCursor),db)).json();const ids=[...first.runs,...second.runs,...last.runs].map(r=>r.id);assert.equal(ids.length,5);assert.equal(new Set(ids).size,5);assert.equal(last.nextCursor,null);}));
test('bounds and missing routes return controlled errors',withDb(async db=>{for(const path of ['/api/runs?limit=0','/api/runs?limit=101','/api/runs?before=NaN','/api/runs?before=-1'])assert.equal((await api(req(path),db)).status,400);assert.equal((await api(req('/api/runs/missing'),db)).status,404);assert.equal((await api(req('/api/nope'),db)).status,404);}));
test('filename SQL characters are data, not SQL',withDb(async db=>{const name="orders'); DROP TABLE runs;--.csv";const {run}=await (await api(req('/api/runs',{...payload(),filename:name}),db)).json();assert.equal(run.filename,name);assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get().n,1);}));
test('media type, malformed JSON and request size are bounded',withDb(async db=>{assert.equal((await api(new Request('http://localhost/api/runs',{method:'POST',body:'x'}),db)).status,415);assert.equal((await api(new Request('http://localhost/api/runs',{method:'POST',headers:{'content-type':'application/json'},body:'{'}),db)).status,400);assert.equal((await api(new Request('http://localhost/api/runs',{method:'POST',headers:{'content-type':'application/json'},body:'x'.repeat(160001)}),db)).status,413);}));
test('cross-origin writes are rejected',withDb(async db=>{assert.equal((await api(req('/api/runs',payload(),{origin:'https://other.test'}),db)).status,403);assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get().n,0);}));
test('local SQLite persistence survives closing and reopening',async()=>{const dir=mkdtempSync(join(tmpdir(),'rowguard-test-')),path=join(dir,'db.sqlite');let db;try{db=openDatabase(path);const {run}=await (await api(req('/api/runs',payload()),db)).json();db.close();db=openDatabase(path);const saved=await (await api(req('/api/runs/'+run.id),db)).json();assert.equal(saved.filename,'orders.csv');assert.equal(saved.score,100);}finally{db?.close();rmSync(dir,{recursive:true,force:true});}});

test('history filters select the contract and outcome server-side, leaving totals workspace-wide',withDb(async db=>{
  const inventory='sku,warehouse,quantity,updated_at\nSKU1,north,1,2026-12-31';
  const cases=[{...payload('filter-order-pass')},{...payload('filter-order-block',SAMPLE_CSV)},{...payload('filter-inv-pass',inventory),contract:'inventory-v1'},{...payload('filter-inv-block',inventory.replace(',1,',',-1,')),contract:'inventory-v1'}];
  for(const body of cases)assert.equal((await api(req('/api/runs',body),db)).status,201);
  const get=async suffix=>(await api(req('/api/runs?'+suffix),db)).json();
  const orders=await get('contract=orders-v1');assert.equal(orders.runs.length,2);assert.ok(orders.runs.every(r=>r.contract==='orders-v1'));
  const blocked=await get('outcome=blocked');assert.equal(blocked.runs.length,2);assert.ok(blocked.runs.every(r=>r.outcome==='blocked'));
  const match=await get('contract=inventory-v1&outcome=passed');assert.equal(match.runs.length,1);assert.equal(match.runs[0].contract,'inventory-v1');assert.equal(match.runs[0].outcome,'passed');assert.equal(match.stats.runs,4);assert.equal(match.stats.passedRuns,2);
}));
test('filtered keyset pagination skips nonmatching rows without gaps or duplicates',withDb(async db=>{
  for(let i=0;i<7;i++)await api(req('/api/runs',payload('filter-page-'+i,i%2===0?SAMPLE_CSV:valid)),db);
  const first=await (await api(req('/api/runs?limit=2&outcome=blocked'),db)).json();
  assert.equal(first.runs.length,2);assert.ok(first.nextCursor);assert.ok(first.runs.every(r=>r.outcome==='blocked'));
  await api(req('/api/runs',payload('filter-newer',SAMPLE_CSV)),db);
  const second=await (await api(req('/api/runs?limit=2&outcome=blocked&before='+first.nextCursor),db)).json();
  assert.equal(second.runs.length,2);assert.equal(second.nextCursor,null);
  const seq=[...first.runs,...second.runs].map(r=>r.sequence);assert.deepEqual(seq,[7,5,3,1]);
}));
test('filtered history can be empty without erasing global statistics',withDb(async db=>{
  await api(req('/api/runs',payload('filter-empty')),db);
  const data=await(await api(req('/api/runs?contract=inventory-v1&outcome=blocked'),db)).json();
  assert.deepEqual(data.runs,[]);assert.equal(data.nextCursor,null);assert.equal(data.stats.runs,1);
}));
test('invalid, ambiguous and noncanonical filters are rejected without mutating history',withDb(async db=>{
  await api(req('/api/runs',payload('filter-safe')),db);
  for(const q of ['contract=unknown','contract=','outcome=','outcome=Passed','outcome=passed&outcome=blocked','contract=orders-v1&contract=inventory-v1','limit=1e1','limit=01','before=2.0','before=9007199254740992','limit=2&limit=3','contract='+encodeURIComponent("orders-v1' OR 1=1 --")]){
    const res=await api(req('/api/runs?'+q),db);assert.equal(res.status,400,q);
  }
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get().n,1);
}));
