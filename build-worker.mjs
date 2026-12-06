import {mkdir,readFile,writeFile} from 'node:fs/promises';
const source=await readFile(new URL('./game.mjs',import.meta.url),'utf8');
const files=[
  ['/','index.html','text/html; charset=utf-8',false],
  ['/style.css','style.css','text/css; charset=utf-8',false],
  ['/app.js','app.js','text/javascript; charset=utf-8',false],
  ['/mascot.webp','mascot.webp','image/webp',true],
  ['/Krokodil.exe','Krokodil.exe','application/octet-stream',true]
];
const assets={};
for(const [route,file,mime,binary] of files){
  assets[route]={mime,binary,body:await readFile(new URL('./public/'+file,import.meta.url),binary?'base64':'utf8')};
}
const worker=`
const assets = ${JSON.stringify(assets)};
export default {
  async fetch(request,env){
    const path=new URL(request.url).pathname;
    if(path==='/health') return new Response('krokodil');
    if(path==='/api/room'){
      try {return await api(request,d1DB(env.DB));}
      catch(error){console.error(error);return Response.json({error:'Сервер игры временно недоступен.'},{status:503});}
    }
    const item=Object.hasOwn(assets,path)?assets[path]:null;
    if(!item) return new Response('Страница не найдена.',{status:404});
    const headers={'Content-Type':item.mime,'X-Content-Type-Options':'nosniff'};
    if(path.endsWith('.exe')) headers['Content-Disposition']='attachment; filename="Krokodil.exe"';
    if(item.binary) headers['Cache-Control']='public, max-age=3600';
    return new Response(item.binary?Uint8Array.from(atob(item.body),c=>c.charCodeAt(0)):item.body,{headers});
  }
};
`;
await mkdir(new URL('./dist/server/',import.meta.url),{recursive:true});
await writeFile(new URL('./dist/server/index.js',import.meta.url),source+'\n'+worker);

