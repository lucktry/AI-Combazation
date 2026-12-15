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
   - **P2.1-A 第一轮修复（角色自由分配、圆桌解析、克隆拦截、备份原子保底与推理强度冻结）已开发完成、72/72 Codex 验收项与项目全量测试全部通过**（`feat/v2-p2-1`，功能提交 `4bb00f7`，V2 EXE 大小 `94,984,192` 字节，SHA-256 `858EDA3160581427CC916B66F7CB7BABDB39DA48D30F5C9D114EC3A79E0A90EA`）。
   - **暂勿直接开工 P2.1-B1，暂未创建稳定标签**，等待用户通知 Codex 对 `4bb00f7` 复验通过后再按 **P2.1-B1 → P2.1-B2 → P2.1-C → P2.1-D** 顺序推进。

---

## 2. 关键源码位置与核心职责索引

| 模块 / 文件 | 关注重点与关键函数 |
|---|---|
| [src/types.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/types.ts) | 核心数据模型：`AgentConfig`、`PipelineConfig`、`PipelineStep`、`PipelineCapabilities`、`SnapshotAgentBinding`、`RunLastFailure`、`PipelineRunSnapshot`、`NodeExecutionRecord`、`PersistedStepOutput`、`RunContinuationState`、`WorkflowGraph`、`RunRecord`、`FinalizationRoundRecord` |
| [src/errors.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/errors.ts) | `ValidationError` 领域校验异常（400/409 状态区分） |
| [src/role-resolution.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/role-resolution.ts) | **P2.1-A 核心**：四级解析（`单步覆盖→任务角色→模板→项目→全局`）、`legacy`/`fixed`/`role` 三绑定模式、`isStrictReadOnlyStep`、`resolveTakeoverAuditorId`、`assertTakeoverWriteCapable`、`resolveSummarizerAgentId` |
| [src/pipeline-engine.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/pipeline-engine.ts) | `inferPipelinePurpose`、`computePipelineCapabilities`、`normalizePipelineConfig`（保留旧版 `bindingMode: undefined`）、`validatePipelineDefinition`、`buildPipelineRunSnapshot`（按节点冻结模型/空提示词/来源/能力并脱敏）、`renderTemplate`、`getRunCapabilities` |
| [src/orchestrator.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/orchestrator.ts) | `startPipelineRun`（单次解析+冻结）、`executePipeline`（`commitStepEntry` + `recordLastFailure` + 按 `agentId::stepId::ro|rw` 隔离会话）、`resolveEffectiveTestCommand`、`evaluateCompletionGate`、`resolveFrozenStepAgent`、`runFinalizationLoop`、`takeoverRun`、`retryRun`、`summarizeRunCollaboration`、`formatRunAsMarkdown` |
| [src/server.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/server.ts) | REST API & WebSocket 服务。含 `POST /api/pipelines/resolve-bindings`、兼容物化 `POST /api/pipelines/:id/clone`、成员/工作流 **`PUT`** 路由、`/mcp` 与脱敏 `sanitizeAgentForClient` |
| [src/diagnostics.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/diagnostics.ts) | `evaluateAgentReadOnlyCapability`、`evaluateAgentWriteCapability`、`resolveAgentDisplay`（优先读取 `lastFailure` 精确归因）、`classifyRunError`、`getStageLabelChinese` |
| [src/store.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/store.ts) | 本地 JSON 持久化、`config.v2.bak-*.json` 自动备份与 v2→v3 幂等迁移、`createDefaultRoleAssignments`、`runs/` 持久化、回收站与软删除 |
| [src/hub.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/hub.ts) | 运行状态锁、工作区写入控制、暂停/恢复 Promise 队列、日志追加与事件广播 |
| [src/adapters/cli.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/adapters/cli.ts) | DSH（通过临时 `--patch` YAML 传模型/Provider/推理等级）、Codex（`--sandbox read-only`/`workspace-write` 与 `-m` / `model_reasoning_effort`）、Custom CLI（环境变量 `AI_COMBAZATION_MODEL` / `AI_COMBAZATION_REASONING_EFFORT`） |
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
# 1. 项目官方集成回归套件（Scenarios 0–32 + Bonus + V2 EXE 冒烟与单实例唤醒）
node "tests\integration.test.mjs"

# 2. Codex 独立边界回归脚本（只读执行，严禁修改其断言与逻辑，合计 71 项自动 + 1 项浏览器圆桌）
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P21A-migration.mjs" "I:\Antigravity\Antigravity Project\AI Combazation"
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

## 5. 下一阶段衔接任务清单（等待 P2.1-A 复验后按 B1 → B2 → C → D 推进）

当 Codex 确认 P2.1-A 复验全部通过且用户指示继续 **P2.1-B1** 时（详见 [P2_ROADMAP.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/P2_ROADMAP.md) 的修订约束）：
1. **P2.1-B1（工作流双向图编译器）**：采用单一平铺 `WorkflowGraphNode` 结构，实现严格图静态校验、`WorkflowGraph <-> PipelineStep[]` 无损往返编译/反编译、传 `graph` + `steps` 一致性比对与 `expectedRevision` 409 乐观锁。
2. **P2.1-B2（人工确认 `human_gate` 与恢复机制）**：实现 `waiting_input` 挂起、`gateId` 单次决策幂等与 `stepId` 输出分离；保证审计接管终审后沿通过出口推进而不跳过 `human_gate`/`notify`；等待释放锁后重新核验文件哈希与审计依据；实施统一总轮次预算（`1..10`）。
3. **P2.1-C & P2.1-D（三栏可视化画布与完整交付）**：在 `web/` 实现三栏式原生 HTML/SVG 节点拖拽与端口连线编辑器（同步检查 [scripts/embed-assets.mjs](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/scripts/embed-assets.mjs) 打包），完成离线单文件 EXE 全量回归与浏览器交互验收。
4. 后续按路线图推进 **P2.1.1（统一厂商适配机制、MCP 去 Antigravity/Gemini 4 身份绑定与 Claude Code Desktop MCP / CLI / API 三种独立接入）→ P2.2 → P2.3 → P2.4**（其中 MCP 去厂商化、中性通道名、`src/hub.ts`/`src/model-discovery/generic.ts`/`web/app.js` 修正与 Claude 三模式合规/BYOK 约束详见 [P2_ROADMAP.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/P2_ROADMAP.md#L86-L101)，**当前严格停留在 P2.1-A `4bb00f7` 等待 Codex 独立复验，暂不实施 P2.1-B1 或 P2.1.1**）。
