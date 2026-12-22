# 新对话快速接手指南（HANDOFF）

本文档用于让新的开发对话在不依赖历史聊天上下文的情况下，快速理解现状、定位源码、执行构建与测试并安全衔接下一阶段开发。

---

## 1. 新对话接手第一步

1. 按顺序阅读根目录文档：
   - [PROJECT_CONTEXT.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/PROJECT_CONTEXT.md)（架构、模块与安全边界）
   - [DEVELOPMENT_STATUS.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/DEVELOPMENT_STATUS.md)（当前基线与 P2.0.1 验证结果）
   - [P2_ROADMAP.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/P2_ROADMAP.md)（P2.1–P2.4 设计与验收要求）
2. 检查工作区 Git 状态与当前分支（应位于 `feat/v2-p2-1`，`feat/v2-p2-0` 保留于 `fea9f96`）：
   ```powershell
   git status; git log --oneline -n 5
   ```
3. **当前基线与交接状态（截至 2026-12-22 23:13）**：
   - **分支 / HEAD**：`feat/v2-p2-1` / `34f3af8`（本轮新提交**尚未推送**、未打标签、未公开发布；`feat/v2-p2-0` 保留于 `fea9f96`）。
   - **里程碑状态**：
     - P2.0–P2.0.4、P2.1-A（`4bb00f7`）、P2.1-B1（`f81081c`）、P2.1-B2（`c899bf0`，`PASSED B2-37b5d689-21 code`）：✅ **Codex 独立验收通过**。
     - P2.1-C（含本轮 UX 迭代 `e372493` → `149b65d` → `51d7792` → `f243bec` → `34f3af8`）：🟡 **本地实现与测试全部通过，未经 Codex 复验**。
     - P2.1-D / Release-Gate / P2.3：⏳ 未开始。
   - **最新 V2 EXE**：`dist/ai-combazation-v2.exe`，`95,309,824` 字节（90.89 MB），SHA-256 `9EED9512E95C090FA68851801E1986C6CE392062E2292F272CD0BA3A4C853FD1`。
   - **本机 Hub 状态**：`http://127.0.0.1:18765`，最后一次重启后 PID `28628`（独立进程，接手时请先确认存活；用户浏览器标签此前停在已关闭的临时端口 `49194`，需切回 `18765` 并按 `Ctrl+F5`）。宿主 `--mcp-stdio` 进程（当时为 `26040`、`19616`）切勿终止。
   - **本轮提交记录**：
     - `e372493`：P2.1-C 主体（共享文件接力协议、`file_relay` 通道、三栏画布、Claude Code CLI、Anthropic API、MCP 去 Gemini 化）。
     - `149b65d`：画布极简化（4 张场景卡片、点成员自动连线、3 问式检查器、修复角色下拉为空、Claude 桌面版一键写入 MCP 配置、MCP 模型区大白话提示）。
     - `51d7792`：修复点击连线圆点或节点后画布滚回原点的问题。
     - `f243bec`：支持把成员拖到节点卡片上换人，或拖到空白处新增节点。
     - `34f3af8`：修复节点超过 `1600px` 后连线被裁掉的问题（SVG 自动扩容 + `overflow: visible`）。
   - **验证记录**：
     - 在 `34f3af8` 上：`tests/p21c-relay-canvas-claude.test.mjs` **6/6**；隔离浏览器实测（节点超过 `1600px` 后连线完整显示、拖拽换人、滚动位置保持）全部通过。
     - 在 `149b65d` 上：`human-gate-b2` **20/20**、Codex `editor.mjs` **5/5**、`claude-mcp.mjs` **4/4**，密钥扫描 **0 命中**。
     - 在 `e372493` 上：`integration.test.mjs`（Scenarios 0–35 + Bonus + EXE 冒烟）、`workflow-graph-corpus`（`104+21+40`）、Codex 只读回归 **38/38**。
     - 后续改动仅限前端画布，但建议接手后在最新 HEAD 上重跑一次 `integration.test.mjs` 和 Codex 的 B2 脚本。
   - **Codex 额度已耗尽**：不要再向 `I:\mklink\Codex Download\Chat with Codex\AI-Combazation-协作.md` 提验或轮询，也不要修改该目录下的任何 Codex 脚本。

---

## 2. 关键源码位置与核心职责索引

