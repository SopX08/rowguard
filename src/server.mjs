import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {api} from './api.mjs';
import {observeAPI} from './observe.mjs';
import {openDatabase} from './sqlite.mjs';
const db=openDatabase(process.env.DATA_FILE||'.data/rowguard.sqlite');
const files={'/':['index.html','text/html;charset=utf-8'],'/app.js':['app.js','text/javascript;charset=utf-8'],'/report-selection.js':['report-selection.js','text/javascript;charset=utf-8'],'/style.css':['style.css','text/css;charset=utf-8']};
const arg=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1];};
const port=Number(arg('--port')??process.env.PORT??4173),host=arg('--host')??process.env.HOST??'127.0.0.1';
if(!Number.isInteger(port)||port<0||port>65535)throw new Error('PORT must be an integer between 0 and 65535');
const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://'+req.headers.host);let response;
    if(url.pathname.startsWith('/api/')){const request=new Request(url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})});response=await observeAPI(request,()=>api(request,db,{cancelBodyOnError:false}));}
    else if(files[url.pathname]&&req.method==='GET'){const [file,type]=files[url.pathname];response=new Response(await readFile(new URL('../public/'+file,import.meta.url)),{headers:{'content-type':type,'x-content-type-options':'nosniff'}});}
    else response=new Response('Not found',{status:404});
    // Failed uploads may leave unread bytes. Close after delivering the JSON error;
    // cancelling the Node-backed Web stream here would destroy its response socket.
    if(req.method==='POST'&&response.status>=400)res.setHeader('connection','close');
    res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500);res.end('Server error');}
});
server.listen(port,host,()=>console.log(`RowGuard listening at http://${host}:${server.address().port}`));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>{db.close();process.exit(0);}));
