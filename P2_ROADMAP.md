# AI Combazation P2 演进路线图与设计规范（P2_ROADMAP）

> 说明：P2 总体方案与分段节奏已根据 Codex 独立审查修订：P2.0.4 稳定基线保留于 `feat/v2-p2-0` (`fea9f96`)；**P2.1-A（`4bb00f7`）、P2.1-B1（`f81081c`）、P2.1-B2（`c899bf0`）均已通过 Codex 正式验收；P2.1-C（共享文件接力协议、三栏画布编辑器、Claude Code CLI / Anthropic API / 通用 MCP 去品牌化与快速接入卡片）已完成本地实现与全量验证。** 后续接 **P2.1-D → 真机/跨平台验收 → Release-Gate**。

---

## 1. P2.0 / P2.0.1 已完成底座回顾

在正式构建可视化节点编辑器前，底座已完成以下能力：
- **彻底去除 `dev-audit-loop` 回退耦合**：工作台、REST API、MCP 与编排器全链路使用真实 `pipelineId` + `pipelineVersion`，未知或失效模板严格返回 400/404。
- **参数优先级锁定**：`本次手动显式覆盖 → 工作流模板/节点配置 → 项目默认配置 → 全局/成员默认配置`。
- **用途与能力分离**：通过 `PipelinePurpose`（`code_dev` / `roundtable` / `code_review` / `single_ai` / `custom`）与 `PipelineCapabilities` 显式区分执行约束，防止将圆桌讨论误判为代码开发。
- **无密钥按节点冻结快照**：`RunRecord.pipelineSnapshot` 按节点冻结 `agentBindings`（不含明文 API Key/Token），模板修订或删除、成员全局默认更改均不破坏既有或暂停/失败恢复中的任务。
- **双花括号提示词体系**：统一使用 `{{input}}`、`{{prev_output}}`、`{{last_audit}}`、`{{changed_files}}`、`{{git_diff}}`、`{{test_results}}`、`{{step.<id>.output}}` 及 `{{#if ...}}...{{/if}}`，保存时校验未知变量并提供提示词预览接口（`POST /api/pipelines/preview-prompt`）。
- **节点实例记录预留**：`RunRecord.nodeExecutions` 记录每次节点运行的独立 `executionId`、重试序号 `attempt`、接管批次 `batchIndex`、实际模型/推理等级、耗时与结论。

---

## 2. 分阶段实施路线（P2.1 – P2.4）

### 阶段 P2.1：角色自由分配与可视化工作流（拆分为 P2.1-A → B1 → B2 → C → D）

#### P2.1-A：角色自由分配、厂商解耦与身份归属修复（✅ Codex 正式验收通过 `4bb00f7`）

- **已落地能力**：
  - 独立 `统筹师`（`coordinator`）与 `架构师`（`architect`）自由分配、互换、一人多角与同角多 AI。
  - 统一四级解析引擎（[src/role-resolution.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/role-resolution.ts)）：`单步覆盖 → 本次任务角色 → 工作流节点/模板 → 项目默认 → 全局默认`，`startPipelineRun` 一次解析并按节点冻结（包含空系统提示词 `""`、未指定模型 `""`、绑定来源及真实写/只读能力）。
  - 准备阶段失败归因（`lastFailure`）精确锁定目标节点与冻结成员，修复「更换执行成员并重试」弹窗（禁止选择失效原成员、无有效候选禁用提交）。
  - 解除 `orchestrator.ts`、`diagnostics.ts`、`store.ts`、`detector.ts`、`mcp/protocol.ts`、`web/app.js` 运行时对特定厂商/ID 的硬编码绑定；v2→v3 幂等配置迁移前写入 `config.v2.bak-*.json` 备份。

##### P2.1-A 修订后兼容规则表

