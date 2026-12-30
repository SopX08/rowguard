const requestIdPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function classifyAPIRoute(request){
  let path;try{path=new URL(request.url).pathname;}catch{return '/api/*';}
  if(['/api/health','/api/contracts','/api/contract','/api/runs'].includes(path))return path;
  return /^\/api\/runs\/[a-zA-Z0-9-]{1,64}$/.test(path)?'/api/runs/:id':'/api/*';
}
export async function observeAPI(request,handler,{emit=record=>console.log(JSON.stringify(record)),clock=()=>performance.now(),newId=()=>crypto.randomUUID()}={}){
  // Always generate locally: inbound IDs may contain private data or impersonate other requests.
  let requestId;try{requestId=newId();}catch{}
  if(typeof requestId!=='string'||!requestIdPattern.test(requestId))requestId=crypto.randomUUID();
  const stamp=()=>{try{const value=clock();return Number.isFinite(value)?value:null;}catch{return null;}};
  const started=stamp();let response;
  try{
    const result=await handler();if(!(result instanceof Response))throw new Error('Invalid API response');
    const headers=new Headers(result.headers);headers.set('x-request-id',requestId);
    response=new Response(result.body,{status:result.status,statusText:result.statusText,headers});
  }catch{
    response=new Response(JSON.stringify({error:'The request could not be completed. Retry with the same idempotency key.'}),{status:500,headers:{'content-type':'application/json;charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','x-request-id':requestId}});
  }
  const finished=stamp(),durationMs=started!==null&&finished!==null&&finished>=started?Math.round((finished-started)*1000)/1000:null;
  const method=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(request.method)?request.method:'OTHER';
  // Fixed fields and route classes only: no URL/query, user headers, body, filenames, keys or exception details.
  const record={event:'api.request',requestId,recordedAt:new Date().toISOString(),method,route:classifyAPIRoute(request),status:response.status,durationMs};
  try{const pending=emit(record);if(pending&&typeof pending.catch==='function')void pending.catch(()=>{});}catch{} // A broken log sink must not change a successfully computed API result.
  return response;
}
