/**
 * 模拟浏览器装载 dsh-sound-notify 的 client.js，不依赖真实 DSH 实例。
 *
 * 覆盖：模块注册 → 工厂 → apply → 基线快照 → running 真→假边沿（完成音）
 *       → pendingInteraction 空→非空边沿（介入音）→ 设置页 slot 注册
 *       → 设置页实时响应（乐观更新 / 服务端回显刷新 / 音量去抖持久化）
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

/* ---- 设置服务模拟：可变快照 + 订阅捕获 + set 调用记录 ---- */
const settingsValue = { enabled: true, volume: 0.5, useSynthFallback: true }
const settingsSubs = []
const setCalls = []
const scopeObj = {
  getSnapshot: () => ({ status: 'ready', value: settingsValue }),
  subscribe: (fn) => { settingsSubs.push(fn); return () => {} },
  set: (field, value) => { setCalls.push([field, value]); return Promise.resolve() }
}

/** slots.register 捕获的设置页组件 */
const registered = {}

const fakeCtx = {
  sessions: {
    list: {
      getSnapshot: () => state.snapshot,
      subscribe: (fn) => { events.push('subscribed'); listeners.push(fn); return () => {} }
    }
  },
  settingsScope: { bind: () => scopeObj },
  slots: {
    inject: (slot, cb) => { events.push('slot registered: ' + slot); if (cb) cb() },
    register: (meta, comp) => { registered.section = comp }
  }
}

/* ---- 迷你 React：createElement 返回可遍历树；useState 支持同步重渲染 ---- */
let hooks = null
let lastTree = null
let sectionRenders = 0
const miniReact = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (init) => {
    const cell = hooks.cells[hooks.i] || (hooks.cells[hooks.i] = { v: init })
    hooks.i++
    return [cell.v, (nv) => { cell.v = typeof nv === 'function' ? nv(cell.v) : nv; rerenderSection() }]
  }
}
function rerenderSection() {
  hooks.i = 0
  lastTree = registered.section()
  sectionRenders++
}

/** 深度遍历渲染树 */
function walk(node, fn) {
  if (node && typeof node === 'object') {
    fn(node)
    for (const c of node.children || []) walk(c, fn)
  }
}
function findInput(pred) {
  let found = null
  walk(lastTree, (n) => { if (!found && n.type === 'input' && pred(n.props)) found = n })
  return found
}
function allTexts() {
  const out = []
  walk(lastTree, (n) => { for (const c of n.children || []) if (typeof c === 'string') out.push(c) })
  return out
}

/** 去抖定时器捕获（不自动执行，便于断言持久化时机） */
const timers = []

const sandbox = {
  console: { log, warn: log, error: log },
  document: { title: 'TEST' },
  setTimeout: (fn, ms) => { timers.push(fn); return timers.length }, // 不自动执行：保留标题闪烁状态便于断言
  clearTimeout: () => {},
  setInterval: () => 0,
  clearInterval: () => {},
  window: {
    setTimeout: (fn) => { timers.push(fn); return timers.length },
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
          const req = (name) => (name === 'react' ? miniReact : {})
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

// —— 设置页：首渲染 ——
hooks = { cells: [], i: 0 }
rerenderSection()
const initialRenders = sectionRenders
const initialTexts = allTexts().slice()

// —— 设置页：勾选"启用提示音"→ 乐观更新，立即重渲染 + 立即持久化 ——
const enabledBox = () => findInput((p) => p.type === 'checkbox')
const checkedBefore = enabledBox().props.checked
enabledBox().props.onChange({ target: { checked: !checkedBefore } })
const rendersAfterToggle = sectionRenders
const checkedAfterToggle = enabledBox().props.checked

// —— 设置页：服务端回显相同值 → 不应产生多余重渲染 ——
settingsValue.enabled = !checkedBefore
for (const fn of settingsSubs) fn()
const rendersAfterEchoSame = sectionRenders

// —— 设置页：服务端回显新音量 → 重渲染并显示新值 ——
settingsValue.volume = 0.9
for (const fn of settingsSubs) fn()
const rendersAfterEchoNew = sectionRenders
const volumeAfterEcho = findInput((p) => p.type === 'range').props.value

// —— 设置页：拖动音量 → 乐观更新（不等持久化），300ms 去抖后落盘 ——
const timersBeforeDrag = timers.length
findInput((p) => p.type === 'range').props.onChange({ target: { value: '0.8' } })
const rendersAfterDrag = sectionRenders
const volumeAfterDrag = findInput((p) => p.type === 'range').props.value
const textsAfterDrag = allTexts().slice()
const volumeSetBeforeFlush = setCalls.filter((c) => c[0] === 'volume').length
for (let i = timersBeforeDrag; i < timers.length; i++) timers[i]() // 手动放行去抖定时器
const volumeSetAfterFlush = setCalls.filter((c) => c[0] === 'volume')

console.log('--- events ---')
for (const e of events) console.log(e)
console.log('title after turn edge:      ' + titleAfterTurn)
console.log('title after intervention:   ' + titleAfterIntervention)
console.log('oscillator starts: turn=' + oscAfterTurn + ', total=' + probes.oscStarts)
console.log('settings renders: initial=' + initialRenders + ' toggle=' + rendersAfterToggle +
  ' echoSame=' + rendersAfterEchoSame + ' echoNew=' + rendersAfterEchoNew + ' drag=' + rendersAfterDrag)

const hasCall = (f, v) => setCalls.some((c) => c[0] === f && c[1] === v)

const pass = [
  ['load called', events.some((e) => e.startsWith('load called id=dsh-sound-notify'))],
  ['factory exports (apply/inject)', events.some((e) => e.includes('apply') && e.includes('inject') && e.startsWith('factory'))],
  ['apply ok', events.includes('apply ok')],
  ['turn edge → chime played (osc started)', oscAfterTurn >= 1],
  ['turn edge → title flashed', titleAfterTurn === '🔔 任务完成'],
  ['intervention edge → double chime (+2 osc)', probes.oscStarts - oscAfterTurn >= 2],
  ['intervention edge → title flashed', titleAfterIntervention === '🔔 需要你的介入'],
  ['settings slot registered', events.some((e) => e === 'slot registered: settings.section')],
  ['settings: initial render shows volume 50%', initialTexts.includes('50%')],
  ['checkbox onChange → immediate re-render + flip', rendersAfterToggle === initialRenders + 1 && checkedAfterToggle === !checkedBefore],
  ['checkbox onChange → persisted immediately', hasCall('enabled', !checkedBefore)],
  ['identical server echo → no extra render', rendersAfterEchoSame === rendersAfterToggle],
  ['changed server echo → re-render with new volume', rendersAfterEchoNew === rendersAfterToggle + 1 && volumeAfterEcho === 0.9],
  ['slider drag → optimistic UI before persist', rendersAfterDrag === rendersAfterEchoNew + 1 && volumeAfterDrag === 0.8 && textsAfterDrag.includes('80%') && volumeSetBeforeFlush === 0],
  ['debounce flush → volume persisted once', volumeSetAfterFlush.length === 1 && volumeSetAfterFlush[0][1] === 0.8],
  ['no runtime console noise', noise.length === 0]
]

console.log('--- checks ---')
let failed = 0
for (const [name, ok] of pass) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failed++ }
console.log(failed === 0 ? 'ALL PASS' : failed + ' CHECK(S) FAILED')
process.exit(failed === 0 ? 0 : 1)
