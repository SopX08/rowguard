import {DatabaseSync} from 'node:sqlite';
import {statSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const versions=['0000_runs.sql','0001_contract_guard.sql'];
const contracts=['orders-v1','inventory-v1'];
export const isUTC=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
export function parseArguments(args){
  const options={limit:20,format:'json'},seen=new Set();
  for(let i=0;i<args.length;i++){
    const flag=args[i];if(flag==='--help'&&args.length===1)return {help:true};
    if(!['--database','--before','--limit','--format'].includes(flag)||seen.has(flag))throw new Error('Unknown or duplicate option: '+flag);
    seen.add(flag);const value=args[++i];if(!value||value.startsWith('--'))throw new Error('Missing value for '+flag);
    options[flag.slice(2)]=value;
  }
  if(typeof options.database!=='string'||!options.database.trim()||options.database===':memory:'||options.database.startsWith('file:'))throw new Error('An explicit existing local --database file is required.');
  if(!isUTC(options.before))throw new Error('--before must be an exact UTC instant: YYYY-MM-DDTHH:mm:ss.sssZ.');
  if(!/^\d+$/.test(String(options.limit)))throw new Error('--limit must be an integer from 1 to 100.');
  options.limit=Number(options.limit);if(!Number.isSafeInteger(options.limit)||options.limit<1||options.limit>100)throw new Error('--limit must be an integer from 1 to 100.');
  if(!['json','html'].includes(options.format))throw new Error('--format must be json or html.');
  return options;
}
export function previewRetention(input,{now=()=>new Date().toISOString()}={}){
  // Revalidate programmatic calls. Never import the writable/migrating local adapter.
  const options=parseArguments(['--database',input.database??'','--before',input.before??'','--limit',String(input.limit??20),'--format',input.format??'json']);
  const file=resolve(options.database);if(!statSync(file).isFile())throw new Error('Database path must name an existing regular file.');
  const db=new DatabaseSync(file,{readOnly:true});let transaction=false;
  try{
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000; BEGIN');transaction=true;
    const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('runs','_rowguard_migrations')").all().map(row=>row.name);
    if(!tables.includes('runs'))throw new Error('No RowGuard runs table; preview stopped without migration.');
    let schema='legacy-v0.1-no-ledger';
    if(tables.includes('_rowguard_migrations')){
      const applied=db.prepare('SELECT name FROM _rowguard_migrations ORDER BY name').all().map(row=>row.name);
      if(!applied.length||applied.some((name,index)=>name!==versions[index]))throw new Error('Unknown or incomplete migration ledger; preview stopped.');
      schema=applied.join(',');
    }
    db.function('rowguard_valid_utc',{deterministic:true},value=>isUTC(value)?1:0);
    const invalid=db.prepare("SELECT COUNT(*) AS n FROM runs WHERE rowguard_valid_utc(created_at)=0 OR contract NOT IN ('orders-v1','inventory-v1') OR contract IS NULL").get().n;
    if(invalid)throw new Error('Stored history has invalid UTC timestamps or unknown contracts; preview stopped.');
    const totals=db.prepare('SELECT COUNT(*) AS runs, COALESCE(SUM(total_records),0) AS records, COALESCE(MAX(seq),0) AS maxSequence FROM runs').get();
    const candidates=db.prepare('SELECT COUNT(*) AS runs, COALESCE(SUM(total_records),0) AS records, COALESCE(SUM(invalid_records),0) AS flaggedRecords, MIN(created_at) AS oldestCreatedAt, MAX(created_at) AS newestCreatedAt FROM runs WHERE created_at < ?').get(options.before);
    const byContract=db.prepare('SELECT contract, COUNT(*) AS totalRuns, SUM(CASE WHEN created_at < ? THEN 1 ELSE 0 END) AS candidateRuns, SUM(CASE WHEN created_at < ? THEN total_records ELSE 0 END) AS candidateRecords FROM runs GROUP BY contract ORDER BY contract').all(options.before,options.before);
    const sample=db.prepare('SELECT run_id AS id, seq AS sequence, contract, created_at AS createdAt, total_records AS records, outcome FROM runs WHERE created_at < ? ORDER BY created_at ASC, seq ASC LIMIT ?').all(options.before,options.limit);
    const generatedAt=now();if(!isUTC(generatedAt))throw new Error('Invalid report clock.');
    db.exec('COMMIT');transaction=false;
    return {schemaVersion:1,tool:'rowguard-retention-preview',mode:'read-only',generatedAt,cutoffExclusive:options.before,snapshot:{schema,maxSequence:totals.maxSequence},totals:{runs:totals.runs,records:totals.records},candidates,retained:{runs:totals.runs-candidates.runs,records:totals.records-candidates.records},byContract:contracts.map(contract=>byContract.find(row=>row.contract===contract)??{contract,totalRuns:0,candidateRuns:0,candidateRecords:0}),sample:{limit:options.limit,truncated:candidates.runs>sample.length,ordering:'createdAt ASC, sequence ASC',runs:sample},limitations:['Preview only: no reports, keys or migration records were deleted or updated.','Strictly earlier than the explicit UTC cutoff; a run exactly at the cutoff is retained.','One SQLite read-transaction snapshot; later writes can change candidates. This is not an executable deletion plan.','Deleting reports in a future feature would also remove their replay keys unless a separate tombstone policy is designed.','No raw CSV, filenames, request hashes, idempotency keys or report payloads are included. Treat run metadata as private.','SQLite may create or maintain WAL/shared-memory sidecars even for read-only access. Do not use an immutable copy that omits live WAL data.', 'Local SQLite only, not hosted D1. No storage-size estimate, disk-reclamation claim, backup or automatic retention.']};
  }finally{
    if(transaction)try{db.exec('ROLLBACK');}catch{}
    db.close();
  }
}
const escape=value=>String(value??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function renderPreview(report){
  const rows=report.sample.runs.map(row=>`<tr><td>${escape(row.id)}</td><td>${escape(row.contract)}</td><td>${escape(row.createdAt)}</td><td>${escape(row.sequence)}</td><td>${escape(row.records)}</td><td>${escape(row.outcome)}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>RowGuard · Retention preview</title><style>body{margin:0;background:#f2f7f8;color:#153740;font:16px/1.6 system-ui}main{max-width:1120px;margin:40px auto;padding:24px}h1{font-size:42px;line-height:1.1}h2{font-size:22px}.tag{color:#087b83;font-weight:700}.notice{padding:18px;background:#fff2d5;border-left:4px solid #c48e30}.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:24px 0}.card,section{background:white;border:1px solid #dbe5e7;border-radius:10px;padding:20px}.card strong{display:block;font-size:36px}.muted{color:#526c75}table{border-collapse:collapse;width:100%;font-size:14px}td,th{padding:12px 8px;text-align:left;border-bottom:1px solid #dbe5e7;overflow-wrap:anywhere}.scroll{overflow:auto}li{margin:8px 0}code{overflow-wrap:anywhere}@media(max-width:650px){.cards{grid-template-columns:1fr}h1{font-size:32px}main{padding:16px;margin:16px auto}}</style><main><p class="tag">ROWGUARD / LOCAL OPERATOR TOOLS</p><h1>Retention preview</h1><p class="notice"><strong>Read only. Nothing is deleted.</strong> Review synthetic history against an explicit cutoff. This report cannot apply a retention policy.</p><p>Candidate condition: <code>created_at &lt; ${escape(report.cutoffExclusive)}</code></p><p class="muted">Generated ${escape(report.generatedAt)} · Snapshot through sequence ${escape(report.snapshot.maxSequence)}</p><div class="cards"><div class="card">Saved runs<strong>${escape(report.totals.runs)}</strong>${escape(report.totals.records)} records</div><div class="card">Candidates<strong>${escape(report.candidates.runs)}</strong>${escape(report.candidates.records)} records · ${escape(report.candidates.flaggedRecords)} flagged</div><div class="card">Retained<strong>${escape(report.retained.runs)}</strong>${escape(report.retained.records)} records · includes cutoff equality</div></div><section><h2>Contract breakdown</h2><div class="scroll"><table><thead><tr><th>Contract</th><th>Saved runs</th><th>Candidate runs</th><th>Candidate records</th></tr></thead><tbody>${report.byContract.map(row=>`<tr><td>${escape(row.contract)}</td><td>${escape(row.totalRuns)}</td><td>${escape(row.candidateRuns)}</td><td>${escape(row.candidateRecords)}</td></tr>`).join('')}</tbody></table></div><h2>Candidate sample</h2><p class="muted">${report.sample.runs.length} shown · limit ${escape(report.sample.limit)} · ${report.sample.truncated?'sample truncated; counts above cover all candidates':'all candidates shown'} · oldest first</p><div class="scroll"><table><thead><tr><th>Run ID</th><th>Contract</th><th>Created at (UTC)</th><th>Sequence</th><th>Records</th><th>Outcome</th></tr></thead><tbody>${rows||'<tr><td colspan="6">No candidates before this cutoff.</td></tr>'}</tbody></table></div></section><h2>Safety and interpretation</h2><ul>${report.limitations.map(item=>`<li>${escape(item)}</li>`).join('')}</ul><p class="muted">Preview schema: ${escape(report.snapshot.schema)}. AI implementation and verification by ChatGPT/Codex on Sophia Xu’s behalf; no personal authorship or production-use claim.</p></main></html>`;
}
export function main(args=process.argv.slice(2)){
  const options=parseArguments(args);
  if(options.help){console.log('Usage: npm run retention:preview -- --database EXISTING.sqlite --before YYYY-MM-DDTHH:mm:ss.sssZ [--limit 1..100] [--format json|html]\nRead-only preview; no migration, delete, apply, external URL or default database. Use npm --silent for clean redirected output.');return;}
  const report=previewRetention(options);console.log(options.format==='html'?renderPreview(report):JSON.stringify(report,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)try{main();}catch(error){console.error('Retention preview failed:',error.message);process.exitCode=1;}
