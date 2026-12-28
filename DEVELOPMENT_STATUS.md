# AI Combazation 开发状态报告（DEVELOPMENT_STATUS）

> 更新时间：2026-12-22 | 当前分支：`feat/v2-p2-1` | 所属基线：P2.0.4 (`fea9f96`) → P2.1-A (`4bb00f7`, ✅ 已验收) → Release-Gate 文档 (`684faea`) → P2.1-B1 (`f81081c`, ✅ 已验收) → P2.1-B2 (`c899bf0`, ✅ 已验收 `PASSED B2-37b5d689-21 code`) → **P2.1-C 已完成本地实现与全量验证（待真机外部客户端及 Codex 后续复验）**

---

## 1. 版本与构建基线

| 项目 | 当前值 |
|---|---|
| **当前分支** | `feat/v2-p2-1`（基于已验收基线 `fea9f96` 创建，原 `feat/v2-p2-0` 完整保留；已推送至 `origin/feat/v2-p2-1`） |
| **P2.1-A 功能提交** | `9f90a8f` → `4bb00f7`（✅ 已通过 Codex 独立验收） |
| **Release-Gate 安全规划提交** | `684faea5ece2c76402d7715026a1feed4fc68094` (`docs(security): add pre-release BYOK credential security and release isolation gate`) |
| **P2.1-B1 验收基线** | `f81081c` (✅ Codex 正式通过 `PASSED B1-f448c5ec-5`，137/137 独立核验) |
| **P2.1-B2 设计与代码提交** | `a891e57` → `a89fc9b` → `af92ff4` → `6253ba8` → `25edff2` → `c899bf0`（✅ Codex 正式通过 `PASSED B2-37b5d689-21 code`，161/161 独立核验） |
| **P2.1-C 共享文件接力、画布编辑器与 Claude 接入** | `e372493` → `149b65d` → `51d7792` → `f243bec` → `34f3af8`（✅ `34f3af8` 跑通 `p21c 6/6` 与隔离浏览器实测；`149b65d` 跑通 `B2 20/20`、Codex `editor 5/5` + `claude-mcp 4/4`、密钥扫描 `0`；`e372493` 跑通 `integration 0–35`、`corpus 104+21+40`、Codex 回归 `38/38`） |
| **稳定前提基线** | `29db5ac` / `fea9f96`（P2.0.4）、`4bb00f7`（P2.1-A）、`f81081c`（P2.1-B1）、`c899bf0`（P2.1-B2） |
| **前期里程碑标签** | `v1.0.0` (`1f1db90`)、`v2.0-p1.6.2` (`2839c11`)（P2.0.2–P2.1 暂未创建稳定标签或公开发布，待 Release-Gate 与全阶段验收） |
| **V2 单文件产物** | `dist/ai-combazation-v2.exe` |
| **产物大小 / SHA-256** | `95,309,824` 字节（90.89 MB） / `9EED9512E95C090FA68851801E1986C6CE392062E2292F272CD0BA3A4C853FD1` |
| **本机 Hub 运行状态** | 默认 `18765` Hub 最后一次重启 PID `28628`（`--mcp-stdio` 进程 `26040,19616` 未动）；全部测试与浏览器验收均在独立 `--port 0 --data-dir` 隔离运行 |

---

## 2. 里程碑演进与已完成功能