| 主题 | 规则与实现约定 |
|---|---|
| **三种绑定模式兼容 (`legacy` / `fixed` / `role`)** | 1. **未声明 `bindingMode`（`legacy`）**：保留 P2.0 语义——`stepOverrides[step.id]` → `roleAssignments[step.id]` → 步骤固定 `step.agentId`；绝不在迁移时改写旧自定义模板为 `'fixed'`。<br>2. **显式 `'fixed'`**：仅接受 `stepOverrides[step.id]`，忽略 `roleAssignments` 与默认角色；原成员不存在时立即 fail-fast 报错。<br>3. **显式 `'role'`**：先按「主角色键（如圆桌 `turn-a` 用 `architect/participant_a`、`roundtable-summary` 用 `coordinator`）」贯穿 `stepOverrides → roleAssignments → pipeline.defaultRoles → project.defaultRoles → settings.defaultRoles` 解析，命中任何有效或已失效配置均立即生效或 fail-fast 报错（绝不因 `architect`/`coordinator` 失效而静默切给 `developer`/`auditor`）；仅当所有层级均未配置任何主角色键时，才启用历史兜底键（`fallbackKeys`）；迁移残留 `agentId` 不得遮蔽项目/全局默认；工作台按当前模式过滤角色并仅提交显式覆盖值。 |
| **旧模板克隆与步骤 ID 兼容** | `POST /api/pipelines/:id/clone` 复制内置 `role` 模板时，默认先执行严格解析并将各步骤物化为具体 `agentId`（`bindingMode: undefined`，保留 `roleSlot` 提示），若存在缺失/失效/不合规成员则直接返回 HTTP 400 明确报错，**绝不静默回退到种子/首位成员**；传 `preserveRoleBindings: true` 时保留 `bindingMode: 'role'` 并清空种子残留，在预览/执行前拦截失效绑定。步骤 ID 与角色同名或不同名均按上述规则解析。 |
| **只读保护 vs 传统/模拟审计兼容** | 角色职责、审计判定与受控只读能力分别建模：`isStrictReadOnlyStep` 对 `code_review`、`caps.readOnly`、`step.readOnly === true`、`step.strictReadOnly === true`、`readonly-review` 强制要求真实只读能力（禁止 `generic` CLI 等降级或事后文件对比充当沙箱）；普通 `custom` / `dev-audit-loop` 非强制审计保留对普通/模拟 CLI 的兼容并诚实标注「未强制只读」；`testCommand` 由 Hub 独立执行，不受审计成员只读限制。 |
| **接管修复与群聊总结解耦** | `takeoverRun` 按 `explicit auditorAgentId → 任务冻结审计节点 → 项目/全局 auditor` 解析且强制检验 `assertTakeoverWriteCapable`（无写入能力如无 FS 的 API/只读通道拒绝标为可本地修复）；`summarizeRunCollaboration` 按 `summarizerAgentId → 任务冻结协调者/参与成员 → 项目/全局 coordinator → 首选在线成员` 解析。 |
| **同成员多职责会话隔离** | 运行期按 `agentId::stepId::ro|rw` 隔离下游 CLI 会话，只读/审计步骤强制 `freshSession: true`，避免复用可写会话做审计。 |
| **空值冻结与失败归因** | `PipelineRunSnapshot` 显式冻结 `hasExplicitModel`、`hasExplicitReasoningEffort`、`hasExplicitSystemPrompt`（允许未指定模型、未指定推理强度与空提示词 `""` 冻结为空，`continue_stage` 恢复时绝不飘移为成员实时默认值）。`commitStepEntry` 与 `recordLastFailure` 记录 `stepPhase`（`preparing`/`dispatched`/`completed`），准备失败取该步骤冻结成员，不借用上游成员。 |
| **MCP / REST 入口兼容** | 保留 `role_assignments`、`step_overrides`、`initiator_agent`、`reviewer`/`single`/`participant_a`/`participant_b` 等历史键并补充归属测试；未指定外部调用者统一记为 `'mcp-caller'`，与工作流统筹师解耦；REST 入口统一支持 camelCase。 |
| **v2→v3 迁移与回滚** | `loadOrSeedConfig` 仅在 `config.json` 尚未存在时创建默认初始化配置；已有配置读取/解析/备份任一步骤失败时直接抛出异常并**逐字节保留原 `config.json`**（绝不静默覆盖为默认 v3）。迁移前先写临时备份并校验内容、原子重命名为 `config.v2.bak-<ts>.json`，成功后才提交 v3，支持安全重试、二次启动幂等与备份回滚。 |

