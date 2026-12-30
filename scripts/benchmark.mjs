import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,writeFile,mkdir,rm,rename,statfs} from 'node:fs/promises';
import {cpus,availableParallelism,totalmem,platform,release,arch} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {execFileSync} from 'node:child_process';
import {inspectCSV} from '../src/quality.mjs';
import {renderBenchmarkReport} from './benchmark-report.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const databaseRoot=join(root,'.benchmarks','tmp');
export const DEFAULTS=Object.freeze({rows:[10,100,1000],concurrency:[1,4],contracts:['orders-v1','inventory-v1'],repetitions:3,requests:12,warmups:2,seed:20261226,timeoutMs:5000});
const integer=(value,min,max,label)=>{if(!Number.isInteger(value)||value<min||value>max)throw new Error(`${label} must be an integer from ${min} to ${max}.`);return value;};
export function normalizeConfig(options={}){
  const config={...DEFAULTS,...options};
  for(const [key,min,max] of [['rows',1,1000],['concurrency',1,8]]){
    if(!Array.isArray(config[key])||!config[key].length||config[key].length>8)throw new Error(`${key} must be a nonempty list of at most eight integers.`);
    config[key]=[...new Set(config[key].map(value=>integer(value,min,max,key)))];
  }
  if(!Array.isArray(config.contracts)||!config.contracts.length||config.contracts.some(x=>!DEFAULTS.contracts.includes(x)))throw new Error('Choose only orders-v1 and inventory-v1.');
  config.contracts=[...new Set(config.contracts)];
  for(const [key,min,max] of [['repetitions',1,10],['requests',1,1000],['warmups',0,5],['seed',0,4294967295],['timeoutMs',100,30000]])integer(config[key],min,max,key);
  if(config.concurrency.some(c=>c>config.requests))throw new Error('requests must be at least the largest concurrency.');
  const planned=config.contracts.length*config.rows.length*config.repetitions*config.concurrency.reduce((n,c)=>n+config.requests+c*config.warmups,0);
  if(planned>10000)throw new Error('Plan exceeds the 10,000-request local benchmark limit.');
  return config;
}
export function parseArguments(args){
  const options={},lists=new Set(['rows','concurrency','contracts']),numeric=new Set(['repetitions','requests','warmups','seed']);let out='.benchmarks/latest';
  const seen=new Set();
  for(let i=0;i<args.length;i+=2){
    const flag=args[i];if(flag==='--help')return {help:true};
    if(!/^--[a-z-]+$/.test(flag)||i+1>=args.length||seen.has(flag))throw new Error('Use each supported --flag value once. Run --help for options.');seen.add(flag);
    const name=flag.slice(2),value=args[i+1];
    if(name==='out'){if(!value.trim())throw new Error('out must name a directory.');out=value;}
    else if(lists.has(name)){options[name]=value.split(',').map(x=>name==='contracts'?x:Number(x));}
    else if(numeric.has(name))options[name]=Number(value);
    else if(name==='timeout-ms')options.timeoutMs=Number(value);
    else throw new Error(`Unsupported option ${flag}. External target URLs are not supported.`);
  }
  return {config:normalizeConfig(options),out};
}
export function syntheticCSV(contract,rows,seed=20261226){
  normalizeConfig({contracts:[contract],rows:[rows],seed});
  const data=Array.from({length:rows},(_,i)=>{
    const date=`2026-12-${String(i%28+1).padStart(2,'0')}`;
    return contract==='orders-v1'?`B-${seed}-${i},${date},${((i*17+seed%10000)%100000/100).toFixed(2)},paid`:`S-${seed}-${i},${['north','south','east','west'][i%4]},${(i*31+seed)%1000001},${date}`;
  });
  return (contract==='orders-v1'?'order_id,ordered_at,amount,status':'sku,warehouse,quantity,updated_at')+'\n'+data.join('\n')+'\n';
}
export function summarize(samples,durationMs){
  if(!samples.length||!Number.isFinite(durationMs)||durationMs<=0)throw new Error('A nonempty measured sample and positive duration are required.');
  const sorted=samples.map(s=>s.latencyMs).sort((a,b)=>a-b);
  if(sorted.some(x=>!Number.isFinite(x)||x<0))throw new Error('Latency samples must be finite and nonnegative.');
  const percentile=p=>sorted[Math.max(0,Math.ceil(sorted.length*p)-1)];
  const errors=samples.filter(s=>!s.ok).length,statusCounts={};for(const sample of samples){const key=String(sample.status??sample.error);statusCounts[key]=(statusCounts[key]??0)+1;}
  return {attempts:samples.length,successes:samples.length-errors,errors,errorRate:errors/samples.length,durationMs,p50Ms:percentile(.5),p95Ms:percentile(.95),maxMs:sorted.at(-1),attemptsPerSecond:samples.length*1000/durationMs,successfulRequestsPerSecond:(samples.length-errors)*1000/durationMs,statusCounts};
}
export async function runPool(count,concurrency,task){
  const results=new Array(count);let next=0;
  await Promise.all(Array.from({length:Math.min(count,concurrency)},async()=>{while(next<count){const index=next++;results[index]=await task(index);}}));
  return results;
}
export async function measureRequest(base,body,expected,timeoutMs){
  const start=performance.now();let status=null;
  try{
    const response=await fetch(base+'/api/runs',{method:'POST',headers:{'content-type':'application/json'},body,signal:AbortSignal.timeout(timeoutMs)});status=response.status;
    const text=await response.text();let data;try{data=JSON.parse(text);}catch{return {latencyMs:performance.now()-start,status,ok:false,error:'invalid-json'};}
    if(status!==201)return {latencyMs:performance.now()-start,status,ok:false,error:'http'};
    const run=data.run,ok=data.replayed===false&&run?.contract===expected.contract&&run.totalRecords===expected.rows&&run.invalidRecords===0&&run.score===100&&typeof run.id==='string'&&run.id.length>0;
    return {latencyMs:performance.now()-start,status,ok,error:ok?null:'semantic',...(ok?{id:run.id}:{})};
  }catch(error){return {latencyMs:performance.now()-start,status,ok:false,error:error.name==='TimeoutError'||error.name==='AbortError'?'timeout':'network'};}
}
async function stopChild(child){
  if(child.exitCode!==null||child.signalCode!==null)return;
  const exited=once(child,'exit');const timer=setTimeout(()=>child.kill('SIGKILL'),2000);timer.unref();child.kill('SIGTERM');
  try{await exited;}finally{clearTimeout(timer);}
}
async function startServer(dataFile){
  const child=spawn(process.execPath,['src/server.mjs','--host','127.0.0.1','--port','0'],{cwd:root,env:{...process.env,DATA_FILE:dataFile,HOST:'127.0.0.1',PORT:'0'},stdio:['ignore','pipe','pipe']});
  let log='',errors='';child.stderr.on('data',data=>{errors=(errors+data).slice(-1000);});
  try{
    const base=await new Promise((resolveReady,reject)=>{
      const timer=setTimeout(()=>{cleanup();reject(new Error('Local server startup timed out.'));},5000);
      const cleanup=()=>{clearTimeout(timer);child.stdout.off('data',onData);child.off('exit',onExit);child.off('error',onError);};
      const onData=data=>{log=(log+data).slice(-2000);const match=log.match(/RowGuard listening at (http:\/\/127\.0\.0\.1:\d+)/);if(match){cleanup();resolveReady(match[1]);}};
      const onExit=code=>{cleanup();reject(new Error(`Local server exited before readiness (${code}). ${errors}`));};
      const onError=error=>{cleanup();reject(error);};
      child.stdout.on('data',onData);child.once('exit',onExit);child.once('error',onError);
    });
    return {base,child};
  }catch(error){await stopChild(child);throw error;}
}
async function trial(config,contract,rows,concurrency,repetition){
  await mkdir(databaseRoot,{recursive:true});
  const directory=await mkdtemp(join(databaseRoot,'rowguard-benchmark-'));let server;
  try{
    const csv=syntheticCSV(contract,rows,config.seed),fixture=inspectCSV(csv,contract);if(fixture.invalidRecords)throw new Error('Generated fixture violates the contract.');
    const body=(stage,i)=>JSON.stringify({contract,csv,filename:`synthetic-${contract}-${rows}.csv`,idempotencyKey:`bench-${stage}-${String(i).padStart(6,'0')}`});
    const measuredBodies=Array.from({length:config.requests},(_,i)=>body('measured',i));
    server=await startServer(join(directory,'benchmark.sqlite'));
    const warmups=await runPool(concurrency*config.warmups,concurrency,i=>measureRequest(server.base,body('warmup',i),{contract,rows},config.timeoutMs));
    if(warmups.some(s=>!s.ok))throw new Error('Warmup failed; refusing to report a successful trial.');
    const start=performance.now();
    const samples=await runPool(config.requests,concurrency,i=>measureRequest(server.base,measuredBodies[i],{contract,rows},config.timeoutMs));
    const durationMs=performance.now()-start,summary=summarize(samples,durationMs),all=[...warmups,...samples],ids=all.filter(s=>s.ok).map(s=>s.id);
    const response=await fetch(server.base+'/api/runs?limit=1',{signal:AbortSignal.timeout(config.timeoutMs)});
    const history=await response.json();const expectedRuns=warmups.length+summary.successes;
    const verification={historyStatus:response.status,expectedRuns,observedRuns:history.stats?.runs,observedRecords:history.stats?.records,uniqueRunIds:new Set(ids).size===ids.length,passed:response.status===200&&history.stats?.runs===expectedRuns&&history.stats?.records===expectedRuns*rows&&history.stats?.invalidRecords===0&&history.stats?.passedRuns===expectedRuns&&new Set(ids).size===ids.length&&summary.errors===0};
    return {contract,rows,csvBytes:Buffer.byteLength(csv),csvSha256:createHash('sha256').update(csv).digest('hex'),concurrency,repetition,warmupRequests:warmups.length,summary,verification,samples:samples.map(({id,...sample})=>sample)};
  }finally{if(server)await stopChild(server.child);await rm(directory,{recursive:true,force:true});}
}
async function optionalText(path){try{return (await readFile(path,'utf8')).trim();}catch{return null;}}
async function metadata(){
  const files=['src/api.mjs','src/body.mjs','src/observe.mjs','src/quality.mjs','src/store.mjs','src/sqlite.mjs','src/server.mjs','drizzle/0000_runs.sql','drizzle/0001_contract_guard.sql'];
  const digest=async paths=>{const h=createHash('sha256');for(const name of paths)h.update(name+'\0').update(await readFile(join(root,name))).update('\0');return h.digest('hex');};
  let baseGitCommit=null,workingTreeDirty=null;try{baseGitCommit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();workingTreeDirty=Boolean(execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim());}catch{}
  const sqlite=new DatabaseSync(':memory:');let sqliteVersion;try{sqliteVersion=sqlite.prepare('SELECT sqlite_version() version').get().version;}finally{sqlite.close();}
  await mkdir(databaseRoot,{recursive:true});
  let databaseFilesystemTypeHex=null;try{databaseFilesystemTypeHex='0x'+(await statfs(databaseRoot)).type.toString(16);}catch{}
  const databaseFilesystemKind=platform()==='linux'&&databaseFilesystemTypeHex==='0x1021994'?'tmpfs (memory-backed)':'not classified; physical backing unverified';
  return {node:process.version,sqliteVersion,databaseLocation:'.benchmarks/tmp/ (fresh trial directories on the project filesystem)',databaseFilesystemTypeHex,databaseFilesystemKind,platform:platform(),osRelease:release(),architecture:arch(),cpuModel:cpus()[0]?.model??'unknown',logicalCpuCount:cpus().length,availableParallelism:availableParallelism(),hostReportedMemoryBytes:totalmem(),containerCpuMax:await optionalText('/sys/fs/cgroup/cpu.max'),containerMemoryMax:await optionalText('/sys/fs/cgroup/memory.max'),baseGitCommit,workingTreeDirty,runtimeContentSha256:await digest(files),toolContentSha256:await digest(['scripts/benchmark.mjs','scripts/benchmark-report.mjs'])};
}
export function aggregateTrials(trials){
  const groups=new Map();for(const t of trials){const key=[t.contract,t.rows,t.concurrency].join(':');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(t);}
  return [...groups.values()].map(group=>({contract:group[0].contract,rows:group[0].rows,csvBytes:group[0].csvBytes,concurrency:group[0].concurrency,repetitions:group.length,...summarize(group.flatMap(t=>t.samples),group.reduce((sum,t)=>sum+t.summary.durationMs,0)),verified:group.every(t=>t.verification.passed)}));
}
export async function runBenchmark(options={},onProgress=()=>{}){
  const config=normalizeConfig(options),startedAt=new Date().toISOString(),environment=await metadata(),trials=[];
  for(const contract of config.contracts)for(const rows of config.rows)for(const concurrency of config.concurrency)for(let repetition=1;repetition<=config.repetitions;repetition++){
    const result=await trial(config,contract,rows,concurrency,repetition);trials.push(result);onProgress(result);
  }
  return {schemaVersion:1,tool:'rowguard-local-benchmark',startedAt,finishedAt:new Date().toISOString(),config,environment,method:{target:'Fresh local Node HTTP server and temporary SQLite database per trial',endpoint:'POST /api/runs',workload:'Valid deterministic synthetic CSV; new idempotency key for every request',latency:'Client monotonic time before fetch through full response consumption and semantic checks; all measured attempts',percentiles:'Nearest rank over pooled measured attempts, not averages of trial percentiles',throughput:'Successful measured requests / sum of measured trial wall seconds; excludes startup, migrations, fixture generation, warmup and final history verification',warmup:'concurrency × warmups requests per trial; excluded from latency and throughput',cleanup:'Child stopped and temporary database directory removed in finally',limitations:['Loopback HTTP without TLS; Node and SQLite only, not hosted Worker/D1','Shared cloud CPU and scheduler noise; no isolated hardware guarantee','Valid data only; no error-heavy payload, sustained-duration, disk-full or production-scale claim','Short closed-loop trials; concurrency is in-flight requests, not a fixed arrival rate','SQLite page cache and OS caches are not explicitly flushed; run order is fixed','Client and server share the same container; end-to-end throughput includes client overhead','Database filesystem type is recorded; physical storage and power-loss durability are not verified']},aggregates:aggregateTrials(trials),trials,verified:trials.every(t=>t.verification.passed)};
}
export async function writeReport(report,out){
  const directory=resolve(out);await mkdir(directory,{recursive:true});
  for(const [name,contents] of [['report.json',JSON.stringify(report,null,2)+'\n'],['index.html',renderBenchmarkReport(report)]]){
    const temporary=join(directory,name+'.tmp-'+process.pid);await writeFile(temporary,contents);await rename(temporary,join(directory,name));
  }
  return directory;
}
export async function main(args=process.argv.slice(2)){
  const parsed=parseArguments(args);
  if(parsed.help){console.log('Usage: npm run bench -- [--rows 10,100,1000] [--concurrency 1,4] [--contracts orders-v1,inventory-v1] [--repetitions 3] [--requests 12] [--warmups 2] [--seed 20261226] [--timeout-ms 5000] [--out .benchmarks/latest]\nOnly a freshly spawned local server is targeted; no external URL option.');return;}
  const report=await runBenchmark(parsed.config,t=>console.log(`${t.contract} rows=${t.rows} concurrency=${t.concurrency} repeat=${t.repetition}: ${t.summary.successes}/${t.summary.attempts} succeeded, p95=${t.summary.p95Ms.toFixed(2)}ms`));
  const directory=await writeReport(report,parsed.out);console.log(`Report: ${directory}/index.html\nRaw data: ${directory}/report.json\nFunctional verification: ${report.verified?'passed':'FAILED'}`);
  if(!report.verified)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(error=>{console.error('Benchmark failed:',error.message);process.exitCode=1;});