| 阶段 | 提交 / 状态 | 核心交付 |
|---|---|---|
| **V1.0.0 基线** | `1f1db90` (✅ 已完成) | 6+1 通道、基础编排、Codex/DSH 原生 CLI 自动接入、Web 控制台、Windows 单文件 EXE |
| **V2.0 P0 UI/UX 重构** | `cb888c1` (✅ 已完成) | 三栏式桌面布局、极简工作台、独立任务详情、AI 群聊事件流、深浅色与简洁/专业模式、中文错误诊断、只读代码审查模式、6 态 AI 团队 |
| **无人值守闭环升级** | `fd6d265` (✅ 已完成) | 达到返工上限后审计官临时授写权限接管修复（默认 2 轮）+ 独立最终复审；严格验收门禁；非 Git 哈希快照文件变更对比；1280×720 适配 |
| **V2.0 P1 协作与管理** | `7de581f` (✅ 已完成) | 完整多 AI 群聊（`@成员`/引用/私聊/转交/总结）、项目独立长上下文、检查点与安全回滚、统一任务中心、网页本地实时预览与尺寸模拟 |
| **模型自动发现与统一管理** | `b72eb69` (✅ 已完成) | Codex (`app-server` model/list 9 模型)、DeepSeek Harness 目录、OpenAI/Gemini/Ollama 模型发现；模型-推理等级联动；同客户端多成员；API 密钥隔离；统一模型管理中心 |
| **P1.6 – P1.6.2 易用性与稳定性** | `2839c11` (`v2.0-p1.6.2`, ✅ 已完成) | 修复工作台目录重复选择、循环轮次紧凑设置、任务/项目右键菜单与软删除回收站、防死循环机制、运行中精确轮次控制、暂停状态防覆盖、不重复追加轮次、再次接管计数修复 |
| **P2.0 自定义工作流底座** | `149c0a3` (✅ 已完成) | `PipelineConfig`/`WorkflowGraph` 类型扩展、彻底解除 `dev-audit-loop` 回退、参数覆盖优先级、用途与能力解耦、`validatePipelineDefinition`、`{{...}}` 双花括号校验与预览、`nodeExecutions` |
| **P2.0.1 边界稳定性加固** | `16c19cf` (✅ 已完成) | 节点级与最终复审统一测试门禁；失败任务基于冻结快照完整恢复；暂停/恢复模型锁定与只读降级拦截 |
| **P2.0.2 连续恢复上下文持久化** | `4a075da` (✅ 已完成) | 持久化 `RunContinuationState`（按步骤/轮次保存上游与审计输出），支持任意次连续 `continue_stage`、重启恢复、旧任务有界 `sourceRunId` 追溯与循环/缺失阻断 |
| **P2.0.3 审计退回游标与轮次配额修复** | `fd1e342` (✅ 已完成) | 在 `RunContinuationState` 持久化运行态游标（`currentRound`、`currentStepId`、`entryTransition`、`actualPrevStepId`、`stepRetryCount`），统一恢复审计退回后的实际前驱 `{{prev_output}}`、`{{last_audit}}` 与真实轮次上限，区分单步重试与返工轮次 |
| **P2.0.4 执行状态与恢复上下文隔离** | `29db5ac` / `fea9f96` (✅ Codex 已验收放行) | 节点进入原子化持久化（`commitStepEntry` + `stepPhase`）、`executionScopeId` / `runOrigin` 隔离上下文与游标一致性校验 |
| **P2.1-A 角色自由分配与厂商解耦** | `4bb00f7` (✅ **Codex 正式验收通过**) | 独立统筹师/架构师自由分配、互换与兼任；四级解析（`单步覆盖→任务→模板→项目→全局`）；内置圆桌主角色键优先与失效阻断；克隆失效 fail-fast 400；严格只读与传统模拟审计区分；冻结空提示词/未指定模型/未指定推理强度/真实能力；准备阶段失败精确归因（`lastFailure`）与换人弹窗修复；原子写删校验 v2→v3 备份防覆盖 |
| **P2.1-B1 双向工作流图编译器（含 5h 加固）** | `f81081c` (✅ **Codex 正式验收通过 `PASSED B1-f448c5ec-5`**) | 平铺 `WorkflowGraph` 与确定性编译/反编译（[src/workflow-graph.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/workflow-graph.ts)）；旧编辑器 `steps` 保存保留 `viewport`/自定义 `start`/`end`/连线 ID 与自定义标签；纯预算 `PUT` 单源同步与冲突 400；规范化前原始枚举/类型严格校验；双输入冲突统一（敏感/长文本 diff 脱敏）；语料库与 Scenarios 0–34 全通过 |
| **P2.1-B2 人工确认与崩溃恢复（`human_gate`）** | `c899bf0` (✅ **Codex 正式验收通过 `PASSED B2-37b5d689-21 code`**) | 无成员 `human_gate` 解锁与共享预算校验；[src/gate-artifact.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/gate-artifact.ts) 全量流式 SHA-256 校验（含 `dist/`、防越界符号链接、`baselines/` 独立目录）；`store.saveRun` 落盘优先与 `fsync`；`activeGateWorkers` 单飞 + 严格 `ownerToken` 锁保护；11 级决策优先级与 `revoke`；窗口 #1..#8 重启恢复；旧编辑器 `human_gate` 无损保存 |
| **P2.1-C 共享文件接力、三栏可视化画布与 Claude 接入** | 本地提交 (**✅ 全部自动化与隔离浏览器验证通过；真机 Claude / Linux / 付费模型未实测**) | 产品化共享文件接力协议（[src/handoff-relay.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/handoff-relay.ts)、`file_relay` 适配器、`--relay-cli`、REST `/api/relays*`、原子回执与 `.tmp`/`rejected/` 隔离、重启 `interrupted_unknown_outcome` 保护、任务详情连线交接条与专属 `file_relay` 等待卡片）；原生三栏 HTML+SVG 画布 [web/workflow-canvas.js](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/web/workflow-canvas.js)（4 种预设、拖拽连线、实时 `compile-graph`、点击连线查看交接机制、右侧渐进式披露检查器）；Claude Code CLI（`cliPreset: 'claude'`，已修复 Windows `.cmd/.bat` 启动 `EINVAL`）、Claude API（`apiFormat: 'anthropic'`, BYOK）、Claude 桌面版检测与通用 MCP 去品牌化（`外部客户端控制`）、添加成员 8 张快速接入卡片 |

