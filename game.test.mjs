import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {api,memoryDB} from './game.mjs';
import {sqliteDB} from './sqlite-db.mjs';

function game(t, initial=memoryDB()){
  let db=initial, now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const post=async (data,status=200)=>{
    const req=new Request('http://game.test/api/room',{method:'POST',body:JSON.stringify(data)});
    const res=await api(req,db);
    const response=await res.json();
    assert.equal(res.status,status,JSON.stringify(response));
    return response;
  };
  return {post, advance:ms=>{now+=ms;}, use:dbNext=>{db=dbNext;}};
}

async function setup(post){
  const host=await post({action:'create',name:'Ведущий'});
  const code=host.room.code;
  const call=(action,player,data={},status=200)=>post({action,code,key:player?.key,...data},status);
  const guest=await call('join',null,{name:'Игрок'});
  return {host,guest,call,code};
}

const stroke={id:'line',tool:'spray',color:'#6633aa',width:8,p:[1,3,200,300]};

test('a complete round, private word, drawing roles, duplicate requests and rotating artist',async t=>{
  const {post,advance}=game(t);
  const {host,guest,call}=await setup(post);
  await call('start',guest,{},400);
  const choosing=(await call('start',host)).room;
  const {choices,board}=choosing;
  assert.equal(new Set(choices).size,3);
  assert.deepEqual((await call('poll',guest)).room.choices,[]);
  await call('choose',guest,{word:choices[0],board},400);
  await call('choose',host,{word:choices[0],board});
  await call('ink',guest,{board,strokes:[stroke]},400);
  await call('ink',host,{board,strokes:[{...stroke,width:70}]},400);
  const ink={board,strokes:[stroke],requestId:'same-ink-request'};
  await Promise.all([call('ink',host,ink),call('ink',host,ink)]);
  const drawn=(await call('poll',guest)).room;
  assert.deepEqual(drawn.strokes,[stroke]);
  assert.equal(drawn.word,'');
  assert.equal(drawn.length,choices[0].length);
  const inkPosition={board,epoch:drawn.inkEpoch,count:drawn.strokes.length};
  const incremental=(await call('poll',guest,{ink:inkPosition})).room;
  assert.equal(incremental.strokesFrom,1);
  assert.deepEqual(incremental.strokes,[]);
  await call('undo',host,{board,requestId:'undo-one'});
  await call('ink',host,{board,strokes:[{...stroke,id:'replacement'}]});
  const reset=(await call('poll',guest,{ink:inkPosition})).room;
  assert.equal(reset.strokesFrom,undefined);
  assert.equal(reset.strokes[0].id,'replacement');
  await call('ink',host,{board,strokes:[stroke]});
  await call('clear',host,{board});
  assert.equal((await call('poll',guest)).room.strokes.length,0);
  await call('say',host,{text:choices[0]},400);
  const answer={text:choices[0].toUpperCase().replaceAll('Ё','Е')+'!',requestId:'same-guess'};
  const won=(await call('say',guest,answer)).room;
  await call('say',guest,answer);
  assert.equal(won.word,choices[0]);
  assert.deepEqual(won.players.map(p=>p.score),[50,100]);
  advance(9000);
  const next=(await call('poll',guest)).room;
  assert.equal(next.artist,guest.room.me);
  assert.equal(next.round,2);
  assert.equal(next.chat.filter(m=>m.type==='win').length,1);
});

test('enforces twelve active players including joins and old sessions',async t=>{
  const {post,advance}=game(t);
  const {host,guest,call}=await setup(post);
  const others=await Promise.all(Array.from({length:10},(_,i)=>call('join',null,{name:'Игрок '+i})));
  await call('join',null,{name:'Лишний'},409);
  await call('join',host,{name:'Ведущий'}); // A reconnect by an active player uses the same slot.
  advance(20000);
  for(const player of [host,...others]) await call('poll',player);
  advance(16000);
  await call('join',null,{name:'Замена'});
  await call('join',guest,{name:'Игрок'},409);
  await call('poll',guest,{},409);
  assert.equal((await call('poll',others[0])).room.players.filter(p=>p.active).length,12);
});

test('hands off the owner and returns to the lobby when the other player leaves',async t=>{
  const {post}=game(t);
  const {host,guest,call}=await setup(post);
  await call('start',host);
  await call('leave',host);
  const lobby=(await call('poll',guest)).room;
  assert.equal(lobby.phase,'lobby');
  assert.equal(lobby.owner,guest.room.me);
  await call('start',guest,{},400);
  const later=await call('join',null,{name:'Новый'});
  assert.equal((await call('start',guest)).room.artist,guest.room.me);
  assert.equal((await call('poll',later)).room.choices.length,0);
});

test('applies round deadlines and does not send stale snapshots',async t=>{
  const {post,advance}=game(t);
  const {host,guest,call}=await setup(post);
  const waiting=await call('poll',host);
  assert.equal((await call('poll',host,{rev:waiting.rev})).room,undefined);
  await call('start',host);
  advance(25001);
  const drawn=(await call('poll',host)).room;
  assert.equal(drawn.phase,'draw');
  assert.ok(drawn.word);
  for(let i=0;i<5;i++){
    advance(18001);
    await call('poll',guest);
    await call('poll',host);
  }
  const done=(await call('poll',guest)).room;
  assert.equal(done.phase,'end');
  assert.equal(done.word,drawn.word);
  await call('ink',host,{board:drawn.board,strokes:[stroke]},400);
});

test('SQLite retains a room, player identity and drawing across server restarts',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'krokodil-test-'));
  const filename=join(dir,'rooms.sqlite');
  let db=sqliteDB(filename);
  try{
    const {post,use}=game(t,db);
    const {host,guest,call}=await setup(post);
    const gameState=(await call('start',host)).room;
    const {board,choices}=gameState;
    await call('choose',host,{board,word:choices[0]});
    await call('ink',host,{board,strokes:[stroke]});
    db.close();
    db=sqliteDB(filename);
    use(db);
    const restored=await call('join',host,{name:'Ведущий'});
    assert.equal(restored.room.me,host.room.me);
    assert.deepEqual(restored.room.strokes,[stroke]);
    assert.equal((await call('poll',guest)).room.word,'');
    assert.equal((await call('say',guest,{text:choices[0]})).room.winner,guest.room.me);
  }finally{
    db.close();
    await rm(dir,{recursive:true,force:true});
  }
});

test('explains unavailable rooms and expired logins without creating duplicate players',async t=>{
  const {post,advance}=game(t);
  await post({action:'create',name:'\u0000'},400);
  const {host,call}=await setup(post);
  await call('join',{key:'expired-key'},{name:'Игрок'},401);
  assert.equal((await call('poll',host)).room.players.length,2);
  advance(43200001);
  await call('poll',host,{},404);
});

