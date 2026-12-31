import {readJSONBody,REQUEST_BODY_TIMEOUT_MS} from './body.mjs';
import {CONTRACT,CONTRACTS,InputError,inspectCSV,getContract,contractDetails} from './quality.mjs';
import {createStore} from './store.mjs';
export const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json;charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
export async function api(request,db,{now=()=>new Date().toISOString(),uuid=()=>crypto.randomUUID(),bodyTimeoutMs=REQUEST_BODY_TIMEOUT_MS,cancelBodyOnError=true}={}){
  try{
    const url=new URL(request.url),path=url.pathname;
    if(path==='/api/health'&&request.method==='GET')return json({ok:true,contract:CONTRACT.version});
    if(path==='/api/contracts'&&request.method==='GET')return json({defaultContract:CONTRACT.version,contracts:CONTRACTS});
    if(path==='/api/contract'&&request.method==='GET')return json(contractDetails(url.searchParams.get('version')??undefined));
    if(!db)throw new Error('Database is not configured.');
    const store=createStore(db);
    if(path==='/api/runs'&&request.method==='GET'){
      const params=url.searchParams;
      for(const name of ['limit','before','contract','outcome'])if(params.getAll(name).length>1)throw new InputError('Do not repeat history filter parameters.',400);
      const limitText=params.get('limit')??'20',beforeText=params.get('before')??String(Number.MAX_SAFE_INTEGER);
      const limit=Number(limitText),before=Number(beforeText);
      if(!/^[1-9][0-9]*$/.test(limitText)||!/^[1-9][0-9]*$/.test(beforeText)||!Number.isInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(before)||before<1)throw new InputError('Use limit 1–100 and a positive integer cursor.',400);
      const contract=params.get('contract'),outcome=params.get('outcome');
      if(contract!==null)getContract(contract);
      if(outcome!==null&&!['passed','blocked'].includes(outcome))throw new InputError('Use outcome passed or blocked.',400);
      return json({...await store.list(limit,before,{contract,outcome}),stats:await store.stats()});
    }
    const match=path.match(/^\/api\/runs\/([a-zA-Z0-9-]{1,64})$/);
    if(match&&request.method==='GET'){const report=await store.get(match[1]);return report?json(report):json({error:'Run not found.'},404);}
    if(path==='/api/runs'&&request.method==='POST'){
      const origin=request.headers.get('origin');if(origin&&origin!==url.origin)throw new InputError('Cross-origin writes are not allowed.',403);
      const body=await readJSONBody(request,{timeoutMs:bodyTimeoutMs,cancelOnError:cancelBodyOnError});
      if(!body||typeof body!=='object'||Array.isArray(body))throw new InputError('Expected a JSON object.',400);
      const {csv,filename,idempotencyKey:key}=body;
      if(typeof filename!=='string'||!filename.trim()||filename.length>120||/[\x00-\x1f]/.test(filename))throw new InputError('Use a filename of 1–120 characters without control characters.',400);
      if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{8,80}$/.test(key))throw new InputError('Use an idempotencyKey of 8–80 letters, digits, underscores or hyphens.',400);
      const contract=getContract(body.contract);
      const report=inspectCSV(csv,contract.version);
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({csv,filename,contract:contract.version})))),v=>v.toString(16).padStart(2,'0')).join('');
      const existing=await store.byKey(key);
      if(existing)return existing.request_hash===hash?json({run:await store.get(existing.run_id),replayed:true}):json({error:'This idempotency key already belongs to different content.'},409);
      try{return json({run:await store.insert({id:uuid(),key,hash,filename:filename.trim(),createdAt:now(),report}),replayed:false},201);}
      catch(error){const winner=await store.byKey(key);if(winner)return winner.request_hash===hash?json({run:await store.get(winner.run_id),replayed:true}):json({error:'This idempotency key already belongs to different content.'},409);throw error;}
    }
    return json({error:'Endpoint or method not found.'},404);
  }catch(error){if(error instanceof InputError)return json({error:error.message},error.status);return json({error:'The request could not be completed. Retry with the same idempotency key.'},500);}
}
