export function createStore(db){
  const summary=row=>({id:row.run_id,filename:row.filename,createdAt:row.created_at,totalRecords:row.total_records,invalidRecords:row.invalid_records,issueCount:row.issue_count,score:row.score,outcome:row.outcome,contract:row.contract,sequence:row.seq});
  return {
    async byKey(key){return db.prepare('SELECT run_id, request_hash FROM runs WHERE idempotency_key = ?').bind(key).first();},
    async get(id){const row=await db.prepare('SELECT * FROM runs WHERE run_id = ?').bind(id).first();return row?{...summary(row),...JSON.parse(row.report_json)}:null;},
    async list(limit,before,{contract=null,outcome=null}={}){
      // Only fixed predicate strings are assembled; values are always bound.
      const where=['seq < ?'],values=[before];
      if(contract!==null){where.push('contract = ?');values.push(contract);}
      if(outcome!==null){where.push('outcome = ?');values.push(outcome);}
      const result=await db.prepare('SELECT seq, run_id, filename, created_at, total_records, invalid_records, issue_count, score, outcome, contract FROM runs WHERE '+where.join(' AND ')+' ORDER BY seq DESC LIMIT ?').bind(...values,limit+1).all();
      const rows=result.results;return {runs:rows.slice(0,limit).map(summary),nextCursor:rows.length>limit?rows[limit-1].seq:null};
    },
    async stats(){return db.prepare("SELECT COUNT(*) AS runs, COALESCE(SUM(total_records),0) AS records, COALESCE(SUM(invalid_records),0) AS invalidRecords, COALESCE(SUM(CASE WHEN outcome='passed' THEN 1 ELSE 0 END),0) AS passedRuns FROM runs").first();},
    async insert({id,key,hash,filename,createdAt,report}){await db.prepare('INSERT INTO runs (run_id,idempotency_key,request_hash,filename,contract,created_at,total_records,invalid_records,issue_count,score,outcome,report_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,key,hash,filename,report.contract,createdAt,report.totalRecords,report.invalidRecords,report.issueCount,report.score,report.outcome,JSON.stringify(report)).run();return this.get(id);}
  };
}
