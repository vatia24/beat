import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { createBeatroomServer } from '../server/index.mjs';

async function fixture(t, options = {}) {
  const app = createBeatroomServer(options);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const origin = options.publicOrigin || base;
  async function createRoom() {
    const response = await fetch(base + '/api/rooms', { method: 'POST', headers: { origin } });
    assert.equal(response.status, 201);
    return response.json();
  }
  async function connect() {
    const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws', { origin });
    const received = [];
    ws.on('message', data => received.push(JSON.parse(data.toString())));
    await once(ws, 'open');
    const next = async type => {
      const deadline = Date.now() + 1500;
      while (!received.length && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const msg = received.shift();
      assert.equal(msg?.type, type, JSON.stringify(msg));
      return msg;
    };
    return { ws, next, send: msg => ws.send(JSON.stringify(msg)) };
  }
  return { base, createRoom, connect, metrics: app.metrics };
}

test('room clock, authorization, idempotency, pause and independent late join', async t => {
  let clock = 1000;
  const { createRoom, connect } = await fixture(t, { now: () => clock });
  const { roomId, hostToken } = await createRoom();
  const host = await connect();
  const guest = await connect();
  host.send({ type: 'join', roomId, hostToken });
  const welcome = await host.next('welcome');
  assert.equal(welcome.role, 'host');
  assert.equal(welcome.room.version, 0);
  assert.equal(welcome.participants, 1);
  guest.send({ type: 'join', roomId, hostToken: 'wrong' });
  assert.equal((await guest.next('welcome')).role, 'guest');
  assert.equal((await host.next('presence')).participants, 2);

  guest.send({ type: 'ping', id: 123, t1: 9 });
  assert.deepEqual(await guest.next('pong'), { type: 'pong', id: 123, t1: 9, t2: clock, t3: clock });
  const select = { type: 'command', action: 'track', videoId: 'bqcPx0KRsRM', requestId: 'A', version: 0 };
  guest.send(select);
  assert.equal((await guest.next('error')).code, 'forbidden');
  host.send(select);
  const selected = (await host.next('state')).room;
  assert.equal(selected.videoId, select.videoId);
  assert.equal(selected.version, 1);
  assert.deepEqual((await guest.next('state')).room, selected);
  host.send(select);
  assert.deepEqual((await host.next('state')).room, selected);
  host.send({ type: 'command', action: 'play', requestId: 'B', version: 0 });
  const stale = await host.next('error');
  assert.equal(stale.code, 'stale_version');
  assert.deepEqual(stale.room, selected);

  const command = (action, version, requestId) => host.send({ type: 'command', action, version, requestId });
  command('play', 1, 'C');
  const playing = (await host.next('state')).room;
  assert.deepEqual((await guest.next('state')).room, playing);
  assert.equal(playing.anchorServerMs, clock + 3200);
  assert.equal(playing.anchorMediaSec, 0);
  assert.equal(playing.playing, true);
  assert.equal(playing.version, 2);

  clock = playing.anchorServerMs + 600_000;
  const third = await connect();
  third.send({ type: 'join', roomId });
  const midSong = await third.next('welcome');
  assert.equal(midSong.participants, 3);
  assert.deepEqual(midSong.room, playing);
  assert.equal((clock - midSong.room.anchorServerMs) / 1000, 600);
  assert.equal((await host.next('presence')).participants, 3);
  assert.equal((await guest.next('presence')).participants, 3);
  third.ws.close();
  assert.equal((await host.next('presence')).participants, 2);
  assert.equal((await guest.next('presence')).participants, 2);
  assert.equal((await host.next('participantGone')).participantId.length, 8);

  command('pause', 2, 'D');
  const paused = (await host.next('state')).room;
  assert.deepEqual((await guest.next('state')).room, paused);
  assert.equal(paused.playing, false);
  assert.equal(paused.anchorMediaSec, 600);
  command('play', 3, 'E');
  assert.equal((await host.next('state')).room.anchorMediaSec, 600);
  await guest.next('state');
  command('pause', 4, 'F'); // Cancel the scheduled start before the deadline.
  const cancelled = (await host.next('state')).room;
  assert.equal(cancelled.anchorMediaSec, 600);
  await guest.next('state');
  host.ws.close();
  assert.equal((await guest.next('presence')).participants, 1);
  const reconnected = await connect();
  reconnected.send({ type: 'join', roomId, hostToken });
  const restored = await reconnected.next('welcome');
  assert.equal(restored.role, 'host');
  assert.deepEqual(restored.room, cancelled);
});

test('static room routes, HTTPS room origin, microphone policy and missing room', async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'beatroom-static-'));
  await writeFile(path.join(folder, 'index.html'), '<title>Beatroom</title>');
  t.after(() => rm(folder, { recursive: true, force: true }));
  const origin = 'https://beatroom.example';
  const { base, createRoom, connect } = await fixture(t, { distDirectory: folder, publicOrigin: origin });
  assert.equal((await fetch(base + '/api/rooms', { method: 'POST', headers: { origin: 'https://wrong.example' } })).status, 403);
  const rejected = new WebSocket(base.replace('http:', 'ws:') + '/ws', { origin: 'https://wrong.example' });
  const [error] = await once(rejected, 'error');
  assert.match(error.message, /403/);
  assert.deepEqual(await (await fetch(base + '/healthz')).json(), { ok: true });
  const { roomId } = await createRoom();
  const page = await fetch(base + '/r/' + roomId);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('permissions-policy'), /microphone=\(\)/);
  assert.equal(page.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(await page.text(), '<title>Beatroom</title>');
  assert.equal((await fetch(base + '/assets/missing.js')).status, 404);
  const visitor = await connect();
  visitor.send({ type: 'join', roomId: 'missing' });
  assert.equal((await visitor.next('error')).code, 'room_not_found');
});

