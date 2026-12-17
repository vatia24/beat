import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
import { opusSegments } from '../server/opus.mjs'

const source = await readFile(new URL('../src/opus.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
})
const code = outputText.replace('opus-decoder', import.meta.resolve('opus-decoder'))
const { decodeSegment } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))

test('Opus preserves frame positions across boundaries, late joins and a partial tail', async () => {
  const encoder = opusSegments()
  try {
    const pcm = Buffer.alloc(24000 * 4)
    for (const i of [0, 12000, 23999]) pcm.writeInt16LE(30000, i * 4)
    assert.equal(encoder.push(pcm), null)
    const first = encoder.push(pcm)
    const second = encoder.push(Buffer.alloc(4))
    const tail = encoder.finish()
    for (const data of [second, first]) {
      const [left, right] = await decodeSegment(Uint8Array.from(data).buffer)
      assert.equal(left.length, 24000)
      assert.equal(right.length, 24000)
      for (const i of [0, 12000, 23999]) assert.ok(Math.abs(left[i]) > 0.2)
    }
    assert.equal((await decodeSegment(Uint8Array.from(tail).buffer))[0].length, 1)
  } finally {
    encoder.close()
  }
})
