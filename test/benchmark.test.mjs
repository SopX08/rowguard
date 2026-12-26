import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {normalizeConfig,parseArguments,syntheticCSV,summarize,aggregateTrials,measureRequest,runPool} from '../scripts/benchmark.mjs';
import {renderBenchmarkReport} from '../scripts/benchmark-report.mjs';
import {inspectCSV} from '../src/quality.mjs';
const exec=promisify(execFile);
const sample=(latencyMs,ok=true)=>({latencyMs,ok,status:ok?201:503,error:ok?null:'http'});
async function withServer(handler,fn){const server=createServer(handler);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));try{await fn('http://127.0.0.1:'+server.address().port);}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}}
test('benchmark percentiles use nearest rank and error-aware throughput',()=>{
  const s=summarize([sample(100,false),sample(2),sample(1),sample(4),sample(3)],1000);
  assert.equal(s.p50Ms,3);assert.equal(s.p95Ms,100);assert.equal(s.errors,1);assert.equal(s.errorRate,.2);assert.equal(s.successfulRequestsPerSecond,4);assert.equal(s.attemptsPerSecond,5);assert.deepEqual(s.statusCounts,{'201':4,'503':1});
  assert.throws(()=>summarize([],1));assert.throws(()=>summarize([sample(NaN)],1));assert.throws(()=>summarize([sample(1)],0));
});
test('aggregate pools raw latencies and divides successes by summed wall duration',()=>{
  const trials=[{contract:'orders-v1',rows:10,csvBytes:400,concurrency:1,samples:[sample(1),sample(2)],summary:{durationMs:1000},verification:{passed:true}},{contract:'orders-v1',rows:10,csvBytes:400,concurrency:1,samples:[sample(10),sample(20)],summary:{durationMs:2000},verification:{passed:true}}];
  const [a]=aggregateTrials(trials);assert.equal(a.repetitions,2);assert.equal(a.p50Ms,2);assert.equal(a.p95Ms,20);assert.equal(a.successfulRequestsPerSecond,4/3);assert.equal(a.verified,true);
});
test('synthetic fixtures are deterministic, bounded and valid for both contracts',()=>{
  for(const contract of ['orders-v1','inventory-v1']){const csv=syntheticCSV(contract,1000,42);assert.equal(csv,syntheticCSV(contract,1000,42));assert.notEqual(csv,syntheticCSV(contract,1000,43));assert.equal(inspectCSV(csv,contract).invalidRecords,0);assert.ok(Buffer.byteLength(csv)<=120000);}
});
test('benchmark configuration rejects unsafe bounds, invalid contracts and oversized plans',()=>{
  for(const options of [{rows:[0]},{rows:[1001]},{rows:[]},{concurrency:[9]},{repetitions:0},{requests:0},{requests:3},{warmups:6},{seed:NaN},{contracts:['unknown']},{rows:[1,2,3,4,5,6,7,8],concurrency:[1,2,3,4,5,6,7,8],repetitions:10,requests:1000}])assert.throws(()=>normalizeConfig(options));
  assert.deepEqual(normalizeConfig({rows:[10,10]}).rows,[10]);
});
test('CLI rejects external targets, duplicate flags and missing values',()=>{
  for(const args of [['--url','https://example.com'],['--rows'],['--rows','5','--rows','6'],['--concurrency','0'],['--timeout-ms','0']])assert.throws(()=>parseArguments(args));
  const parsed=parseArguments(['--rows','5,10','--concurrency','2','--requests','4','--out','custom']);assert.deepEqual(parsed.config.rows,[5,10]);assert.equal(parsed.out,'custom');assert.equal(parseArguments(['--help']).help,true);
});
test('worker pool respects the in-flight bound and keeps result order',async()=>{
  let active=0,peak=0;const result=await runPool(7,3,async i=>{active++;peak=Math.max(active,peak);await new Promise(resolve=>setImmediate(resolve));active--;return i;});assert.deepEqual(result,[0,1,2,3,4,5,6]);assert.equal(peak,3);
});
test('HTTP benchmark counts non-201 and malformed response failures',async()=>{
  await withServer((_req,res)=>{res.writeHead(503,{'content-type':'application/json'});res.end('{"error":"test fixture"}');},async base=>{const r=await measureRequest(base,'{}',{contract:'orders-v1',rows:1},1000);assert.equal(r.ok,false);assert.equal(r.error,'http');assert.equal(r.status,503);});
  await withServer((_req,res)=>{res.writeHead(201);res.end('not JSON');},async base=>{const r=await measureRequest(base,'{}',{contract:'orders-v1',rows:1},1000);assert.equal(r.ok,false);assert.equal(r.error,'invalid-json');});
});
test('HTTP benchmark rejects semantic mismatches even with a 201 status',async()=>{
  await withServer((_req,res)=>{res.writeHead(201);res.end(JSON.stringify({replayed:false,run:{id:'test-run',contract:'orders-v1',totalRecords:1,invalidRecords:0,score:99}}));},async base=>{const r=await measureRequest(base,'{}',{contract:'orders-v1',rows:1},1000);assert.equal(r.ok,false);assert.equal(r.error,'semantic');});
});
test('HTTP benchmark records an explicit timeout rather than a success',async()=>{
  await withServer(()=>{},async base=>{const r=await measureRequest(base,'{}',{contract:'orders-v1',rows:1},100);assert.equal(r.ok,false);assert.equal(r.error,'timeout');});
});
test('report escapes text and keeps limitations and raw JSON available',()=>{
  const report={startedAt:'<unsafe>',trials:[],aggregates:[],verified:false,config:{rows:[5],concurrency:[1],contracts:['orders-v1'],repetitions:1,requests:1,warmups:0,seed:42},environment:{cpuModel:'<img src=x onerror=alert(1)>'},method:{warmup:'No warmup',limitations:['No production claim']}};
  const html=renderBenchmarkReport(report);assert.ok(html.includes('&lt;unsafe&gt;'));assert.ok(html.includes('&lt;img'));assert.ok(!html.includes('<img src=x'));assert.ok(html.includes('href="report.json">Open raw JSON:'));  assert.ok(html.includes('FAILED'));assert.ok(html.includes('No production claim'));
});
test('actual npm bench entry point uses fresh databases, records samples and preserves a caller database',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'rowguard-bench-cli-')),out=join(directory,'report'),sentinel=join(directory,'do-not-touch.sqlite');
  const databaseRoot=new URL('../.benchmarks/tmp/',import.meta.url);
  const trialDirectories=async()=>{try{return (await readdir(databaseRoot)).filter(name=>name.startsWith('rowguard-benchmark-')).sort();}catch(error){if(error.code==='ENOENT')return [];throw error;}};
  const before=await trialDirectories();
  try{
    await writeFile(sentinel,'caller database sentinel');
    const run=await exec('npm',['run','bench','--','--rows','3','--concurrency','2','--contracts','orders-v1,inventory-v1','--repetitions','1','--requests','4','--warmups','1','--out',out],{cwd:new URL('../',import.meta.url),env:{...process.env,DATA_FILE:sentinel},timeout:20000,maxBuffer:100000});
    assert.ok(run.stdout.includes('Functional verification: passed'));
    const report=JSON.parse(await readFile(join(out,'report.json'),'utf8'));assert.equal(report.verified,true);assert.equal(report.trials.length,2);
    for(const trial of report.trials){assert.equal(trial.samples.length,4);assert.equal(trial.warmupRequests,2);assert.equal(trial.summary.successes,4);assert.equal(trial.verification.observedRuns,6);assert.equal(trial.verification.observedRecords,18);assert.equal(trial.verification.uniqueRunIds,true);}
    assert.ok(report.environment.runtimeContentSha256.match(/^[a-f0-9]{64}$/));assert.ok((await readFile(join(out,'index.html'),'utf8')).includes('8</b><span>Measured requests'));
    assert.equal(await readFile(sentinel,'utf8'),'caller database sentinel');
    assert.deepEqual(await trialDirectories(),before);
    assert.ok(report.environment.databaseLocation.startsWith('.benchmarks/tmp/'));assert.ok(report.environment.sqliteVersion);assert.ok(report.environment.databaseFilesystemTypeHex);
  }finally{await rm(directory,{recursive:true,force:true});}
});
