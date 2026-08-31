/** 生成默认占位提示音（16bit PCM WAV）：turn = 单叮 880Hz，intervention = 双叮 660→880Hz */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'sounds')
mkdirSync(dir, { recursive: true })
const SR = 44100

function render(notes, fadeOutSec = 0.05) {
  const total = Math.ceil((notes[notes.length - 1][1] + notes[notes.length - 1][2]) * SR)
  const buf = Buffer.alloc(44 + total * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + total * 2, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(total * 2, 40)
  for (let i = 0; i < total; i++) {
    const t = i / SR
    let v = 0
    for (const [freq, delay, dur] of notes) {
      if (t >= delay && t < delay + dur) {
        const lt = t - delay
        const env = Math.min(1, lt / 0.008) * Math.exp(-Math.max(0, lt - dur + fadeOutSec) * 40) * Math.exp(-lt * 3)
        v += Math.sin(2 * Math.PI * freq * t) * env * 0.55
      }
    }
    buf.writeInt16LE(Math.max(-1, Math.min(1, v)) * 32767 | 0, 44 + i * 2)
  }
  return buf
}

writeFileSync(join(dir, 'turn.wav'), render([[880, 0, 0.35]]))
writeFileSync(join(dir, 'intervention.wav'), render([[660, 0, 0.22], [880, 0.26, 0.4]]))
console.log('generated turn.wav + intervention.wav in', dir)
