FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --include=dev
COPY src ./src
COPY public ./public
COPY tools/render-media.mjs ./tools/render-media.mjs
COPY index.html tsconfig.json ./
RUN npm run build && npm prune --omit=dev
RUN npm install --prefix /opt/runtime deno@2.9.9 && cp /opt/runtime/node_modules/@deno/linux-*/deno /usr/local/bin/deno

FROM python:3.12-slim-bookworm
WORKDIR /app
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/local/bin/deno /usr/local/bin/deno
COPY tools/requirements-probe.txt ./requirements.txt
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir -r requirements.txt \
    && ln -s "$(python -c 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())')" /usr/local/bin/ffmpeg \
    && node --version && deno --version && ffmpeg -version && python -m yt_dlp --version \
    && useradd -m beatroom
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server ./server
USER beatroom
ENV PORT=3000
ENV BEATROOM_DOCKER=1
EXPOSE 3000
CMD ["node", "server/index.mjs"]