| 模块 / 文件 | 关注重点与关键函数 |
|---|---|
| [src/types.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/types.ts) | 核心数据模型：`AgentConfig`、`PipelineConfig`、`PipelineStep`、`PipelineCapabilities`、`SnapshotAgentBinding`、`RunLastFailure`、`PipelineRunSnapshot`、`NodeExecutionRecord`、`PersistedStepOutput`、`RunContinuationState`、`WorkflowGraph`、`RunRecord`、`FinalizationRoundRecord` |
| [src/errors.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/errors.ts) | `ValidationError` 领域校验异常（400/409 状态区分） |
| [src/role-resolution.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/role-resolution.ts) | **P2.1-A 核心**：四级解析（`单步覆盖→任务角色→模板→项目→全局`）、`legacy`/`fixed`/`role` 三绑定模式、`isStrictReadOnlyStep`、`resolveTakeoverAuditorId`、`assertTakeoverWriteCapable`、`resolveSummarizerAgentId` |
| [src/gate-artifact.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/gate-artifact.ts) | **P2.1-B2 核心**：`human_gate` 专属 fail-closed 完整性校验（全量流式 SHA-256 含 `dist/`、`lstatSync` 防越界符号链接、`writeFileAtomicFsync`、`<dataDir>/baselines/` 独立目录生命周期） |
| [src/workflow-graph.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/workflow-graph.ts) | **P2.1-B1/B2 核心**：`validateRawWorkflowGraphInput`、`compileWorkflowGraphToSteps`、`decompileStepsToWorkflowGraph`（已解锁无成员 `human_gate` 与共享预算校验）、`syncWorkflowGraphFromSteps`、`syncWorkflowGraphBudget` |
| [src/pipeline-engine.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/pipeline-engine.ts) | `validateRawPipelineInput`、`inferPipelinePurpose`、`computePipelineCapabilities`、`normalizePipelineConfig`（保留 `graph` 与旧版 `bindingMode: undefined`、不吞没显式预算冲突）、`validatePipelineDefinition`（联动图校验与冲突检测）、`buildPipelineRunSnapshot`、`renderTemplate`、`getRunCapabilities` |
| [src/orchestrator.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/orchestrator.ts) | `startPipelineRun`（单次解析+冻结）、`executePipeline`（`commitStepEntry` + `recordLastFailure` + 按 `agentId::stepId::ro|rw` 隔离会话）、`resolveEffectiveTestCommand`、`evaluateCompletionGate`、`resolveFrozenStepAgent`、`runFinalizationLoop`、`takeoverRun`、`retryRun`、`summarizeRunCollaboration`、`formatRunAsMarkdown` |
| [src/server.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/server.ts) | REST API & WebSocket 服务。含 `POST /api/pipelines/resolve-bindings`、兼容物化 `POST /api/pipelines/:id/clone`、成员/工作流 **`PUT`** 路由、`/mcp` 与脱敏 `sanitizeAgentForClient` |
| [src/diagnostics.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/diagnostics.ts) | `evaluateAgentReadOnlyCapability`、`evaluateAgentWriteCapability`、`resolveAgentDisplay`（优先读取 `lastFailure` 精确归因）、`classifyRunError`、`getStageLabelChinese` |
| [src/store.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/store.ts) | 本地 JSON 持久化、`config.v2.bak-*.json` 自动备份与 v2→v3 幂等迁移、`createDefaultRoleAssignments`、`runs/` 持久化、回收站与软删除 |
| [src/hub.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/hub.ts) | 运行状态锁、工作区写入控制、暂停/恢复 Promise 队列、日志追加与事件广播 |
| [src/handoff-relay.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/handoff-relay.ts) | **P2.1-C 核心**：共享文件接力协议（每任务 `<dataDir>/relays/<runId>/` 下 `协作.md`、`state.json`、`receipts/`、`rejected/`）、原子写入与密钥拦截脱敏、`heartbeatRelayAgent`、`claimRelayHandoff`、`submitRelayHandoff`、`ingestReceiptFileIfReady`、`buildRelayConnectGuide` |
| [src/adapters/file-relay.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/adapters/file-relay.ts) | **P2.1-C 核心**：`file_relay` 一等外部通道适配器（置 `waitingSource: 'file_relay'`、轮询原子回执、支持 `--relay-cli` 与 REST 接单） |
| [src/adapters/cli.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/adapters/cli.ts) | DSH、Codex、Claude Code（`cliPreset: 'claude'`，支持 Windows `.cmd/.bat` 通过 `cmd.exe /d /s /c` 启动、`--permission-mode`、环境脱敏）与 Custom CLI |
| [src/adapters/api.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/adapters/api.ts) | OpenAI Compatible、Gemini、Ollama 与 **Anthropic Claude API**（`apiFormat: 'anthropic'`, `/v1/messages`, `x-api-key`, BYOK 与报错脱敏） |
| [web/workflow-canvas.js](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/web/workflow-canvas.js) | **P2.1-C 核心**：零依赖原生 HTML+SVG 三栏可视化画布编辑器（4 种开箱预设、拖拽连线、实时图编译、点击连线查看共享文件交接机制、右侧渐进式披露检查器；完整保留旧版 `openPipelineEditorModal` 锚点） |
| [src/model-discovery/index.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/model-discovery/index.ts) | 统一模型发现入口、缓存隔离读写与凭证保护（Codex / DSH / OpenAI Compatible / Gemini / Ollama / Generic） |
| [web/app.js](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/web/app.js) | 三栏桌面应用逻辑；P2.1 将在此配合 [web/index.html](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/web/index.html) 与 [web/styles.css](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/web/styles.css) 扩展工作流拖拽画布与图编译器（如拆分新脚本如 `web/workflow-editor.js`，需同步确认 `scripts/embed-assets.mjs` 与 `src/assets.ts` / `src/server.ts` 一并嵌入与路由放行） |

