import { randomBytes, timingSafeEqual } from 'node:crypto';
import { accountApi, database, maintain } from './accounts.mjs';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { AudioRequestError, createAudioStore } from './audio-store.mjs';
import { youtubeGroup, suspendYoutube, startupExtension } from './youtube-group.mjs'
import { startStream, httpsPcm } from './stream.mjs';
import { audioUrl } from './https-audio.mjs';
import { beta, clientKey, limiter, permissions, displayName } from './access.mjs';
import { newRoom, roomAddress, readSnapshot } from './recovery.mjs';
import { forgetTrack, forgetVotes, partyAction, queueView, track, upcoming } from './party.mjs';

const defaultDist = fileURLToPath(new URL('../dist/', import.meta.url));
const roomRoute = /^\/r\/[a-f0-9]{12}(?:[a-f0-9]{20})?\/?$/;
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const audioRoute = /^\/api\/rooms\/([a-f0-9]{32})\/audio(?:\/([a-zA-Z0-9_-]{1,60}))?$/;
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
};

function setHeaders(response) {
  response.setHeader('X-Frame-Options','DENY');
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
  const page = ['/', '/privacy', '/terms'].includes(pathname) || roomRoute.test(pathname);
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
  if (socket.bufferedAmount > 1024 * 1024) return socket.terminate();
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function broadcast(room, message, except) {
  for (const socket of room.members) {
    if (socket !== except) send(socket, message);
  }
}

function publishQueue(room) {
  for (const client of room.members) send(client, {type:'queue', ...queueView(room, client)});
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
  directProvider = httpsPcm,
  capacity = beta.capacity,
  maxConnections = 512,
  accounts = {}, betaCode = '',
} = {}) {
  if (!Number.isInteger(capacity) || capacity < 2) throw new Error('Invalid room capacity');
  const createLimit = limiter(12, 5000);
  const upgradeLimit = limiter(96, 250);
  const totals = { created: 0, restored: 0, refused: 0, resumed: 0, serverErrors: 0, streamBusy: 0 };
  const rooms = new Map();
  const searchRequests = new Map();
  const videoCache = new Map();
  const audioStore = createAudioStore(audioBudgetBytes);
  const dist = path.resolve(distDirectory);
  const origin = publicOrigin ? new URL(publicOrigin).origin : null;
  const account = accountApi({...accounts, origin, closed:!!betaCode});
  const eventLimit = limiter(12, 5000);
  const events = {clientError:0,playerError:0,paired:0,groupStarts:0};
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8192, perMessageDeflate: false });

  function metrics() {
    let activeRooms = 0, streams = 0, participants = 0;
    for (const room of rooms.values()) {
      if (room.members.size) activeRooms++;
      participants += room.members.size;
      if (room.state.file?.stream && !room.audio?.failed) streams++;
    }
    return { ...totals, ...events, activeRooms, retainedRooms: rooms.size, participants, streams,
      sockets: wss.clients.size, ...audioStore.usage(), rssBytes: process.memoryUsage().rss };
  }

  function releaseAudio(room) {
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
      name: meta.name,
      device: meta.device,
      cohost: meta.cohost,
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
      for (const [key, until] of room.returning) if (until <= now()) room.returning.delete(key);
      if (!room.members.size && room.emptySince <= cutoff) {
        releaseAudio(room);
        rooms.delete(id);
      }
    }
  }

  const server = createServer(async (request, response) => {
    setHeaders(response);
    response.on('finish', () => { if (response.statusCode >= 500) totals.serverErrors++; });
    try {
      const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
      if (pathname === '/api/account') return await account(request,response,(status,value)=>respond(response,status,value));
      if (pathname === '/api/event') {
        if (!allowApi(request,response,origin,['POST'],'Content-Type')) return;
        const kind = searchParams.get('kind');
        if (!['clientError','playerError'].includes(kind)) return respond(response,400,{error:'unknown_event'});
        if (eventLimit(clientKey(request),now())) return respond(response,429,{error:'busy'});
        events[kind]++;
        return respond(response,200,{ok:true});
      }
      if (pathname === '/healthz' && (request.method === 'GET' || request.method === 'HEAD')) {
        return respond(response, 200, { ok: true });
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
        const address = clientKey(request);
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
      const restore = /^\/api\/rooms\/([a-f0-9]{32})\/restore$/.exec(pathname);
      if ((restore || pathname === '/api/rooms') && (request.method === 'POST' || request.method === 'OPTIONS')) {
        const allowedHeaders = 'Content-Type' + (restore ? ', Authorization' : '') + (betaCode ? ', X-Beatroom-Beta' : '');
        if (!allowApi(request, response, origin, ['POST'], allowedHeaders)) return;
        const retryMs = createLimit(clientKey(request), now());
        if (retryMs) {
          totals.refused++;
          response.setHeader('Retry-After', Math.ceil(retryMs / 1000));
          return respond(response, 429, { error: 'room_rate_limited', retryMs });
        }
        if (betaCode && !hostMatches(betaCode,request.headers['x-beatroom-beta'])) return respond(response,403,{error:'beta_code'});
        if (rooms.size >= 4096) prune();
        if (rooms.size >= 4096) return respond(response, 503, { error: 'server_busy' });
        const hostToken = restore ? /^Bearer ([\w-]{43})$/.exec(request.headers.authorization ?? '')?.[1]
          : randomBytes(32).toString('base64url');
        if (!hostToken || (restore && roomAddress(hostToken) !== restore[1])) return respond(response,403,{error:'forbidden'});
        const saved = restore ? await readSnapshot(request) : undefined;
        if (restore && !saved) return respond(response,400,{error:'invalid_snapshot'});
        const room = newRoom(hostToken, now(), saved);
        if (!room) return respond(response,400,{error:'invalid_snapshot'});
        const id = room.state.id;
        // A concurrent reconnect must never replace an active room.
        if (rooms.has(id)) return respond(response,409,{error:'already_exists'});
        if (rooms.size >= 4096) return respond(response,503,{error:'server_busy'});
        rooms.set(id,room);
        if (restore) totals.restored++; else totals.created++;
        return respond(response,201,restore ? {roomId:id} : {roomId:id,hostToken});
      }
      const segment = /^\/api\/rooms\/([a-f0-9]{32})\/audio\/([a-f0-9]{32})\/(manifest|\d{1,8})$/.exec(pathname);
      if (segment) {
        if (!allowApi(request, response, origin, ['GET'], 'Content-Type')) return;
        const room = rooms.get(segment[1]);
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
        const uploader = hostMatches(room.hostToken, bearer?.[1]) ? 'host' : 'guest';
        if (!permissions(uploader).upload) return respond(response, 403, { error: 'forbidden' });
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
    if (wss.clients.size >= maxConnections || upgradeLimit(clientKey(request), now())) {
      totals.refused++;
      socket.end('HTTP/1.1 429 Too Many Requests\r\nRetry-After: 5\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws));
  });

  wss.on('connection', socket => {
    let room;
    let role;
    const messageLimit = limiter(100, 25, 1);
    const renameLimit = limiter(4, 1500, 1);
    const partyLimit = limiter(12, 500, 1);
    const rights = () => permissions(role, room?.sockets.get(socket)?.cohost);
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
      if (socket.readyState !== WebSocket.OPEN) return;
      if (messageLimit(0, received)) {
        totals.refused++;
        return socket.close(1008, 'Message rate exceeded');
      }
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
        if (room) return fail('already_joined', 'Already joined');
        role = hostMatches(requested.hostToken, msg.hostToken) ? 'host' : 'guest';
        const previous = typeof msg.resumeKey === 'string' && [...requested.members].find(s =>
          !s.removed && s.resumeKey === msg.resumeKey && requested.sockets.get(s)?.role === role);
        const returning = previous || requested.returning.get(msg.resumeKey) > received;
        const reserveHost = role === 'guest' && ![...requested.sockets.values()].some(m => m.role === 'host');
        const full = !previous && requested.members.size >= capacity - Number(reserveHost);
        if (full || (role === 'guest' && requested.locked && !returning)) {
          totals.refused++;
          fail(full ? 'room_full' : 'room_locked', 'Room unavailable');
          return socket.close(1008, 'Room unavailable');
        }
        if (returning) totals.resumed++;
        requested.returning.delete(msg.resumeKey);
        if (previous) {
          if (forgetVotes(requested, previous)) publishQueue(requested);
          requested.members.delete(previous);
          requested.sockets.delete(previous);
          requested.readyMembers.delete(previous);
          previous.terminate();
        }
        socket.resumeKey = randomBytes(24).toString('hex');
        room = requested;
        clearTimeout(joinTimeout);
        room.members.add(socket);
        if (!room.paired && room.members.size >= 2) { room.paired=true; events.paired++; }
        clearTimeout(room.streamExpiry);
        const device = ['iPhone','iPad','Android','Desktop'].includes(msg.device) ? msg.device : 'Web';
        room.sockets.set(socket, { participantId: socket.participantId, role, name: displayName(msg.name), device, cohost: false });
        send(socket, {
          type: 'welcome', ...queueView(room, socket),
          access: { ...beta, capacity, locked: room.locked, permissions: permissions(role) },
          resumeKey: socket.resumeKey,
          room: room.state,
          role,
          participants: room.members.size,
          participantId: socket.participantId,
          roster: roster(room),
        });
        if (room.state.file) send(socket, readiness(room));
        broadcast(room, { type: 'presence', participants: room.members.size, roster: roster(room) }, socket);
        if (previous && room.state.file) broadcast(room, readiness(room), socket);
        return;
      }
      if (room && msg.type === 'rename') {
        if (renameLimit(0, received)) return fail('slow_down', 'Slow down', 'rename');
        room.sockets.get(socket).name = displayName(msg.name);
        return broadcast(room, { type: 'presence', participants: room.members.size, roster: roster(room) });
      }
      if (msg.type === 'member') {
        if (!room || !rights().manage) return fail('forbidden', 'Host only', 'member');
        const target = [...room.members].find(s => s.participantId === msg.participantId);
        const meta = room.sockets.get(target);
        if (!target || meta?.role !== 'guest') return fail('missing_member', 'Guest unavailable', 'member');
        if (msg.op === 'remove') {
          target.removed = true;
          send(target, { type: 'error', code: 'removed', message: 'Removed by host' });
          return target.close(4003, 'Removed by host');
        }
        if (msg.op !== 'grant' && msg.op !== 'revoke') return fail('invalid_message', 'Unknown operation', 'member');
        meta.cohost = msg.op === 'grant';
        send(target, { type: 'permissions', permissions: permissions('guest', meta.cohost) });
        return broadcast(room, { type: 'presence', participants: room.members.size, roster: roster(room) });
      }
      if (msg.type === 'lock') {
        if (!room || !permissions(role).lock) return fail('forbidden', 'Host only', 'lock');
        if (typeof msg.locked !== 'boolean') return fail('invalid_message', 'Invalid lock', 'lock');
        room.locked = msg.locked;
        return broadcast(room, { type: 'access', locked: room.locked });
      }
      if (room && msg.type === 'youtubeSuspend') {
        suspendYoutube(room, socket, msg);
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
      if (room && msg.type === 'party') {
        if (partyLimit(0, received)) return fail('slow_down','Slow down','party');
        const code = partyAction(room, socket, msg);
        if (code) return fail(code,'Party action unavailable','party');
        return publishQueue(room);
      }
      if (msg.type === 'queue') {
        if (!room || !rights().editQueue || (role !== 'host' && msg.op === 'add')) return fail('forbidden','Host only','queue');
        const list = room.queue;
        const index = list.findIndex(t=>t.key === msg.key);
        if (msg.op === 'add' && Array.isArray(msg.tracks)) {
          if (msg.tracks.length + list.length > beta.queueLimit) return fail('bad_queue','Invalid queue','queue');
          const items = msg.tracks.map(track);
          if (items.includes(null)) return fail('bad_queue','Invalid queue','queue');
          list.push(...items);
        } else if (msg.op === 'clear') {
          list.length = 0;
          room.party.forward.clear();
          room.party.votes.clear();
        } else if (msg.op === 'remove' && index >= 0) {
          forgetTrack(room,msg.key);
          list.splice(index,1);
        } else if (msg.op === 'up' && index > 0 && !room.party.voting) {
          room.party.forward.clear();
          list.splice(index-1,0,...list.splice(index,1));
        }
        else return;
        return publishQueue(room);
      }
      if (msg.type !== 'command') return fail('invalid_message', 'უცნობი შეტყობინებაა.');
      const { requestId, action, version } = msg;
      if (!room) return fail('not_joined', 'ჯერ ოთახში შედი.', requestId);
      const delegated = action === 'play' || action === 'pause' ||
        (!room.state.file && (action === 'previous' || action === 'next')) ||
        (action === 'youtubePlay' && !room.state.file && typeof msg.queueKey === 'string' && !!msg.queueKey);
      if (!rights().control || (role !== 'host' && !delegated))
        return fail('forbidden', 'ოთახის დაკვრას მასპინძელი მართავს.', requestId);
      if (typeof requestId !== 'string' || !requestId.length || requestId.length > 128) {
        return fail('invalid_command', 'ბრძანების იდენტიფიკატორი არასწორია.');
      }
      if (room.seen.has(requestId)) return send(socket, { type: 'state', room: room.state });
      const state = room.state;
      if (version !== state.version) return fail('stale_version', 'ოთახის მდგომარეობა განახლდა.', requestId, true);
      const previous = action === 'previous';
      // Resolve natural ends atomically against the current queue, including late votes.
      const ended = action === 'end' && state.playing && (state.videoId || state.file);
      const repeat = state.videoId ? room.party.repeat : 'off';
      const replay = ended && (repeat === 'one' || (repeat === 'all' && !room.queue.length));
      const next = action === 'next' || (ended && !replay && room.queue.length > 0);
      const youtube = action === 'youtubePlay' || next || previous;
      const head = upcoming(room)[0];
      const prior = state.history?.at(-1);
      if ((previous && (!state.videoId || !prior)) || (next && !head))
        return fail('queue_changed','Queue changed',requestId,true);
      const rotated = previous && room.queue.find(item => item.key === prior.key);
      if (previous && !rotated && room.queue.length >= beta.queueLimit) return fail('bad_queue','Full queue',requestId);
      const videoId = previous ? prior.id.slice(3) : next ? head.id.slice(3) : msg.videoId;
      if ((previous || next) && msg.queueKey) return fail('bad_queue','Invalid queue',requestId);
      if (youtube && msg.queueKey && (typeof videoId !== 'string' || head?.key !== msg.queueKey || head.id !== 'yt:' + videoId))
        return fail('queue_changed','Queue changed',requestId,true);
      if (!youtube && msg.queueKey) return fail('bad_queue','Invalid queue',requestId);
      if (replay) {
        room.state = { ...state, videoSequence:state.version+1, anchorMediaSec:0,
          anchorServerMs:received + Math.max(startLeadMs, 3200) };
      } else if (action === 'https') {
        const url = audioUrl(msg.audioUrl);
        if (!url) return fail('invalid_audio_url', 'Invalid HTTPS URL', requestId);
        if (received - (room.lastStream ?? -Infinity) < 3000)
          return fail('stream_cooldown', 'Wait three seconds', requestId);
        const others = [...rooms.values()].filter(other =>
          other !== room && other.state.file?.stream && !other.audio.failed);
        if (others.length >= 2) {
          const idle = others.find(other => !other.members.size);
          if (!idle) { totals.streamBusy++; return fail('stream_busy', 'Stream busy', requestId); }
          expireStream(idle);
        }
        room.lastStream = received;
        releaseAudio(room);
        const file = { id: randomBytes(16).toString('hex'), stream: true, direct: true, name: 'HTTPS', mime: 'audio/pcm', size: 0 };
        room.state = { ...state, file, videoId: null, playing: false, anchorServerMs: received, anchorMediaSec: 0 };
        const owner = room;
        room.audio = startStream(directProvider(url), () => {
          const s = owner.state;
          return s.anchorMediaSec + (s.playing ? Math.max(0, now() - s.anchorServerMs) / 1000 : 0);
        });
      } else if (action === 'track' || youtube) {
        if (typeof videoId !== 'string' || !videoIdPattern.test(videoId)) {
          return fail('invalid_video', 'ვიდეოს იდენტიფიკატორი არასწორია.', requestId);
        }
        releaseAudio(room);
        const title = previous ? prior.title : next || msg.queueKey ? head.title : typeof msg.title === 'string' ? msg.title.slice(0,160) : '';
        const history = state.videoId ? [...(state.history ?? [])] : [];
        const current = state.videoId && track({id:'yt:'+state.videoId, title:state.videoTitle || state.videoId, artist:''});
        if (previous) {
          history.pop();
          if (rotated) {
            room.queue.splice(room.queue.indexOf(rotated),1);
            forgetTrack(room,rotated.key);
          }
          room.queue.unshift(current);
          room.party.forward.add(current.key);
        } else if (current) {
          history.push(current);
          if (history.length > 20) history.shift();
        }
        room.state = { id:state.id, version:state.version, videoId, videoTitle:title, history,
          videoSequence:state.version+1, file:null, playing:youtube, anchorMediaSec:0,
          anchorServerMs:received + (youtube ? Math.max(startLeadMs, 3200) : 0) };
        if (next || msg.queueKey) {
          room.queue.splice(room.queue.indexOf(head),1);
          forgetTrack(room,head.key);
          if (repeat === 'all' && current) room.queue.push(current);
        }
        if (next || previous || msg.queueKey) publishQueue(room);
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

        const elapsed = state.playing ? Math.max(0, received - state.anchorServerMs) / 1000 : 0;
        room.state = { ...state, playing, anchorMediaSec: state.anchorMediaSec + elapsed,
          anchorServerMs: received + (playing ? (state.videoId && !state.anchorMediaSec ? Math.max(3200,startLeadMs) : startLeadMs) : 0) };
      } else {
        return fail('invalid_command', 'უცნობი ბრძანებაა.', requestId);
      }
      room.state.version++;
      if (!room.started && room.state.playing && room.members.size >= 2) { room.started=true; events.groupStarts++; }
      clearTimeout(room.youtubeCommit);
      const planned = room.state;
      if (planned.playing && planned.videoId && !planned.anchorMediaSec && planned.anchorServerMs-received >= 3100) {
        const owner = room;
        owner.youtubeCommit = setTimeout(() => {
          if (owner.state !== planned || !rooms.has(planned.id)) return;
          const extra = startupExtension(owner,now());
          if (!extra) return;
          // A later anchor for the same play command. Keep the prepared iframe and command id.
          owner.state = {...planned,anchorServerMs:planned.anchorServerMs + extra};
          broadcast(owner,{type:'state',room:owner.state});
        },planned.anchorServerMs-received-1800).unref();
      }
      room.seen.add(requestId);
      if (room.seen.size > 256) room.seen.delete(room.seen.values().next().value);
      broadcast(room, { type: 'state', room: room.state });

    });

    socket.on('close', () => {
      clearTimeout(joinTimeout);
      if (!room?.members.has(socket)) return;
      if (role === 'guest' && !socket.removed) {
        if (room.returning.size >= capacity * 2) room.returning.delete(room.returning.keys().next().value);
        room.returning.set(socket.resumeKey, now() + 120_000);
      }
      const meta = room.sockets.get(socket);
      room.sockets.delete(socket);
      room.members.delete(socket);
      if (room.youtubeLeader === socket) room.youtubeLeader = null;
      if (forgetVotes(room, socket)) publishQueue(room);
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

    clearInterval(sweep);
    for (const room of rooms.values()) releaseAudio(room);
    rooms.clear();
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    const done = new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    server.closeAllConnections();
    return done;
  }
  return { server, close, metrics };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const db = process.env.DATABASE_URL ? await database(process.env.DATABASE_URL) : null;
  if (db) {
    const cleanup = () => maintain(db).catch(()=>console.error('Account maintenance failed. Check migration and connectivity.'));
    void cleanup();
    setInterval(cleanup,86400000).unref();
  }
  const { server, close, metrics } = createBeatroomServer({
    betaCode: process.env.BETA_CODE,
    accounts:{ db, clientId:process.env.GOOGLE_CLIENT_ID, operator:process.env.SERVICE_OPERATOR, contact:process.env.SUPPORT_EMAIL }
  });
  setInterval(() => console.log(JSON.stringify({ event: 'service_health', ...metrics() })), 60_000).unref();
  const port = Number(process.env.PORT || 3000);
  server.listen(port, process.env.HOST || '0.0.0.0', () => {
    console.log(`Beatroom listening on port ${server.address().port}`);
  });
  const shutdown = () => close().finally(()=>db?.end());
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
