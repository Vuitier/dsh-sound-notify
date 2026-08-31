/**
 * dsh-sound-notify 端到端验证（无头浏览器）
 *
 * 验证链路：页面装载插件 → 建立会话 → 发送消息 → 回合结束 →
 * 控制台出现 [sound-notify] state change（running true→false / completed）与 PLAY kind=turn。
 * 退出码 0 = 通过。
 */
import { chromium } from 'playwright'

const URL = process.env.DSH_E2E_URL ?? 'http://127.0.0.1:3081/'
const logs = []
const snap = (t) => { logs.push(t); if (t.includes('sound-notify')) console.log('[console] ' + t) }

const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('console', (m) => snap(m.text()))
page.on('pageerror', (e) => snap('PAGEERROR: ' + e.message))

console.log('goto', URL)
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 })
await page.waitForTimeout(3000)

// 等插件激活
let ready = false
for (let i = 0; i < 20; i++) {
  ready = logs.some((t) => t.includes('monitor attached'))
  if (ready) break
  await page.waitForTimeout(500)
}
console.log('plugin ready:', ready)
if (!ready) {
  console.log('FAIL: 插件未激活，控制台 sound-notify 输出：')
  for (const t of logs.filter((x) => x.includes('sound-notify'))) console.log('  ' + t)
  await browser.close()
  process.exit(1)
}

// 确保输入框可用：无会话时点开 Workspace picker
async function ensureComposer() {
  for (let i = 0; i < 6; i++) {
    const ta = page.locator('textarea').first()
    if (await ta.count()) {
      const ro = await ta.getAttribute('readonly')
      const disabled = await ta.isDisabled()
      if (!ro && !disabled) return true
      // 无会话：点击卡片打开 picker
      await ta.click({ force: true }).catch(() => {})
      await page.waitForTimeout(800)
      // picker 菜单：尝试列表项/回车选第一个
      const item = page.locator('[role=menuitem], [role=option], li[data-key]').first()
      if (await item.count()) {
        await item.click().catch(() => {})
      } else {
        await page.keyboard.press('Enter')
      }
      await page.waitForTimeout(1500)
    } else {
      await page.waitForTimeout(800)
    }
  }
  return false
}

const ok = await ensureComposer()
console.log('composer ready:', ok)
if (!ok) {
  console.log('FAIL: 输入框不可用')
  await browser.close()
  process.exit(1)
}

// 发送一条快速消息，等待回合结束
const marker = 'sound-notify-e2e-' + Date.now().toString(36)
const before = logs.length
await page.locator('textarea').first().click()
await page.keyboard.type('请原样回复这个标记，不要做任何别的事：' + marker, { delay: 10 })
await page.keyboard.press('Enter')
console.log('message sent, waiting for turn end...')

// 回合确实发生：助手回显标记（用户气泡+助手回复至少两处）
let assistantEchoed = false
try {
  await page.waitForSelector('text=' + marker, { timeout: 10000 })
  // 等待第二处出现（助手回复）或流式停止
  for (let i = 0; i < 60; i++) {
    const n = await page.locator('text=' + marker).count()
    if (n >= 2) { assistantEchoed = true; break }
    await page.waitForTimeout(1000)
  }
} catch (e) { void e }
console.log('assistant echoed marker:', assistantEchoed)

let sawStateChange = false
let sawPlay = false
for (let i = 0; i < 60; i++) {
  const recent = logs.slice(before)
  sawStateChange = recent.some((t) => t.includes('[sound-notify] state '))
  sawPlay = recent.some((t) => t.includes('PLAY kind='))
  if (sawStateChange && sawPlay) break
  await page.waitForTimeout(1000)
}
console.log('--- phase 1 (turn complete) ---')
console.log('turn ran (echo):', assistantEchoed)
console.log('state change logged:', sawStateChange)
console.log('PLAY turn logged:', sawPlay)

// ---- phase 2: intervention（ask_user_question）----
const before2 = logs.length
let sawPending = false
let sawIntervention = false
try {
  await page.locator('textarea').first().click({ timeout: 5000 })
  await page.keyboard.type('请立即调用 ask_user_question 工具问我一个是非问题，不要做其他任何事', { delay: 10 })
  await page.keyboard.press('Enter')
  for (let i = 0; i < 90; i++) {
    const recent = logs.slice(before2)
    sawPending = recent.some((t) => t.includes('pend false→true'))
    sawIntervention = recent.some((t) => t.includes('PLAY kind=intervention'))
    if (sawPending && sawIntervention) break
    await page.waitForTimeout(1000)
  }
} catch (e) {
  console.log('phase2 error:', e.message)
}
console.log('--- phase 2 (intervention) ---')
console.log('pending edge logged:', sawPending)
console.log('PLAY intervention logged:', sawIntervention)
for (const t of logs.slice(before2).filter((t) => t.includes('sound-notify'))) console.log('  ' + t)

await page.screenshot({ path: 'e2e-final.png' })
await browser.close()
process.exit(assistantEchoed && sawStateChange && sawPlay && sawPending && sawIntervention ? 0 : 2)
