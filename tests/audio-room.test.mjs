import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import { request } from 'node:http';
import { PassThrough } from 'node:stream';
import { audioUrl, publicAddress } from '../server/https-audio.mjs';
import test from 'node:test';
import { WebSocket } from 'ws';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createBeatroomServer } from '../server/index.mjs';

const frontend = 'https://beatroom.example';

function pcmWav() {
  const b = Buffer.alloc(48);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(4, 40);
  return b;
}
const wav = pcmWav();

test('HTTPS audio accepts public origins only and validates resolved IPv4', () => {
  for (const url of ['http://example.org/a', 'https://u:p@example.org/a', 'https://127.1/a',
    'https://localhost/a', 'https://[::1]/a', 'https://example.org:8080/a']) assert.equal(audioUrl(url), null);
  for (const ip of ['127.0.0.1', '169.254.169.254', '10.0.0.1', '192.168.0.1', '::1', '100.64.0.1'])
    assert.equal(publicAddress(ip), false);
  assert.equal(publicAddress('8.8.8.8'), true);
});

test('direct link is host-only and never included in shared state', async t => {
  const pcm = new PassThrough();
  const { room } = await setup(t, { streamProvider: null, directProvider(url) {
    assert.equal(url.search, '?key=private');
    return { pcm, completed: Promise.resolve(true), stop() { pcm.destroy(); } };
  } });
  const { join } = await room();
  const host = await join(true);
  const guest = await join();
  const cmd = { type: 'command', action: 'https', requestId: 'link', version: 0,
    audioUrl: 'https://example.org/music.mp3?key=private' };
  guest.send(cmd);
  assert.equal((await guest.take('error')).code, 'forbidden');
  host.send({ ...cmd, audioUrl: 'http://localhost/a' });
  assert.equal((await host.take('error')).code, 'invalid_audio_url');
  host.send(cmd);
  const state = (await guest.take('state')).room;
  assert.equal(state.file.direct, true);
  assert.doesNotMatch(JSON.stringify(state), /private|example.org/);
});

test('catalog persists across room server restarts and selected audio uses file player', { timeout: 8000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'beatroom-catalog-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(path.join(directory, 'Song.wav'), wav);
  await writeFile(path.join(directory, 'manifest.json'), JSON.stringify([
    { id: 'song-1', file: 'Song.wav', title: 'Sample Song', rights: 'Provided by catalog operator', youtubeId: 'abcdefghijk' },
  ]));
  const { room, server } = await setup(t, { catalogDirectory: directory });
  const { url, join } = await room();
  const base = 'http://127.0.0.1:' + server.address().port;
  const catalog = await fetch(base + '/api/catalog?youtubeId=abcdefghijk', { headers: { Origin: frontend } });
  assert.equal(catalog.status, 200);
  assert.equal((await catalog.json()).results[0].id, 'song-1');
  const host = await join(true);
  host.send({ type: 'command', action: 'catalog', catalogId: 'song-1', version: 0, requestId: 'catalog-selection' });
  const selected = (await host.next('state')).room;
  assert.equal(selected.file.id, 'song-1');
  assert.equal(selected.videoId, null);
  const sound = await fetch(url + '/song-1', { headers: { Origin: frontend } });
  assert.equal(sound.status, 200);
  assert.deepEqual(Buffer.from(await sound.arrayBuffer()), wav);
  const another = createBeatroomServer({ catalogDirectory: directory });
  t.after(() => another.close().catch(() => {}));
  another.server.listen(0, '127.0.0.1');
  await once(another.server, 'listening');
  const repeated = await fetch('http://127.0.0.1:' + another.server.address().port + '/api/catalog?q=sample');
  assert.equal((await repeated.json()).results[0].id, 'song-1');
});