#### P2.1-B1 与 P2.1-B2：图编译器与人工确认机制

- **P2.1-B1（工作流双向图编译器 — ✅ Codex 正式验收通过 `f81081c`）**：
  - **单一平铺节点结构**（[src/types.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/types.ts)）：`WorkflowGraph`（`schemaVersion: 1`、`viewport?`、`nodes[]`、`edges[]`）；可执行节点采用与 `PipelineStep` 对齐的平铺字段（`work`/`audit`/`notify` 含 `agentId`、`bindingMode` 区分 `undefined`/`fixed`/`role`、`roleSlot`、`promptTemplate`、`modelOverride`、`reasoningEffortOverride`、`systemPromptOverride`、`timeoutSec`、`testCommand`、`readOnly`、`strictReadOnly`、`onFailure`、`approvePattern`、`rejectPattern`、`auditFormatRetryLimit`、`maxRounds`）。
  - **合法端口与拓扑规则**（[src/workflow-graph.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/workflow-graph.ts)）：唯一 `start`（无入边、1 条 `out` 出边）、唯一 `end`（无出边、正向入度 1）、`work`/`notify`（仅 `out` 出口）、`audit`（仅 `approve` 必选 + 至多 1 条 `reject` 退回连线）；目标端口固定为 `'in'`；拒绝重名/保留 ID 冲突（Executable 禁止 `start`/`end`/`__start__`/`__end__`/`init`/`hub`/`human`/`system`/`auditor-fix`/`final-audit`）、悬空边、非法分支（`fan-out > 1`）、非法汇入（`fan-in > 1`）、不可达节点、正向死循环、向下游退回以及超过 1 组退回回路；`human_gate` 在编译、校验及 `startPipelineRun` 运行前一律返回 HTTP 400 明确拒绝，绝不静默跳过。
  - **原始枚举/类型前置校验**（`validateRawWorkflowGraphInput` + `validateRawPipelineInput`）：在规范化之前严格拦截非法 `bindingMode`（如 `'fixd'`、`''`、非字符串；省略 `undefined` 保持 `legacy`）、非法 `onFailure`（仅 `'fail' | 'review_failed' | 'continue'`）、非法 `purpose`（仅 `'code_dev' | 'roundtable' | 'code_review' | 'single_ai' | 'custom'`）、越界整数与无效正则。
  - **统一总轮次预算（`1..10`）与单源同步**：含首轮在内总预算（`1`=仅首轮不返工、`2`=首轮+最多 1 次退回）；纯预算更新（如 `PUT { defaultMaxRounds: 3 }`）同步更新模板 `defaultMaxRounds`、回路审计步骤 `maxRounds`、图 `reject` 边 `maxRounds`（仅更新空或默认 `REJECT / 最多 N 轮` 标签，保留自定义标签）与审计节点 `maxRounds`；同一请求内显式预算冲突一律 HTTP 400 拒绝且不改写数据/版本/修订号；单步异常重试（`continue_stage`）不消耗新轮次。
  - **API 兼容性矩阵与双输入一致性**（[src/server.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/server.ts)）：
    - 仅 `steps` 更新（旧编辑器兼容）：无语义变更的 no-op 保存保留原 `graph` 原样；编辑/插删步骤经 `syncWorkflowGraphFromSteps` 保留 `viewport`、自定义 `start`/`end` 节点 ID/名称/坐标，并严格按 `(source, sourcePort, target, targetPort)` 匹配连线 ID 与自定义标签（绝不按数组下标匹配）。
    - 仅 `graph` 更新：强制 `expectedRevision`（缺失 400、并发或陈旧值 409 且失败不改写）；纯布局或无语义变更保存仅递增 `revision` 保持执行 `version` 不变（`layoutOnly: true`），语义变更同时递增 `version` 与 `revision`。
    - `graph` 与 `steps` 同传冲突：`/api/pipelines/compile-graph` 返回 **HTTP 400**（`valid: false`），`/api/pipelines/validate` 返回 **HTTP 200**（`valid: false`），`POST`/`PUT` 返回 **HTTP 400**；差异报告对 `promptTemplate` / `systemPromptOverride` / `testCommand` 脱敏不回显长文或敏感正文。
  - **无损反编译保护与语料库**：支持 4 个内置模板及兼容的旧自定义线性模板 `steps → graph → steps` 无损往返与 `bindingMode: undefined` 保留；无法无损表达时（如 `work` 携带 `loopTargetStepId`、多回路或无界环）直接报错拒绝。自动化语料库见 [tests/workflow-graph-corpus.test.mjs](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/tests/workflow-graph-corpus.test.mjs)（`104` 合法 + `37` 异常、最小化复现器与 5/20/50/100 节点性能基准）。
