# 新对话快速接手指南（HANDOFF）

本文档用于让新的开发对话在不依赖历史聊天上下文的情况下，快速理解现状、定位源码、执行构建与测试并安全衔接下一阶段开发。

---

## 1. 新对话接手第一步

1. 按顺序阅读根目录文档：
   - [PROJECT_CONTEXT.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/PROJECT_CONTEXT.md)（架构、模块与安全边界）
   - [DEVELOPMENT_STATUS.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/DEVELOPMENT_STATUS.md)（当前基线与 P2.0.1 验证结果）
   - [P2_ROADMAP.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/P2_ROADMAP.md)（P2.1–P2.4 设计与验收要求）
2. 检查工作区 Git 状态与当前分支（应位于 `feat/v2-p2-0`）：
   ```powershell
   git status; git log --oneline -n 5
   ```
3. **当前所处卡点说明**：
   - **P2.0.4 执行状态与恢复上下文隔离修复已开发完成、测试全部通过并已提交推送**（功能提交 `29db5ac`，V2 EXE SHA-256 `3830905C5E9469393351A7698C479CA555BC984F63F7669A420810401170D198`）。
   - **暂勿直接开工 P2.1，暂未创建 P2.0.2 – P2.0.4 标签**，等待用户通知 Codex 对 `29db5ac` 复验通过并下达进入 P2.1 的开发指令。

---

## 2. 关键源码位置与核心职责索引

| 模块 / 文件 | 关注重点与关键函数 |
|---|---|
| [src/types.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/types.ts) | 核心数据模型：`AgentConfig`、`PipelineConfig`、`PipelineStep`、`PipelineCapabilities`、`SnapshotAgentBinding`、`PipelineRunSnapshot`、`NodeExecutionRecord`、`PersistedStepOutput`、`RunContinuationState`、`WorkflowGraph`、`RunRecord`、`FinalizationRoundRecord` |
| [src/pipeline-engine.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/pipeline-engine.ts) | `inferPipelinePurpose`、`computePipelineCapabilities`、`normalizePipelineConfig`、`validatePipelineDefinition`、`buildPipelineRunSnapshot`（按节点冻结绑定与脱敏）、`renderTemplate`（`{{...}}` 双花括号与预览）、`getRunCapabilities` |
| [src/orchestrator.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/orchestrator.ts) | `startPipelineRun`、`executePipeline`、`resolveEffectiveTestCommand`、`evaluateCompletionGate`、`resolveFrozenStepAgent`、`runFinalizationLoop`、`takeoverRun`、`retryRun`（由 `pipelineSnapshot` + `continuationState` / 有界 `sourceRunId` 追溯重建）、`pauseRun`/`resumeRun`/`controlRunRounds`、`formatRunAsMarkdown` |
| [src/server.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/server.ts) | REST API & WebSocket 服务。**重要路由约定**：成员更新为 **`PUT /api/agents/:id`**，工作流更新为 **`PUT /api/pipelines/:id`**（并非 `PATCH`）；另有 `/api/models/*`、`/api/runs/*`、`/api/projects/*`、`/mcp`。所有面向客户端返回必须经 `sanitizeAgentForClient` 脱敏 |
| [src/diagnostics.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/diagnostics.ts) | `evaluateAgentReadOnlyCapability`（判断 Codex沙箱 / API无文件系统 / 不支持只读）、`classifyRunError`（中文错误分类与建议操作，含 `test_failed`）、`getStageLabelChinese` |
| [src/store.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/store.ts) | 本地 JSON 读写、`runs/` 持久化、回收站与软删除/恢复、历史格式向后兼容加载 |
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
# 1. 项目官方集成回归套件（Scenarios 0–31 + Bonus + V2 EXE 冒烟与单实例唤醒）
node "tests\integration.test.mjs"

# 2. Codex 独立边界回归脚本（只读执行，严禁修改其断言与逻辑，合计 51 项）
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P203-guard.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-P203-lineage.mjs"
node "I:\mklink\Codex Download\Chat with Codex\AI-Combazation-role-check.mjs"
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

## 5. 下一阶段衔接任务清单（P2.1 准备就绪）

当 Codex 确认 `29db5ac`（P2.0.4）复验全部通过且用户指示开始 **P2.1** 时：
1. 在 `src/types.ts` 与 `src/pipeline-engine.ts` 中补齐画布静态图校验器与 `WorkflowGraph -> PipelineStep[]` 编译/反编译（由现有 `steps` 生成画布坐标与连线）接口（按需暴露 REST/MCP 校验与编译端点）。
2. 在「工作流」页实现三栏式原生 HTML/SVG 可视化节点拖拽与端口连线编辑器（支持 `start`、`work`、`audit`、`human_gate`、`notify`、`end`，支持放大/缩小/平移/自动布局/Undo-Redo/双花括号模板预览）。
3. 补齐 `human_gate` 运行挂起（`waiting_input`）及人工补充后恢复放行/退回路径。
4. 落地**角色自由分配与厂商解耦**：支持独立 `统筹师` 预设及全局/项目/模板/单次任务四级覆盖，解除 `store.ts` / `detector.ts` / `mcp/protocol.ts` / `web/app.js` 运行时隐式固定绑定（`gemini-hydrogen` 等仅作初始化默认参考），支持画布任意节点自由指派成员、角色、模型、推理等级与系统提示词。
5. 继 P2.1 后规划 **P2.1.1 统一厂商适配机制与 Claude 原生接入**（见 P2_ROADMAP.md），并参考 PROJECT_CONTEXT.md 的运行时固定身份盘点清单。
6. 为 P2.1 增加自动化回归测试与浏览器画布交互截图验收，打包验证后保持 P2.0.4 及先前全部测试（Codex 八份脚本合计 51/51、`integration.test.mjs` 0–31+）全绿。
