/**
 * dsh-sound-notify — 浏览器半。
 *
 * 激活依赖（inject 必须声明所有要访问的 ctx 服务，白名单代理）：
 *   sessions（会话列表快照）、settingsScope（配置读写）、slots（设置页注册）。
 *
 * 完成信号（双路，任一触发即视为完成）：
 *   1. 会话 running 真→假边沿
 *   2. SessionListEntry.completed 假→真（DSH 侧边栏绿色"完成"提醒同源）
 * 介入信号：pendingInteraction 空→非空（审批/提问/plan 审阅）。
 *
 * 快照通道双保险：subscribe 事件 + 每 2s 轮询 getSnapshot（快照引用随变更重建）。
 * 所有 getSnapshot 访问均设防——首拉完成前 ids/byId 可能未就绪。
 *
 * 音频：settings 里用户自选文件（data URL，随快照同步多机）；
 *       未选且 useSynthFallback=true 时回退 WebAudio 合成音。
 * 配置：$DSH_HOME/settings.yaml → dsh-sound-notify: 节。
 */
window.__ModuleLoader__.load({
	id: "dsh-sound-notify",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		var React = require("react");

		var NAMESPACE = "dsh-sound-notify";
		var DEFAULTS = {
			enabled: true,
			volume: 0.6,
			turnComplete: true,
			intervention: true,
			titleFlash: true,
			turnSoundData: "",
			interventionSoundData: "",
			useSynthFallback: false
		};

		var inject = ["sessions", "settingsScope", "slots"];

		/* ================= 音频 ================= */

		var audioElements = {};
		var warnedNoSrc = {};

		function synthBeep(kind, volume) {
			try {
				var Ctx = window.AudioContext || window.webkitAudioContext;
				if (!Ctx) return;
				var ctx = synthBeep.ctx || (synthBeep.ctx = new Ctx());
				if (ctx.state === "suspended") { void ctx.resume(); }
				var t0 = ctx.currentTime;
				var notes = kind === "intervention" ? [[660, 0, 0.09], [880, 0.12, 0.14]] : [[880, 0, 0.12]];
				for (var i = 0; i < notes.length; i++) {
					var osc = ctx.createOscillator();
					var gain = ctx.createGain();
					osc.type = "sine";
					osc.frequency.value = notes[i][0];
					var start = t0 + notes[i][1];
					var dur = notes[i][2];
					gain.gain.setValueAtTime(0, start);
					gain.gain.linearRampToValueAtTime(volume, start + 0.012);
					gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
					osc.connect(gain);
					gain.connect(ctx.destination);
					osc.start(start);
					osc.stop(start + dur + 0.02);
				}
			} catch (err) { void err; }
		}

		function resolveSrc(kind, config) {
			var data = kind === "intervention" ? config.interventionSoundData : config.turnSoundData;
			if (data && typeof data === "string" && data.indexOf("data:") === 0) return data;
			return null;
		}

		function play(kind, config) {
			var src = resolveSrc(kind, config);
			if (!src) {
				if (config.useSynthFallback) synthBeep(kind, config.volume);
				else if (!warnedNoSrc[kind]) {
					warnedNoSrc[kind] = true;
					console.warn("[sound-notify] 未选择音频文件（设置 → 提示音 → 选择音频文件）");
				}
				return;
			}
			var el = audioElements[kind];
			if (!el || el.__src !== src) {
				if (el) el.pause();
				el = new Audio(src);
				el.preload = "auto";
				el.__src = src;
				audioElements[kind] = el;
			}
			el.volume = Math.max(0, Math.min(1, Number(config.volume) || 0.6));
			try {
				el.currentTime = 0;
				var p = el.play();
				if (p && p.catch) p.catch(function () {
					if (config.useSynthFallback) synthBeep(kind, config.volume);
				});
			} catch (err) {
				if (config.useSynthFallback) synthBeep(kind, config.volume);
			}
		}

		/* ================= 标题闪烁 ================= */

		var titleState = { base: null, timer: null };
		function flashTitle(text) {
			try {
				if (titleState.base === null) titleState.base = document.title;
				document.title = text;
				if (titleState.timer) clearTimeout(titleState.timer);
				titleState.timer = setTimeout(function () {
					try { if (titleState.base !== null) document.title = titleState.base; } catch (e) { void e; }
				}, 3000);
			} catch (e) { void e; }
		}

		/* ================= 主体 ================= */

		function apply(ctx) {
			var config = { ...DEFAULTS };
			var boundScope = null;
			var pendingLocal = {}; // 字段 -> 本地乐观写入值（等待服务端回显确认）

			function forceSettingsUI() {
				if (settingsRowForceUpdate) { try { settingsRowForceUpdate(); } catch (e) { void e; } }
			}

			// 本地乐观更新：立即改 config 并刷新设置 UI，不等服务端往返
			function patchLocal(field, value) {
				pendingLocal[field] = value;
				config = { ...config };
				config[field] = value;
				forceSettingsUI();
			}

			// 配置：settingsScope 机会式绑定（远程浏览器为内存模式时用默认值）
			try {
				if (ctx.settingsScope && typeof ctx.settingsScope.bind === "function") {
					boundScope = ctx.settingsScope.bind({ namespace: NAMESPACE });
					var readCfg = function () {
						try {
							var snap = boundScope.getSnapshot();
							if (snap && snap.status === "ready" && snap.value && typeof snap.value === "object") {
								var next = { ...DEFAULTS, ...snap.value };
								// 尚未被服务端确认的本地写入暂以本地值为准，避免拖动途中回跳
								for (var f in pendingLocal) {
									if (Object.prototype.hasOwnProperty.call(pendingLocal, f)) {
										if (JSON.stringify(next[f]) === JSON.stringify(pendingLocal[f])) delete pendingLocal[f];
										else next[f] = pendingLocal[f];
									}
								}
								var changed = JSON.stringify(next) !== JSON.stringify(config);
								config = next;
								if (changed) forceSettingsUI();
							}
						} catch (err) { void err; }
					};
					readCfg();
					boundScope.subscribe(readCfg);
				}
			} catch (err) { void err; }

			function maybePlay(kind) {
				if (!config.enabled) return;
				if (kind === "turn" && !config.turnComplete) return;
				if (kind === "intervention" && !config.intervention) return;
				if (config.titleFlash) flashTitle(kind === "intervention" ? "🔔 需要你的介入" : "🔔 任务完成");
				play(kind, config);
			}

			/* ---------- 会话监控（订阅 + 轮询双保险） ---------- */

			var prev = new Map();

			function safeSnapshot() {
				try {
					var snap = ctx.sessions.list.getSnapshot();
					// SessionListState 的真实形状：{ ids: SessionId[], byId: Record<id, entry>, current, ... }
					if (snap && Array.isArray(snap.ids) && snap.byId && typeof snap.byId === "object") return snap;
				} catch (err) { void err; }
				return null;
			}

			function monitor() {
				var snap = safeSnapshot();
				if (!snap) return;
				var turnEdge = false;
				var pendingEdge = false;
				var seen = new Set();
				for (var i = 0; i < snap.ids.length; i++) {
					var id = snap.ids[i];
					var entry = snap.byId[id];
					if (!entry) continue;
					seen.add(id);
					var running = entry.running === true;
					var pending = entry.pendingInteraction != null;
					var completed = entry.completed === true;
					var before = prev.get(id);
					if (before) {
						if (before.running && !running) turnEdge = true;
						if (!before.completed && completed) turnEdge = true;
						if (!before.pending && pending) pendingEdge = true;
					}
					prev.set(id, { running: running, pending: pending, completed: completed });
				}
				for (var key of Array.from(prev.keys())) {
					if (!seen.has(key)) prev.delete(key);
				}
				if (pendingEdge) maybePlay("intervention");
				else if (turnEdge) maybePlay("turn");
			}

			try {
				monitor();
				ctx.sessions.list.subscribe(function () { monitor(); });
				// 轮询兜底：即使 subscribe 事件缺失，快照引用变更也会被 2s 轮询捕获
				setInterval(function () { try { monitor(); } catch (err) { void err; } }, 2000);
			} catch (err) {
				console.warn("[sound-notify] sessions 监听失败:", err && err.message);
			}

			/* ---------- 设置页 ---------- */
			registerSettingsSection(ctx, function () { return config; }, function () { return boundScope; }, patchLocal);
		}

		/* ================= 设置页 UI ================= */

		var settingsRowForceUpdate = null;

		function registerSettingsSection(ctx, getConfig, getScope, patchLocal) {
			try {
				var h = React.createElement;
				var persistTimers = {}; // 字段级持久化去抖（音量拖动等高频写）

				var persist = function (scope, field, value, debounceMs) {
					var write = function () {
						void scope.set(field, value).catch(function (e) { console.warn("[sound-notify] 写入设置失败:", e && e.message); });
					};
					if (debounceMs > 0) {
						if (persistTimers[field]) clearTimeout(persistTimers[field]);
						persistTimers[field] = setTimeout(write, debounceMs);
					} else { write(); }
				};

				var Section = function (props) {
					var cfg = getConfig();
					var scope = getScope();
					var react = React;
					var state = react.useState(0);
					settingsRowForceUpdate = function () { try { state[1](function (v) { return v + 1; }); } catch (e) { void e; } };

					var setField = function (field, value, debounceMs) {
						if (!scope) { console.warn("[sound-notify] 设置服务不可用（远程浏览器为内存模式）"); return; }
						if (patchLocal) patchLocal(field, value); // 先乐观更新 UI，再持久化
						persist(scope, field, value, debounceMs || 0);
					};
					var pickFile = function (field, file) {
						if (!file) return;
						var reader = new FileReader();
						reader.onload = function () { setField(field, String(reader.result || "")); };
						reader.readAsDataURL(file);
					};
					var tryPlay = function (kind) {
						var el = audioElements[kind];
						var src = resolveSrc(kind, getConfig());
						if (el && el.__src === src) { try { el.currentTime = 0; void el.play(); } catch (e) { void e; } return; }
						play(kind, { ...getConfig() });
					};

					var row = function (label, control) {
						return h("div", { key: label, style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px", padding: "10px 0", borderBottom: "1px solid rgba(128,140,170,.16)" } },
							h("span", { style: { fontSize: "13.5px" } }, label), control);
					};
					var checkbox = function (field, text) {
						return h("label", { style: { display: "flex", alignItems: "center", gap: "8px", fontSize: "13.5px", cursor: "pointer" } },
							h("input", { type: "checkbox", checked: !!getConfig()[field], onChange: function (e) { setField(field, e.target.checked); } }),
							text || "");
					};
					var soundPicker = function (dataField, kind, labelText) {
						var c = getConfig();
						var hasData = !!(c[dataField] && String(c[dataField]).indexOf("data:") === 0);
						return row(labelText,
							h("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
								h("label", { style: { fontSize: "12.5px", cursor: "pointer", border: "1px solid rgba(128,140,170,.3)", borderRadius: "7px", padding: "4px 10px" } },
									"选择音频文件",
									h("input", { type: "file", accept: "audio/*", style: { display: "none" }, onChange: function (e) { pickFile(dataField, e.target.files && e.target.files[0]); } })),
								hasData ? h("span", { style: { fontSize: "12px", color: "#34d399" } }, "✓ 已选用文件") : h("span", { style: { fontSize: "12px", opacity: 0.65 } }, "未选用"),
								hasData ? h("button", { onClick: function () { setField(dataField, ""); }, style: { fontSize: "12px", cursor: "pointer", background: "transparent", border: "none", color: "#f87171" } }, "清除") : null,
								h("button", { onClick: function () { tryPlay(kind); }, style: { fontSize: "12px", cursor: "pointer", background: "transparent", border: "1px solid rgba(128,140,170,.3)", borderRadius: "6px", color: "inherit", padding: "3px 10px" } }, "▶ 试听")));
					};

					return h("div", { style: { padding: "4px 2px" } },
						h("div", { style: { fontSize: "12.5px", opacity: 0.7, marginBottom: "12px", lineHeight: 1.7 } },
							"回合完成与需要人工介入时播放提示音（不分前后台）。自选音频保存在 settings.yaml，随配置快照同步到其他机器；建议 1MB 以内的短音频。"),
						row("启用提示音", checkbox("enabled")),
						row("音量", h("div", { style: { display: "flex", alignItems: "center", gap: "10px" } },
						h("input", { type: "range", min: "0", max: "1", step: "0.05", value: Number(getConfig().volume), onChange: function (e) { setField("volume", Number(e.target.value), 300); }, style: { width: "160px" } }),
						h("span", { style: { fontSize: "12px", opacity: 0.7, minWidth: "36px", textAlign: "right", fontVariantNumeric: "tabular-nums" } }, Math.round(Number(getConfig().volume) * 100) + "%"))),
						row("回合完成时提示", checkbox("turnComplete")),
						soundPicker("turnSoundData", "turn", "完成提示音"),
						row("需要人工介入时提示", checkbox("intervention")),
						soundPicker("interventionSoundData", "intervention", "介入提示音"),
						row("标签页标题闪烁提醒", checkbox("titleFlash")),
						row("无音频文件时用内置合成音", checkbox("useSynthFallback"))
					);
				};

				ctx.slots.inject("settings.section", () => ctx.slots.register({
					name: "settings.section",
					id: "sound-notify",
					order: 60,
					label: () => "提示音"
				}, Section));
			} catch (err) {
				console.warn("[sound-notify] 设置页注册失败:", err && err.message);
			}
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