test('stale readiness cannot start everyone and an old end cannot stop a new session', { timeout: 8000 }, async t => {
  let time = 100;
  const { room } = await setup(t, { now: () => time });
  const { join, put } = await room();
  const host = await join(true);
  const guest = await join(false);
  const uploaded = await put(0);
  const { room: snapshot } = await uploaded.json();
  await host.take('state');
  await guest.take('state');
  host.send({ type: 'fileReady', fileId: snapshot.file.id, ready: true });
  guest.send({ type: 'fileReady', fileId: snapshot.file.id, ready: true });
  await host.take('readiness');
  await host.take('readiness');
  time += 9000;
  host.send({ type: 'ping', id: 'fresh', t1: time });
  await host.take('pong');
  host.send({ type: 'command', action: 'play', startPolicy: 'together', version: 1, requestId: 'all' });
  assert.equal((await host.take('error')).code, 'not_ready');
  host.send({ type: 'command', action: 'play', startPolicy: 'ready', version: 1, requestId: 'some' });
  const playing = (await host.take('state')).room;
  assert.equal(playing.version, 2);
  host.send({ type: 'command', action: 'end', version: 1, requestId: 'old-end' });
  assert.equal((await host.take('error')).code, 'stale_version');
  assert.equal(playing.playing, true);
});

test('progressive stream shares one worker, preserves split frames and invalidates replaced media', async t => {
  const pcm = new PassThrough();
  let calls = 0;
  let stopped = false;
  const { room } = await setup(t, { streamProvider: () => {
    calls++;
    return { pcm, completed: Promise.resolve(true), stop() { stopped = true; pcm.destroy(); } };
  } });
  const { url, join } = await room();
  const host = await join(true);
  const guest = await join();
  await host.take('presence');
  const command = { type: 'command', action: 'stream', videoId: 'bqcPx0KRsRM', version: 0, requestId: 's' };
  guest.send(command);
  assert.equal((await guest.take('error')).code, 'forbidden');
  host.send(command);
  const selected = (await host.take('state')).room;
  assert.deepEqual((await guest.take('state')).room, selected);
  assert.equal(calls, 1);
  const root = url + '/' + selected.file.id;
  const get = part => fetch(root + '/' + part, { headers: { Origin: frontend } });
  assert.equal((await get(0)).status, 204);
  const bytes = Buffer.alloc(960004);
  bytes[95999] = 17;
  bytes[96000] = 33;
  pcm.write(bytes.subarray(0, 95999));
  pcm.write(bytes.subarray(95999, 960000));
  let manifest;
  for (let attempt = 0; attempt < 100; attempt++) {
    manifest = await (await get('manifest')).json();
    if (manifest.next >= 10) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(manifest.next, 10);
  assert.equal(manifest.endFrame, null);
  const compressed = await get('1?codec=opus');
  assert.equal(compressed.status, 200);
  const segment = Buffer.from(await compressed.arrayBuffer());
  assert.equal(segment.readUInt16LE(), 24000);
  assert.ok(segment.length < 24000);
  for (const index of [1, 0, 1]) {
    const response = await get(index);
    assert.equal(response.headers.get('access-control-allow-origin'), frontend);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(index * 96000, (index + 1) * 96000));
  }
  pcm.end(bytes.subarray(960000));
  assert.equal((await (await get('manifest')).json()).endFrame, 240001);
  assert.equal((await (await get(10)).arrayBuffer()).byteLength, 4);
  assert.equal((await get(11)).status, 416);
  host.send({ ...command, version: 1, action: 'track', requestId: 'replace' });
  await host.take('state');
  assert.equal(stopped, true);
  assert.equal((await get(1)).status, 404);
});

async function setup(t, options = {}) {
  const app = createBeatroomServer({ publicOrigin: frontend, ...options });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  t.after(() => app.close());
  const base = 'http://127.0.0.1:' + app.server.address().port;
  async function room() {
    const response = await fetch(base + '/api/rooms', { method: 'POST', headers: { origin: frontend } });
    const credentials = await response.json();
    assert.equal(response.status, 201);
    const url = base + '/api/rooms/' + credentials.roomId + '/audio';
    const headers = { Origin: frontend, Authorization: 'Bearer ' + credentials.hostToken, 'Content-Type': 'audio/wav' };
    async function put(version, body = wav, more = {}) {
      return fetch(url + '?name=Beat.wav&version=' + version, { method: 'PUT', headers: { ...headers, ...more }, body });
    }
    async function join(host = false) {
      const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws', { origin: frontend });
      const frames = on(ws, 'message');
      await once(ws, 'open');
      const send = message => ws.send(JSON.stringify(message));
      send({ type: 'join', roomId: credentials.roomId, ...(host && { hostToken: credentials.hostToken }) });
      async function next(type) {
        const item = await frames.next();
        const msg = JSON.parse(item.value[0]);
        assert.equal(msg.type, type, JSON.stringify(msg));
        return msg;
      }
      async function take(...types) {
        for (;;) {
          const item = await frames.next();
          const msg = JSON.parse(item.value[0]);
          if (types.includes(msg.type)) return msg;
        }
      }
      return { ws, next, send, take, welcome: await next('welcome') };
    }
    return { url, headers, put, join };
  }
  return { room, server: app.server };
}