test('YouTube queue stays independent until host starts the exact head once for all clients', async t => {
  let clock = 100
  const {createRoom,connect} = await fixture(t,{now:()=>clock})
  const {roomId,hostToken}=await createRoom()
  const h=await connect(), g=await connect()
  h.send({type:'join',roomId,hostToken})
  await h.next('welcome')
  g.send({type:'join',roomId})
  await g.next('welcome')
  await h.next('presence')
  const command=(requestId,action,version,extra={})=>({type:'command',requestId,action,version,...extra})
  const both=async type=>{
    const msg=await h.next(type)
    assert.deepEqual(await g.next(type),msg)
    return msg
  }
  h.send(command('a','track',0,{videoId:'u5CVsCnxyXg'}))
  await both('state')
  h.send(command('b','play',1))
  const first=(await both('state')).room
  clock+=6000
  const item={id:'yt:XFkzRNyygfk',title:'Creep',artist:'Radiohead'}
  const add=tracks=>({type:'queue',op:'add',tracks})
  g.send(add([item]))
  assert.equal((await g.next('error')).code,'forbidden')
  h.send(add([{...item,id:'yt:illegal'}]))
  assert.equal((await h.next('error')).code,'bad_queue')
  h.send(add([item,item]))
  const {queue}=await both('queue')
  const late=await connect()
  late.send({type:'join',roomId})
  const welcome=await late.next('welcome')
  assert.deepEqual(welcome.room,first)
  assert.deepEqual(welcome.queue,queue)
  await both('presence')
  const videoId=item.id.slice(3)
  h.send(command('wrong','youtubePlay',2,{videoId,queueKey:queue[1].key}))
  assert.equal((await h.next('error')).code,'queue_changed')
  const start=command('c','youtubePlay',2,{videoId,queueKey:queue[0].key})
  g.send(start)
  assert.equal((await g.next('error')).code,'forbidden')
  h.send(start)
  assert.deepEqual((await both('queue')).queue,[queue[1]])
  const next=(await both('state')).room
  assert.equal(next.playing,true)
  assert.equal(next.videoId,videoId)
  assert.equal(next.videoTitle,item.title)
  assert.equal(next.version,3)
  assert.ok(next.anchorServerMs>clock)
  assert.equal(next.anchorMediaSec,0)
  h.send(start)
  assert.deepEqual((await h.next('state')).room,next)
  h.send(command('repeat','youtubePlay',3,{videoId,queueKey:queue[1].key}))
  assert.deepEqual((await both('queue')).queue,[])
  assert.notEqual((await both('state')).room.videoSequence,next.videoSequence)
  h.send(command('end','end',4))
  assert.equal((await both('state')).room.playing,false)
})