---

## 3. P2.0.1 已修复的三类核心问题（针对 Codex `149c0a3` 验收）

1. **节点级及审计官接管测试失败仍误判完成（P0）**
   - 在 `src/orchestrator.ts` 中新增 `resolveEffectiveTestCommand`，按 `运行级显式命令 → 节点级 testCommand → 模板默认测试命令` 解析并在常规 `audit` 与 `runFinalizationLoop` 最终复审统一经由 `evaluateCompletionGate` 校验。
   - 只要有效 `testCommand` 退出码非 0 或缺少对应测试结果，一律阻断自动 `completed` 并标记为 `review_failed`（`src/diagnostics.ts` 归类为 `test_failed`），保留 `forceApproved` 人工确认强行放行路径。
2. **失败恢复（`continue_stage` / `keep_changes` / `extend_timeout`）未使用冻结快照（P1）**
   - 重构 `retryRun`：不再依赖实时 `store.getPipeline(orig.pipelineId)`，而是直接从 `orig.pipelineSnapshot` 还原 `pipelineVersion`、每节点步骤与提示词、冻结的 `agentBindings`（含单次运行覆盖如 `model-only-this-run`）与轮次策略。
   - 当模板被修改（v1→v2）或被删除后，旧任务恢复仍严格按冻结 v1 配置继续执行（`continue_stage` 保留先序已完成节点的 `stepOutputs` 与 `prevOutput`）；与此同时，`POST /api/runs` 与 `duplicateRun` 对已删除模板仍明确拒绝（HTTP 404）。
3. **暂停后默认模型漂移与同成员多节点混用（P1）**
   - 修复 `src/pipeline-engine.ts` 中的 `buildPipelineRunSnapshot`：改为按节点独立保存 `agentBindings`（包含 `stepId`、`stepName`、`effectiveModel`、`effectiveReasoningEffort`、脱敏后的 `effectiveSystemPrompt` 及 `finalReviewerBinding`），不再按 `agentId` 去重，确保同一 AI 成员在多个节点采用不同模型时各自精确生效。
   - 在 `resolveFrozenStepAgent` 中锁定冻结模型、推理等级与系统提示词；仅从实时 store 获取凭证引用/可执行路径；若全局改动导致通道类型、`cliPreset` 变化或只读能力丢失/降级，明确中断并报错提示。
   - 在 `formatRunAsMarkdown` 中增加 `## 节点执行明细`。

