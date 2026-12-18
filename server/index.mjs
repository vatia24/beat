import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { AudioRequestError, createAudioStore } from './audio-store.mjs';
import { musicLibrary, hostRecord } from './music.mjs';
import { loadCatalog } from './catalog.mjs';
import { youtubeGroup } from './youtube-group.mjs'
import { startStream, youtubePcm, httpsPcm } from './stream.mjs';
import { audioUrl } from './https-audio.mjs';

const defaultDist = fileURLToPath(new URL('../dist/', import.meta.url));
const roomRoute = /^\/r\/[a-f0-9]{12}\/?$/;
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const audioRoute = /^\/api\/rooms\/([a-f0-9]{12})\/audio(?:\/([a-zA-Z0-9_-]{1,60}))?$/;
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

function setHeaders(response) {
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Permissions-Policy', 'microphone=(), camera=()');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'no-store');
}

function respond(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

function originAllowed(request, publicOrigin) {
  const raw = request.headers.origin;
  if (!raw) return true; // Browsers send Origin on WebSocket upgrades.
  try {
    const origin = new URL(raw);
    if (!['https:', 'http:'].includes(origin.protocol) || origin.origin !== raw) return false;
    if (publicOrigin) return origin.origin === publicOrigin;
    return origin.host === request.headers.host;
  } catch {
    return false;
  }
}

function allowApi(request, response, origin, methods, headers) {
  response.setHeader('Vary', 'Origin');
  if (!originAllowed(request, origin)) {
    respond(response, 403, { error: 'origin_denied' });
    return false;
  }
  if (origin && request.headers.origin === origin) response.setHeader('Access-Control-Allow-Origin', origin);
  if (request.method === 'OPTIONS') {
    response.setHeader('Access-Control-Allow-Methods', methods.join(', '));
    response.setHeader('Access-Control-Allow-Headers', headers);
    response.writeHead(204);
    response.end();
    return false;
  }
  if (!methods.includes(request.method)) {
    respond(response, 405, { error: 'method_not_allowed' });
    return false;
  }
  return true;
}

async function sendFile(request, response, pathname, dist) {
  const page = pathname === '/' || roomRoute.test(pathname);
  const decoded = decodeURIComponent(pathname);
  if (/[\\:\0]/.test(decoded)) return respond(response, 404, { error: 'not_found' });
  const filename = page ? path.join(dist, 'index.html') : path.resolve(dist, '.' + decoded);
  if (!filename.startsWith(dist + path.sep)) return respond(response, 404, { error: 'not_found' });
  const file = await stat(filename);
  if (!file.isFile()) return respond(response, 404, { error: 'not_found' });
  const mime = contentTypes[path.extname(filename)] ?? 'application/octet-stream';
  response.setHeader('Content-Type', mime);
  response.setHeader('Content-Length', file.size);
  if (!page && /-[\w-]{8,}\.[a-z0-9]+$/i.test(filename)) {
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  }
  if (request.method === 'HEAD') return response.end();
  const stream = createReadStream(filename);
  stream.on('error', () => response.destroy());
  response.on('close', () => stream.destroy());
  stream.pipe(response);
}

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function broadcast(room, message, except) {
  for (const socket of room.members) {
    if (socket !== except) send(socket, message);
  }
}

function hostMatches(token, candidate) {
  if (typeof candidate !== 'string' || token.length !== candidate.length) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(candidate);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createBeatroomServer({
  now = () => performance.now(),
  startLeadMs = 1800,
  emptyRoomTtlMs = 6 * 60 * 60 * 1000,
  distDirectory = defaultDist,
  publicOrigin = process.env.PUBLIC_ORIGIN,
  audioBudgetBytes,
  catalogDirectory = process.env.AUDIO_CATALOG_DIR,
  streamProvider = process.env.ENABLE_YOUTUBE_STREAM === '1' ? youtubePcm : null,
  directProvider = httpsPcm,
} = {}) {
  const rooms = new Map();
  const searchRequests = new Map();
  const videoCache = new Map();
  const audioStore = createAudioStore(audioBudgetBytes);
  const catalog = loadCatalog(catalogDirectory);
  const library = musicLibrary(catalog);
  const musicRequests = new Map();
  const dist = path.resolve(distDirectory);
  const origin = publicOrigin ? new URL(publicOrigin).origin : null;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8192, perMessageDeflate: false });

  // Only one lookahead per active stream. A track's final PCM frame count
  // becomes known when the rolling encoder reaches EOF (~28 s before playback).
  function cancelNext(room) {
    const next = room.next;
    if (!next) return;
    room.next = null;
    next.audio?.release();
    if (room.state.upcoming) {
      delete room.state.upcoming;
      broadcast(room, {type:'state', room:room.state});
    }
  }

  function position(state) {
    return state.anchorMediaSec + (state.playing ? Math.max(0, now()-state.anchorServerMs)/1000 : 0);
  }

  async function prepareNext(room, item, next) {
    try {
      let music = room.browserRecord?.id === item.id ? room.browserRecord : library.lookup(item.id);
      if (!music || music.preview || /^(au|ht):/.test(item.id)) {
        if (!(await library.resolve(item.id))?.playable) return;
        music = library.lookup(item.id);
      }
      if (room.next !== next || !music) return;
      const {url, ...info} = music;
      const local = catalog.get(music.catalogId);
      if (!local && !audioUrl(url)) return;
      const file = {id:randomBytes(16).toString('hex'),stream:true,direct:true,name:music.title,
        music:info,mime:'audio/pcm',size:0};
      const upcoming = {id:room.state.id,version:room.state.version+1,videoId:null,file,
        anchorMediaSec:0,anchorServerMs:next.at,playing:true};
      const worker = local ? httpsPcm(null,createReadStream(local.location)) : directProvider(audioUrl(url));
      next.audio = startStream(worker,()=>position(room.state.file?.id===file.id ? room.state : upcoming));
      room.state.upcoming = upcoming;
      broadcast(room,{type:'state',room:room.state});
    } catch { /* A failed lookup leaves playback alone. Host can retry at EOF. */ }
  }

  function advance(room) {
    const state = room.state;
    const item = room.queue[0];
    if (room.next && (!state.playing || item?.key !== room.next.key || room.next.version !== state.version))
      cancelNext(room);
    if (!state.playing || !state.file?.stream || !item || item.id.startsWith('yt:') || !room.members.size ||
        !room.audio?.duration || room.audio.failed) return;
    const at = state.anchorServerMs + (room.audio.duration-state.anchorMediaSec)*1000;
    if (!room.next) {
      if (now() >= at || now() < (room.prepareAfter || 0)) return;
      room.prepareAfter = now()+1000;
      room.next = {key:item.key,version:state.version,at};
      void prepareNext(room,item,room.next);
      return;
    }
    if (!state.upcoming) return;
    if (room.next.audio.failed) {
      room.prepareAfter = at;
      cancelNext(room);
      return;
    }
    // Allow clients to finish rendering the old tail before retiring it.
    if (now() < at+150) return;
    room.audio.release();
    room.audio = room.next.audio;
    room.next = null;
    room.state = state.upcoming;
    room.readyMembers.clear();
    room.queue.shift();
    broadcast(room,{type:'state',room:room.state});
    broadcast(room,{type:'queue',queue:room.queue});
  }

  function releaseAudio(room) {
    cancelNext(room);
    room.prepareAfter = 0;
    clearTimeout(room.streamExpiry);
    room.audio?.release();
    room.audio = null;
    room.readyMembers.clear();
  }

  function expireStream(room) {
    releaseAudio(room);
    room.state = { ...room.state, file: null, playing: false, anchorMediaSec: 0, version: room.state.version + 1 };
  }

  function liveReadyCount(room) {
    return Array.from(room.readyMembers).filter(socket => room.members.has(socket) && now() - socket.lastSeenAt < 8000).length;
  }

  function readiness(room) {
    return { type: 'readiness', fileId: room.state.file.id, ready: liveReadyCount(room) };
  }

  function roster(room) {
    return Array.from(room.sockets.entries()).map(([socket, meta]) => ({
      participantId: meta.participantId,
      role: meta.role,
    }));
  }

  function sendHosts(room, message) {
    for (const [socket, meta] of room.sockets) {
      if (meta.role === 'host' && socket.readyState === WebSocket.OPEN) send(socket, message);
    }
  }

  const timingMethods = new Set(['timestamp', 'latency', 'unavailable']);
  const sampleStates = new Set([
    'LOADING', 'DECODING', 'LOCKED', 'INTERRUPTED', 'WAITING', 'READY', 'PAUSED',
    'SCHEDULED', 'PLAYING', 'ENDED', 'ERROR', 'BUFFERING', 'HIDDEN', 'RETRYING',
  ]);

  function validPlaybackSample(room, msg) {
    const file = room.state.file;
    if (!file || msg.fileId !== file.id || msg.version !== room.state.version) return null;
    if (!sampleStates.has(msg.state) || !timingMethods.has(msg.timingMethod)) return null;
    if (![undefined, null, 'decode', 'audio', 'clock'].includes(msg.waitFor)) return null;
    if (typeof msg.clockFresh !== 'boolean' || typeof msg.startReady !== 'boolean') return null;
    if (!Number.isFinite(msg.playbackRate) || msg.playbackRate < 0.5 || msg.playbackRate > 1.5) return null;
    if (typeof msg.manualOffsetMs !== 'number' || Math.abs(msg.manualOffsetMs) > 250) return null;
    const serverMs = msg.serverMs === null ? null : Number(msg.serverMs);
    if (serverMs !== null && !Number.isFinite(serverMs)) return null;
    const mediaSec = msg.mediaSec === null ? null : Number(msg.mediaSec);
    if (mediaSec !== null && (!Number.isFinite(mediaSec) || mediaSec < 0 || mediaSec > 86_400)) return null;
    return {
      fileId: file.id,
      version: room.state.version,
      serverMs,
      mediaSec,
      playbackRate: msg.playbackRate,
      state: msg.state,
      clockFresh: msg.clockFresh,
      timingMethod: msg.timingMethod,
      manualOffsetMs: msg.manualOffsetMs,
      startReady: msg.startReady,
      waitFor: msg.waitFor ?? null,
    };
  }

  function prune() {
    const cutoff = now() - emptyRoomTtlMs;
    for (const [id, room] of rooms) {
      if (!room.members.size && room.emptySince <= cutoff) {
        releaseAudio(room);
        rooms.delete(id);
      }
    }
  }

  const server = createServer(async (request, response) => {
    setHeaders(response);
    try {
      const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
      if (pathname === '/healthz' && (request.method === 'GET' || request.method === 'HEAD')) {
        return respond(response, 200, { ok: true });
      }
      if (pathname === '/api/music') {
        if (!allowApi(request, response, origin, ['GET'], 'Content-Type')) return;
        const q = searchParams.get('q')?.trim() || '';
        const id = searchParams.get('id');
        if (q.length > 80 || (id && id.length > 96)) return respond(response, 400, {error:'invalid_query'});
        const ip = request.socket.remoteAddress;
        const recent = (musicRequests.get(ip) || []).filter(ts=>now()-ts < 60000);
        if (recent.length >= 100) return respond(response,429,{error:'rate_limit'});
        if (musicRequests.size >= 4096) musicRequests.clear();
        musicRequests.set(ip,[...recent,now()]);
        try {
          if (!id) {
            const page = Number(searchParams.get('page') || 1);
            if (!Number.isInteger(page) || page<1 || page>50) return respond(response,400,{error:'invalid_page'});
            return respond(response,200,await library.search(q,page));
          }
          const track = await library.resolve(id);
          return respond(response,track ? 200 : 404,{track});
        } catch { return respond(response,502,{error:'unavailable'}); }
      }
      if (pathname === '/api/catalog') {
        if (!allowApi(request, response, origin, ['GET'], 'Content-Type')) return;
        const q = (searchParams.get('q') ?? '').trim().toLocaleLowerCase();
        const youtubeId = searchParams.get('youtubeId');
        if (q.length > 80 || (youtubeId && !videoIdPattern.test(youtubeId))) {
          return respond(response, 400, { error: 'invalid_query' });
        }
        return respond(response, 200, { results: Array.from(catalog.values()).filter(item =>
          (youtubeId ? item.youtubeId === youtubeId : !q || item.file.name.toLocaleLowerCase().includes(q)))
          .slice(0, 20).map(item => ({ ...item.file, youtubeId: item.youtubeId })) });
      }
      if (pathname === '/api/youtube/search') {
        if (!allowApi(request, response, origin, ['GET'], 'Content-Type')) return;
        const query = searchParams.get('q')?.trim() ?? '';
        if (query.length < 2 || query.length > 80) return respond(response, 400, { error: 'invalid_query' });
        if (!process.env.YOUTUBE_API_KEY) return respond(response, 503, { error: 'search_unavailable' });
        const musicOnly = searchParams.get('music') === '1';
        const cacheKey = Number(musicOnly)+':'+query.toLowerCase();
        const cached = videoCache.get(cacheKey);
        if (cached?.until > now()) return respond(response, 200, cached.data);
        const address = request.socket.remoteAddress ?? 'unknown';
        // Allow quick refinements while retaining the sustained quota of one search per 5s.
        const at = now();
        const prior = searchRequests.get(address) ?? { tokens: 4, at };
        const tokens = Math.min(4, prior.tokens + (at - prior.at) / 5000);
        if (tokens < 1) return respond(response, 429, {
          error: 'search_rate_limited', retryMs: Math.ceil((1 - tokens) * 5000)
        });
        if (searchRequests.size > 4096) searchRequests.clear();
        searchRequests.set(address, { tokens: tokens - 1, at });
        const params = new URLSearchParams({ part: 'snippet', type: 'video', maxResults: musicOnly ? '25' : '8', q: query,
          videoEmbeddable:'true', videoSyndicated:'true',
          ...(musicOnly ? {videoCategoryId:'10'} : {}),
          key: process.env.YOUTUBE_API_KEY });
        const upstream = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`, {
          signal: AbortSignal.timeout(8000),
        });
        if (!upstream.ok) return respond(response, 502, { error: 'search_failed' });
        const data = await upstream.json();
        const payload = { results: (data.items ?? []).filter(item =>
          /^[A-Za-z0-9_-]{11}$/.test(item.id?.videoId ?? '')).map(item => ({
          id: item.id.videoId, title: item.snippet?.title ?? '', channel: item.snippet?.channelTitle ?? '',
          thumbnail: item.snippet?.thumbnails?.default?.url ?? '',
        })) };
        if (videoCache.size >= 200) videoCache.delete(videoCache.keys().next().value);
        videoCache.set(cacheKey,{until:now()+900000,data:payload});
        return respond(response,200,payload);
      }
      if (pathname === '/api/rooms' && (request.method === 'POST' || request.method === 'OPTIONS')) {
        if (!allowApi(request, response, origin, ['POST'], 'Content-Type')) return;
        if (rooms.size >= 4096) prune();
        if (rooms.size >= 4096) return respond(response, 503, { error: 'server_busy' });
        let id;
        do { id = randomBytes(6).toString('hex'); } while (rooms.has(id));
        const hostToken = randomBytes(32).toString('base64url');
        const created = now();
        const state = { id, version: 0, videoId: null, file: null, playing: false, anchorServerMs: created, anchorMediaSec: 0 };
        rooms.set(id, { state, queue: [], hostToken, members: new Set(), readyMembers: new Set(), audio: null, seen: new Set(), emptySince: created, sockets: new Map() });
        return respond(response, 201, { roomId: id, hostToken });
      }
      const segment = /^\/api\/rooms\/([a-f0-9]{12})\/audio\/([a-f0-9]{32})\/(manifest|\d{1,8})$/.exec(pathname);
      if (segment) {
        if (!allowApi(request, response, origin, ['GET'], 'Content-Type')) return;
        const room = rooms.get(segment[1]);
        if (room?.state.upcoming?.file.id === segment[2])
          return room.next.audio.serve(response,segment[3],searchParams.get('codec')==='opus');
        if (!room?.state.file?.stream || room.state.file.id !== segment[2]) return respond(response, 404, { error: 'expired' });
        return room.audio.serve(response, segment[3], searchParams.get('codec') === 'opus');
      }
      const audioMatch = pathname.match(audioRoute);
      if (audioMatch) {
        const [, roomId, fileId] = audioMatch;
        if (!allowApi(request, response, origin, fileId ? ['GET', 'HEAD'] : ['PUT'], 'Content-Type, Authorization')) return;
        const room = rooms.get(roomId);
        if (!room) return respond(response, 404, { error: 'room_not_found' });
        if (fileId) {
          if (room.state.file?.id !== fileId || room.state.file.stream) return respond(response, 404, { error: 'file_not_found' });
          return room.audio.serve(request, response);
        }
        const bearer = /^Bearer ([A-Za-z0-9_-]+)$/i.exec(request.headers.authorization ?? '');
        if (!hostMatches(room.hostToken, bearer?.[1])) return respond(response, 403, { error: 'forbidden' });
        const rawVersion = searchParams.get('version');
        if (!rawVersion || !/^(0|[1-9]\d*)$/.test(rawVersion) || !Number.isSafeInteger(Number(rawVersion))) {
          return respond(response, 400, { error: 'invalid_version' });
        }
        const version = Number(rawVersion);
        if (room.state.version !== version) return respond(response, 409, { error: 'stale_version', room: room.state });
        const name = (searchParams.get('name') ?? '').split(/[\\/]/).pop().replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 128) || 'Audio';
        const asset = await audioStore.receive(request);
        // Commands, a competing PUT or room expiry may have intervened while reading.
        if (rooms.get(roomId) !== room || room.state.version !== version) {
          asset.release();
          return rooms.has(roomId) ? respond(response, 409, { error: 'stale_version', room: room.state }) :
            respond(response, 404, { error: 'room_not_found' });
        }
        releaseAudio(room);
        const file = { id: randomBytes(16).toString('hex'), name, size: asset.size, mime: asset.mime };
        room.audio = asset;
        room.state = { ...room.state, version: version + 1, videoId: null, file, playing: false, anchorServerMs: now(), anchorMediaSec: 0 };
        broadcast(room, { type: 'state', room: room.state });
        broadcast(room, readiness(room));
        return respond(response, 200, { room: room.state });
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return respond(response, 405, { error: 'method_not_allowed' });
      await sendFile(request, response, pathname, dist);
    } catch (err) {
      if (response.destroyed) return;
      if (response.headersSent) return response.destroy();
      if (err instanceof AudioRequestError) {
        if (!request.complete) response.setHeader('Connection', 'close');
        return respond(response, err.status, { error: err.message });
      }
      const status = err instanceof URIError || err instanceof TypeError ? 400 :
        ['ENOENT', 'ENOTDIR'].includes(err.code) ? 404 : 500;
      respond(response, status, { error: status === 404 ? 'not_found' : 'request_failed' });
    }
  });

  server.on('upgrade', (request, socket, head) => {
    if (request.url?.split('?')[0] !== '/ws' || !originAllowed(request, origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws));
  });

  wss.on('connection', socket => {
    let room;
    let role;
    socket.participantId = randomBytes(4).toString('hex');
    socket.sampleTokens = 5;
    socket.lastSampleAt = now();
    socket.lastSeenAt = now();
    socket.alive = true;
    socket.on('pong', () => { socket.alive = true; });
    socket.on('error', () => socket.terminate());
    const joinTimeout = setTimeout(() => socket.close(1008, 'Join required'), 20_000).unref();

    function fail(code, message, requestId, snapshot = false) {
      send(socket, { type: 'error', code, message, requestId, ...(snapshot && { room: room.state }) });
    }

    socket.on('message', (bytes, binary) => {
      const received = now();
      socket.lastSeenAt = received;
      let msg;
      try {
        if (!binary) msg = JSON.parse(bytes.toString());
      } catch { /* A malformed message must not affect room state. */ }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return fail('invalid_message', 'შეტყობინების ფორმატი არასწორია.');
      if (msg.type === 'ping') {
        if (!Number.isFinite(msg.t1) || !['number', 'string'].includes(typeof msg.id)) return;
        if (room?.state.file) {
          const count = liveReadyCount(room);
          if (count !== room.lastReadyCount) { room.lastReadyCount = count; broadcast(room, readiness(room)); }
        }
        return send(socket, { type: 'pong', id: msg.id, t1: msg.t1, t2: received, t3: now() });
      }
      if (msg.type === 'join') {
        const requested = rooms.get(msg.roomId);
        if (!requested) return fail('room_not_found', 'ოთახი ვერ მოიძებნა ან მისი ვადა გავიდა.');
        if (room && room !== requested) return fail('already_joined', 'ეს კავშირი უკვე სხვა ოთახშია.');
        const isNew = !room;
        room = requested;
        role = hostMatches(room.hostToken, msg.hostToken) ? 'host' : 'guest';
        clearTimeout(joinTimeout);
        room.members.add(socket);
        clearTimeout(room.streamExpiry);
        room.sockets.set(socket, { participantId: socket.participantId, role });
        send(socket, {
          type: 'welcome', queue: room.queue, streaming: !!streamProvider,
          room: room.state,
          role,
          participants: room.members.size,
          participantId: socket.participantId,
          roster: roster(room),
        });
        if (room.state.file) send(socket, readiness(room));
        if (isNew) broadcast(room, { type: 'presence', participants: room.members.size, roster: roster(room) }, socket);
        return;
      }
      if (msg.type === 'youtubeSample') {
        if (!room) return
        const result = youtubeGroup(room, socket, msg, received)
        if (result) send(socket, result)
        return
      }
      if (msg.type === 'playbackSample') {
        if (!room) return;
        const sample = validPlaybackSample(room, msg);
        if (!sample) return;
        socket.sampleTokens = Math.min(5, socket.sampleTokens + (received - socket.lastSampleAt) / 1000);
        socket.lastSampleAt = received;
        if (socket.sampleTokens < 1) return;
        socket.sampleTokens -= 1;
        const meta = room.sockets.get(socket);
        if (!meta) return;
        sendHosts(room, {
          type: 'participantSample',
          participantId: meta.participantId,
          role: meta.role,
          sample,
          receivedAt: received,
        });
        return;
      }
      if (msg.type === 'fileReady') {
        if (!room?.state.file || msg.fileId !== room.state.file.id || typeof msg.ready !== 'boolean') return;
        if (room.readyMembers.has(socket) !== msg.ready) {
          if (msg.ready) room.readyMembers.add(socket);
          else room.readyMembers.delete(socket);
          room.lastReadyCount = liveReadyCount(room);
          broadcast(room, readiness(room));
        }
        return;
      }
      if (msg.type === 'nextRecord' && role === 'host' && room?.queue[0]?.id === msg.id) {
        const record = hostRecord(msg.id,msg.record);
        if (record) {
          room.browserRecord = record;
          if (room.next && !room.next.audio) cancelNext(room);
        }
        return;
      }
      if (msg.type === 'queue') {
        if (!room || role !== 'host') return fail('forbidden','Host only','queue');
        const list = room.queue;
        const index = list.findIndex(t=>t.key === msg.key);
        if (msg.op === 'add' && Array.isArray(msg.tracks)) {
          if (msg.tracks.length + list.length > 60 || !msg.tracks.every(t=>
            typeof t?.id === 'string' && (/^yt:[a-zA-Z0-9_-]{11}$/.test(t.id) || /^(local|ov|jm|au|ia|sample|cc|net|wm|jw|sb|ht):[a-zA-Z0-9_.-]{1,80}$/.test(t.id))
            && typeof t.title === 'string' && typeof t.artist === 'string'))
            return fail('bad_queue','Invalid queue','queue');
          for (const t of msg.tracks) list.push({key:randomBytes(8).toString('hex'),id:t.id,
            title:t.title.slice(0,160),artist:t.artist.slice(0,100)});
        } else if (msg.op === 'clear') list.length = 0;
        else if (msg.op === 'remove' && index >= 0) list.splice(index,1);
        else if (msg.op === 'up' && index > 0) list.splice(index-1,0,...list.splice(index,1));
        else return;
        if (room.next && room.next.key !== list[0]?.key) {
          cancelNext(room);
          room.prepareAfter = now()+500;
        }
        return broadcast(room,{type:'queue',queue:list});
      }
      if (msg.type !== 'command') return fail('invalid_message', 'უცნობი შეტყობინებაა.');
      const { requestId, action, version, videoId } = msg;
      if (!room) return fail('not_joined', 'ჯერ ოთახში შედი.', requestId);
      if (role !== 'host') return fail('forbidden', 'ოთახის დაკვრას მასპინძელი მართავს.', requestId);
      if (typeof requestId !== 'string' || !requestId.length || requestId.length > 128) {
        return fail('invalid_command', 'ბრძანების იდენტიფიკატორი არასწორია.');
      }
      if (room.seen.has(requestId)) return send(socket, { type: 'state', room: room.state });
      const state = room.state;
      if (version !== state.version) return fail('stale_version', 'ოთახის მდგომარეობა განახლდა.', requestId, true);
      const music = msg.musicId && (library.lookup(msg.musicId) || hostRecord(msg.musicId,msg.record));
      if (msg.musicId && (!music || !(music.url || music.catalogId) ||
          action !== (music.catalogId ? 'catalog' : 'https')))
        return fail('music_unavailable','Unavailable',requestId);
      const youtube = action === 'youtubePlay';
      const head = room.queue[0];
      if (youtube && msg.queueKey && (typeof videoId !== 'string' || head?.key !== msg.queueKey || head.id !== 'yt:' + videoId))
        return fail('queue_changed','Queue changed',requestId,true);
      if (!youtube && msg.queueKey && (!music || !room.queue.some(t=>t.key===msg.queueKey && t.id===music.id)))
        return fail('music_unavailable','Queue changed',requestId);
      if (action === 'catalog' && !music) {
        const selected = catalog.get(music?.catalogId ?? msg.catalogId);
        if (!selected) return fail('catalog_not_found', 'აუდიო კატალოგში ვერ მოიძებნა.', requestId);
        releaseAudio(room);
        room.audio = selected;
        room.state = { ...state, videoId: null, file: selected.file, playing: false,
          anchorMediaSec: 0, anchorServerMs: received };
      } else if (action === 'stream' || action === 'https' || music?.catalogId) {
        const local = catalog.get(music?.catalogId);
        const direct = action === 'https' || !!local;
        const url = direct ? audioUrl(music?.url ?? msg.audioUrl) : null;
        if (direct && !local && !url) return fail('invalid_audio_url', 'Invalid HTTPS URL', requestId);
        if (!direct && (!streamProvider || typeof videoId !== 'string' || !videoIdPattern.test(videoId)))
          return fail('invalid_video', 'Invalid stream', requestId);
        if (received - (room.lastStream ?? -Infinity) < 3000)
          return fail('stream_cooldown', 'Wait three seconds', requestId);
        const others = [...rooms.values()].filter(other =>
          other !== room && other.state.file?.stream && !other.audio.failed);
        if (others.length >= 2) {
          const idle = others.find(other => !other.members.size);
          if (!idle) return fail('stream_busy', 'Stream busy', requestId);
          expireStream(idle);
        }
        room.lastStream = received;
        releaseAudio(room);
        const file = { id: randomBytes(16).toString('hex'), stream: true, direct,
          name: direct ? 'HTTPS' : 'YouTube · ' + videoId, mime: 'audio/pcm', size: 0 };
        room.state = { ...state, file, videoId: null, playing: false, anchorServerMs: received, anchorMediaSec: 0 };
        const owner = room;
        room.audio = startStream(local ? httpsPcm(null,createReadStream(local.location)) : direct ? directProvider(url) : streamProvider(videoId), () => {
          const s = owner.state;
          return s.anchorMediaSec + (s.playing ? Math.max(0, now() - s.anchorServerMs) / 1000 : 0);
        });
      } else if (action === 'track' || youtube) {
        if (typeof videoId !== 'string' || !videoIdPattern.test(videoId)) {
          return fail('invalid_video', 'ვიდეოს იდენტიფიკატორი არასწორია.', requestId);
        }
        releaseAudio(room);
        const title = msg.queueKey ? head.title : typeof msg.title === 'string' ? msg.title.slice(0,160) : '';
        room.state = { id:state.id, version:state.version, videoId, videoTitle:title,
          videoSequence:state.version+1, file:null, playing:youtube, anchorMediaSec:0,
          anchorServerMs:received + (youtube ? Math.max(startLeadMs, 3200) : 0) };
        if (msg.queueKey) {
          room.queue.shift();
          broadcast(room,{type:'queue',queue:room.queue});
        }
      } else if (action === 'end' && state.videoId && state.playing) {
        room.state = {...state,playing:false,anchorServerMs:received,anchorMediaSec:0};
      } else if (action === 'end' && state.file && (state.playing || state.file.stream)) {
        if (state.file.stream) releaseAudio(room);
        room.state = { ...state, file: state.file.stream ? null : state.file, playing: false, anchorMediaSec: 0, anchorServerMs: received };
      } else if (action === 'play' || action === 'pause') {
        if (!state.videoId && !state.file) return fail('no_track', 'ჯერ აირჩიე ტრეკი.', requestId);
        const playing = action === 'play';
        if (state.playing === playing) return fail('no_change', 'ოთახი უკვე ამ მდგომარეობაშია.', requestId, true);
        if (playing && state.file) {
          const mode = msg.startPolicy === 'ready' ? 'ready' : 'together';
          if (mode === 'together' && liveReadyCount(room) < room.members.size) {
            return fail('not_ready', 'ყველა დაკავშირებული ტელეფონი ჯერ არ არის მზად.', requestId, true);
          }
          if (mode === 'ready' && liveReadyCount(room) < 1) {
            return fail('not_ready', 'არც ერთი მზად ტელეფონი არ არის.', requestId, true);
          }
        }
        cancelNext(room);
        const elapsed = state.playing ? Math.max(0, received - state.anchorServerMs) / 1000 : 0;
        room.state = { ...state, playing, anchorMediaSec: state.anchorMediaSec + elapsed,
          anchorServerMs: received + (playing ? (state.videoId && !state.anchorMediaSec ? Math.max(3200,startLeadMs) : startLeadMs) : 0) };
      } else {
        return fail('invalid_command', 'უცნობი ბრძანებაა.', requestId);
      }
      if (music) {
        const {url, ...info} = music;
        room.state.file = {...room.state.file, name:music.title, music:info};
        if (msg.queueKey) {
          room.queue = room.queue.filter(t=>t.key!==msg.queueKey);
          broadcast(room,{type:'queue',queue:room.queue});
        }
      }
      room.state.version++;
      room.seen.add(requestId);
      if (room.seen.size > 256) room.seen.delete(room.seen.values().next().value);
      broadcast(room, { type: 'state', room: room.state });
      if (action === 'catalog') broadcast(room, readiness(room));
    });

    socket.on('close', () => {
      clearTimeout(joinTimeout);
      if (!room) return;
      const meta = room.sockets.get(socket);
      room.sockets.delete(socket);
      room.members.delete(socket);
      if (!room.members.size) {
        room.emptySince = now();
        if (room.state.file?.stream) room.streamExpiry = setTimeout(() => {
          if (room.members.size || !room.state.file?.stream) return;
          expireStream(room);
        }, 30000).unref();
      }
      broadcast(room, { type: 'presence', participants: room.members.size, roster: roster(room) });
      if (meta) sendHosts(room, { type: 'participantGone', participantId: meta.participantId });
      if (room.readyMembers.delete(socket) && room.state.file) broadcast(room, readiness(room));
    });
  });

  const transitions = setInterval(()=>{
    for (const room of rooms.values()) if (room.next || room.state.file?.stream) advance(room);
  },100).unref();
  const sweep = setInterval(() => {
    prune();
    for (const ws of wss.clients) {
      if (!ws.alive) ws.terminate();
      else {
        ws.alive = false;
        ws.ping();
      }
    }
  }, 30_000).unref();

  function close() {
    clearInterval(transitions);
    clearInterval(sweep);
    for (const room of rooms.values()) releaseAudio(room);
    rooms.clear();
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    const done = new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    server.closeAllConnections();
    return done;
  }
  return { server, close };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const { server, close } = createBeatroomServer();
  const port = Number(process.env.PORT || 3000);
  server.listen(port, process.env.HOST || '0.0.0.0', () => {
    console.log(`Beatroom listening on port ${server.address().port}`);
  });
  process.once('SIGTERM', () => { void close(); });
  process.once('SIGINT', () => { void close(); });
}
