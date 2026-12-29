import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {request as httpRequest} from 'node:http';
import {readJSONBody,REQUEST_BODY_LIMIT,REQUEST_BODY_TIMEOUT_MS} from '../src/body.mjs';
import {api} from '../src/api.mjs';
import {openDatabase} from '../src/sqlite.mjs';
const valid={csv:'order_id,ordered_at,amount,status\nSYNTHETIC,2026-12-29,1.00,paid',filename:'synthetic.csv',idempotencyKey:'body-test-key-001'};
const req=(body,type='application/json')=>new Request('http://localhost/api/runs',{method:'POST',headers:{'content-type':type},body,...(body instanceof ReadableStream?{duplex:'half'}:{})});
const bytes=text=>new TextEncoder().encode(text);
const read=async(body,type,options)=>readJSONBody(req(body,type),options);
const errorStatus=status=>error=>error.status===status;

test('supported JSON media types are exact, case insensitive and optionally explicit UTF-8',async()=>{
  for(const type of ['application/json','Application/JSON','application/json;charset=UTF-8','application/json; charset="utf-8"','application/json ; charset = UTF-8'])assert.deepEqual(await read('{"ok":true}',type),{ok:true});
});
test('lookalike, alternate encodings, duplicated and unsupported media parameters are rejected',async()=>{
  for(const type of ['application/jsonp','application/json-patch+json','application/json;charset=latin1','application/json; charset=utf-8; charset=utf-8','text/json','application/json;profile=x','application/json;','application/json; charset="utf-8',''])await assert.rejects(()=>read('{}',type),errorStatus(415));
});
test('no body, empty, malformed JSON and invalid UTF-8 produce controlled 400 errors',async()=>{
  await assert.rejects(()=>readJSONBody(new Request('http://localhost',{method:'POST',headers:{'content-type':'application/json'}})),errorStatus(400));
  for(const body of ['', '{', new Uint8Array([0xff,0xfe])])await assert.rejects(()=>read(body),errorStatus(400));
});
test('body limit counts UTF-8 bytes exactly and accepts JSON padding at the inclusive boundary',async()=>{
  assert.deepEqual(await read('{}'+' '.repeat(REQUEST_BODY_LIMIT-2)),{});
  await assert.rejects(()=>read('{}'+' '.repeat(REQUEST_BODY_LIMIT-1)),errorStatus(413));
  await assert.rejects(()=>read(JSON.stringify('☃'.repeat(54000))),errorStatus(413));
});
test('chunked multibyte UTF-8 decodes only after all bytes arrive',async()=>{
  const all=bytes('{"value":"☃"}'),stream=new ReadableStream({start(c){for(const b of all)c.enqueue(new Uint8Array([b]));c.close();}});
  assert.deepEqual(await read(stream),{value:'☃'});
});
test('a stalled stream returns 408 and cancels without waiting for an uncooperative source',async()=>{
  let cancelled=0;const stream=new ReadableStream({start(c){c.enqueue(bytes('{'));},cancel(){cancelled++;return new Promise(()=>{});}});
  await assert.rejects(()=>read(stream,undefined,{timeoutMs:20}),errorStatus(408));assert.equal(cancelled,1);
});
test('oversized input returns 413 even when stream cancellation never resolves',async()=>{
  let cancelled=0;const stream=new ReadableStream({start(c){c.enqueue(new Uint8Array(REQUEST_BODY_LIMIT+1));},cancel(){cancelled++;return new Promise(()=>{});}});
  await assert.rejects(()=>read(stream,undefined,{timeoutMs:500}),errorStatus(413));assert.equal(cancelled,1);
});
test('the deadline applies to the whole body rather than restarting for each chunk',async()=>{
  let timer,stopped=false;const stream=new ReadableStream({start(c){c.enqueue(bytes('{'));timer=setInterval(()=>{if(!stopped)c.enqueue(bytes(' '));},5);},cancel(){stopped=true;clearInterval(timer);}});
  try{await assert.rejects(()=>read(stream,undefined,{timeoutMs:40}),errorStatus(408));assert.equal(stopped,true);}finally{stopped=true;clearInterval(timer);}
});
test('body source errors become controlled 400 responses without exposing error contents',async()=>{
  const stream=new ReadableStream({pull(c){c.error(new Error('SYNTHETIC_PRIVATE_ERROR'));}});
  await assert.rejects(()=>read(stream),error=>error.status===400&&!error.message.includes('SYNTHETIC_PRIVATE_ERROR'));
});
test('invalid trusted timeout configuration is refused',async()=>{
  assert.equal(REQUEST_BODY_TIMEOUT_MS,10000);for(const timeoutMs of [0,-1,Infinity,NaN,1.5,60001])await assert.rejects(()=>read('{}',undefined,{timeoutMs}),/configuration/);
});
test('rejected, timed-out and read-error API requests leave SQL history empty, then safe retry succeeds',async()=>{
  const db=openDatabase();try{
    assert.equal((await api(req(JSON.stringify(valid),'application/jsonp'),db)).status,415);
    const stalled=new ReadableStream({start(c){c.enqueue(bytes('{'));}});const timeout=await api(req(stalled),db,{bodyTimeoutMs:20});assert.equal(timeout.status,408);assert.match((await timeout.json()).error,/same idempotency key/);
    const broken=new ReadableStream({pull(c){c.error(new Error('SYNTHETIC_PRIVATE_ERROR'));}});assert.equal((await api(req(broken),db)).status,400);
    assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM runs').get().n,0);
    const first=await api(req(JSON.stringify(valid)),db);assert.equal(first.status,201);const id=(await first.json()).run.id;
    const replay=await api(req(JSON.stringify(valid),'application/json; charset=utf-8'),db);assert.equal(replay.status,200);assert.equal((await replay.json()).run.id,id);assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM runs').get().n,1);
  }finally{db.close();}
});

