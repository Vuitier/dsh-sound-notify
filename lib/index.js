/**
 * dsh-sound-notify — 宿主半。
 *
 * 浏览器半经 exports["./client"] 装载（package.json 的 dsh.client 声明被发现）。
 * 宿主半唯一的职责：向设置服务注册 `dsh-sound-notify` 命名空间 schema。
 * 分辨层级：schema 默认值 → 用户文档分节（settings.yaml 的 `dsh-sound-notify:` 节）。
 *
 * 音频来源优先级（浏览器半）：
 *   1. 用户在设置页选择的文件（dataUrl 存 settings.yaml，随快照同步）
 *   2. ~/.dsh/plugins/dsh-sound-notify/sounds/ 下的同名文件（经 /plugins 路由播放）
 *   3. useSynthFallback=true 时回退 WebAudio 合成音
 */
import Schema from '@deepseek-ai/schemastery'

export const inject = ['settings']

export function apply(ctx) {
  ctx.settings.register('dsh-sound-notify', Schema.object({
    /** 总开关 */
    enabled: Schema.boolean().default(true),
    /** 音量 0–1 */
    volume: Schema.number().min(0).max(1).step(0.05).default(0.6),
    /** 回合完成时提示 */
    turnComplete: Schema.boolean().default(true),
    /** 需要人工介入时提示（审批/提问/plan 审阅） */
    intervention: Schema.boolean().default(true),
    /** 事件发生时在标签页标题闪标记（视觉兜底） */
    titleFlash: Schema.boolean().default(true),
    /** 回合完成提示音：用户自选文件（data URL，由设置页写入，随快照同步） */
    turnSoundData: Schema.string().default(''),
    /** 需要介入提示音：用户自选文件（data URL，由设置页写入，随快照同步） */
    interventionSoundData: Schema.string().default(''),
    /** 完全没有可用音频文件时是否回退合成提示音 */
    useSynthFallback: Schema.boolean().default(false)
  }))
}