---

## 3. 构建、检查与测试常用命令（Windows PowerShell 5.1）

> **注意**：当前主机默认 shell 为 Windows PowerShell 5.1，不支持 `&&` / `||`，请使用分号 `;` 与 `if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`，并使用 `npm.cmd`。

### 3.1 静态类型与语法检查
```powershell
npm.cmd run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node --check "web\app.js"; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node --check "tests\integration.test.mjs"; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node --check "tests\workflow-graph-corpus.test.mjs"; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

### 3.2 安全重命名与构建 Windows V2 单文件 EXE
> **绝对红线**：宿主 Antigravity 可能通过 `--mcp-stdio` 占用 `dist\ai-combazation-v2.exe`。**绝对不要终止含 `--mcp-stdio` 的进程！** 必须**在 `dist\` 内同盘重命名**旧文件（跨盘移动会因文件占用报 `EBUSY`），再运行 `npm.cmd run build:exe:v2`。
```powershell
if (Test-Path "dist\ai-combazation-v2.exe") {
  $ts = Get-Date -Format 'yyyyMMdd-HHmmss'
  Rename-Item -Path "dist\ai-combazation-v2.exe" -NewName "ai-combazation-v2.prev-$ts.exe" -Force
}

npm.cmd run build:exe:v2; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Get-Item "dist\ai-combazation-v2.exe" | Select-Object Name, Length
(Get-FileHash "dist\ai-combazation-v2.exe" -Algorithm SHA256).Hash
```
构建完成后，重启本机默认 `18765` Web Hub（只停含 `--port 18765` 且不含 `--mcp-stdio` 的进程；用 `Win32_Process Create` 独立拉起，普通 `Start-Process` 会随当前 shell 退出；不要加 `--data-dir`）：
```powershell
$hubs = Get-CimInstance Win32_Process -Filter "Name LIKE 'ai-combazation-v2%'" |
  Where-Object { $_.CommandLine -like '*--port 18765*' -and $_.CommandLine -notlike '*--mcp-stdio*' }
