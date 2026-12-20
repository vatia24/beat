# Beatroom

[ლოკალური ბეტა, პროფილები, პაკეტები და გაშვების შემოწმება](BETA.md)

Share one listening room across phones and computers. Open the HTTPS link in a foreground browser, choose KA or EN, and share the room URL or QR code. The host controls playback. Guests enable sound locally. No microphone access is needed.

## Playback sources

- Search YouTube or paste a video link. Each device uses a visible YouTube embed. Search needs a server-side YOUTUBE_API_KEY with YouTube Data API v3 enabled. Pasting a link works without a key. Some videos disallow embedding, and some browsers require tapping the player.
- Upload an MP3, WAV or M4A file up to 32 MiB. Each device must support decoding the file. Uploaded content is temporary and accessible to room members.
- Paste a public HTTPS audio URL. FFmpeg reads the stream and the server sends Opus segments. The player normally buffers five seconds before starting. Audio containers must support sequential decoding. Private network URLs, signed-in pages, DRM and playlist pages are not supported. Never share credentials in URLs.

The shared queue holds up to 60 YouTube videos. The host tab advances playback and must stay open. Playlists and language preferences are stored in the local browser. Entries from discontinued catalogs remain visible in older playlists but are skipped when queueing.

## Run

Use Node.js 22, npm and FFmpeg on PATH (or set FFMPEG_PATH).

    npm ci
    npm test
    npm run build
    npm start

Open http://localhost:3000 or set PORT. The Node service serves the built React app, HTTP API and /ws. Check GET /healthz. Use a single process and instance because rooms and media live in memory. Deploys and restarts clear active rooms.

## Render

Use the existing Web Service with the repository root as its root directory, build command `npm ci --include=dev && npm run build`, start command `npm start`, and health check path `/healthz`. Keep YOUTUBE_API_KEY in the server environment only. The native runtime must include FFmpeg for direct links. Dockerfile is an alternative with FFmpeg installed. No extractor, Python, Deno or provider credentials are needed. The former ENABLE_YOUTUBE_STREAM flag has no effect.

For a separate frontend, build it with VITE_ROOM_SERVER_ORIGIN set to the API origin and set PUBLIC_ORIGIN on the Node server to the exact HTTPS frontend origin. Route /r/* to index.html. Do not run the WebSocket server as a stateless frontend function.

## Verify a release

1. Create a room and join from a second network. Check the participant count and QR link. Switch language while connected.
2. Search, add a video to a playlist and queue another track. Select the first video. Enable sound on the guest and start together. Confirm the queue advances and both clients receive the next video.
3. Check upload and HTTPS independently. Enable sound on both clients, wait for readiness and use the group start button.
4. Review RTT and estimated player offsets in diagnostics. These are software readings, not acoustic measurements. Listen for doubled percussion and check recovery after interruption. Keep both players visible.

## Release checks

See [the launch checklist](RELEASE.md). After building, run `npm run smoke` with Google Chrome installed. The two-client test uses local WebSockets and a stubbed external iframe. For real playback, select a video, minimize from the player heading, search while playing and expand. The inline player stays visible while scrolling on tall screens. Each browser remembers its own size preference.

## Access and service health

See [roles and proposed packages](ACCESS.md). Only Free is active. Host access uses the existing session token. The room lock gates new WebSocket listeners only. It does not revoke existing media URLs. Guest reconnect tickets rotate, are held in page memory and survive a network interruption for up to two minutes after disconnect, subject to capacity and the last 48 departures. Deployments still reset rooms.

Beta limits per process are 512 sockets, 24 members per room including a reserved host place, 60 queue entries, two concurrent direct streams, and 32 MiB per upload. A network address gets a burst of 12 room creations (one token per 5 seconds) and 96 upgrades (one per 250 ms). Every socket allows a burst of 100 messages, refilling at 40 per second. Slow readers over 1 MiB pending are disconnected. Shared networks can share a budget. On Render the last valid address position in X-Forwarded-For is used when RENDER=true. Verify the proxy chain in staging before relying on address granularity. Other deployments use the socket peer.

Filter service logs for service_health every minute. created, refused, resumed, serverErrors (HTTP 5xx), streamBusy are cumulative since process start. Other fields are current counts or bytes. Compare counter deltas between samples. reservedBytes covers uploads and stored files, not FFmpeg or all stream buffers. No public metrics endpoint is exposed. This is observability only, external alerts remain to be configured.

## Recovery and participants

New 32-hex room addresses are derived from the host's random credential. The host tab saves a minimal checkpoint on state changes and every 5 seconds, in memory and in sessionStorage when available. After a process restart, a missing room can be recreated by that tab at the same address using a checkpoint under six hours old. Playback stays paused at the estimated session position. Existing rooms are never overwritten. Successful recoveries increment restored in the service_health log. Guests already connected retry a missing room for up to 90 seconds. For locked rooms, unlock and let guests retry as prior guest tickets do not survive process restarts.

No media, direct audio URLs, names, delegated permissions or guest tickets are in the checkpoint. Re-upload or reselect direct audio after recovery. This is best-effort recovery, not permanent storage. Closing the host tab or losing the credential can make it unavailable. The six-hour window filters stale snapshots, not credential validity. Old 12-hex links cannot be restored. Keep one server instance.

Participants can set an optional room display name. All members see the name and a coarse device type. They are user-supplied labels, not proof of identity. Hosts can disconnect guests or temporarily share transport and existing queue controls. Delegation expires on disconnect. Removing a guest from an unlocked room does not ban them. Lock first to prevent a fresh join.

## Party Mode and YouTube transport

The host can independently enable guest suggestions and queue voting. Both start off. Up to three pending submissions per guest connection and 20 per room. Only the host can approve or decline. Turning suggestions off stops new submissions and leaves the existing ones available for review. Each connected device can toggle one vote per approved item. Votes are removed on disconnect. Turning voting off clears the votes and returns to manual order. The host can shuffle when voting is off.

Previous and Next start synchronized YouTube playback from the beginning of the selected track. Previous saves the track being left at the front of the queue, ahead of votes. The queue must have a free slot. History covers the last 20 YouTube selections and resets on switching to another source. Recovery includes history and the visible queue order, but resets party switches, votes and pending suggestions.