- **P2.1-B2（人工确认 `human_gate` 与崩溃恢复 — ✅ Codex 正式验收通过 `c899bf0` `PASSED B2-37b5d689-21 code`）**：
  - **收尾不绕过下游节点**：审计官接管修复并独立终审通过后（或手动接管复审通过后），必须沿着工作流图的审计「通过出口」继续推进至下游 `human_gate` / `notify` / `end`，不得直接跳过而返回 `completed`；强制人工放行需显式记录授权轨迹且不得伪装成自动通过。
  - **释放锁后重校验成果**：等待 `human_gate` 期间释放工作区目录锁并记录基线引用、待确认时文件哈希状态、最新测试结果及审计对应版本；重新加锁后核验，若文件已发生外部变更则作废旧批准，要求重新审计或测试。
  - **单次决策幂等与游标输出分离**：每次进入门禁生成新 `gateId`，加锁/校验并持久化后再唤醒下游，并发重复提交幂等只推进一次，冲突动作/不同批注返回 409；区分 `gateId` 决策游标与稳定 `stepId` 模板输出，保留人工批注真实来源不伪造审计结论。
  - **统一总轮次预算**：首阶段仅启用单任务总轮次上限（`1` = 仅首轮不返工、`2` = 最多退回 1 次、`1..10` 封顶），审计退回与人工退回共享配额，异常重试不耗额度，冲突回边直接拒绝保存；纯人工退回不得自动授予审计官写入接管权。

#### P2.1-C（✅ 本地实现与全量隔离验证完成）& P2.1-D（待推进）：三栏可视化画布、共享文件接力与完整交付

- **P2.1-C 已落地内容**：
  - 共享文件接力协议（`协作.md` + `state.json` + `receipts/` + `rejected/` + `--relay-cli` + REST `/api/relays*` + `file_relay` 适配器），并作为画布每条连线的统一交接机制与任务详情连线状态条。
  - 原生 HTML+SVG 三栏可视化画布（[web/workflow-canvas.js](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/web/workflow-canvas.js)），4 种预设、拖拽连线、实时 `compile-graph` 校验、点击连线查看交接机制、右侧渐进式披露检查器；旧表单编辑器锚点完全保留。
  - Claude Code CLI（`cliPreset: 'claude'`，含 Windows `.cmd/.bat` 启动兼容）、Anthropic Claude API（`apiFormat: 'anthropic'`, BYOK）、Claude 桌面版检测、MCP 通用去品牌化（`外部客户端控制`）、以及「添加 AI 成员」8 张快速接入卡片。