---

## 4. P2.0.2 已修复核心问题（针对 Codex `16c19cf` / `a1bb315` 连续恢复缺陷）

- **根因**：`retryRun` 此前仅扫描直接来源任务（`orig.messages`）提取上游节点输出，并将继承的 `initialStepOutputs`、`initialPrevOutput`、`initialLastAudit` 仅作为内存参数传给 `executePipeline`，而 `newRun.messages` 初始化为空且未持久化该上下文。因此第 1 次 `continue_stage` 正常，第 2 次及以后连续恢复时直接来源任务的 `messages` 不包含上游节点记录，导致 `{{prev_output}}`、`{{step.<id>.output}}` 与 `{{last_audit}}` 静默丢失。
- **修复方案**：
  - 在 `src/types.ts` 新增向后兼容可选结构 `PersistedStepOutput`、`RunContinuationState` 及 `RunRecord.continuationState`。
  - 在 `src/orchestrator.ts` 中：`executePipeline` 在每次步骤完成及门禁拦截更新 `lastAudit` 时实时写入 `run.continuationState` 并随 `syncAndSaveRun` 原子落盘；`retryRun`（覆盖快照分支 A 与历史兼容分支 B）通过 `resolveUpstreamContinuationForRetry` 沿 `sourceRunId` 有界（最多 32 层）且防环追溯祖先链并按序合并 `continuationState` 与历史 `messages`（不复制历史对话到 `newRun.messages`，不重跑已完成节点），严格区分合法空输出 `""` 与历史上下文缺失；若后续步骤引用的必要上游变量缺失则直接返回 HTTP 400 中文报错拦截，禁止静默空值继续。

---

## 5. P2.0.3 已修复核心问题（针对 Codex `4a075da` 审计退回恢复缺陷）

- **根因**：
  1. `executePipeline` 在审计退回（`loop_back`）跳转至 `loopTargetStepId` 时仅更新 `stepIdx` 与 `run.round`，未持久化当次入口转移类型与真实前驱节点；而 `resolveUpstreamContinuationForRetry` 在 `initialStepIndex <= 0` 时提前返回并仅凭 `orig.round > 1` 保留审计上下文，且在 `initialStepIndex > 0` 时按模板静态数组 `resolvedSteps[initialStepIndex - 1]` 覆盖 `prevOutput`、并只采集 `priorStepIds`（遗漏下游审计节点输出）。
  2. `retryRun` 新建快照任务时将 `round` 硬编码重置为 `1`，导致首节点第 2 次继续丢失 `prev_output`/`last_audit`、中间节点错把静态前驱（如 `prep`）当作 `prev_output`、且第 2 轮恢复后重新获得了 `1/2` 的完整返工配额（多跑第 3 次审计）。
- **修复方案**：
  - 在 `src/types.ts` 的 `RunContinuationState` 扩展可选运行时游标字段：`currentRound`、`currentStepId`、`entryTransition`（`'start' | 'linear' | 'loop_back'`）、`actualPrevStepId`、`stepRetryCount`。
  - 在 `src/orchestrator.ts` 中：`executePipeline` 在启动每个节点时实时落盘游标，并在 `loop_back` 与 `linear` 跳转时分别记录真实前驱与入口模式；`resolveUpstreamContinuationForRetry` 移除首节点提前返回，按 `allStepIds` 重放祖先链，优先依据运行时游标（对旧版无游标记录则按 `round > 1` + `loopTargetStepId` 规则兼容推断）恢复真实 `resumeRound`、真实 `actualPrevStepId` 对应的 `prevOutput` 与 `lastAudit`，并将 `stepRetryCount` 与返工 `round` 严格分离。`retryRun`（快照分支 A 与兼容分支 B）均恢复真实 `resumeRound` 且不重跑已完成节点。

