import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,cpSync,readFileSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {openDatabase} from '../src/sqlite.mjs';
import {inspectCSV,INVENTORY_SAMPLE_CSV} from '../src/quality.mjs';
import {api} from '../src/api.mjs';
const root=new URL('../',import.meta.url);
const original={csv:'order_id,ordered_at,amount,status\nSYNTHETIC,2026-12-27,9.99,paid',filename:'synthetic-legacy.csv',idempotencyKey:'legacy-upgrade-001'};
const post=body=>new Request('http://localhost/api/runs',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const setup=()=>{const dir=mkdtempSync(join(tmpdir(),'rowguard-migration-')),migrations=join(dir,'drizzle'),file=join(dir,'synthetic.sqlite');cpSync(new URL('drizzle/',root),migrations,{recursive:true});return {dir,migrations,file};};
async function seedLegacy(file){
  const db=new DatabaseSync(file);try{
    db.exec(readFileSync(new URL('drizzle/0000_runs.sql',root),'utf8').replaceAll('--> statement-breakpoint',''));
    const report=inspectCSV(original.csv),hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({csv:original.csv,filename:original.filename,contract:'orders-v1'})))).toString('hex');
    db.prepare('INSERT INTO runs (run_id,idempotency_key,request_hash,filename,contract,created_at,total_records,invalid_records,issue_count,score,outcome,report_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run('synthetic-old-run',original.idempotencyKey,hash,original.filename,'orders-v1','2026-12-27T12:00:00Z',1,0,0,100,'passed',JSON.stringify(report));
    return db.prepare('SELECT * FROM runs').get();
  }finally{db.close();}
}
function snapshot(file){const db=new DatabaseSync(file);try{return {schema:db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all(),rows:db.prepare('SELECT * FROM runs ORDER BY seq').all(),sequence:db.prepare('SELECT * FROM sqlite_sequence ORDER BY name').all()};}finally{db.close();}}
const broken=`ALTER TABLE runs ADD COLUMN synthetic_marker TEXT;
UPDATE runs SET filename='SHOULD_ROLL_BACK',request_hash='SHOULD_ROLL_BACK';
CREATE TABLE synthetic_retention_probe (id INTEGER);
INSERT INTO missing_synthetic_table VALUES (1);`;
const fixed='CREATE TABLE synthetic_retention_probe (id INTEGER PRIMARY KEY);';
function failure(fn,stage,reason){assert.throws(fn,error=>{assert.match(error.message,new RegExp('migration '+stage+' failed; startup stopped'));assert.match(error.cause.message,reason);return true;});}

test('failed legacy adoption rolls back schema, all row fields, fingerprints and ledger; correction applies exactly once',async()=>{
  const x=setup();let db;try{
    const old=await seedLegacy(x.file),before=snapshot(x.file);
    writeFileSync(join(x.migrations,'0002_synthetic_probe.sql'),broken);
    failure(()=>openDatabase(x.file,{migrationDirectory:x.migrations}),'0002_synthetic_probe.sql',/missing_synthetic_table/);
    assert.deepEqual(snapshot(x.file),before);
    writeFileSync(join(x.migrations,'0002_synthetic_probe.sql'),fixed);
    db=openDatabase(x.file,{migrationDirectory:x.migrations});
    assert.deepEqual(db.raw.prepare('SELECT * FROM runs').get(),old);
    assert.equal((await api(post(original),db)).status,200);
    assert.equal((await api(post({...original,contract:'orders-v1'}),db)).status,200);
    assert.equal((await api(post({...original,csv:original.csv.replace('9.99','10.00')}),db)).status,409);
    db.close();db=undefined;const after=snapshot(x.file);db=openDatabase(x.file,{migrationDirectory:x.migrations});
    assert.deepEqual(snapshot(x.file),after);assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM _rowguard_migrations').get().n,3);
  }finally{db?.close();rmSync(x.dir,{recursive:true,force:true});}
});

test('later migration failure rolls back earlier pending DDL and DML on an already-ledgered database',async()=>{
  const x=setup();try{
    await seedLegacy(x.file);openDatabase(x.file).close();const before=snapshot(x.file);
    writeFileSync(join(x.migrations,'0002_synthetic_probe.sql'),fixed);
    writeFileSync(join(x.migrations,'0003_synthetic_failure.sql'),broken);
    failure(()=>openDatabase(x.file,{migrationDirectory:x.migrations}),'0003_synthetic_failure.sql',/already exists/);
    assert.deepEqual(snapshot(x.file),before);
    rmSync(join(x.migrations,'0003_synthetic_failure.sql'));openDatabase(x.file,{migrationDirectory:x.migrations}).close();
    assert.equal(snapshot(x.file).rows.length,1);
  }finally{rmSync(x.dir,{recursive:true,force:true});}
});