- **P2.1-D 后续重点**：真实外部客户端联调（Claude CLI / Desktop / API）、Linux 构建验证、公开发布前的 BYOK 密钥加密与 Release-Gate 安全核验。

- **核心目标**：在保留首页「简洁工作台」不变的前提下，在「工作流」页落地三栏式可交互节点画布，配合服务端图编译与人工确认节点实现**所连即所跑**，并在 D 阶段完成离线单文件 EXE 全量端到端与浏览器交付。
- **前端界面布局**：
  - **顶部工具栏**：模板切换、名称与版本号（`vN`）、静态校验徽标（通过 / N 个错误定位）、缩放（50%–200% / 适应画布）、自动排列、撤销/重做（Undo/Redo）、保存、另存为模板、**在工作台使用**。
  - **左侧节点库**：支持拖拽/点击添加首版节点：
    - 控制类：`start`（流程入口，唯一）、`human_gate`（人工确认断点）、`notify`（总结/通知）、`end`（交付终点）。
    - 协作类：`work`（AI 执行节点：开发/分析/讨论/汇总）。
    - 质量类：`audit`（代码审计与测试门禁，支持「通过 → 下一节点」与「拒绝 → 退回 `loopTargetStepId`（上限 1–10 轮）」双出口）。
  - **中央无限画布（原生 HTML/SVG，无重型构建依赖）**：
    - 支持空白处平移、滚轮缩放、网格吸附、端口拖拽连线、删除节点/连线。
    - 正向主流程用实线箭头；审计拒绝退回用虚线弯曲箭头并清晰标注 `REJECT / 最多 N 轮`。
    - 自动为已有线性 `PipelineConfig`（含内置模板副本）反推出初始可视化布局。
  - **右侧属性面板**：
    - 动态配置节点名称、AI 成员、角色职责（含独立 `统筹师` / `架构师` / `开发` / `审计` / `测试` 等，不绑定特定厂商）、模型覆盖、推理等级覆盖、节点级系统提示词覆盖、双花括号提示词（支持点击插入占位符 + 一键实时预览）、测试命令 `testCommand`、轮次上限（1–10）、单步超时、只读约束、失败处理（`fail` / `wait_human` / `continue`）。
- **角色自由分配与厂商解耦（P2.1 重点验收项）**：
  - 实现 AI 成员、模型、角色、连接通道四维独立配置；新增独立的 `统筹师` 预设角色，支持全局默认、项目默认、工作流模板/节点、单次任务四级覆盖（`本次任务指定 → 工作流节点指定 → 项目默认 → 全局默认`）。
  - 区分「初始化默认值」与「运行时强绑定」，全面解除 `src/store.ts`、`src/detector.ts`、`src/mcp/protocol.ts`、`web/app.js` 中对 `gemini-hydrogen` / `deepseek-fish` / `gpt-astra` 的固定身份假设，支持任意具备能力的成员担任统筹师、架构师、开发或审计（支持独立分配、一人多角或同角多 AI）。
  - **Codex 架构审查补充**：步骤需区分「继承角色默认成员」（按优先级解析）与「固定成员」（失效时清晰报错）；解析结果、配置来源、通道能力、模型与提示词冻结到节点，重试沿用旧快照。同时排查 `orchestrator.ts` 中接管与群聊总结的固定回退、`diagnostics.ts` 的错误归属与简称映射、`index.ts` / `server.ts` 的 MCP 默认身份、`store.ts` 的固定开发者名称；外部调用者身份不等于工作流统筹师，显式选择失效时不得静默改派。
  - **首个可验收流程**：在隔离环境仅使用自建模拟成员，分别配置统筹与架构，交换后再兼任；检查四级覆盖、无权限拒绝、图与步骤往返、两轮退回、刷新与重启后恢复；原有四种内置模式及单文件离线资源必须保留。
