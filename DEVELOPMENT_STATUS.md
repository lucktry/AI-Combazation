# AI Combazation 开发状态报告（DEVELOPMENT_STATUS）

> 更新时间：2026-12-15 | 当前分支：`feat/v2-p2-0` | 最新功能代码提交：`29db5ac`

---

## 1. 版本与构建基线

| 项目 | 当前值 |
|---|---|
| **当前分支** | `feat/v2-p2-0`（已推送至 `origin/feat/v2-p2-0`） |
| **功能提交 SHA-1** | `29db5ac62a9260577469213e128aa00fbb96267d` (`fix(p2.0.4): atomic step-entry cursor persistence and execution scope isolation`) |
| **前期里程碑标签** | `v1.0.0` (`1f1db90`)、`v2.0-p1.6.2` (`2839c11`)（暂未创建 P2.0.2 – P2.0.4 稳定标签，待 Codex 复验） |
| **V2 单文件产物** | `dist/ai-combazation-v2.exe` |
| **产物大小 / SHA-256** | `94,919,680` 字节（90.52 MB） / `3830905C5E9469393351A7698C479CA555BC984F63F7669A420810401170D198` |
| **本机 Hub 运行状态** | 已更新启动并监听 `http://127.0.0.1:18765`（`/api/health` 返回 `ok: true`, `version: "2.0.0-p0"`） |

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
| **P2.0.4 执行状态与恢复上下文隔离** | `29db5ac` (**✅ 当前已完成，待 Codex 复验**) | 节点进入原子化持久化（`commitStepEntry` + `stepPhase`），新增 `executionScopeId` / `runOrigin` 隔离复制、从头执行与继续执行的上下文，并增加游标一致性校验 |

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

## 7. 最新实测验证结果（对应提交 `29db5ac` 与当前 V2 EXE）

| 验证项 | 命令 / 对象 | 结果 | 详情 |
|---|---|---|---|
| **TypeScript 类型检查** | `npm.cmd run typecheck` | ✅ 0 错误 | 覆盖全部 `src/**/*.ts` |
| **JS 语法检查** | `node --check web/app.js; node --check tests/integration.test.mjs` | ✅ 通过 | 无语法异常 |
| **Codex P203 成员校验恢复** | `AI-Combazation-P203-guard.mjs` | ✅ **4/4 通过 (`Mismatches: 0/4`)** | 正向与审计退回两类校验失败后的恢复位置与调用顺序均正确 |
| **Codex P203 上下文隔离** | `AI-Combazation-P203-lineage.mjs` | ✅ **3/3 通过 (`Mismatches: 0/3`)** | `duplicate` / `keep_changes` / `extend_timeout` 均无旧审计污染 |
| **Codex 角色分配** | `AI-Combazation-role-check.mjs` | ✅ **4/4 通过** | 模板、交换、兼任、恢复默认 |
| **Codex P202 审计退回恢复** | `AI-Combazation-P202-loop.mjs` | ✅ **12/12 通过** | 全绿 |
| **Codex P201 连续恢复** | `AI-Combazation-P201-chain.mjs` | ✅ **3/3 通过** | 全绿 |
| **Codex P20 边界测试** | `AI-Combazation-P20-edge.mjs` | ✅ **11/11 通过** | 全绿 |
| **Codex P1.6 轮次控制** | `AI-Combazation-P16-rounds.mjs` | ✅ **8/8 通过** | 全绿 |
| **Codex P1.6.1 恢复与暂停** | `AI-Combazation-P161-recovery.mjs` | ✅ **6/6 通过** | 全绿（八份脚本合计 51/51，未修改任何断言） |
| **项目集成回归测试** | `node tests/integration.test.mjs` | ✅ **Scenarios 0–31 + Bonus + EXE 冒烟全通过** | 新增 **Scenario 31** 覆盖成员校验失败恢复（正向与退回）、三种新执行的上下文隔离、范围内多跳继承、重启后恢复及游标不一致 / 未知节点 400 拦截 |
| **隔离浏览器实测** | `http://127.0.0.1:18799`（独立临时 `--data-dir`） | ✅ **通过（0 控制台报错 / 0 页面异常）** | 成员通道变更阻断后恢复（第 2 / 2 轮，调用顺序 `dev-first, qa-original, dev-fixed, qa-new`）及复制任务继续（`last_audit` 始终为空） |

---

## 8. 已知限制与待开发边界

- **尚未独立实测的范围**：
  - Linux 宿主机真实编译打包与运行兼容性尚未在真实 Linux 环境下单独复跑。
  - 本轮 P2.0.4 自动化及浏览器验收均在隔离模拟 CLI 环境下完成，未消耗真实付费远程模型推理额度。
- **暂缓与待启动模块**：
  - **P2.1 – P2.4**（含新增建议的 **P2.1.1 统一厂商适配与 Claude 原生接入**）已记录需求规范，**当前严格暂停在 P2.0.4 等待 Codex 复验通过**，不得越过验收直接开发 P2.1，亦暂未创建 P2.0.2 – P2.0.4 稳定标签。
  - **独立桌面应用窗口（如 WebView2 / 托盘常驻）** 与 **P3.0（项目级长期记忆/知识库）** 属 P2 完成后的后续规划阶段。