test('fresh-database migration failure leaves no partial runs table or migration ledger',()=>{
  const x=setup();try{
    writeFileSync(join(x.migrations,'0002_synthetic_probe.sql'),broken);
    failure(()=>openDatabase(x.file,{migrationDirectory:x.migrations}),'0002_synthetic_probe.sql',/missing_synthetic_table/);
    const db=new DatabaseSync(x.file);try{assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").get().n,0);}finally{db.close();}
    rmSync(join(x.migrations,'0002_synthetic_probe.sql'));openDatabase(x.file,{migrationDirectory:x.migrations}).close();
  }finally{rmSync(x.dir,{recursive:true,force:true});}
});

test('an older checkout cannot serve a database with an unknown applied migration',async()=>{
  const x=setup();try{
    await seedLegacy(x.file);writeFileSync(join(x.migrations,'0002_synthetic_probe.sql'),fixed);openDatabase(x.file,{migrationDirectory:x.migrations}).close();const before=snapshot(x.file);
    rmSync(join(x.migrations,'0002_synthetic_probe.sql'));
    failure(()=>openDatabase(x.file,{migrationDirectory:x.migrations}),'initialization',/not a prefix/);assert.deepEqual(snapshot(x.file),before);
  }finally{rmSync(x.dir,{recursive:true,force:true});}
});

test('a ledger gap fails closed without replaying previously applied migrations',async()=>{
  const x=setup();try{
    await seedLegacy(x.file);const db=openDatabase(x.file);db.raw.prepare('DELETE FROM _rowguard_migrations WHERE name = ?').run('0000_runs.sql');db.close();const before=snapshot(x.file);
    failure(()=>openDatabase(x.file,{migrationDirectory:x.migrations}),'initialization',/not a prefix/);assert.deepEqual(snapshot(x.file),before);
  }finally{rmSync(x.dir,{recursive:true,force:true});}
});

test('missing baseline or unreadable migration directory fails before changing legacy data',async()=>{
  const x=setup();try{
    await seedLegacy(x.file);const before=snapshot(x.file);rmSync(join(x.migrations,'0000_runs.sql'));
    failure(()=>openDatabase(x.file,{migrationDirectory:x.migrations}),'initialization',/Missing baseline/);
    failure(()=>openDatabase(x.file,{migrationDirectory:join(x.dir,'missing')}),'initialization',/ENOENT/);assert.deepEqual(snapshot(x.file),before);
  }finally{rmSync(x.dir,{recursive:true,force:true});}
});

function launch(dir,file){
  const child=spawn(process.execPath,['src/server.mjs','--port','0','--host','127.0.0.1'],{cwd:dir,env:{...process.env,DATA_FILE:file},stdio:['ignore','pipe','pipe']});
  let stdout='',stderr='';child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);
  const closed=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal,stdout,stderr}));});
  const ready=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Startup timed out')),5000);child.stdout.on('data',()=>{const match=stdout.match(/RowGuard listening at (http:\/\/127\.0\.0\.1:\d+)/);if(match){clearTimeout(timer);resolve(match[1]);}});closed.then(r=>{clearTimeout(timer);reject(new Error('Exited before listen: '+r.stderr));},reject);});
  // A failing startup intentionally has no listener; avoid an unhandled rejected readiness promise.
  ready.catch(()=>{});return {child,ready,closed,stop:async()=>{if(child.exitCode===null)child.kill('SIGTERM');return closed;}};
}

test('real server entry point never listens on failed upgrade; corrected restart retains legacy replay and accepts new inventory',async()=>{
  const x=setup();let process;try{
    const old=await seedLegacy(x.file),before=snapshot(x.file);
    for(const name of ['src','public'])cpSync(new URL(name+'/',root),join(x.dir,name),{recursive:true});
    writeFileSync(join(x.migrations,'0002_synthetic_probe.sql'),broken);
    process=launch(x.dir,x.file);const failed=await process.closed;
    assert.notEqual(failed.code,0);assert.doesNotMatch(failed.stdout,/listening/);assert.match(failed.stderr,/0002_synthetic_probe.sql failed/);assert.deepEqual(snapshot(x.file),before);
    writeFileSync(join(x.migrations,'0002_synthetic_probe.sql'),fixed);process=launch(x.dir,x.file);const url=await process.ready;
    const send=body=>fetch(url+'/api/runs',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal((await fetch(url)).status,200);
    const replay=await send(original);assert.equal(replay.status,200);assert.equal((await replay.json()).run.id,'synthetic-old-run');
    assert.equal((await send({...original,csv:original.csv.replace('9.99','10.00')})).status,409);
    assert.equal((await send({csv:INVENTORY_SAMPLE_CSV,filename:'synthetic.csv',contract:'inventory-v1',idempotencyKey:'inventory-new-001'})).status,201);
    await process.stop();process=launch(x.dir,x.file);const reopened=await process.ready;
    const history=await (await fetch(reopened+'/api/runs')).json();assert.equal(history.stats.runs,2);assert.equal(new Set(history.runs.map(r=>r.contract)).size,2);
    assert.deepEqual(snapshot(x.file).rows.find(row=>row.run_id==='synthetic-old-run'),old);
    assert.equal(existsSync(join(x.dir,'synthetic.sqlite')),true);
  }finally{await process?.stop();rmSync(x.dir,{recursive:true,force:true});}
});