- **静态图校验与编译器（`src/pipeline-engine.ts` + 前端）**：
  - 校验孤立/断线节点、无 `start`/`end`、重名 `stepId`、无效 AI 成员、无上限回路、只读模板误含可写节点。
  - 编译器将合法的 `WorkflowGraph` 确定性拓扑编译为 `PipelineStep[]` 与 `PipelineCapabilities`，持久化保存 `graph` + `steps`。
  - 完善 `human_gate` 运行态（进入 `waiting_input` 并挂起待人工输入放行/退回/中止）。
- **验收标准**：
  1. 在浏览器用节点编辑器从零搭建「统筹拆解 → 开发 → 审计（失败退回开发最多 2 轮）→ 人工确认或直接交付」并保存。
  2. 点击「在工作台使用」发起真实模拟任务，验证按画布成员、角色、模型、推理等级、系统提示词与退回逻辑执行。
  3. 拦截无上限回路、断线与缺失成员；任意历史自定义模板仍可打开编辑并反向生成画布；验证非 Gemini / 跨厂商成员自由担任统筹师与架构师且支持全局/项目/模板/单次任务覆盖；0 控制台报错、Windows 单文件 EXE 打包通过。

---

### 阶段 P2.1.1：统一厂商适配机制与 Claude Code 原生接入（📝 已规划、尚未实施）

- **核心目标**：建立统一的厂商适配机制，使各 AI 客户端独立管理官方认证并平等协作（Hub 负责调度、上下文传递与汇总），并原生支持 **Claude 的三种独立接入方式**。
- **三种独立 Claude 接入方式（用户自由选择、BYOK & 厂商无关）**：
  1. **Claude Code Desktop + MCP**：复用本机已登录的 Claude 桌面版 Code 标签页，通过 `.mcp.json` 接入 Hub 主动领取与回传任务（Codex 已使用 `858EDA31...` 隔离 EXE 完成初始化/工具发现/独立身份/架构师接单/结果回传 **4/4** 模拟验证）。
  2. **Claude Code CLI（平台主动派发）**：新增官方非交互 CLI 适配，支持版本与能力检测、启动参数与非交互输入、模型选择、结构化响应、超时中止、权限控制、会话隔离、子进程环境最小化以及防止递归调用本 Hub。
  3. **Claude API（Anthropic Messages API）**：用户自备个人 API Key 或受支持云凭据直接调用，严格遵守 BYOK 原则，禁止默认回退使用开发者凭据。
- **MCP 通道全面去厂商化（A 阶段通过后独立跟进 / P2.1.1 首项）**：
  - 全面解除 [src/hub.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/hub.ts)（`mcp` 状态借用 Antigravity 与 `Gemini 4` 默认值）、[src/model-discovery/generic.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/model-discovery/generic.ts) 与 [web/app.js](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/web/app.js)（通道名绑定 `Antigravity`）的硬编码，改为中性 MCP 通道名称。
  - 修复 Claude 等第三方 MCP 成员仍被显示为 `Gemini 4` 的问题：未显式上报模型时如实显示「外部客户端控制 / 未知」，不得将 MCP 心跳当作模型认证；保留成员 ID 作为路由标识。
  - 增加 Claude Code 客户端检测与连接引导，支持生成仅含本机可信 EXE 路径、Hub 地址与成员 ID（带 `--no-auto-start-hub`）的独立 `.mcp.json` 示例（不含个人凭据）。
- **角色自由与合规红线**：
  - Claude 可自由担任统筹师、架构师、开发者、审计师及测试员，不与任何角色绑定。
  - **严禁读取、提取、复制、保存或转发 Claude 客户端的登录 Token、Cookie 或个人凭据**。
  - 遵循 Anthropic 官方授权与商业使用规则（不将个人订阅额度承诺为平台自动化调用额度保证）；正式开工前确认发布方式与条款，真实账号/费用调用由用户决定。