---

## 6. P2.0.4 已修复核心问题（针对 Codex `fd1e342` 验收）

- **P1-01 成员校验失败后恢复位置错误**
  - 根因：`executePipeline` 先做成员绑定校验，之后才记录即将执行的节点；校验失败时保存的执行位置仍指向上一个节点，恢复后可能重复已完成节点，审计退回时则跳过开发返工并重置轮次。
  - 修复：新增 `commitStepEntry`，在成员校验、检查点、证据采集之前同步持久化目标节点、轮次、入口方式、实际前驱与重试计数，并以 `stepPhase`（`preparing` / `dispatched` / `completed`）区分准备失败与模型调用失败；审计退回跳转同样通过 `commitStepEntry` 原子完成；准备阶段失败后恢复不增加 `stepRetryCount`。
- **P1-02 复制或从头执行后混入旧任务审计结论**
  - 根因：祖先追溯无法区分复制、从头执行与真正的继续执行，新执行没有审计值时旧值被保留。
  - 修复：`RunRecord` 新增 `executionScopeId` 与 `runOrigin`；`duplicate` / `keep_changes` / `extend_timeout` 建立新的执行范围，仅 `continue_stage` 沿用原范围；追溯遇到范围根或跨范围时停止，旧版记录仍按有界防环方式兼容。
- **一致性保护**：`continue_stage` 校验当前节点、轮次与游标一致，失败节点必须存在于冻结步骤中，否则返回 HTTP 400，不再静默回退到首节点。

---

## 7. P2.1-A 已完成核心交付（对应 `feat/v2-p2-1`）

1. **统一四级角色解析与三种绑定模式兼容（[src/role-resolution.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/role-resolution.ts) / [src/pipeline-engine.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/pipeline-engine.ts)）**：
   - 解析顺序：`stepOverrides[step.id] → roleAssignments → pipeline.defaultRoles → project.defaultRoles → settings.defaultRoles → 内置模板默认`。
   - 保留旧自定义模板 `bindingMode: undefined`（`legacy`）支持 `roleAssignments[step.id]` 兼容；显式 `fixed` 仅受 `stepOverrides` 覆盖；显式 `role` 按 `roleSlot` 四级解析且显式成员失效立即 fail-fast 报错。
   - 内置克隆（`POST /api/pipelines/:id/clone`）默认物化具体 `agentId`（`bindingMode: undefined`）兼容旧客户端，传 `preserveRoleBindings: true` 时保留角色继承；新增实时绑定预览接口 `POST /api/pipelines/resolve-bindings`。
2. **只读保护区分与运行时解耦（[src/orchestrator.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/orchestrator.ts) / [src/diagnostics.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/diagnostics.ts) / [src/mcp/protocol.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/mcp/protocol.ts)）**：
   - `startPipelineRun` 一次解析并冻结 `bindingMode`、`roleSlot`、`bindingSource`、`hasExplicitModel`、`hasExplicitSystemPrompt`、`readOnlyEnforced`、`canWriteWorkspace`；支持空 `systemPrompt` (`""`) 与未指定 `model` (`""`) 恢复锁定；按 `agentId::stepId::ro|rw` 隔离同成员多职责会话；修复多步 `strictReadOnly` 基准对比为入步前瞬时快照（`preStepReadOnlySnap`）。
   - `takeoverRun` 与 `summarizeRunCollaboration` 移除 `'gpt-astra'` / `'deepseek-fish'` 硬编码回退，校验接管成员真实可写能力；外部 MCP 默认调用者改为 `'mcp-caller'`，与工作流统筹师分离；Markdown 导出增加脱敏冻结绑定摘要。