test('host file upload, CORS and public bytes, independent readiness, play, rewind and source replacement', { timeout: 8000 }, async t => {
  const { room } = await setup(t);
  const { url, headers, join, put } = await room();
  const host = await join(true);
  const preflight = await fetch(url, { method: 'OPTIONS', headers: { Origin: frontend, 'Access-Control-Request-Method': 'PUT' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), frontend);
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'PUT');
  assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization/i);
  assert.equal((await put(0, wav, { Authorization: 'Bearer wrong' })).status, 403);
  assert.equal((await put(0, wav, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await put(-1)).status, 400);
  assert.equal((await put(0, Buffer.alloc(64, 0))).status, 415);
  assert.equal((await put(0, Buffer.alloc(32, 0), { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await put(0, Buffer.from('ID3arbitrary text'))).status, 415);
  assert.equal((await put(0, wav, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await put(0, wav, { 'Content-Type': 'audio/wav, text/plain' })).status, 415);

  const selected = await put(0);
  assert.equal(selected.status, 200);
  assert.equal(selected.headers.get('access-control-allow-origin'), frontend);
  const { room: snapshot } = await selected.json();
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.playing, false);
  assert.equal(snapshot.videoId, null);
  const id = snapshot.file.id;
  assert.deepEqual(snapshot.file, { id, name: 'Beat.wav', size: wav.length, mime: 'audio/wav' });
  assert.deepEqual((await host.next('state')).room, snapshot);
  assert.deepEqual(await host.next('readiness'), { type: 'readiness', fileId: id, ready: 0 });
  const download = url + '/' + id;
  const bytes = await fetch(download, { headers: { Origin: frontend } });
  assert.equal(bytes.headers.get('access-control-allow-origin'), frontend);
  assert.equal(bytes.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), wav);
  assert.equal((await fetch(download, { method: 'HEAD', headers })).headers.get('content-length'), String(wav.length));
  assert.equal((await fetch(download, { headers: { Origin: 'https://other.example' } })).status, 403);
  const stranger = await room();
  assert.equal((await fetch(stranger.url + '/' + id)).status, 404);

  host.send({ type: 'fileReady', fileId: id, ready: true });
  assert.equal((await host.next('readiness')).ready, 1);
  const guest = await join();
  assert.equal(guest.welcome.participants, 2);
  assert.equal(guest.welcome.roster.length, 2);
  await host.next('presence');
  assert.equal((await guest.next('readiness')).ready, 1);
  host.send({ type: 'command', action: 'play', version: 1, requestId: 'p', startPolicy: 'together' });
  assert.equal((await host.next('error')).code, 'not_ready');
  host.send({ type: 'command', action: 'play', version: 1, requestId: 'p2', startPolicy: 'ready' });
  const playing = (await host.next('state')).room;
  assert.equal(playing.playing, true);
  assert.deepEqual((await guest.take('state')).room, playing);
  guest.send({ type: 'fileReady', fileId: 'stale', ready: true });
  guest.send({ type: 'fileReady', fileId: id, ready: true });
  assert.equal((await host.next('readiness')).ready, 2);
  assert.equal((await guest.next('readiness')).ready, 2);
  guest.ws.close();
  await host.next('presence');
  await host.next('participantGone');
  assert.equal((await host.next('readiness')).ready, 1);
  host.send({ type: 'command', action: 'end', version: 2, requestId: 'end' });
  const ended = (await host.next('state')).room;
  assert.equal(ended.playing, false);
  assert.equal(ended.anchorMediaSec, 0);
  assert.equal(ended.version, 3);
  assert.equal(ended.file.id, id);

  const replacement = await put(3);
  assert.equal(replacement.status, 200);
  const newId = (await host.next('state')).room.file.id;
  assert.notEqual(newId, id);
  assert.deepEqual(await host.next('readiness'), { type: 'readiness', fileId: newId, ready: 0 });
  assert.equal((await fetch(download)).status, 404);
  host.send({ type: 'command', action: 'track', videoId: 'bqcPx0KRsRM', version: 4, requestId: 'track' });
  assert.equal((await host.next('state')).room.file, null);
  assert.equal((await fetch(url + '/' + newId)).status, 404);
});

test('in-flight reservations are bounded, recover after disconnects, and cannot overwrite newer state', { timeout: 8000 }, async t => {
  const { room, server } = await setup(t, { audioBudgetBytes: wav.length * 2 });
  const { put, url, headers } = await room();
  const other = await room();
  assert.equal((await put(0)).status, 200);
  async function partial() {
    const incoming = once(server, 'request');
    const req = request(url + '?version=1', { method: 'PUT', headers: { ...headers, 'Content-Length': String(wav.length) } });
    req.on('error', () => {}); // This test deliberately aborts a partial upload.
    req.write(wav.subarray(0, 12));
    const [serverReq] = await incoming;
    return { req, serverReq };
  }
  const first = await partial();
  assert.equal((await other.put(0)).status, 503);
  const disconnected = once(first.serverReq, 'close').catch(() => {}); // abort may emit ECONNRESET first
  first.req.destroy();
  await disconnected;
  assert.equal((await other.put(0)).status, 200);

  const otherHost = await other.join(true);
  await otherHost.next('readiness');
  otherHost.send({ type: 'command', action: 'track', videoId: 'bqcPx0KRsRM', version: 1, requestId: 'release' });
  await otherHost.next('state');
  const host = await (async () => {
    const ws = new WebSocket(url.replace('http:', 'ws:').replace(/\/api\/rooms\/.*$/, '/ws'), { origin: frontend });
    await once(ws, 'open');
    const frames = on(ws, 'message');
    ws.send(JSON.stringify({ type: 'join', roomId: url.split('/')[5], hostToken: headers.Authorization.slice(7) }));
    const welcome = JSON.parse((await frames.next()).value[0].toString());
    await frames.next(); // readiness
    return { ws, frames, fileId: welcome.room.file.id, version: welcome.room.version };
  })();
  const stale = await partial();
  host.ws.send(JSON.stringify({ type: 'fileReady', fileId: host.fileId, ready: true }));
  host.ws.send(JSON.stringify({ type: 'command', action: 'play', version: host.version, requestId: 'race', startPolicy: 'ready' }));
  await host.frames.next();
  const finalResponse = once(stale.req, 'response');
  stale.req.end(wav.subarray(12));
  const [conflict] = await finalResponse;
  conflict.resume();
  assert.equal(conflict.statusCode, 409);
  assert.equal((await put(1)).status, 409);
  assert.equal((await put(2, Buffer.from('abc'))).status, 415);
  assert.equal((await put(2)).status, 200);
  assert.equal((await other.put(2)).status, 200);
});

test('streams distinguish cooldown, capacity, vacant rooms and paused release', { timeout: 8000 }, async t => {
  const { room } = await setup(t, { directProvider() {
    const pcm = new PassThrough();
    return { pcm, completed: Promise.resolve(true), stop() { pcm.destroy(); } };
  } });
  const [a,b,c,d] = await Promise.all(Array.from({ length: 4 }, async () => (await room()).join(true)));
  const cmd = { type: 'command', action: 'https', requestId: 'start', version: 0,
    audioUrl: 'https://example.org/music.mp3' };
  a.send(cmd);
  await a.take('state', 'error');
  a.send({ ...cmd, version: 1, requestId: 'again' });
  assert.equal((await a.take('error')).code, 'stream_cooldown');
  b.send(cmd);
  await b.take('state', 'error');
  c.send(cmd);
  assert.equal((await c.take('error')).code, 'stream_busy');
  a.ws.close();
  await once(a.ws, 'close');
  // Client close may precede server close. Reclaim well before the 30s grace period.
  for (let attempt = 0; ; attempt++) {
    c.send(cmd);
    const result = await c.take('state', 'error');
    if (result.type === 'state') break;
    assert.equal(result.code, 'stream_busy');
    assert.ok(attempt < 20);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  b.send({ type: 'command', action: 'end', version: 1, requestId: 'end' });
  assert.equal((await b.take('state', 'error')).room.file, null);
  d.send(cmd);
  assert.equal((await d.take('state', 'error')).type, 'state');
});

test('only host edits the shared queue and selecting a track consumes one entry', {timeout:6000}, async t=>{
  const {room}=await setup(t,{directProvider(){
    const pcm=new PassThrough();
    return {pcm,completed:Promise.resolve(true),stop(){pcm.destroy();}};
  }});
  const {join}=await room();
  const a=await join(true), b=await join();
  const song={id:'sample:215753',title:'House in My Head',artist:'Josh Woodward'};
  const add={type:'queue',op:'add',tracks:[song,song]};
  b.send(add);
  assert.equal((await b.take('error')).code,'forbidden');
  a.send(add);
  const list=(await b.take('queue')).queue;
  assert.equal(list.length,2);
  const late=await join();
  assert.deepEqual(late.welcome.queue,list);
  a.send({type:'queue',op:'up',key:list[1].key});
  assert.equal((await b.take('queue')).queue[0].key,list[1].key);
  a.send({type:'command',action:'https',musicId:song.id,queueKey:list[1].key,version:0,requestId:'play'});
  assert.deepEqual((await b.take('queue')).queue,[list[0]]);
  const state=(await b.take('state')).room;
  assert.equal(state.version,1);
  assert.equal(state.file.music.title,song.title);
  assert.equal(state.file.music.url,undefined);
  a.send({type:'queue',op:'remove',key:list[0].key});
  assert.deepEqual((await b.take('queue')).queue,[]);
});

test('preloads one stream, cancels on pause and queue edits, promotes on the exact frame boundary', {timeout:8000}, async t=>{
  let time=1000;
  const streams=[];
  const {room}=await setup(t,{now:()=>time,startLeadMs:100,directProvider(){
    const pcm=new PassThrough();
    const worker={pcm,completed:Promise.resolve(true),stop(){this.stopped=true;pcm.destroy();}};
    streams.push(worker);
    pcm.end(Buffer.alloc(4*(48000*8+8367)));
    return worker;
  }});
  const {join,url}=await room();
  const h=await join(true);
  const g=await join();
  h.send({type:'command',action:'https',requestId:'load',version:0,musicId:'sample:215753'});
  const file=(await h.take('state')).room.file;
  const ready=async()=>{
    for (const c of [h,g]) c.send({type:'fileReady',fileId:file.id,ready:true});
    while ((await h.take('readiness')).ready!==2) {}
  };
  await ready();
  const add={type:'queue',op:'add',tracks:[{id:'sample:1212705',title:'Second',artist:'Artist'}]};
  h.send(add);
  h.send({type:'command',action:'play',requestId:'go',version:1});
  const start=(await h.take('state')).room;
  const first=(await h.take('state')).room.upcoming;
  assert.equal(first.anchorServerMs,start.anchorServerMs+(8+8367/48000)*1000);
  assert.equal(first.version,3);
  assert.ok((await (await fetch(url+'/'+first.file.id+'/manifest?codec=opus')).json()).next>0);
  h.send({type:'command',action:'pause',requestId:'pause',version:2});
  let paused;
  do { paused=(await h.take('state')).room; } while (paused.version<3);
  assert.equal(paused.upcoming,undefined);
  assert.equal(streams[1].stopped,true);
  assert.equal((await fetch(url+'/'+first.file.id+'/manifest')).status,404);
  time+=2000;
  h.send({type:'command',action:'play',requestId:'resume',version:3});
  await h.take('state');
  const second=(await h.take('state')).room.upcoming;
  assert.notEqual(first.file.id,second.file.id);
  h.send({type:'queue',op:'clear'});
  assert.equal((await h.take('state')).room.upcoming,undefined);
  assert.equal(streams[2].stopped,true);
  time+=1500;
  h.send(add);
  const next=(await h.take('state')).room.upcoming;
  const late=await join();
  assert.equal(late.welcome.room.upcoming.file.id,next.file.id);
  time=next.anchorServerMs+200;
  const promoted=(await h.take('state')).room;
  assert.deepEqual(promoted,next);
  assert.equal(streams[0].stopped,true);
  assert.equal(streams[3].stopped,undefined);
  assert.deepEqual((await late.take('queue')).queue,[]);
});