- **验收标准**：以模拟适配器与协议客户端验证新增厂商无需改动核心编排逻辑；三种 Claude 接入路径合规可用、状态与模型诚实呈现，且可与 Codex / DeepSeek / Gemini 自由组合协作。

---

### 阶段 P2.2：实时执行高亮、节点状态与历史回放

- **核心目标**：打通执行引擎与可视化画布的实时通信，实现运行时节点呼吸高亮与结束后逐帧回放。
- **设计规范**：
  - **后端事件流**：`orchestrator.ts` 与 `hub.ts` 在节点切换、重试、暂停、接管收尾时通过 WebSocket 实时推送 `node:status`（含 `executionId`、`stepId`、`round`、`attempt`、`batchIndex`、`status`、`model`）。
  - **任务详情页画布视图**：在专业模式（或详情页可选「流程画布」标签）内展示当前任务对应快照的节点图，实时高亮运行中节点，标示已完成次数、失败原因、当前轮次/累计耗时。
  - **历史回放器**：对于已结束任务，按时间序/轮次滑动回放 `nodeExecutions` 中的每一次执行：展示该次运行的输入上下文摘要、实际模型/推理等级、修改文件、测试退出码与审计结论。
  - **旧任务兼容兜底**：针对 V1 或 P0–P2.0 无 `graph` 字段的历史任务，前端基于其 `steps` 或 `roundSnapshots` 自动生成简洁线性节点图支持回放，不报错、不丢失记录。
- **验收标准**：运行中任务画布状态与后端 `nodeExecutions` 实时同步（含暂停、返工与收尾切换）；历史任务与旧版线性任务回放准确无异常。

---

### 阶段 P2.3：条件分支、多 AI 并行执行与结果汇合

- **核心目标**：扩展 `WorkflowGraph` 控制流能力，并在**并发写入安全性**的前提下支持多 AI 并行。
- **新增节点规范**：
  - `condition`（条件路由）：依据上一节点审计结论（`APPROVE`/`REJECT`）、自动化测试退出码、是否存在文件变更或输出关键词进行确定性分支选择，强制校验存在默认兜底分支。
  - `parallel_fork`（并行派发）与 `parallel_join`（结果汇合）：
    - **并发写安全先行**：静态校验与运行时调度严禁多个可写节点直接并发修改同一工作目录！对可写并行分支强制要求目录锁串行化或独立临时工作区/Git Worktree 隔离后由后续步骤/人工合并；只读评估/圆桌分析节点允许安全真并行。
    - 设置全局最大并发数与单任务总节点调用次数熔断上限，防止组合分支引发指数级 API 消耗。
    - 汇合策略支持：`all_settled`（全部完成）、`all_success`（全成功）、`first_success`（任一成功即取消其余并行分支），并将各分支产出注入 `{{step.<branchId>.output}}` 供下游汇总。
- **验收标准**：多 AI 并行分析汇合、分支条件跳转、同目录写冲突防护与单分支超时/取消联动全覆盖测试通过，并加入 `tests/integration.test.mjs`。

---

### 阶段 P2.4：模板库、零密钥 JSON 导入导出与版本回滚

- **核心目标**：完善团队工作流资产的沉淀、分享与版本管理体验。
- **设计规范**：
  - **分类模板库**：预置「自动开发与审计」「多 AI 圆桌讨论」「只读代码审查」「单 AI 执行」「多专家并行评审（P2.3）」等分组与关键词筛选。
  - **零密钥 JSON 导入导出**：导出的工作流 `.json` 仅包含结构、提示词、能力策略及成员角色占位建议（绝不导出任何 API Key/Token/本机绝对路径）；导入时提供成员/模型本机映射向导与严格静态校验。
  - **历史版本列表与回滚**：每次修改保存保留轻量 `WorkflowVersionRecord` 列表，支持对比变更与一键恢复为新版本，且严格保证不破坏任何正在运行或已归档的旧任务快照。