function start(file){
  const child=spawn(process.execPath,['src/server.mjs','--host','127.0.0.1','--port','0'],{cwd:new URL('../',import.meta.url),env:{...process.env,DATA_FILE:file},stdio:['ignore','pipe','pipe']});
  const closed=new Promise(resolve=>child.once('close',resolve));
  const ready=new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(new Error('server startup timeout')),5000);child.stdout.on('data',b=>{text+=b;const match=text.match(/http:\/\/127\.0\.0\.1:\d+/);if(match){clearTimeout(timer);resolve(match[0]);}});child.once('error',reject);closed.then(()=>{clearTimeout(timer);reject(new Error('server stopped before listen'));});});
  return {child,ready,stop:async()=>{if(child.exitCode===null)child.kill('SIGTERM');await closed;}};
}
test('actual HTTP entry point rejects false media types and stalled bodies, preserves history and remains usable',{timeout:25000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'rowguard-body-http-')),server=start(join(dir,'synthetic.sqlite'));
  try{
    const url=await server.ready,post=(body,type='application/json')=>fetch(url+'/api/runs',{method:'POST',headers:{'content-type':type},body});
    assert.equal((await post(JSON.stringify(valid),'application/jsonp')).status,415);
    assert.equal((await post(JSON.stringify(valid),'application/json; charset=iso-8859-1')).status,415);
    assert.equal((await post('x'.repeat(160001))).status,413);
    assert.equal((await post(new Uint8Array([0xff]))).status,400);
    const timedOut=await new Promise((resolve,reject)=>{
      const r=httpRequest(url+'/api/runs',{method:'POST',headers:{'content-type':'application/json'}},response=>{let body='';response.setEncoding('utf8');response.on('data',b=>body+=b);response.on('end',()=>{r.end();resolve({status:response.statusCode,body,connection:response.headers.connection});});});r.on('error',reject);r.setTimeout(15000,()=>r.destroy(new Error('test stalled-body watchdog')));r.write('{');
    });
    assert.equal(timedOut.status,408);assert.equal(timedOut.connection,'close');assert.match(JSON.parse(timedOut.body).error,/same idempotency key/);
    const before=await (await fetch(url+'/api/runs')).json();assert.equal(before.stats.runs,0);
    const created=await post(JSON.stringify(valid),'Application/JSON; charset="UTF-8"');assert.equal(created.status,201);const id=(await created.json()).run.id;
    const replay=await post(JSON.stringify(valid));assert.equal(replay.status,200);assert.equal((await replay.json()).run.id,id);
    assert.match(await (await fetch(url)).text(),/Run sample dataset/);assert.equal((await (await fetch(url+'/api/runs')).json()).stats.runs,1);
  }finally{await server.stop();rmSync(dir,{recursive:true,force:true});}
});


test('generated Worker includes the shared ingress guard and preserves valid replay behavior',async()=>{
  const built=spawnSync(process.execPath,['scripts/build.mjs'],{cwd:new URL('../',import.meta.url),encoding:'utf8',timeout:10000});assert.equal(built.status,0,built.stderr);
  const worker=(await import('../worker/index.js?body-guard')).default,db=openDatabase();
  try{
    assert.equal((await worker.fetch(req(JSON.stringify(valid),'application/jsonp'),{DB:db})).status,415);
    assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM runs').get().n,0);
    const first=await worker.fetch(req(JSON.stringify(valid)),{DB:db});assert.equal(first.status,201);const id=(await first.json()).run.id;
    const second=await worker.fetch(req(JSON.stringify(valid),'Application/JSON; charset=utf-8'),{DB:db});assert.equal(second.status,200);assert.equal((await second.json()).run.id,id);
    assert.equal((await worker.fetch(new Request('http://localhost/'),{DB:db})).status,200);
  }finally{db.close();}
});
