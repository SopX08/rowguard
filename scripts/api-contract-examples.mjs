import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Only the real local entry point and a fresh synthetic database; no external URL option.
export async function runContractExamples(){
  const dir=await mkdtemp(join(tmpdir(),'rowguard-contract-'));
  const child=spawn(process.execPath,['src/server.mjs','--host','127.0.0.1','--port','0'],{cwd:new URL('../',import.meta.url),env:{...process.env,DATA_FILE:join(dir,'synthetic.sqlite')},stdio:['ignore','pipe','pipe']});
  let output='',stderr='';child.stderr.on('data',b=>stderr+=b);
  const closed=new Promise(resolve=>child.once('close',resolve));
  const ready=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Local contract server startup timed out. '+stderr)),5000);
    child.stdout.on('data',b=>{output+=b;const m=output.match(/RowGuard listening at (http:\/\/127\.0\.0\.1:\d+)/);if(m){clearTimeout(timer);resolve(m[1]);}});
    child.once('error',e=>{clearTimeout(timer);reject(e);});closed.then(()=>{clearTimeout(timer);reject(new Error('Local contract server exited before startup. '+stderr));});
  });
  const cases=[],ids=new Set();
  try{
    const url=await ready;
    const send=async(name,path,operation,options,status)=>{
      const response=await fetch(url+path,{...options,signal:AbortSignal.timeout(5000)});
      const body=await response.json(),headers=Object.fromEntries(response.headers);
      assert.equal(response.status,status,name+': unexpected HTTP status');
      assert.match(headers['content-type'],/^application\/json/);assert.equal(headers['cache-control'],'no-store');
      const id=headers['x-request-id'];assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i);
      assert.ok(!ids.has(id),name+': request reference must be fresh');ids.add(id);
      assert.notEqual(id,'00000000-0000-4000-8000-000000000001');
      cases.push({name,path:operation,method:options?.method?.toLowerCase()??'get',status:response.status,headers,body});return body;
    };
    const post=body=>({method:'POST',headers:{'content-type':'application/json','x-request-id':'00000000-0000-4000-8000-000000000001'},body:JSON.stringify(body)});
    const blocked=JSON.parse(await readFile(new URL('../docs/examples/create-blocked-inventory.json',import.meta.url),'utf8'));
    const passing={csv:'order_id,ordered_at,amount,status\nSYNTHETIC-ORDER,2027-01-01,1.00,paid\n',filename:'synthetic-orders.csv',contract:'orders-v1',idempotencyKey:'synthetic-orders-001'};
    const get=(name,path,status=200,operation=path.split('?')[0])=>send(name,path,operation,undefined,status);
    const create=(name,payload,status=201)=>send(name,'/api/runs','/api/runs',post(payload),status);
    assert.equal((await get('health','/api/health')).ok,true);
    assert.equal((await get('catalog','/api/contracts')).contracts.length,2);
    assert.equal((await get('inventory-details','/api/contract?version=inventory-v1')).version,'inventory-v1');
    assert.equal((await get('default-contract','/api/contract')).version,'orders-v1');
    await get('unknown-details','/api/contract?version=unknown',400);
    assert.equal((await get('details-first-repeat-current-behavior','/api/contract?version=inventory-v1&version=unknown')).version,'inventory-v1');
    const one=await create('blocked-inventory-created',blocked);
    assert.equal(one.replayed,false);assert.equal(one.run.outcome,'blocked');assert.equal(one.run.invalidRecords,1);assert.equal(one.run.contract,'inventory-v1');
    const replay=await create('exact-replay',blocked,200);
    assert.equal(replay.replayed,true);assert.deepEqual(replay.run,one.run);
    await create('changed-content-conflict',{...blocked,filename:'different.csv'},409);
    await create('wrong-header-rejected',{...blocked,idempotencyKey:'synthetic-wrong-header',csv:'wrong,header\na,b\n'},422);
    const afterRejected=await get('no-report-added-on-reject','/api/runs');assert.equal(afterRejected.stats.runs,1);assert.equal(afterRejected.runs.length,1);
    await create('unknown-contract-rejected',{...blocked,contract:'unknown',idempotencyKey:'synthetic-unknown-contract'},400);
    await create('invalid-key-rejected',{...blocked,idempotencyKey:'short'},400);
    await send('malformed-json','/api/runs','/api/runs',{method:'POST',headers:{'content-type':'application/json'},body:'{'},400);
    await send('unsupported-media','/api/runs','/api/runs',{...post(blocked),headers:{'content-type':'text/plain'}},415);
    await send('cross-origin-rejected','/api/runs','/api/runs',{...post(blocked),headers:{'content-type':'application/json',origin:'https://synthetic.invalid'}},403);
    await create('body-bounded',{...blocked,csv:'x'.repeat(160001)},413);
    await get('missing-report','/api/runs/synthetic-missing',404,'/api/runs/{id}');
    const orders=await create('passing-orders-created',passing);assert.equal(orders.run.outcome,'passed');
    const filtered=await get('older-matching-filter','/api/runs?contract=inventory-v1&outcome=blocked&limit=1');
    assert.deepEqual(filtered.runs.map(r=>r.id),[one.run.id]);assert.equal(filtered.nextCursor,null);
    assert.deepEqual(filtered.stats,{runs:2,records:2,invalidRecords:1,passedRuns:1});
    assert.deepEqual((await get('report-details','/api/runs/'+one.run.id,200,'/api/runs/{id}')),one.run);
    const two=await create('second-blocked-inventory',{...blocked,idempotencyKey:'synthetic-inventory-002'});
    const page=await get('filtered-page-one','/api/runs?contract=inventory-v1&outcome=blocked&limit=1');
    assert.equal(page.runs[0].id,two.run.id);assert.equal(page.nextCursor,two.run.sequence);
    await create('newer-insert-between-pages',{...passing,idempotencyKey:'synthetic-orders-002'});
    const older=await get('filtered-page-after-newer-insert','/api/runs?contract=inventory-v1&outcome=blocked&limit=1&before='+page.nextCursor);
    assert.deepEqual(older.runs.map(r=>r.id),[one.run.id]);assert.equal(older.nextCursor,null);assert.equal(older.stats.runs,4);
    // Cursor is an exclusive sequence boundary, not cryptographically tied to the filter.
    const changed=await get('cursor-not-filter-bound','/api/runs?contract=orders-v1&before='+page.nextCursor);
    assert.deepEqual(changed.runs.map(r=>r.id),[orders.run.id]);
    for(const [name,query] of [
      ['duplicate-limit','limit=1&limit=1'],['duplicate-before','before=2&before=2'],
      ['duplicate-contract','contract=inventory-v1&contract=inventory-v1'],['duplicate-outcome','outcome=blocked&outcome=blocked'],
      ['noncanonical-cursor','before=01'],['zero-cursor','before=0'],['unsafe-cursor','before=9007199254740992'],
      ['noncanonical-limit','limit=1e1'],['oversized-limit','limit=101'],['unknown-filter-contract','contract=unknown'],['unknown-outcome','outcome=unknown']
    ])await get(name,'/api/runs?'+query,400);
    assert.equal((await get('unknown-query-ignored-current-behavior','/api/runs?unknown=ignored')).stats.runs,4);
    return {environment:{node:process.version,adapter:'local Node HTTP / SQLite',synthetic:true},cases,checks:{blockedCreated:true,replaySameReportFreshReference:true,rejectedUploadDoesNotSave:true,olderMatchingFilter:true,globalTotalsIndependent:true,keysetDuringInsert:true,cursorNotFilterBound:true},limits:'Does not verify hosted D1, browser interaction, sustained traffic, all input combinations or body timeout (covered by established ingestion tests).'};
  }finally{
    if(child.exitCode===null)child.kill('SIGTERM');
    await Promise.race([closed,new Promise(resolve=>{const timer=setTimeout(()=>{child.kill('SIGKILL');resolve();},1500);timer.unref();closed.then(()=>clearTimeout(timer));})]);
    await rm(dir,{recursive:true,force:true});
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const evidence=await runContractExamples();
  if(process.argv.includes('--json'))console.log(JSON.stringify(evidence));
  else console.log(`${evidence.cases.length} real local HTTP scenarios passed. Synthetic temporary database removed.\n${Object.keys(evidence.checks).join(', ')}\n${evidence.limits}`);
}