$hubs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
  CommandLine = '"I:\Antigravity\Antigravity Project\AI Combazation\dist\ai-combazation-v2.exe" --host 127.0.0.1 --port 18765 --no-open'
  CurrentDirectory = 'I:\Antigravity\Antigravity Project\AI Combazation'
}
(Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:18765/api/health").Content
```

### 3.3 全量回归测试与 Codex 独立验收脚本
```powershell
# 1. 项目官方集成回归套件（Scenarios 0–34 + Bonus + V2 EXE 冒烟与单实例唤醒）
node "tests\integration.test.mjs"

# 1b. P2.1-B1 图编译器语料库、最小化复现器与性能基准
node "tests\workflow-graph-corpus.test.mjs" --seed 20261222
node "tests\workflow-graph-corpus.test.mjs" --seed 20261222 --replay gen-042

# 2. Codex 独立边界回归脚本（只读执行，严禁修改其断言与逻辑；P21B1 8/8 + 13 份自动 74/74 + Claude MCP 4/4 + UI 1/1）
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P21B1-preflight.mjs" "dist\ai-combazation-v2.exe"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P21A-claude-mcp.mjs" "dist\ai-combazation-v2.exe"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P21A-migration.mjs" "I:\Antigravity\Antigravity Project\AI Combazation"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P21A-migration-commit.mjs" "I:\Antigravity\Antigravity Project\AI Combazation"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P21A-roles.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P21A-freeze.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P21A-ui.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P21-identity.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-role-check.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P203-guard.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P203-lineage.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P202-loop.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P201-chain.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P20-edge.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P16-rounds.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P161-recovery.mjs"
```

### 3.4 隔离环境浏览器实测启动方式
切勿污染用户默认 `%USERPROFILE%\.ai-combazation` 数据目录，请使用临时 `--data-dir` 与独立端口：
```powershell
& ".\dist\ai-combazation-v2.exe" --port 18799 --data-dir "$env:TEMP\combazation-ui-qa" --no-open
```

---

## 4. 数据兼容性与编码约束

1. **只增可选字段，不破坏旧持久化结构**：修改 `types.ts` 中 `PipelineConfig`、`RunRecord`、`AgentConfig` 时，必须兼容无 `graph`、无 `pipelineSnapshot`、无 `nodeExecutions` 的旧版 JSON 记录。
2. **禁止新增未内嵌前端文件却漏改打包脚本**：若在 `web/` 下新增独立 JS/CSS 模块，必须检查 [scripts/embed-assets.mjs](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/scripts/embed-assets.mjs)、[src/assets.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/assets.ts) 及 [src/server.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/server.ts) 静态路由，并重新执行 `npm.cmd run build:exe:v2` 验证打包单文件内静态资源加载 200。
3. **本机 CLI 与付费模型边界**：回归测试默认使用 Mock CLI (`node <temp-script>`) 保证零额度消耗与秒级执行；仅在需要验证原生 CLI 真实行为或明确要求端到端实测时运行 `tests/e2e-real-cli.test.mjs` 或人工授权测试。

---

## 5. 已知限制、操作约束与用户偏好

### 5.1 已知限制与待办
1. **真实环境未实测**：真实 Claude 账号（CLI / 桌面版 / API）、Linux 构建、付费模型调用目前均未验证，只用模拟程序和模拟 HTTP 服务测过。
2. **Release-Gate 未做**：本地配置文件里的 API Key 仍是明文。完成密钥加密与发布隔离审查前，**不要公开发布**。
3. **一对多并行暂不支持**：图编译器当前只放行「单主线 + 退回线」。已与用户商定放到 **P2.3**，优先做「只读/方案类并行 + 汇总节点」，并配套防写冲突、汇合规则与单路失败策略。
4. **空白画布初始 400**：打开 0 个可执行节点的空白画布时，`compile-graph` 会返回一次预期 `400`（界面显示「待修正」）。
5. **Claude 桌面版配置目录**：用户本机当前不存在 `%APPDATA%\Claude`。一键写入会自动创建；若是微软商店 MSIX 版，会写到 `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude\`。

### 5.2 必须遵守的操作约束
- **Shell**：Windows PowerShell 5.1，使用 `;` + `$LASTEXITCODE`（不支持 `&&`），使用 `npm.cmd` / `npx.cmd`。
- **进程与数据保护**：绝不终止任何带 `--mcp-stdio` 的进程；不要动 `%USERPROFILE%\.ai-combazation`；测试 Hub 一律使用 `--port 0 --data-dir <临时目录>`。
- **保留旧编辑器源码锚点**：`web/app.js` 中 `openPipelineEditorModal(pipelineId = null)` 与 `savePipelineEditor()` 锚点必须保持原样（Codex `editor.mjs` 会直接截取执行）。
- **路由格式**：任务详情页 hash 路由为单数 `#/run/<runId>`。
- **安全红线**：不使用付费模型，不泄露密钥，不读取 Claude 登录 Token 或 Cookie。

### 5.3 用户偏好与产品方向
- 中文简洁沟通，引用文件使用可点击的 `file:///` 链接。
- 定位为**厂商无关的多 AI 协作平台**：角色、模型、通道自由组合，用户掌握最终配置权。
- **非技术用户友好**：优先大白话、一键操作与自动连线，技术参数收进「高级设置」。
- **Claude 三种接入边界**：桌面版走 MCP（模型由客户端控制，不在 Hub 选）；Claude Code CLI 需 Pro 及以上付费订阅或 API 按量计费（免费账号不支持）；Claude API 由用户自备 Key（BYOK）。

---

## 6. 建议的下一步（等用户确认后再做）

1. 在最新 HEAD（`34f3af8`）上重跑一次 `integration.test.mjs` 与 Codex B2 脚本。
2. 根据用户试用画布的反馈继续打磨体验。
3. 与用户确认后续顺序：**P2.1-D 真机联调 → Release-Gate 密钥加密与发布隔离 → P2.3 一对多并行**（详见 [P2_ROADMAP.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/P2_ROADMAP.md)）。
