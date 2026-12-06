import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {networkInterfaces} from 'node:os';
import {gzipSync} from 'node:zlib';
import {api,memoryDB} from './game.mjs';

const db=process.env.KROKODIL_DB
  ? (await import('./sqlite-db.mjs')).sqliteDB(process.env.KROKODIL_DB)
  : memoryDB();
const local=process.argv.includes('--local');
const port=Number(process.env.PORT||8787);
const lanAddresses=local?[]:Object.values(networkInterfaces()).flatMap(list=>list||[])
  .filter(ip=>ip.family==='IPv4'&&!ip.internal).map(ip=>ip.address)
  .sort((a,b)=>Number(/^192\.168\./.test(b))-Number(/^192\.168\./.test(a)));
const files=new Map([
  ['/',['index.html','text/html; charset=utf-8']],
  ['/style.css',['style.css','text/css; charset=utf-8']],
  ['/app.js',['app.js','text/javascript; charset=utf-8']],
  ['/mascot.png',['mascot.png','image/png']],
  ['/mascot.webp',['mascot.webp','image/webp']],
  ['/Krokodil.exe',['Krokodil.exe','application/octet-stream']],
]);
const assetCache=new Map();
function send(req,res,status,headers,data){
  if(data.length>=1024 && /(?:json|javascript|^text\/)/.test(headers['Content-Type']||headers['content-type']||'')){
    headers.Vary='Accept-Encoding';
    if(/(?:^|,)\s*gzip\s*(?:,|$)/i.test(req.headers['accept-encoding']||'')){
      data=gzipSync(data,{level:4});
      headers['Content-Encoding']='gzip';
    }
  }
  headers['Content-Length']=data.length;
  res.writeHead(status,headers).end(req.method==='HEAD'?undefined:data);
}
const server=createServer(async (req,res)=>{
  try {
    const path=new URL(req.url,'http://localhost').pathname;
    if(path==='/api/room'){
      if(req.method!=='POST'){
        res.writeHead(405,{'Allow':'POST','Content-Type':'application/json'}).end(JSON.stringify({error:'Метод недоступен.'}));
        return;
      }
      const chunks=[];
      let size=0;
      for await(const chunk of req){
        size+=chunk.length;
        if(size>30000){
          res.writeHead(413,{'Content-Type':'application/json','Connection':'close'}).end(JSON.stringify({error:'Запрос слишком большой.'}));
          return;
        }
        chunks.push(chunk);
      }
      const response=await api(new Request('http://localhost/api/room',{method:'POST',body:Buffer.concat(chunks)}),db);
      send(req,res,response.status,Object.fromEntries(response.headers),Buffer.from(await response.arrayBuffer()));
      return;
    }
    if(path==='/health'){res.writeHead(200,{'Content-Type':'text/plain','Cache-Control':'no-store'}).end('krokodil');return;}
    const file=files.get(path);
    if(!file){res.writeHead(404).end();return;}
    let data=assetCache.get(path) || await readFile(new URL('./public/'+file[0],import.meta.url)).catch(()=>null);
    if(!data){res.writeHead(404).end();return;}
    assetCache.set(path,data);
    if(path==='/' && lanAddresses.length && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host||'')){
      const ip=lanAddresses.includes(process.env.KROKODIL_LAN_IP)?process.env.KROKODIL_LAN_IP:lanAddresses[0];
      data=Buffer.from(data.toString().replace('</head>','<meta name="lan-origin" content="http://'+ip+':'+server.address().port+'"></head>'));
    }
    send(req,res,200,{'Content-Type':file[1],'X-Content-Type-Options':'nosniff','Cache-Control':path==='/mascot.webp'?'public, max-age=3600':'no-cache',...(path.endsWith('.exe')?{'Content-Disposition':'attachment; filename="Krokodil.exe"'}:{})},data);
  }catch(error){console.error(error);if(!res.headersSent)res.writeHead(500);res.end();}
});
server.requestTimeout=15000;
server.headersTimeout=10000;
server.listen(port,local?'127.0.0.1':'0.0.0.0',()=>{
  console.log('Local: http://127.0.0.1:'+server.address().port);
  for(const ip of lanAddresses) console.log('LAN: http://'+ip+':'+server.address().port);
});