- **验收标准**：跨环境工作流导出→脱敏检查→重新导入并重绑成员执行通过；版本回滚不影响历史任务渲染与恢复。

---

### 阶段 Release-Gate：全平台 BYOK、本地凭据安全与发布隔离（🚨 任何公开发布前必须通过的强制阶段）

> 本阶段为**独立交付与独立验收门禁**：未经本阶段验收通过，严禁对外公开发布或分发任何安装包。在真实加密存储完成之前，前端界面与 [src/hub.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/hub.ts#L494) 须如实说明本地凭据的当前存储方式，不得误称为「已加密」。

1. **全新安装零个人数据与全平台 BYOK**：
   - 全新安装产物与初始状态严禁包含开发者个人账号、API Key、授权缓存、本地绝对路径/工作区、运行历史或默认付费模型回退。
   - 任何 AI 厂商（Codex、DeepSeek、Gemini、Claude、OpenAI Compatible 等）均由最终使用者自行提供凭据或通过官方客户端自行授权。
2. **本机凭据安全存储与无损迁移**：
   - **Windows**：使用系统凭据管理器或 DPAPI 保护敏感凭据；**Linux**：采用或规划等价系统安全存储（如 Secret Service / Keyring 或受限加密凭据库）。
   - `config.json`（AI 成员路径）与 `model-prefs.json`（已保存服务商路径）中仅持久化**凭据引用 ID**，彻底消除明文 `apiKey` 落盘。
   - **旧版明文迁移安全**：迁移前须执行可校验、可回退的原子备份并完整清点历史备份文件与临时副本；迁移失败逐字节保留原件并报错阻断，不得丢失或静默破坏用户原有密钥。
3. **子进程环境变量最小化与全链路防泄露**：
   - 整改 [src/adapters/cli.ts](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/src/adapters/cli.ts#L53) 及 `testCommand` 执行器：按通道和用途构造**最小化环境白名单**，禁止默认直接继承父进程 `process.env` 导致无关密钥暴露给其他 AI 成员或测试脚本。
   - 严禁任何密钥进入终端/文件日志、运行快照、Markdown 导出、MCP 返回或诊断包；自动化与手动测试仅允许使用随机合成假密钥。
4. **发布白名单构建、产物扫描与无凭据冷启动验收**：
   - **禁止直接打包开发目录**；正式打包必须基于严格发布白名单复制洁净构建上下文。
   - 每次构建与发布前强制执行自动化安全扫描，覆盖：Git 提交历史、全量跟踪文件、`dist/bundle.cjs` 与最终单文件安装包/扩展产物；命中任意疑似真实凭据或未解释规则即阻断发布并归档扫描结果。
   - **全新环境冷启动验收**：在零既有配置/零凭据的独立纯净环境启动分发包，验证无报错启动、无预置凭据/历史且不触发任何默认付费回退。
5. **Claude 三通道与 MCP 中性身份保持既有规划**：
   - Claude Code Desktop MCP、Claude Code CLI 与 Claude API (BYOK) 仍严格按 [9f60020](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/P2_ROADMAP.md#L86-L102) 确立的 **P2.1.1** 规划执行；既有模拟 MCP 4/4 验证不替代真实 Claude 客户端或真实模型端到端验收。

---

## 3. P2 全阶段共同开发约束

1. **轻量内嵌优先**：画布与组件继续坚持原生 JS/HTML/CSS 实现并内嵌于单文件 EXE，不引入 React/Vite/Webpack 等复杂重打包依赖（除非用户明确批准）。
2. **禁止越级启动与降低标准**：每个子阶段必须独立经过静态检查、回归测试、新场景补充、隔离浏览器验证与 Windows EXE 打包测试，并在通过 Codex 复验或用户确认后再进入下一子阶段。
3. **跨平台与 V1 数据兼容**：始终保持 Windows / Linux `path` 与进程调度兼容，确保旧版工作台、现有 4 种快捷模式与历史任务记录持续可用。
