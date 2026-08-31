/**
 * 模拟浏览器装载 dsh-sound-notify 的 client.js，不依赖真实 DSH 实例。
 *
 * 覆盖：模块注册 → 工厂 → apply → 基线快照 → running 真→假边沿（完成音）
 *       → pendingInteraction 空→非空边沿（介入音）→ 设置页 slot 注册
 *       → 运行时零噪音日志（正常路径不打 console.log）。
 * 播放通过计数合成音振荡器、标题闪烁通过 document.title 断言。
 * 退出码 0 = 全链路通过。
 *
 * 用法：node scripts/test-client.mjs
 */
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const src = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

/** 可变快照：模拟 ctx.sessions.list.getSnapshot() 的真实形状 { ids, byId } */
const state = {
  snapshot: {
    ids: ['s1', 's2'],
    byId: {
      s1: { running: true, pendingInteraction: undefined, completed: false },
      s2: { running: false, pendingInteraction: 'question', completed: true }
    }
  }
}

const events = []
const listeners = []
const noise = [] // console.log 输出（正常路径应为空）
const log = (...a) => noise.push(a.join(' '))

/** 合成音行为探针：数 AudioOscillator.start 的调用次数 */
const probes = { oscStarts: 0 }

const fakeCtx = {
  sessions: {
    list: {
      getSnapshot: () => state.snapshot,
      subscribe: (fn) => { events.push('subscribed'); listeners.push(fn); return () => {} }
    }
  },
  settingsScope: {
    bind: () => ({
      getSnapshot: () => ({ status: 'ready', value: { enabled: true, volume: 0.5, useSynthFallback: true } }),
      subscribe: () => () => {}
    })
  },
  slots: {
    inject: (slot) => { events.push('slot registered: ' + slot) },
    register: () => {}
  }
}

const sandbox = {
  console: { log, warn: log, error: log },
  document: { title: 'TEST' },
  setTimeout: () => 1, // 不执行：保留标题闪烁状态便于断言
  clearTimeout: () => {},
  setInterval: () => 0,
  clearInterval: () => {},
  window: {
    setTimeout: () => 1,
    setInterval: () => 0,
    AudioContext: function () {
      return {
        state: 'running', currentTime: 0, resume: async () => {},
        createOscillator: () => ({
          type: '', frequency: { value: 0 }, connect: () => {},
          start: () => { probes.oscStarts++ }, stop: () => {}
        }),
        createGain: () => ({ connect: () => {}, gain: { setValueAtTime: () => {}, linearRampToValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} } }),
        destination: {}
      }
    },
    __ModuleLoader__: {
      load: (mod) => {
        events.push('load called id=' + mod.id)
        try {
          const req = (name) => (name === 'react'
            ? { createElement: () => null, useState: () => [0, () => {}] }
            : {})
          const exports = mod.factory(req)
          events.push('factory ok, exports: ' + Object.keys(exports).join(','))
          if (typeof exports.apply === 'function') {
            exports.apply(fakeCtx)
            events.push('apply ok')
          }
        } catch (e) {
          events.push('THROW: ' + (e && e.stack ? e.stack.split('\n')[0] : e))
        }
      }
    }
  }
}
sandbox.globalThis = sandbox

try {
  vm.runInNewContext(src, sandbox, { filename: 'client.js' })
  events.push('script top-level ok')
} catch (e) {
  events.push('SCRIPT THROW: ' + (e && e.message))
}

/** 触发一次快照变更通知（等价于 DSH 里 store 更新推送） */
function notify() { for (const fn of listeners) fn() }

// —— 边沿 1：s1 running true→false（回合完成，单叮 = 1 个振荡器）——
state.snapshot.byId.s1 = { running: false, pendingInteraction: undefined, completed: true }
notify()
const titleAfterTurn = sandbox.document.title
const oscAfterTurn = probes.oscStarts

// —— 边沿 2：s1 pendingInteraction 空→非空（人工介入，双叮 = 再加 2 个）——
state.snapshot.byId.s1 = { running: false, pendingInteraction: 'approval', completed: true }
notify()
const titleAfterIntervention = sandbox.document.title

console.log('--- events ---')
for (const e of events) console.log(e)
console.log('title after turn edge:      ' + titleAfterTurn)
console.log('title after intervention:   ' + titleAfterIntervention)
console.log('oscillator starts: turn=' + oscAfterTurn + ', total=' + probes.oscStarts)

const pass = [
  ['load called', events.some((e) => e.startsWith('load called id=dsh-sound-notify'))],
  ['factory exports (apply/inject)', events.some((e) => e.includes('apply') && e.includes('inject') && e.startsWith('factory'))],
  ['apply ok', events.includes('apply ok')],
  ['turn edge → chime played (osc started)', oscAfterTurn >= 1],
  ['turn edge → title flashed', titleAfterTurn === '🔔 任务完成'],
  ['intervention edge → double chime (+2 osc)', probes.oscStarts - oscAfterTurn >= 2],
  ['intervention edge → title flashed', titleAfterIntervention === '🔔 需要你的介入'],
  ['settings slot registered', events.some((e) => e === 'slot registered: settings.section')],
  ['no runtime console noise', noise.length === 0]
]

console.log('--- checks ---')
let failed = 0
for (const [name, ok] of pass) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failed++ }
console.log(failed === 0 ? 'ALL PASS' : failed + ' CHECK(S) FAILED')
process.exit(failed === 0 ? 0 : 1)