test('new joins respect locks, role and plan come only from the server, reconnect rotates a private ticket', async t => {
  let clock = 50;
  const { createRoom, connect, metrics } = await fixture(t, { now: () => clock });
  const { roomId, hostToken } = await createRoom();
  const join = { type: 'join', roomId };
  const host = await connect();
  host.send({ ...join, hostToken });
  const owner = await host.next('welcome');
  assert.ok(owner.access.permissions.lock);
  const guest = await connect();
  guest.send({ ...join, role: 'host', plan: 'Pro', permissions: { lock: true } });
  const g = await guest.next('welcome');
  assert.equal(g.access.plan, 'Free');
  assert.equal(g.access.capacity, 24);
  assert.ok(Object.values(g.access.permissions).every(p => !p));
  assert.ok(!JSON.stringify(await host.next('presence')).includes(g.resumeKey));
  guest.send({ type: 'lock', locked: true });
  assert.equal((await guest.next('error')).code, 'forbidden');
  guest.send({ ...join, hostToken });
  assert.equal((await guest.next('error')).code, 'already_joined');
  host.send({type: 'lock', locked:true});
  assert.equal((await guest.next('access')).locked, true);
  await host.next('access');
  const denied = async resumeKey => {
    const visitor = await connect();
    visitor.send({ ...join, resumeKey });
    assert.equal((await visitor.next('error')).code, 'room_locked');
  };
  await denied('unknown');
  const replacement = await connect();
  replacement.send({ ...join, resumeKey: g.resumeKey });
  const second = await replacement.next('welcome');
  assert.equal(second.role,'guest');
  assert.equal(second.participants,2);
  assert.deepEqual(second.room,owner.room);
  assert.notEqual(second.resumeKey,g.resumeKey);
  await host.next('presence');
  await denied(g.resumeKey);
  replacement.ws.close();
  assert.equal((await host.next('presence')).participants,1);
  await host.next('participantGone');
  clock += 119999;
  const back = await connect();
  back.send({ ...join, resumeKey: second.resumeKey });
  const third = await back.next('welcome');
  assert.equal(third.access.locked,true);
  await host.next('presence');
  back.ws.close();
  await host.next('presence');
  await host.next('participantGone');
  clock += 120001;
  await denied(third.resumeKey);
  assert.equal(metrics().resumed,2);
  assert.equal(metrics().participants,1);
  for (const secret of [roomId,hostToken,third.resumeKey]) assert.ok(!JSON.stringify(metrics()).includes(secret));
});

test('capacity reserves host access, previous guest can return even at capacity', async t => {
  const { createRoom, connect } = await fixture(t,{capacity:2});
  const { roomId, hostToken } = await createRoom();
  const join = {type:'join',roomId};
  const first = await connect();
  first.send(join);
  const {resumeKey} = await first.next('welcome');
  const extra = await connect();
  extra.send(join);
  assert.equal((await extra.next('error')).code,'room_full');
  const host = await connect();
  host.send({...join,hostToken});
  assert.equal((await host.next('welcome')).participants,2);
  const next = await connect();
  next.send({...join,resumeKey});
  assert.equal((await next.next('welcome')).participants,2);
});

test('room creation limits refill and do not block existing rooms', async t => {
  let clock = 100;
  const { base, createRoom, connect, metrics } = await fixture(t,{now:()=>clock});
  const room = await createRoom();
  for (let i=1;i<12;i++) await createRoom();
  const denied = await fetch(base+'/api/rooms',{method:'POST'});
  assert.equal(denied.status,429);
  assert.equal(denied.headers.get('retry-after'),'5');
  assert.equal((await denied.json()).retryMs,5000);
  const host = await connect();
  host.send({type:'join',...room});
  assert.equal((await host.next('welcome')).role,'host');
  clock+=5000;
  await createRoom();
  assert.equal(metrics().created,13);
  assert.equal(metrics().refused,1);
});