3. **准备阶段失败成员归因、换人弹窗与安全迁移（[src/diagnostics.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/diagnostics.ts) / [src/store.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/store.ts) / [web/app.js](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/web/app.js)）**：
   - 新增 `RunRecord.lastFailure`（随节点失败写入、随 `commitStepEntry`/接管清理），`resolveAgentDisplay` 按 `lastFailure → preparing 阶段冻结成员 → 同 (stepId, round) 运行记录` 解析。
   - 设置页、项目弹窗、工作流编辑器、工作台补齐独立 `统筹师` / `架构师` 分配与互换及生效来源徽标；工作台仅提交显式覆盖项；「更换执行成员并重试」弹窗明示目标节点与原失效成员，禁用原成员及不合格候选并禁空提交。
   - `loadOrSeedConfig` 升级 v2→v3 前自动创建 `config.v2.bak-<ts>.json` 备份，仅向存在成员种子写入 5 个 canonical 角色且二次启动幂等。

4. **P2.1-A 第一轮验收问题修复（针对 Codex `9f90a8f` 复验，对应提交 `4bb00f7`）**：
   - **P0 — `v2→v3` 备份失败覆盖原配置（[src/store.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/store.ts)）**：将 `fs.existsSync(this.configPath)` 与首次默认初始化彻底隔离；已有配置读/写/备份任意失败直接保留原件并抛出异常；`v2→v3` 先写临时备份并核验内容、原子重命名为 `config.v2.bak-<ts>.json` 后再写 v3。
   - **P1 — 内置圆桌角色默认错位（[src/role-resolution.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/role-resolution.ts) / [web/app.js](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/web/app.js)）**：拆分 `primaryTaskKeys` / `primaryLayerKeys` 与可选 `fallbackKeys`，全层级先解析正式主角色键（`two-ai-dialogue`：`architect / auditor / coordinator`），失效立即报错不绕过；仅当全层级未配主角色时才启用 `fallbackKeys`；统一前端 `resolveRolePreviewClient` 到 `resolveStepBindingClient` 并在发起时按当前协作模式过滤角色负载。
   - **P1 — 内置克隆静默替身（[src/server.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/server.ts)）**：`POST /api/pipelines/:id/clone` 默认物化前置完整 `resolvePipelineStepBindings` 校验，失效立即返回 HTTP 400 明确报错，禁止吞掉异常并回退种子/首位成员。
   - **P2 — `continue_stage` 推理强度漂移（[src/types.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/types.ts) / [src/pipeline-engine.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/pipeline-engine.ts) / [src/orchestrator.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/orchestrator.ts)）**：新增 `hasExplicitReasoningEffort` 冻结语义，`false` 时恢复阶段显式置空 `reasoningEffort` / `codexReasoningEffort` / `dshReasoningEffort`，不再继承成员实时默认。

---

## 8. 最新实测验证结果（对应 P2.1-B2 无损保存修复与 V2 EXE `3D74C753...`）

