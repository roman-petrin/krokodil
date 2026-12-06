'use strict';
const $=id=>document.getElementById(id);
const canvas=$('canvas'), ctx=canvas.getContext('2d');
const committed=document.createElement('canvas');
committed.width=canvas.width;
committed.height=canvas.height;
const committedCtx=committed.getContext('2d');
const palette=['#29213a','#8d53de','#e4538b','#ef5453','#ff9c50','#ffcd52','#7bb434','#1c9b78','#3197e9','#87543d'];
const colorNames=['Чернильный','Фиолетовый','Розовый','Красный','Оранжевый','Жёлтый','Зелёный','Бирюзовый','Голубой','Коричневый'];
let room, key, revision=-1, clockOffset=0, session=0, busy=false, chain=Promise.resolve();
let active, queue=[], pendingInk, nextInkAttempt=0, selectedTool='brush', color=palette[0];
let savedInk=[], savedBoard=-1;
let overlayKey='', playersKey='', messagesKey='', boardKey='', toastTimer;
const requestId=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const safeStorage = {
  get(name){try{return sessionStorage.getItem(name);}catch{return null;}},
  set(name,value){try{sessionStorage.setItem(name,value);}catch{}},
  remove(name){try{sessionStorage.removeItem(name);}catch{}}
};
const elem=(tag,label,cls)=>{
  const el=document.createElement(tag);
  if(label) el.textContent=label;
  if(cls) el.className=cls;
  return el;
};
const image=$('mascot');
image.addEventListener('load',()=>image.classList.add('loaded'));
if(image.complete && image.naturalWidth) image.classList.add('loaded');
$('rules').onclick=()=>$('rules-dialog').showModal();
$('rules-dialog').addEventListener('click', e=>{if(e.target===$('rules-dialog')) $('rules-dialog').close();});
function toast(message){
  const el=$('toast');
  el.textContent=message;
  el.hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{el.hidden=true;},3300);
}
async function request(data){
  let response, body;
  try {
    response=await fetch('/api/room',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(7000)});
    body=await response.json();
  }catch {
    throw Object.assign(new Error('Связь потеряна. Проверяем подключение…'),{network:true});
  }
  if(!response.ok) throw Object.assign(new Error(body.error||'Запрос не выполнен.'),{
    status:response.status, network:[502,503,504].includes(response.status)
  });
  return body;
}
function inviteCode(){
  return (new URL(location.href).searchParams.get('room')||'').toUpperCase().replace(/[^A-Z2-9]/g,'').slice(0,5);
}
const initialCode=inviteCode();
$('code').value=initialCode;
$('name').value=safeStorage.get('krokodil.name')||'';
for(const id of ['name','code']) $(id).addEventListener('keydown',event=>{
  if(event.key!=='Enter'||event.isComposing||!$('code').value.trim()) return;
  event.preventDefault();
  const join=$('entryform').querySelector('button[value="join"]');
  if(!join.disabled) $('entryform').requestSubmit(join);
});
$('entryform').addEventListener('submit',async e=>{
  e.preventDefault();
  const submitters=$('entryform').querySelectorAll('button');
  submitters.forEach(b=>{b.disabled=true;});
  const error=$('entryerror');
  error.hidden=true;
  try {
    const action=e.submitter?.value||($('code').value.trim()?'join':'create');
    await enter(action,$('code').value.trim().toUpperCase(),$('name').value);
  }catch(ex){error.textContent=ex.message;error.hidden=false;}
  finally{submitters.forEach(b=>{b.disabled=false;});}
});
async function enter(action,code,name,existing){
  const result=await request({action,code,name,key:existing});
  session++;
  key=result.key;
  revision=result.rev??0;
  clockOffset=result.room.now-Date.now();
  safeStorage.set('krokodil.current',JSON.stringify({code:result.room.code,key}));
  if(name) safeStorage.set('krokodil.name',name.trim());
  const url=new URL(location.href);
  url.searchParams.set('room',result.room.code);
  history.replaceState(null,'',url);
  $('lobby').hidden=true;
  $('room').hidden=false;
  $('connection').textContent='';
  room=result.room;
  render(true);
}
try{
  const previous=JSON.parse(safeStorage.get('krokodil.current')||'null');
  if(previous?.code===initialCode){
    const buttons=$('entryform').querySelectorAll('button');
    buttons.forEach(button=>{button.disabled=true;});
    enter('join',previous.code,$('name').value,previous.key).catch(error=>{
      if(error.status===401||error.status===404) safeStorage.remove('krokodil.current');
      $('entryerror').textContent=error.message;
      $('entryerror').hidden=false;
    }).finally(()=>{buttons.forEach(button=>{button.disabled=false;});});
  }
}catch{}
function exit(){
  session++;
  key=null;
  room=null;
  active=null;
  queue=[];
  pendingInk=null;
  nextInkAttempt=0;
  overlayKey=playersKey=messagesKey=boardKey='';
  safeStorage.remove('krokodil.current');
  const url=new URL(location.href);
  url.searchParams.delete('room');
  history.replaceState(null,'',url);
  $('code').value='';
  $('room').hidden=true;
  $('lobby').hidden=false;
}
$('leave').onclick=()=>{send('leave',{},false).catch(()=>{});exit();};
$('copy').onclick=async()=>{
  const lanOrigin=document.querySelector('meta[name="lan-origin"]')?.content;
  const url=new URL('/',lanOrigin||location.origin);
  url.searchParams.set('room',room.code);
  try {await navigator.clipboard.writeText(url.href);toast('Ссылка скопирована');}
  catch {window.prompt('Ссылка для приглашения',url.href);}
};
function send(action,params={},displayError=true){
  if(!room) return Promise.resolve();
  const currentSession=session;
  const command={action,key,code:room.code,...params};
  const retry=['say','undo','clear'].includes(action);
  if(retry) command.requestId=requestId();
  const job=chain.then(async()=>{
    if(currentSession!==session && action!=='leave') return;
    busy=true;
    try {
      if(action==='poll') command.rev=revision;
      command.ink={board:room.board,epoch:room.inkEpoch,count:room.strokes.length};
      let answer;
      try {answer=await request(command);}
      catch(error){
        if(!retry||!error.network||currentSession!==session) throw error;
        answer=await request(command);
      }
      if(currentSession!==session || !room) return;
      if(action==='ink' && pendingInk?.id===command.requestId) pendingInk=null;
      $('connection').textContent='';
      revision=answer.rev??revision;
      clockOffset=(answer.now??answer.room?.now??Date.now())-Date.now();
      if(answer.room){
        if(answer.room.strokesFrom!==undefined){
          answer.room.strokes=room.strokes.slice(0,answer.room.strokesFrom).concat(answer.room.strokes);
        }
        if(pendingInk && answer.room.accepted?.includes(pendingInk.id)) pendingInk=null;
        if(answer.room.board!==room.board || answer.room.phase!==room.phase || answer.room.artist!==room.artist){
          queue=[];
          active=null;
          pendingInk=null;
          nextInkAttempt=0;
        }
        room=answer.room;
        render();
      }
    }catch(ex){
      if(currentSession===session && room){
        if(ex.network) {
          $('connection').textContent='Переподключение…';
        }else if([404,401,409].includes(ex.status)){
          const code=room.code;
          exit();
          $('code').value=code;
          $('entryerror').textContent=ex.message;
          $('entryerror').hidden=false;
        }else if(displayError) toast(ex.message);
      }
      throw ex;
    }finally{busy=false;}
  });
  chain=job.catch(()=>{});
  return job;
}
setInterval(()=>{
  if(room && !busy && !pendingInk?.sending) send('poll',{},false).catch(()=>{});
},850);
function canDraw(){return room?.phase==='draw'&&room.artist===room.me;}
function roundTimer(){
  if(!room) return;
  const el=$('timer');
  el.hidden=!room.deadline;
  const time=Math.max(0,Math.ceil((room.deadline-Date.now()-clockOffset)/1000));
  el.textContent=Math.floor(time/60)+':'+String(time%60).padStart(2,'0');
  el.classList.toggle('urgent',time<=10);
}
setInterval(roundTimer,200);
function drawOverlay(isArtist){
  const overlay=$('overlay');
  const fingerprint=JSON.stringify([room.board,room.phase,room.owner,room.word,room.artist,room.players.filter(p=>p.active).length]);
  if(fingerprint===overlayKey) return;
  overlayKey=fingerprint;
  overlay.replaceChildren();
  overlay.hidden=room.phase==='draw'||room.phase==='end';
  if(overlay.hidden) return;
  overlay.append(elem('div',room.phase==='choose'?'▤':'✎','entry-icon'));
  if(room.phase==='lobby'){
    overlay.append(elem('h2','Ждём игроков'));
    overlay.append(elem('p','Поделись ссылкой. Для игры нужны хотя бы двое.'));
    if(room.owner===room.me){
      const start=elem('button','Начать игру','primary');
      start.disabled=room.players.filter(p=>p.active).length<2;
      start.onclick=()=>send('start').catch(()=>{});
      overlay.append(start);
    }
  }else if(isArtist){
    overlay.append(elem('h2','Что рисуем?'));
    const options=elem('div','','words');
    for(const word of room.choices){
      const button=elem('button',word,'secondary');
      button.onclick=()=>send('choose',{word,board:room.board}).catch(()=>{});
      options.append(button);
    }
    overlay.append(options);
  }else {
    overlay.append(elem('h2','Ведущий выбирает слово'));
  }
}
function render(force=false){
  const isArtist=room.artist===room.me;
  const player=room.players.find(p=>p.id===room.artist);
  $('roomcode').textContent=room.code;
  $('round').textContent=room.round?'Раунд '+room.round:'Лобби';
  const titles={lobby:'Ожидание игроков',choose:isArtist?'Выбери слово':(player?.name||'Ведущий')+' выбирает',
    draw:isArtist?'Твоё слово: '+room.word:'Рисует '+(player?.name||'ведущий')+' · Букв: '+room.length,
    end:'Слово: '+room.word};
  $('round-title').textContent=titles[room.phase];
  $('tools').hidden=!canDraw();
  canvas.classList.toggle('writable',canDraw());
  $('message').disabled=isArtist&&room.phase==='draw';
  $('message').placeholder=$('message').disabled?'Ты сейчас рисуешь':room.phase==='draw'?'Твоя догадка…':'Сообщение…';
  $('chatform').querySelector('button').disabled=$('message').disabled;
  drawOverlay(isArtist);
  roundTimer();
  const playersStamp=JSON.stringify([room.artist,room.players]);
  if(force||playersStamp!==playersKey){
    playersKey=playersStamp;
    $('count').textContent=room.players.filter(p=>p.active).length+'/12';
    $('players').replaceChildren(...room.players.map((p,i)=>{
      const item=elem('li','',p.active?'':'offline');
      const icon=elem('span',p.name[0].toUpperCase(),'avatar');
      icon.style.background=['#d8fa70','#bd9afe','#ffc497','#9bdeff'][i%4];
      const name=elem('span',p.name+(p.id===room.me?' (ты)':'')+(p.id===room.artist?' ✎':''),'player-name');
      name.title=p.name;
      item.append(icon,name,elem('span',String(p.score),'points'));
      return item;
    }));
  }
  const last=room.chat.at(-1)?.id||'';
  if(force||last!==messagesKey){
    messagesKey=last;
    const area=$('messages');
    const pinned=area.scrollHeight-area.clientHeight-area.scrollTop<45;
    area.replaceChildren(...room.chat.map(m=>{
      const p=elem('p','',m.type);
      if(m.by) p.append(elem('strong',m.by+' '));
      p.append(document.createTextNode(m.text));
      return p;
    }));
    if(pinned||force) area.scrollTop=area.scrollHeight;
  }
  const stamp=JSON.stringify([room.board,room.strokes]);
  if(force||stamp!==boardKey){
    boardKey=stamp;
    const append=room.board===savedBoard && savedInk.length<=room.strokes.length &&
      savedInk.every((stroke,index)=>JSON.stringify(stroke)===JSON.stringify(room.strokes[index]));
    if(!append) committedCtx.clearRect(0,0,canvas.width,canvas.height);
    for(let i=append?savedInk.length:0;i<room.strokes.length;i++) applyStroke(room.strokes[i],committedCtx);
    savedBoard=room.board;
    savedInk=room.strokes;
    paint();
  }
}
$('chatform').addEventListener('submit',e=>{
  e.preventDefault();
  const input=$('message'), value=input.value.trim();
  if(!value || input.disabled) return;
  input.value='';
  send('say',{text:value}).catch(ex=>{if(!input.value && (ex.network||ex.status===429)) input.value=value;});
});
for(const [i,swatch] of palette.entries()){
  const button=elem('button','','swatch'+(i===0?' active':''));
  button.style.background=swatch;
  button.setAttribute('aria-label',colorNames[i]);
  button.setAttribute('aria-pressed',String(i===0));
  button.title=colorNames[i];
  button.onclick=()=>chooseColor(swatch,button);
  $('palette').append(button);
}
const custom=elem('input');
custom.type='color';custom.id='custom-color';custom.value='#ae58ec';
custom.setAttribute('aria-label','Другой цвет');custom.title='Другой цвет';
custom.addEventListener('input',()=>chooseColor(custom.value));
$('palette').append(custom);
function chooseColor(value,button){
  color=value;
  for(const s of $('palette').querySelectorAll('button')){
    s.classList.toggle('active',s===button);
    s.setAttribute('aria-pressed',String(s===button));
  }
  if(selectedTool==='eraser') chooseTool('brush');
}
function chooseTool(value){
  selectedTool=value;
  document.querySelectorAll('[data-tool]').forEach(el=>{
    const current=el.dataset.tool===value;
    el.classList.toggle('active',current);
    el.setAttribute('aria-pressed',String(current));
  });
}
document.querySelectorAll('[data-tool]').forEach(el=>{el.onclick=()=>chooseTool(el.dataset.tool);});
$('width').oninput=()=>{$('widthout').value=$('width').value;};
function applyStroke(stroke,ctx){
  const {p,tool,width,color}=stroke;
  const yScale=canvas.height/1000;
  ctx.save();
  ctx.globalCompositeOperation=tool==='eraser'?'destination-out':'source-over';
  ctx.strokeStyle=color;
  ctx.fillStyle=color;
  if(tool==='spray'){
    for(let i=0;i<p.length;i+=2){
      const x=p[i], y=p[i+1]*yScale;
      const previousX=p[Math.max(0,i-2)], previousY=p[Math.max(1,i-1)]*yScale;
      const steps=Math.max(1,Math.ceil(Math.hypot(x-previousX,y-previousY)/8));
      for(let step=1;step<=steps;step++){
        const sx=previousX+(x-previousX)*step/steps, sy=previousY+(y-previousY)*step/steps;
        let seed=(Math.round(sx)*73856093^Math.round(sy)*19349663)>>>0;
        ctx.globalAlpha=.5;
        for(let n=0;n<11;n++){
          seed=(Math.imul(seed,1664525)+1013904223)>>>0;
          const angle=(seed%360)*Math.PI/180;
          const radius=(seed%263)/263*Math.max(5,width*.8);
          ctx.fillRect(sx+Math.cos(angle)*radius,sy+Math.sin(angle)*radius,Math.max(1,width/22),Math.max(1,width/22));
        }
      }
    }
  }else{
    ctx.globalAlpha=tool==='marker'?.58:1;
    ctx.lineWidth=tool==='marker'?width*1.45:width;
    ctx.lineJoin='round';ctx.lineCap='round';
    ctx.beginPath();
    ctx.moveTo(p[0],p[1]*yScale);
    if(p.length===2) ctx.lineTo(p[0]+.01,p[1]*yScale);
    for(let i=2;i<p.length;i+=2)ctx.lineTo(p[i],p[i+1]*yScale);
    ctx.stroke();
  }
  ctx.restore();
}
function paint(){
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(committed,0,0);
  for(const stroke of pendingInk?.strokes||[]) applyStroke(stroke,ctx);
  for(const stroke of queue) applyStroke(stroke,ctx);
  if(active?.dirty) applyStroke(active.stroke,ctx);
}
function point(e){
  const rect=canvas.getBoundingClientRect();
  const limit=n=>Math.round(Math.max(0,Math.min(1000,n)));
  return [limit((e.clientX-rect.left)/rect.width*1000),limit((e.clientY-rect.top)/rect.height*1000)];
}
function checkpoint(final=false){
  if(!active) return;
  const p=active.stroke.p;
  if(queue.length>=96){
    if(final) active=null;
    return;
  }
  if(active.dirty){
    queue.push({...active.stroke,p:[...p]});
    active.dirty=false;
  }
  if(final) active=null;
  else active.stroke.p=p.slice(-2);
}
let paintFrame=0;
function paintSoon(){
  if(!paintFrame) paintFrame=requestAnimationFrame(()=>{paintFrame=0;paint();});
}
canvas.addEventListener('pointerdown',e=>{
  if(!canDraw()||e.button!==0||active||queue.length>=96)return;
  canvas.setPointerCapture(e.pointerId);
  const id=requestId();
  active={pointer:e.pointerId,dirty:true,stroke:{id,tool:selectedTool,width:Number($('width').value),color,p:point(e)}};
  paintSoon();
});
canvas.addEventListener('pointermove',e=>{
  if(active?.pointer!==e.pointerId)return;
  const [x,y]=point(e), p=active.stroke.p;
  if(p.length>=238 && queue.length>=96) return;
  if(Math.hypot(x-p.at(-2),y-p.at(-1))<2) return;
  p.push(x,y);
  active.dirty=true;
  if(p.length>=238) checkpoint();
  paintSoon();
});
for(const event of ['pointerup','pointercancel','lostpointercapture']){
  canvas.addEventListener(event,e=>{if(active?.pointer===e.pointerId){checkpoint(true);paintSoon();flush();}});
}
function flush(){
  if(!canDraw()||busy||pendingInk?.sending||Date.now()<nextInkAttempt) return;
  checkpoint();
  if(!pendingInk){
    if(!queue.length)return;
    pendingInk={id:requestId(),strokes:queue.splice(0,12),attempts:0};
  }
  const batch=pendingInk, current=session;
  batch.sending=true;
  send('ink',{strokes:batch.strokes,board:room.board,requestId:batch.id})
    .catch(error=>{
      if(pendingInk!==batch) return;
      if(error.network && ++batch.attempts<8){
        nextInkAttempt=Date.now()+Math.min(3000,350*2**batch.attempts);
      }else{
        pendingInk=null;
        if(error.network) toast('Часть рисунка не передалась. Проверь подключение.');
      }
    }).finally(()=>{
      batch.sending=false;
      if(current===session) paint();
    });
}
setInterval(flush,190);
async function edit(action){
  if(!canDraw())return;
  checkpoint(true);
  const current=session,board=room.board;
  while((pendingInk||queue.length)&&current===session&&canDraw()&&board===room.board){
    flush();
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  if(current===session && canDraw() && board===room.board) send(action,{board}).catch(()=>{});
}
$('undo').onclick=()=>edit('undo');
$('clear').onclick=()=>edit('clear');

