import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdirSync,readdirSync} from 'node:fs';
import {dirname} from 'node:path';
export function openDatabase(path=':memory:'){
  if(path!==':memory:')mkdirSync(dirname(path),{recursive:true});
  const raw=new DatabaseSync(path);raw.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  try{
    raw.exec('BEGIN IMMEDIATE');
    const hasRuns=raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='runs'").get();
    const hasLedger=raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='_rowguard_migrations'").get();
    raw.exec('CREATE TABLE IF NOT EXISTS _rowguard_migrations (name TEXT PRIMARY KEY)');
    // Adopt the original v0.1 database without recreating or replacing its runs.
    if(hasRuns&&!hasLedger)raw.prepare('INSERT INTO _rowguard_migrations (name) VALUES (?)').run('0000_runs.sql');
    const directory=new URL('../drizzle/',import.meta.url);
    for(const file of readdirSync(directory).filter(name=>/^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort()){
      if(raw.prepare('SELECT name FROM _rowguard_migrations WHERE name = ?').get(file))continue;
      raw.exec(readFileSync(new URL(file,directory),'utf8').replaceAll('--> statement-breakpoint',''));
      raw.prepare('INSERT INTO _rowguard_migrations (name) VALUES (?)').run(file);
    }
    raw.exec('COMMIT');
  }catch(error){try{raw.exec('ROLLBACK');}finally{raw.close();}throw error;}
  const statement=(sql,params=[])=>({bind(...values){return statement(sql,values);},async first(){return raw.prepare(sql).get(...params)??null;},async all(){return {results:raw.prepare(sql).all(...params)};},async run(){return raw.prepare(sql).run(...params);}});
  return {raw,close:()=>raw.close(),prepare(sql){return statement(sql);}};
}
