const words = 'кактус,маяк,ракета,гриб,тигр,подушка,корона,пингвин,снеговик,фонарь,салют,огурец,зонт,улитка,попугай,вертолёт,велосипед,молоток,зеркало,корабль,скейтборд,телескоп,трактор,банан,морковь,котёнок,чемодан,гитара,чайник,барабан,медуза,шахматы,крокодил,якорь,карусель,пицца,водопад,паутина,подсолнух,мышь,пылесос,ласточка,акула,облако,арфа,пароход,пчела,сейф,метла,бабочка,матрешка,домино,домик,сова,осьминог,берёза,леденец,снегирь,бульдозер,вагон,шлем,робот,радуга,сапог,самолёт,телефон,карандаш,свеча,рулетка,тюлень,черепаха,горилла,жираф,замок,мороженое,карусель,кассета,дельфин,мост,скрипка,экскаватор,рукавица,сандалии,хомяк,кит,ананас,ёлка,батут,компас,парашют,шарф,арфа,шарик,магнит,кубик,бинокль'.split(',');
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const uuid = () => crypto.randomUUID();
const normalize = s => s.toLocaleLowerCase('ru').replaceAll('ё','е').replace(/[^а-яa-z0-9]/g, '');
const json = (data, status=200) => Response.json(data, {status, headers:{'Cache-Control':'no-store'}});
const err = (message, status=400) => ({error:message,status});
const online = (p, now) => p.seen>0 && now-p.seen < 35000;
const nameOf = (r,id) => r.players.find(p=>p.id===id)?.name || 'Игрок';
const addChat = (r,type,text,by='') => {
  r.chat.push({id:uuid(),type,text,by});
  r.chat = r.chat.slice(-65);
};
function begin(r,id,now){
  const bank = [...new Set(words)].filter(w=>!r.used.includes(w));
  r.choices = [];
  for(let i=0;i<3;i++){
    const index=crypto.getRandomValues(new Uint32Array(1))[0]%bank.length;
    r.choices.push(bank.splice(index,1)[0]);
  }
  Object.assign(r,{phase:'choose',artist:id,word:'',round:r.round+1,deadline:now+25000,strokes:[],board:r.board+1,winner:''});
  addChat(r,'system',nameOf(r,id)+' выбирает слово.');
}
function select(r,word,now){
  r.used=[...r.used,word].slice(-30);
  Object.assign(r,{word,choices:[],phase:'draw',deadline:now+90000});
}
function end(r,now,winner=''){
  Object.assign(r,{phase:'end',deadline:now+8500,winner,choices:[]});
  addChat(r,winner?'win':'system',winner ? nameOf(r,winner)+' угадывает! Слово: '+r.word+'.' : (r.word?'Время вышло. Слово: '+r.word+'.':'Раунд завершён.'));
}
function advance(r,now){
  const active=r.players.filter(p=>online(p,now));
  if(!active.some(p=>p.id===r.owner)) r.owner=active[0]?.id || '';
  if(r.phase==='lobby') return;
  if(active.length<2 && (r.phase!=='end' || now>=r.deadline)){
    Object.assign(r,{phase:'lobby',deadline:0,artist:'',choices:[],word:'',strokes:[],board:r.board+1});
    return;
  }
  const artist=active.some(p=>p.id===r.artist);
  if(r.phase==='choose' && artist && now>=r.deadline) select(r,r.choices[0],now);
  else if(r.phase==='draw' && artist && now>=r.deadline) end(r,now);
  else if(r.phase==='end' && active.length>=2 && now>=r.deadline){
    const index=r.players.findIndex(p=>p.id===r.artist);
    const next=[...r.players.slice(index+1),...r.players.slice(0,index+1)].find(p=>online(p,now));
    begin(r,next.id,now);
  } else if(!artist && r.phase!=='end') begin(r,active[0].id,now);
}
function view(r,id,now,ink){
  const inkEpoch=r.inkEpoch||0;
  const canAppend=ink?.board===r.board && ink.epoch===inkEpoch &&
    Number.isInteger(ink.count) && ink.count>=0 && ink.count<=r.strokes.length;
  return {
    code:r.code,me:id,owner:r.owner,artist:r.artist,phase:r.phase,round:r.round,board:r.board,deadline:r.deadline,now,
    word:r.artist===id || r.phase==='end' ? r.word : '',
    length:[...r.word].length,choices:r.artist===id ? r.choices : [],winner:r.winner,
    accepted:r.players.find(p=>p.id===id)?.requests||[],
    players:r.players.map(({id,name,score,seen})=>({id,name,score,active:online({seen},now)})),
    chat:r.chat,inkEpoch,
    ...(canAppend ? {strokesFrom:ink.count,strokes:r.strokes.slice(ink.count)} : {strokes:r.strokes})
  };
}
const cleanName=v=>typeof v==='string'?v.replace(/[\s\u0000-\u001f]+/g,' ').trim().slice(0,20):'';
const roomCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(5)), n=>alphabet[n%alphabet.length]).join('');
function validStroke(s){
  return s && typeof s.id==='string' && /^[\w-]{1,45}$/.test(s.id) && ['brush','spray','marker','eraser'].includes(s.tool)
    && typeof s.color==='string' && /^#[0-9a-f]{6}$/i.test(s.color) && Number.isInteger(s.width) && s.width>=2 && s.width<=48
    && Array.isArray(s.p) && s.p.length>=2 && s.p.length<=240 && s.p.length%2===0
    && s.p.every(v=>Number.isInteger(v) && v>=0 && v<=1000);
}
function action(r,p,b,now){
  if(b.action==='poll'){
    if(now-p.seen>=5000) p.seen=now;
    return;
  }
  p.seen=now;
  if(b.action==='leave'){p.seen=0;advance(r,now);return;}
  if(b.action==='start'){
    if(r.phase!=='lobby'||r.owner!==p.id) return err('Начать игру может создатель комнаты.');
    if(r.players.filter(p=>online(p,now)).length<2) return err('Чтобы начать, пригласите ещё одного игрока.');
    begin(r,p.id,now);
    return;
  }
  if(b.action==='choose'){
    if(r.phase!=='choose'||r.artist!==p.id||!r.choices.includes(b.word)||b.board!==r.board) return err('Выбор слова уже закрыт.');
    select(r,b.word,now);
    return;
  }
  if(b.action==='say'){
    const text=typeof b.text==='string'?b.text.trim().replace(/\s+/g,' ').slice(0,180):'';
    if(!text) return err('Введите сообщение.');
    if(r.phase==='draw' && r.artist===p.id) return err('Пока вы рисуете, чат закрыт.');
    if(now-(p.last||0)<450) return err('Подождите перед следующим сообщением.',429);
    p.last=now;
    if(r.phase==='draw' && normalize(text)===normalize(r.word)){
      p.score+=100;
      r.players.find(a=>a.id===r.artist).score+=50;
      end(r,now,p.id);
    } else addChat(r,'say',text,p.name);
    return;
  }
  if(['ink','undo','clear'].includes(b.action)){
    if(r.phase!=='draw'||r.artist!==p.id||b.board!==r.board) return err('Сейчас рисует другой игрок.');
    if(b.action==='clear') r.strokes=[];
    if(b.action==='undo'){
      const id=r.strokes.at(-1)?.id;
      r.strokes=r.strokes.filter(s=>s.id!==id);
    }
    if(b.action!=='ink') r.inkEpoch=(r.inkEpoch||0)+1;
    if(b.action==='ink'){
      if(!Array.isArray(b.strokes)||b.strokes.length>12||!b.strokes.every(validStroke)) return err('Неверные данные рисунка.');
      if(r.strokes.length+b.strokes.length>650 || JSON.stringify(r.strokes).length+JSON.stringify(b.strokes).length>110000) return err('Холст заполнен. Отмените штрих или очистите холст.');
      r.strokes.push(...b.strokes.map(({id,tool,color,width,p})=>({id,tool,color,width,p})));
    }
    return;
  }
  return err('Неизвестное действие.');
}
export async function api(request,db){
  if(request.method!=='POST') return json({error:'Метод недоступен.'},405);
  let b;
  try{
    const raw=await request.text();
    if(raw.length>26000) return json({error:'Запрос слишком большой.'},413);
    b=JSON.parse(raw);
    if(!b||typeof b!=='object'||Array.isArray(b)) throw new Error();
  }catch{return json({error:'Не удалось прочитать запрос.'},400);}
  const now=Date.now();
  if(b.action==='create'){
    const name=cleanName(b.name);
    if(!name) return json({error:'Введите имя.'},400);
    for(let i=0;i<6;i++){
      const code=roomCode(), id=uuid(), key=uuid();
      const r={code,owner:id,artist:'',word:'',choices:[],used:[],round:0,board:0,phase:'lobby',deadline:0,winner:'',players:[{id,key,name,score:0,seen:now}],chat:[],strokes:[]};
      addChat(r,'system',name+' создаёт комнату.');
      if(await db.create(code,r,now)) return json({key,room:view(r,id,now)});
    }
    return json({error:'Не удалось создать комнату. Попробуйте снова.'},503);
  }
  if(typeof b.code!=='string'||!/^[A-Z2-9]{5}$/.test(b.code)) return json({error:'Введите код из пяти символов.'},400);
  for(let i=0;i<16;i++){
    const row=await db.read(b.code);
    if(!row || row.updated<now-43200000) return json({error:'Комната не найдена или закрыта.'},404);
    const r=JSON.parse(row.state);
    let p=r.players.find(p=>p.key===b.key), result;
    if(b.action==='join'){
      if(!p){
        const name=cleanName(b.name);
        if(!name) return json({error:'Введите имя.'},400);
        if(b.key) return json({error:'Профиль в комнате истёк. Войдите заново.'},401);
        r.players=r.players.filter(p=>online(p,now)||p.id===r.artist||now-p.seen<600000).slice(-30);
        p={id:uuid(),key:uuid(),name,score:0,seen:0};
        r.players.push(p);
        addChat(r,'system',name+' входит в комнату.');
      }
      if(!online(p,now) && r.players.filter(p=>online(p,now)).length>=12) return json({error:'В комнате уже 12 игроков.'},409);
      p.seen=now;
      advance(r,now);
    }else{
      if(!p) return json({error:'Войдите в комнату снова.'},401);
      if(b.action!=='leave' && !online(p,now)){
        if(r.players.filter(p=>online(p,now)).length>=12) return json({error:'В комнате уже 12 игроков.'},409);
        p.seen=now;
      }
      advance(r,now);
      const requestId=typeof b.requestId==='string' && /^[\w-]{1,60}$/.test(b.requestId) ? b.requestId : '';
      if(!requestId || !p.requests?.includes(requestId)){
        result=action(r,p,b,now);
        if(!result && requestId && ['ink','say','undo','clear'].includes(b.action)){
          p.requests=[...(p.requests||[]),requestId].slice(-30);
        }
      }
    }
    if(result) return json({error:result.error},result.status);
    const state=JSON.stringify(r);
    let rev=row.rev;
    if(state!==row.state){
      if(!await db.write(b.code,rev,state,now)) continue;
      rev++;
    }
    return json({
      ...(b.action==='join'?{key:p.key}:{}),rev,now,
      ...(b.action==='poll' && b.rev===rev?{}:{room:view(r,p.id,now,b.ink)})
    });
  }
  return json({error:'Комната занята. Повторите действие.'},503);
}
export function memoryDB(){
  const rows=new Map();
  return {
    create(code,r,now){
      for(const [id,row] of rows) if(row.updated<now-43200000) rows.delete(id);
      if(rows.has(code)||rows.size>=1000) return false;
      rows.set(code,{state:JSON.stringify(r),rev:0,updated:now});
      return true;
    },
    read:code=>rows.get(code),
    write(code,rev,state,now){
      if(rows.get(code)?.rev!==rev) return false;
      rows.set(code,{state,rev:rev+1,updated:now});
      return true;
    }
  };
}
export function d1DB(db){
  return {
    async create(code,r,now){
      if(crypto.getRandomValues(new Uint8Array(1))[0]<8) await db.prepare('DELETE FROM rooms WHERE updated < ?').bind(now-43200000).run();
      const result=await db.prepare('INSERT OR IGNORE INTO rooms (code,state,rev,updated) VALUES (?,?,0,?)').bind(code,JSON.stringify(r),now).run();
      return result.meta.changes===1;
    },
    read:code=>db.prepare('SELECT state,rev,updated FROM rooms WHERE code=?').bind(code).first(),
    async write(code,rev,state,now){
      const result=await db.prepare('UPDATE rooms SET state=?,rev=rev+1,updated=? WHERE code=? AND rev=?').bind(state,now,code,rev).run();
      return result.meta.changes===1;
    }
  };
}

