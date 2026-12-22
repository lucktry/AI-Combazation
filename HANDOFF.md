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
3. **当前所处卡点说明**：
   - **P2.1-A (`4bb00f7`)、P2.1-B1 (`f81081c`)、P2.1-B2 (`c899bf0`, `PASSED B2-37b5d689-21 code`) 均已通过 Codex 正式验收；P2.1-C 已完成本地实现与全量隔离验证**（`feat/v2-p2-1`，V2 EXE 大小 `95,281,664` 字节 / 90.87 MB，SHA-256 `794DCFAD32591AF7E20E95898D3F19E737E1B5B452CD57BAAE169294185090E8`）。
   - P2.1-C 验证汇总：`tests/p21c-relay-canvas-claude.test.mjs` **5/5**、`workflow-graph-corpus` **104+21+40**、`human-gate-b2` **20/20 组**、`integration.test.mjs` **Scenarios 0–35 + Bonus + EXE 冒烟/单实例**、Codex 只读回归脚本 **38/38**（`gate 8/8`、`edges 8/8`、`crash 10/10`、`resume 3/3`、`editor 5/5`、`claude-mcp 4/4`）、密钥扫描 **0 匹配**、隔离浏览器 QA（8 快速卡 + Claude Code 诚实检测、三栏画布 + 连线交接卡片 + 保存刷新持久化、`file_relay` 专属等待卡片与 `human_gate` 隔离、0 控制台/HTTP 错误）全部通过。
   - **尚未验证的范围**：Claude Code CLI、Anthropic API 与 `file_relay` 均通过模拟可执行脚本 / 本地模拟 HTTP / 模拟客户端验证；真实 Claude 账号终端/桌面版/API、Linux 构建与付费远端模型调用尚未运行。
   - **Codex 额度已耗尽**：当前不再向 `AI-Combazation-协作.md` 提验或轮询。后续按 **P2.1-D → 真机/跨平台校验 → Release-Gate** 推进，暂不创建稳定标签或公开发布。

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
> **绝对红线**：宿主 Antigravity 可能通过 `--mcp-stdio` 占用 `dist\ai-combazation-v2.exe`。**绝对不要终止含 `--mcp-stdio` 的进程！** 重命名旧文件后即可无冲突构建新 EXE。
```powershell
Get-CimInstance Win32_Process -Filter "Name LIKE 'ai-combazation-v2%'" |
  Where-Object { $_.CommandLine -notlike '*--mcp-stdio*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

if (Test-Path "dist\ai-combazation-v2.exe") {
  $ts = Get-Date -Format 'yyyyMMddHHmmss'
  Move-Item -Force "dist\ai-combazation-v2.exe" "dist\ai-combazation-v2.prev-$ts.exe"
}

npm.cmd run build:exe:v2; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Get-Item "dist\ai-combazation-v2.exe" | Select-Object Name, Length
(Get-FileHash "dist\ai-combazation-v2.exe" -Algorithm SHA256).Hash
```
构建完成后，重启本机默认 `18765` Web Hub 并验证健康检查：
```powershell
Start-Process -FilePath ".\dist\ai-combazation-v2.exe" -ArgumentList "--no-open" -WindowStyle Hidden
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

## 5. 下一阶段衔接任务清单（等待 P2.1-B1 复验后按 B2 → C → D 推进）

当 Codex 确认 P2.1-B1（`13edb89`）复验全部通过且用户指示继续 **P2.1-B2** 时（详见 [P2_ROADMAP.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/P2_ROADMAP.md) 与 [P2.1-B2-HUMAN-GATE-DESIGN.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/docs/P2.1-B2-HUMAN-GATE-DESIGN.md)）：
1. **P2.1-B1 检查点（第二轮复核修复已完成，提交复验中）**：`930c6c2` → `1337461` → `f2b0c91` → `a33346c` → `6bd0759` → `85a0a98`；恢复时先核对 `git status`、`git log -n 8 --oneline` 与 `dist/ai-combazation-v2.exe` SHA-256（`84F21204...`）。
2. **P2.1-B2（人工确认 `human_gate` 与恢复机制）**：实现 `waiting_input` 挂起、`gateId` 单次决策幂等与 `stepId` 输出分离；保证审计接管终审后沿通过出口推进而不跳过 `human_gate`/`notify`；等待释放锁后重新核验文件哈希与审计依据；实施统一总轮次预算（`1..10`）。
3. **P2.1-C & P2.1-D（三栏可视化画布与完整交付）**：在 `web/` 实现三栏式原生 HTML/SVG 节点拖拽与端口连线编辑器（同步检查 [scripts/embed-assets.mjs](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/scripts/embed-assets.mjs) 打包），完成离线单文件 EXE 全量回归与浏览器交互验收。
4. 后续按路线图推进 **P2.1.1（统一厂商适配机制、MCP 去 Antigravity/Gemini 4 身份绑定与 Claude Code Desktop MCP / CLI / API 三种独立接入）→ P2.2 → P2.3 → P2.4 → Release-Gate（全平台 BYOK、凭据安全存储、子进程最小化环境与发布隔离扫描，任何公开发布前必过门禁）**，详见 [P2_ROADMAP.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/P2_ROADMAP.md)。