test('socket saturation refuses new upgrades and leaves established clients working', async t => {
  const { base, connect, metrics } = await fixture(t,{maxConnections:1});
  const existing = await connect();
  const rejected = new WebSocket(base.replace('http:','ws:')+'/ws',{origin:base});
  const [err] = await once(rejected,'error');
  assert.match(err.message,/429/);
  existing.send({type:'ping',t1:0,id:1});
  await existing.next('pong');
  assert.equal(metrics().refused,1);
});

test('per-socket burst limit closes only the noisy client', async t => {
  const { connect } = await fixture(t,{now:()=>0});
  const client = await connect();
  const healthy = await connect();
  const closed = once(client.ws,'close');
  for(let i=0;i<101;i++) client.send({type:'ping',id:i,t1:i});
  assert.equal((await closed)[0],1008);
  healthy.send({type:'ping',t1:1,id:1});
  await healthy.next('pong');
});

test('two full rooms exchange group samples independently with no cross-room commands', async t => {
  let clock = 100;
  const { createRoom, connect, metrics } = await fixture(t, { now: () => clock });
  async function fill(videoId) {
    const { roomId, hostToken } = await createRoom();
    const clients = await Promise.all(Array.from({length:24}, () => connect()));
    for (let i = 0; i < clients.length; i++) {
      clients[i].send({ type:'join', roomId, hostToken: i ? undefined : hostToken });
      const welcome = await clients[i].next('welcome');
      assert.equal(welcome.participants, i+1);
    }
    const extra = await connect();
    extra.send({ type: 'join', roomId });
    assert.equal((await extra.next('error')).code,'room_full');
    clients[0].send({type:'command', action:'youtubePlay', videoId, version:0, requestId:'start'});
    await Promise.all(clients.map(async (client, i) => {
      for(let n = i+1; n < clients.length; n++) await client.next('presence');
      assert.equal((await client.next('state')).room.videoId, videoId);
    }));
    return { clients, videoId };
  }
  const rooms = await Promise.all([fill('bqcPx0KRsRM'),fill('Qr0-7Ds79zo')]);
  clock += 3300;
  for (let round = 0; round < 10; round++) {
    const response = await Promise.all(rooms.flatMap(({clients,videoId}) => clients.map(client => {
      client.send({type:'youtubeSample',version:1, videoId, at:clock, position:(clock-3300)/1000});
      return client.next('youtubeGroup');
    })));
    if (round > 0) assert.ok(response.every(r => r.count === 24));
    clock += 100;
  }
  assert.equal(metrics().participants,48);
  assert.equal(metrics().activeRooms,2);
  assert.equal(metrics().refused,2);
});

