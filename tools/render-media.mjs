import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

if (process.env.RENDER === 'true' && process.env.ENABLE_YOUTUBE_STREAM === '1') {
  const root = resolve('.media')
  const python = process.env.STREAM_PYTHON || 'python3'
  mkdirSync(root, { recursive: true })
  const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' })
  run(python, ['--version'])
  run(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '--upgrade',
    '--target', resolve(root, 'python'), 'yt-dlp[default]==2026.12.12', 'yt-dlp-ejs==0.9.0'])
  run('npm', ['install', '--prefix', root, '--no-save', '--no-audit', '--no-fund', 'deno@2.9.9'])
  process.env.PYTHONPATH = resolve(root, 'python')
  run(python, ['-m', 'yt_dlp', '--version'])
  run(resolve(root, 'node_modules/.bin/deno'), ['--version'])
  run(process.env.FFMPEG_PATH || 'ffmpeg', ['-version'])
}
