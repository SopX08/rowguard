import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
export function openDatabase(path=':memory:'){
  if(path!==':memory:')mkdirSync(dirname(path),{recursive:true});
  const raw=new DatabaseSync(path);raw.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  const exists=raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='runs'").get();
  if(!exists)raw.exec(readFileSync(new URL('../drizzle/0000_runs.sql',import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));
  const statement=(sql,params=[])=>({bind(...values){return statement(sql,values);},async first(){return raw.prepare(sql).get(...params)??null;},async all(){return {results:raw.prepare(sql).all(...params)};},async run(){return raw.prepare(sql).run(...params);}});
  return {raw,close:()=>raw.close(),prepare(sql){return statement(sql);}};
}