| 验证项 | 命令 / 对象 | 结果 | 详情 |
|---|---|---|---|
| **TypeScript 类型检查** | `npx.cmd tsc --noEmit` | ✅ **0 错误** | 覆盖全部 `src/**/*.ts` |
| **JS 语法检查** | `node --check web/app.js; tests/human-gate-b2.test.mjs; tests/workflow-graph-corpus.test.mjs; tests/integration.test.mjs` | ✅ **通过** | 全部 exit 0 |
| **Codex B2 独立脚本（5 份，只读）** | `P21B2-gate` (`8/8`) + `P21B2-edges` (`8/8`) + `P21B2-crash` (`10/10`) + `P21B2-resume` (`3/3`) + `P21B2-editor` (`5/5`) | ✅ **34/34 全通过（0 不一致）** | 含无改动保存 `human_gate` 说明、`defaultMaxFinalFixRounds=2`、图结构与版本号 `v1->1` 保持不变 |
| **P2.1-B2 全量专项套件** | `node tests/human-gate-b2.test.mjs` | ✅ **20/20 组通过** | 覆盖 `B2-01..B2-28`（含 `B2-28` 编辑器无损往返） |
| **图编译器语料库** | `node tests/workflow-graph-corpus.test.mjs --seed 20261222` | ✅ **104/104 + 21 + 40/40** | 含无成员 `human_gate` 往返 |
| **官方全量集成测试** | `node tests/integration.test.mjs` | ✅ **Scenarios 0–35 + Bonus + EXE 冒烟/单实例** | 含 `34D-2` 与 Scenario 35 |
| **隔离无头浏览器 QA** | 隔离 V2 EXE | ✅ **全部通过** | 审批卡片 + 旧版编辑器 `human_gate` 识别与退回边保留；0 控制台报错、0 HTTP 4xx/5xx |
| **密钥扫描** | `git grep` + `dist/bundle.cjs` | ✅ **0 命中** | 未发现泄露凭据 |
| **Codex 浏览器圆桌实测** | `AI-Combazation-P21A-ui.mjs`（`http://127.0.0.1:58036/#/home`） | ✅ **1/1 通过 (`Mismatches: 0/1`, 0 控制台/网络报错)** | 工作台三下拉默认显示 `qa-arch / qa-aud / qa-coord`，按序完成 `run_1e4d1eb23fd2` |
| **图编译器语料库与确定性重放** | `node tests/workflow-graph-corpus.test.mjs --seed 20261222` | ✅ **104/104 合法 + 21 链 + 37/37 异常通过** | `gen-041` (`alt=true`) 单跑与全跑 SHA-256 一致（`c2af232980ce05da`）；未知/缺参 `--replay` 非零退出；演示缩减器与真实失败缩减已明确区分 |
| **项目集成回归测试** | `node tests/integration.test.mjs` | ✅ **Scenarios 0–34 + Bonus + EXE 冒烟与单实例全通过** | Scenario 34 已强化 `34C` 双端全量比对、`34D` 真跨重启失败恢复、`34F` 正则空白/全局超时继承与 `null` 恢复/`onFailure` 三态/旧校验对照 |
| **密钥扫描** | `dist/bundle.cjs` | ✅ **0 泄露** | `NONE` |

---

## 9. 已知限制与后续方向

- **尚未独立实测的范围**：
  - 真实 Linux 宿主机编译打包与运行、真实付费远程大模型及真实 Claude Desktop / Claude Code CLI 客户端尚未实测。
- **已完成的安全与架构加固（2026-12-28）**：
  - 本地加密凭据库（`src/credential-vault.ts`，Windows DPAPI + AES-256-GCM / 非 Windows AES-256-GCM），支持旧版明文 `config.json` 与 `model-prefs.json` 备份后无损迁移。
  - 子进程环境变量最小化白名单（`src/env-sanitize.ts`），覆盖 CLI 与 `testCommand`。
  - 本机 HTTP / WebSocket 安全防护（`src/security-guard.ts`）：Host/Origin 校验、移除全局 `CORS: *`、CSP 与可选会话 Token。
  - 清理 `src/detector.ts` 与 `README.md` 中的本机个人路径，新增 `scripts/security-scan.mjs` 与 `scripts/run-all-tests.mjs`。
  - 路由与编排模块化拆分（`src/routes/*`、`src/orchestrator/evidence.ts`、`src/orchestrator/usage.ts`），群聊按房间拆文件存储。
  - 跨通道流式进度（Anthropic / Gemini / AI 群聊 `chat:stream`）、P2.2 节点实时高亮回放（`web/run-replay.js`）、P2.3 条件分支与只读并行（`condition` / `parallel_fork` / `parallel_join`）及用量统计与脱敏诊断面板（`web/observability.js`）。
- **后续建议**：
  - 真实 Linux 与真实 Claude 客户端联调；持续推进 `web/app.js` 按模块拆分为 ES Modules。