test('recovery requires ownership, validates the entire checkpoint and cannot overwrite a live room', async t => {
  const before = await fixture(t);
  const { roomId, hostToken } = await before.createRoom();
  const { base, connect, metrics } = await fixture(t);
  const saved = {
    savedAt: Date.now(), version: 7, videoId: 'Qr0-7Ds79zo', title: 'Time', position: 34.125,
    playing: true, locked: true, queue: [{id:'yt:Qr0-7Ds79zo', title:'Time', artist:'Pink Floyd',key:'old'}],
    file: { stream:true }, cohost:true, plan:'Pro',
  };
  const restore = (body, token = hostToken) => fetch(base + '/api/rooms/' + roomId + '/restore', {
    method:'POST', headers:{Authorization:'Bearer '+token, 'Content-Type':'application/json'}, body:JSON.stringify(body)
  });
  assert.equal((await restore(saved,'a'.repeat(43))).status,403);
  for (const bad of [{savedAt:Date.now()-7*3600000},{videoId:'wrong'},{locked:1},{position:-1},
    {queue:[null]},{queue:Array(61).fill(saved.queue[0])},{version:1.1}]) {
    assert.equal((await restore({...saved,...bad})).status,400);
  }
  const results = await Promise.all([restore(saved), restore(saved)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
  assert.equal(metrics().restored,1);
  const host = await connect();
  host.send({type:'join',roomId,hostToken});
  const restored = await host.next('welcome');
  assert.equal(restored.role,'host');
  assert.equal(restored.room.playing,false);
  assert.equal(restored.room.anchorMediaSec,34.125);
  assert.equal(restored.room.version,8);
  assert.equal(restored.room.file,null);
  assert.equal(restored.queue[0].id,saved.queue[0].id);
  assert.notEqual(restored.queue[0].key,'old');
  assert.equal(restored.access.plan,'Free');
  const visitor = await connect();
  visitor.send({type:'join',roomId});
  assert.equal((await visitor.next('error')).code,'room_locked');
});

test('delegation is scoped to one connection, playback and queue operations', async t => {
  const { createRoom, connect } = await fixture(t);
  const {roomId,hostToken} = await createRoom();
  const host = await connect(), guest = await connect();
  host.send({type:'join',roomId,hostToken});
  const owner = await host.next('welcome');
  guest.send({type:'join',roomId,cohost:true,name:'  Muse  ',device:'Unknown'});
  const g = await guest.next('welcome');
  assert.equal(g.access.permissions.control,false);
  const roster = (await host.next('presence')).roster;
  assert.equal(roster[1].name,'Muse');
  assert.equal(roster[1].device,'Web');
  const member = {type:'member',op:'grant',participantId:g.participantId};
  guest.send(member);
  assert.equal((await guest.next('error')).code,'forbidden');
  host.send({...member,participantId:owner.participantId});
  assert.equal((await host.next('error')).code,'missing_member');
  host.send(member);
  assert.equal((await guest.next('permissions')).permissions.control,true);
  await host.next('presence');
  await guest.next('presence');
  for (const msg of [member,{type:'lock',locked:true},{type:'queue',op:'add',tracks:[]},
    {type:'command',action:'track'},{type:'command',action:'https'},
    {type:'command',action:'youtubePlay',videoId:'Qr0-7Ds79zo'}]) {
    guest.send(msg);
    assert.equal((await guest.next('error')).code,'forbidden');
  }
  host.send({type:'queue',op:'add',tracks:[{id:'yt:Qr0-7Ds79zo',title:'Time',artist:'Pink Floyd'}]});
  const [track] = (await guest.next('queue')).queue;
  await host.next('queue');
  guest.send({type:'command',action:'youtubePlay',videoId:'Qr0-7Ds79zo',queueKey:track.key,requestId:'go',version:0});
  for(const c of [host,guest]) {
    await c.next('queue');
    assert.equal((await c.next('state')).room.playing,true);
  }
  host.send({...member,op:'revoke'});
  assert.equal((await guest.next('permissions')).permissions.control,false);
  await guest.next('presence');
  await host.next('presence');
  guest.send({type:'command',action:'pause',requestId:'stop',version:1});
  assert.equal((await guest.next('error')).code,'forbidden');
  host.send({type:'lock',locked:true});
  await guest.next('access');
  host.send({...member,op:'remove'});
  assert.equal((await guest.next('error')).code,'removed');
  await host.next('access');
  await host.next('presence');
  const returning = await connect();
  returning.send({type:'join',roomId,resumeKey:g.resumeKey});
  assert.equal((await returning.next('error')).code,'room_locked');
});

test('party permissions, moderation, votes and versioned A/B/A/B transport', async t => {
  let at = 0;
  const {createRoom,connect} = await fixture(t,{now:()=>at});
  const {roomId,hostToken} = await createRoom();
  const host = await connect(), guest = await connect();
  host.send({type:'join',roomId,hostToken});
  await host.next('welcome');
  guest.send({type:'join',roomId});
  const welcome = await guest.next('welcome');
  assert.equal(welcome.party.suggestions,false);
  assert.equal(welcome.party.voting,false);
  await host.next('presence');
  const pair = async type => Promise.all([host.next(type),guest.next(type)]);
  const party = async (client,op,fields={}) => {
    client.send({type:'party',op,...fields});
    return pair('queue');
  };
  const A='Qr0-7Ds79zo', B='1w7OgIMMRc4', C='bqcPx0KRsRM';
  const song=id=>({id:'yt:'+id,title:id,artist:'artist'});
  for(const op of ['repeat','suggestions','voting','suggest','shuffle','accept','reject']) {
    guest.send({type:'party',op,song:song(B),enabled:true});
    assert.equal((await guest.next('error')).code,'forbidden');
  }
  await party(host,'suggestions',{enabled:true});
  const [p] = await party(guest,'suggest',{song:song(C)});
  await party(host,'reject',{key:p.party.pending[0].key});
  for (const id of [C,B]) {
    const [state]=await party(guest,'suggest',{song:song(id)});
    guest.send({type:'party',op:'suggest',song:song(id)});
    assert.equal((await guest.next('error')).code,'duplicate_song');
    await party(host,'accept',{key:state.party.pending[0].key});
  }
  const [manual]=await party(host,'voting',{enabled:true});
  at += 5000; // Refill after testing the group of denied actions.
  const key=manual.queue[1].key;
  for (let i=0;i<2;i++) {
    const [h,g]=await party(guest,'vote',{key,enabled:true});
    assert.equal(h.queue[0].id,'yt:'+B);
    assert.equal(h.queue[0].votes,1);
    assert.equal(g.queue[0].voted,true);
    assert.equal(h.queue[0].voted,false);
  }
  const [reset]=await party(host,'voting',{enabled:false});
  assert.deepEqual(reset.queue,manual.queue);
  await party(host,'voting',{enabled:true});
  await party(guest,'vote',{key,enabled:true});
  host.send({type:'command',action:'youtubePlay',videoId:A,version:0,requestId:'A'});
  await pair('state');
  guest.send({type:'command',action:'next',version:1,requestId:'blocked'});
  assert.equal((await guest.next('error')).code,'forbidden');
  let version=1;
  for(const [action,id] of [['next',B],['previous',A],['next',B]]) {
    const request={type:'command',action,version,requestId:String(version)};
    host.send(request);
    const [q]=await pair('queue');
    assert.equal(q.queue.at(-1).id,'yt:'+C);
    const [h,g]=await pair('state');
    assert.deepEqual(h.room,g.room);
    assert.equal(h.room.videoId,id);
    assert.equal(h.room.playing,true);
    assert.equal(h.room.version,++version);
    host.send(request);
    assert.deepEqual((await host.next('state')).room,h.room);
  }
});

test('room repeat restarts one, rotates all, reverses and stops without duplicate entries', async t => {
  const {createRoom,connect} = await fixture(t)
  const {roomId,hostToken} = await createRoom()
  const host = await connect(), guest = await connect()
  host.send({type:'join',roomId,hostToken})
  assert.equal((await host.next('welcome')).party.repeat,'off')
  guest.send({type:'join',roomId})
  await guest.next('welcome')
  await host.next('presence')
  const A='Qr0-7Ds79zo', B='1w7OgIMMRc4'
  let version = 0
  async function both(type) {
    const result = await host.next(type)
    assert.deepEqual(result,await guest.next(type))
    return result
  }
  async function mode(mode) {
    host.send({type:'party',op:'repeat',mode})
    assert.equal((await both('queue')).party.repeat,mode)
  }
  async function step(action,id,queue) {
    host.send({type:'command',action,version,requestId:'cmd'+version,videoId:A})
    if (queue) assert.deepEqual((await both('queue')).queue.map(s=>s.id.slice(3)),queue)
    const {room} = await both('state')
    assert.equal(room.videoId,id)
    assert.equal(room.version,++version)
    return room
  }
  await step('youtubePlay',A)
  await mode('all')
  assert.equal((await step('end',A)).videoSequence,2)
  host.send({type:'queue',op:'add',tracks:[{id:'yt:'+B,title:B,artist:''}]})
  await both('queue')
  await mode('one')
  assert.equal((await step('end',A)).history.length,0)
  await mode('all')
  await step('end',B,[A])
  await step('previous',A,[B])
  await step('next',B,[A])
  await mode('off')
  await step('end',A,[])
  assert.equal((await step('end',A)).playing,false)
})
