import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync,readdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync,spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {openDatabase} from '../src/sqlite.mjs';
import {api} from '../src/api.mjs';
import {SAMPLE_CSV,INVENTORY_SAMPLE_CSV} from '../src/quality.mjs';
import {isUTC,parseArguments,previewRetention,renderPreview} from '../scripts/retention-preview.mjs';
const cutoff='2026-12-28T00:00:00.000Z',clock='2026-12-28T14:00:00.000Z';
const root=new URL('../',import.meta.url),setup=()=>{const dir=mkdtempSync(join(tmpdir(),'rowguard-retention-'));return {dir,file:join(dir,"synthetic 'quoted'.sqlite")};};
const body=(n,contract='orders-v1')=>({csv:contract==='orders-v1'?SAMPLE_CSV:INVENTORY_SAMPLE_CSV,filename:'PRIVATE_FILENAME_'+n+'.csv',contract,idempotencyKey:'PRIVATE_KEY_'+n});
const post=payload=>new Request('http://localhost/api/runs',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
async function add(db,n,time,contract='orders-v1'){
  const response=await api(post(body(n,contract)),db,{now:()=>time,uuid:()=>`synthetic-run-${n}`});assert.equal(response.status,201);return (await response.json()).run;
}
const preview=(file,extra={})=>previewRetention({database:file,before:cutoff,...extra},{now:()=>clock});
function state(file){const db=new DatabaseSync(file,{readOnly:true});try{return {rows:db.prepare('SELECT * FROM runs ORDER BY seq').all(),schema:db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY name').all(),ledger:db.prepare('SELECT * FROM _rowguard_migrations ORDER BY name').all()};}finally{db.close();}}

test('retention CLI requires explicit path and canonical UTC cutoff, with no apply/delete option',()=>{
  const args=['--database','synthetic.sqlite','--before',cutoff];assert.equal(parseArguments(args).limit,20);
  for(const more of [['--delete','yes'],['--apply','yes'],['--database','other'],['--limit','0'],['--limit','101'],['--limit','1.2'],['--format','xml'],['--limit']])assert.throws(()=>parseArguments([...args,...more]));
  for(const bad of ['',':memory:','file:db?mode=rw'])assert.throws(()=>parseArguments(['--database',bad,'--before',cutoff]));
  for(const bad of ['2026-12-28','2026-02-30T00:00:00.000Z','2026-12-28T00:00:00Z','2026-12-28T00:00:00.000-05:00','2026-12-28T24:00:00.000Z'])assert.equal(isUTC(bad),false,bad);
  assert.equal(isUTC('2028-02-29T23:59:59.999Z'),true);assert.throws(()=>parseArguments(['--before',cutoff]));assert.deepEqual(parseArguments(['--help']),{help:true});
});

test('retention candidates use exclusive UTC cutoff, mixed contracts, exact aggregates and deterministic bounded ordering',async()=>{
  const x=setup();let db;try{
    db=openDatabase(x.file);await add(db,1,'2026-12-27T23:59:59.999Z');await add(db,2,cutoff,'inventory-v1');await add(db,3,'2026-12-28T00:00:00.001Z');await add(db,4,'2026-12-26T12:00:00.000Z','inventory-v1');await add(db,5,'2026-12-26T12:00:00.000Z');
    const r=preview(x.file,{limit:2});assert.deepEqual(r.totals,{runs:5,records:52});assert.equal(r.candidates.runs,3);assert.equal(r.candidates.records,32);assert.equal(r.candidates.flaggedRecords,12);assert.deepEqual(r.retained,{runs:2,records:20});assert.equal(r.sample.truncated,true);assert.deepEqual(r.sample.runs.map(row=>row.id),['synthetic-run-4','synthetic-run-5']);assert.deepEqual(r.byContract.map(row=>[row.contract,row.candidateRuns,row.candidateRecords]),[['orders-v1',2,24],['inventory-v1',1,8]]);assert.equal(r.snapshot.maxSequence,5);
  }finally{db?.close();rmSync(x.dir,{recursive:true,force:true});}
});

test('empty history and zero-candidate previews produce complete zero totals and no phantom candidates',async()=>{
  const x=setup();try{const db=openDatabase(x.file);db.close();let r=preview(x.file);assert.equal(r.totals.runs,0);assert.equal(r.candidates.oldestCreatedAt,null);assert.equal(r.sample.truncated,false);const writer=openDatabase(x.file);await add(writer,1,cutoff);writer.close();r=preview(x.file);assert.equal(r.candidates.runs,0);assert.equal(r.retained.runs,1);assert.equal(r.sample.runs.length,0);assert.match(renderPreview(r),/No candidates before this cutoff/);}finally{rmSync(x.dir,{recursive:true,force:true});}
});

test('preview preserves every saved field, fingerprint, schema and migration ledger and database bytes',async()=>{
  const x=setup();try{const db=openDatabase(x.file);await add(db,1,'2026-12-20T00:00:00.000Z');db.close();const before=state(x.file),bytes=readFileSync(x.file);preview(x.file);assert.deepEqual(state(x.file),before);assert.deepEqual(readFileSync(x.file),bytes);const reopened=openDatabase(x.file);try{assert.equal((await api(post(body(1)),reopened)).status,200);assert.equal((await api(post({...body(1),filename:'changed.csv'}),reopened)).status,409);}finally{reopened.close();}}finally{rmSync(x.dir,{recursive:true,force:true});}
});

test('legacy v0.1 history is inspected without creating a ledger or migrating',()=>{
  const x=setup();try{const db=new DatabaseSync(x.file);db.exec(readFileSync(new URL('../drizzle/0000_runs.sql',import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));db.close();const bytes=readFileSync(x.file);assert.equal(preview(x.file).snapshot.schema,'legacy-v0.1-no-ledger');assert.deepEqual(readFileSync(x.file),bytes);const check=new DatabaseSync(x.file,{readOnly:true});assert.equal(check.prepare("SELECT name FROM sqlite_master WHERE name='_rowguard_migrations'").get(),undefined);check.close();}finally{rmSync(x.dir,{recursive:true,force:true});}
});

test('unknown, gapped and empty migration ledgers fail closed without changing history',async()=>{
  for(const change of ["INSERT INTO _rowguard_migrations VALUES ('0002_unknown.sql')","DELETE FROM _rowguard_migrations WHERE name='0000_runs.sql'","DELETE FROM _rowguard_migrations"]){const x=setup();try{const db=openDatabase(x.file);await add(db,1,cutoff);db.raw.exec(change);db.close();const before=state(x.file);assert.throws(()=>preview(x.file),/migration ledger/);assert.deepEqual(state(x.file),before);}finally{rmSync(x.dir,{recursive:true,force:true});}}
});

test('invalid stored timestamps and unknown contracts stop preview rather than misclassify reports',async()=>{
  for(const sql of ["UPDATE runs SET created_at='2026-02-30T00:00:00.000Z'","UPDATE runs SET created_at='2026-12-27T19:00:00.000-05:00'","DROP TRIGGER runs_contract_update; UPDATE runs SET contract='unknown-v1'"]){const x=setup();try{const db=openDatabase(x.file);await add(db,1,cutoff);db.raw.exec(sql);db.close();const before=state(x.file);assert.throws(()=>preview(x.file),/invalid UTC timestamps or unknown contracts/);assert.deepEqual(state(x.file),before);}finally{rmSync(x.dir,{recursive:true,force:true});}}
});

test('missing paths, directories, non-SQLite and foreign databases fail without creating application files',()=>{
  const x=setup();try{assert.throws(()=>preview(x.file),/ENOENT/);assert.equal(existsSync(x.file),false);const absent=join(x.dir,'missing','db.sqlite');assert.throws(()=>preview(absent),/ENOENT/);assert.equal(existsSync(join(x.dir,'missing')),false);assert.throws(()=>preview(x.dir),/regular file/);writeFileSync(x.file,'not sqlite');const bytes=readFileSync(x.file);assert.throws(()=>preview(x.file));assert.deepEqual(readFileSync(x.file),bytes);rmSync(x.file);const db=new DatabaseSync(x.file);db.exec('CREATE TABLE unrelated (id INTEGER)');db.close();assert.throws(()=>preview(x.file),/No RowGuard runs table/);assert.deepEqual(readdirSync(x.dir).filter(name=>!name.endsWith('-wal')&&!name.endsWith('-shm')),["synthetic 'quoted'.sqlite"]);}finally{rmSync(x.dir,{recursive:true,force:true});}
});

test('preview includes committed live WAL records and remains one consistent snapshot across a later write',async()=>{
  const x=setup();let db;try{db=openDatabase(x.file);await add(db,1,'2026-12-20T00:00:00.000Z');assert.ok(existsSync(x.file+'-wal'));const r=previewRetention({database:x.file,before:cutoff},{now:()=>{db.raw.exec("INSERT INTO runs (run_id,idempotency_key,request_hash,filename,contract,created_at,total_records,invalid_records,issue_count,score,outcome,report_json) SELECT 'synthetic-later','later-key-001',request_hash,filename,contract,created_at,total_records,invalid_records,issue_count,score,outcome,report_json FROM runs LIMIT 1");return clock;}});assert.equal(r.totals.runs,1);assert.equal(r.candidates.runs,1);assert.equal(r.sample.runs.length,1);assert.equal(r.snapshot.maxSequence,1);assert.equal(preview(x.file).totals.runs,2);}finally{db?.close();rmSync(x.dir,{recursive:true,force:true});}
});

test('JSON excludes sensitive payload fields and HTML escapes hostile stored run metadata',async()=>{
  const x=setup();try{const db=openDatabase(x.file);await add(db,1,'2026-12-20T00:00:00.000Z');db.raw.prepare('UPDATE runs SET run_id = ?').run('<script>alert("synthetic")</script>');db.close();const r=preview(x.file),json=JSON.stringify(r);for(const forbidden of ['PRIVATE_FILENAME','PRIVATE_KEY','request_hash','report_json',SAMPLE_CSV])assert.ok(!json.includes(forbidden));const html=renderPreview(r);assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));assert.match(html,/Read only. Nothing is deleted/);}finally{rmSync(x.dir,{recursive:true,force:true});}
});

test('actual npm CLI emits parseable JSON or HTML and nonzero errors without writing or defaulting a database',async()=>{
  const x=setup();try{const db=openDatabase(x.file);await add(db,1,'2026-12-20T00:00:00.000Z');db.close();const before=state(x.file);const args=['--silent','run','retention:preview','--','--database',x.file,'--before',cutoff];let child=spawnSync('npm',args,{cwd:root,encoding:'utf8',timeout:10000});assert.equal(child.status,0,child.stderr);assert.equal(JSON.parse(child.stdout).candidates.runs,1);child=spawnSync('npm',[...args,'--format','html'],{cwd:root,encoding:'utf8',timeout:10000});assert.equal(child.status,0,child.stderr);assert.match(child.stdout,/<!doctype html>/);child=spawnSync('npm',[...args,'--apply','yes'],{cwd:root,encoding:'utf8',timeout:10000});assert.notEqual(child.status,0);assert.equal(child.stdout,'');assert.match(child.stderr,/Unknown or duplicate/);assert.deepEqual(state(x.file),before);}finally{rmSync(x.dir,{recursive:true,force:true});}
});

test('HTTP dashboard/history and replay work unchanged after CLI preview of the same synthetic database',async()=>{
  const x=setup();let child;try{
    const db=openDatabase(x.file);await add(db,1,'2026-12-20T00:00:00.000Z');await add(db,2,cutoff,'inventory-v1');db.close();
    child=spawn(process.execPath,['src/server.mjs','--port','0','--host','127.0.0.1'],{cwd:root,env:{...process.env,DATA_FILE:x.file},stdio:['ignore','pipe','pipe']});
    const url=await new Promise((resolve,reject)=>{let text='';const timeout=setTimeout(()=>reject(new Error('server timeout')),5000);child.stdout.on('data',data=>{text+=data;const match=text.match(/http:\/\/127\.0\.0\.1:\d+/);if(match){clearTimeout(timeout);resolve(match[0]);}});child.once('error',reject);child.once('exit',()=>{clearTimeout(timeout);reject(new Error('server exited before listening'));});});
    const before=await (await fetch(url+'/api/runs')).json();const result=spawnSync('npm',['--silent','run','retention:preview','--','--database',x.file,'--before',cutoff],{cwd:root,encoding:'utf8',timeout:10000});assert.equal(result.status,0,result.stderr);assert.equal(JSON.parse(result.stdout).candidates.runs,1);
    assert.deepEqual(await (await fetch(url+'/api/runs')).json(),before);assert.match(await (await fetch(url)).text(),/Run sample dataset/);const replay=await fetch(url+'/api/runs',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body(1))});assert.equal(replay.status,200);assert.equal((await replay.json()).run.id,'synthetic-run-1');
  }finally{if(child&&child.exitCode===null){const exit=new Promise(resolve=>child.once('close',resolve));child.kill('SIGTERM');await exit;}rmSync(x.dir,{recursive:true,force:true});}
});
