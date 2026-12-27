import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdirSync,readdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const migrations=fileURLToPath(new URL('../drizzle/',import.meta.url));
// The directory override is a trusted in-process test seam, never a request or env option.
export function openDatabase(path=':memory:',{migrationDirectory=migrations}={}){
  if(path!==':memory:')mkdirSync(dirname(path),{recursive:true});
  const raw=new DatabaseSync(path);let stage='initialization',inTransaction=false;
  try{
    raw.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    const files=readdirSync(migrationDirectory).filter(name=>/^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
    if(files[0]!=='0000_runs.sql')throw new Error('Missing baseline migration 0000_runs.sql');
    raw.exec('BEGIN IMMEDIATE');inTransaction=true;
    const hasRuns=raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='runs'").get();
    const hasLedger=raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='_rowguard_migrations'").get();
    raw.exec('CREATE TABLE IF NOT EXISTS _rowguard_migrations (name TEXT PRIMARY KEY)');
    // Adopt v0.1 in the same transaction as all pending migrations, preserving its rows.
    if(hasRuns&&!hasLedger)raw.prepare('INSERT INTO _rowguard_migrations (name) VALUES (?)').run('0000_runs.sql');
    const applied=raw.prepare('SELECT name FROM _rowguard_migrations ORDER BY name').all().map(row=>row.name);
    // Fail closed on an older/incomplete checkout instead of serving an unknown schema.
    if(applied.some((name,index)=>name!==files[index]))throw new Error('Applied migration ledger is not a prefix of the available migrations');
    for(const file of files.slice(applied.length)){
      stage=file;
      raw.exec(readFileSync(join(migrationDirectory,file),'utf8').replaceAll('--> statement-breakpoint',''));
      raw.prepare('INSERT INTO _rowguard_migrations (name) VALUES (?)').run(file);
    }
    stage='commit';raw.exec('COMMIT');inTransaction=false;
  }catch(error){
    // Keep the original failure even if cleanup also fails. Never return a partial adapter.
    if(inTransaction)try{raw.exec('ROLLBACK');}catch{}
    try{raw.close();}catch{}
    throw new Error(`Database migration ${stage} failed; startup stopped`,{cause:error});
  }
  const statement=(sql,params=[])=>({bind(...values){return statement(sql,values);},async first(){return raw.prepare(sql).get(...params)??null;},async all(){return {results:raw.prepare(sql).all(...params)};},async run(){return raw.prepare(sql).run(...params);}});
  return {raw,close:()=>raw.close(),prepare(sql){return statement(sql);}};
}
