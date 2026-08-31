本目录存放示例提示音（占位音色，可直接覆盖成你喜欢的文件）：

  turn.wav         —— 回合完成：单叮 880Hz
  intervention.wav —— 需要人工介入：双叮 660→880Hz

由 scripts/gen-default-sounds.mjs 生成（16bit PCM WAV，无第三方依赖）。

注意：插件运行时不会自动读取本目录。当前音频来源只有两种：
  1. 设置 → 提示音 里「选择音频文件」选中的文件（推荐；
     以 data URL 存入 settings.yaml，随 DSH 配置快照同步到其他机器）
  2. 未选文件且开启「内置合成音」时的 WebAudio 合成音回退

要使用这里的音色，请在设置页点「选择音频文件」并选中对应 wav。
本目录文件不会随配置快照 zip 同步，只有自选文件（settings.yaml）才会。
