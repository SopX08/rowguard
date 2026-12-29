import {InputError} from './quality.mjs';
export const REQUEST_BODY_LIMIT=160000;
export const REQUEST_BODY_TIMEOUT_MS=10000;
export async function readJSONBody(request,{timeoutMs=REQUEST_BODY_TIMEOUT_MS,cancelOnError=true}={}){
  // The supported format is deliberately narrow: JSON encoded as UTF-8.
  if(!/^\s*application\/json\s*(?:;\s*charset\s*=\s*(?:utf-8|"utf-8")\s*)?$/i.test(request.headers.get('content-type')??''))throw new InputError('Use application/json with optional charset=utf-8.',415);
  if(!request.body)throw new InputError('A JSON body is required.',400);
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw new Error('Invalid request-body timeout configuration.');
  const reader=request.body.getReader();let timer,finished=false;
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new InputError('Request body timed out. Retry with the same idempotency key.',408)),timeoutMs);});
  const consume=async()=>{
    const chunks=[];let bytes=0;
    while(true){
      let part;try{part=await reader.read();}catch{throw new InputError('Request body could not be read. Retry with the same idempotency key.',400);}
      if(part.done)break;bytes+=part.value.byteLength;
      if(bytes>REQUEST_BODY_LIMIT)throw new InputError('Request exceeds 160 KB.',413);
      chunks.push(part.value);
    }
    const data=new Uint8Array(bytes);let position=0;for(const chunk of chunks){data.set(chunk,position);position+=chunk.byteLength;}
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));}catch{throw new InputError('Body must be valid UTF-8 JSON.',400);}
  };
  const consuming=consume();
  try{const body=await Promise.race([consuming,deadline]);finished=true;return body;}
  finally{
    clearTimeout(timer);
    // Cancellation is best effort: a broken or stalled source must not hold up the error response.
    const release=()=>{try{reader.releaseLock();}catch{}};
    if(finished)release();
    else if(cancelOnError)void reader.cancel().catch(()=>{}).finally(release);
    else void consuming.finally(release).catch(()=>{});
  }
}
