# AI Combazation 项目上下文与架构文档（PROJECT_CONTEXT）

## 1. 项目背景与定位

**AI Combazation** 是一个跨平台（Windows / Linux 单文件可执行程序）的**多 AI 通信与自动化协作编排中枢（Hub）**。它旨在消除多模型协作时繁琐的人工复制粘贴操作，让运行在不同客户端或协议下的多个 AI 角色在统一工作区中自动对话、分工开发、执行测试、代码审计并完成闭环交付。

典型协作模型与客户端角色：
- **项目统筹 / 需求拆解**：Antigravity（通过 MCP Server 与 Hub 双向通信）
- **开发实现**：DeepSeek Harness CLI（`dsh --profile headless --json -`，通过 Node.js 直接执行 `bin.js`）
- **只读代码审计与接管收尾**：OpenAI Codex CLI（`codex exec -`，审计阶段强制 `--sandbox read-only`，仅在接管收尾时按本次修复作用域临时授写权限）
- **扩展成员**：**Claude Code CLI (`cliPreset: 'claude'`)**、**Anthropic Claude API (`apiFormat: 'anthropic'`, BYOK)**、**共享文件接力 (`file_relay` / `协作.md` 协议)**、REST API（OpenAI Compatible / DeepSeek / Gemini / Ollama）、自定义 CLI、Browser Bridge、Folder Bridge、Clipboard Relay 及预留的 Desktop UI 通道

核心产品原则：
> **简单的功能一步完成，复杂的功能按需展开，专业的功能随时可用。**

### 长期产品定位：厂商无关的多 AI 协作平台

Gemini、Claude、Codex、DeepSeek 及本地模型均为平台中可自由替换的成员，用户拥有最终的团队配置权和调度权。各客户端（Antigravity MCP、Codex CLI、Claude Code MCP/CLI、DeepSeek CLI/API 等）各自独立管理官方登录认证与授权，Hub 专注任务调度、上下文传递与结果汇总（P2.1.1 将落地统一厂商适配与 Claude Code Desktop MCP / Claude Code CLI / Claude API BYOK 三种独立接入，彻底去除 MCP 通道对 Antigravity / Gemini 4 的身份绑定，严禁读取或代理客户端个人登录 Token）。七大核心架构原则：**厂商自由、角色自由、模型自由、通道自由、工作流自由、能力真实、可扩展性**（新增厂商尽量只增加适配器，避免反复修改核心编排逻辑）。

### 角色自由分配与厂商/通道解耦架构原则

- **四维独立配置模型**：**AI 成员**、**模型**、**角色**、**连接通道** 相互解耦；角色定义协作职责，工作流定义节点与流转关系，实际执行严格遵循用户指定的成员与模型，同时保留各通道真实的只读/写权限能力限制。
- **角色不与厂商/客户端永久绑定**：架构师、统筹师、开发工程师、审计官、测试工程师等职责均不得写死绑定某特定厂商、模型或客户端。Gemini 可作为初始化默认统筹师，但用户必须能够自由更换为其他具备相应能力的 AI 成员；**架构师**与**统筹师**支持独立分配，也允许同一 AI 兼任多角色或同一角色配置多个 AI。
- **角色与配置解析优先级**：**`本次任务指定 → 工作流节点指定 → 项目默认 → 全局默认`**。
- **初始化默认值与运行时解耦（P2.1-A 已通过 Codex 独立验收 `4bb00f7`）**：
  - `src/store.ts`：`createDefaultRoleAssignments(agents)` 仅对实际存在的成员写入 canonical 角色（`coordinator` / `architect` / `developer` / `auditor` / `tester`）；`gemini-hydrogen` 身份描述已中性化；内置模板步骤使用 `bindingMode: 'role'` + `roleSlot` 继承角色，禁止对用户自定义旧模板擅自改写 `bindingMode`；v2→v3 幂等迁移前自动写入 `config.v2.bak-<ts>.json` 备份。
  - `src/detector.ts` / `src/index.ts` / `src/mcp/protocol.ts`：外部 MCP 调用者与工作流统筹师彻底分离，未传 `callerAgentId` 时默认使用 `'mcp-caller'`，工作台/MCP 发起任务按四级优先级解析工作流节点角色。
  - `src/orchestrator.ts` / `src/diagnostics.ts` / `src/role-resolution.ts`：`takeoverRun` 与 `summarizeRunCollaboration` 优先按显式指定、当前任务冻结绑定、项目/全局配置及真实写入能力解析，移除 `'gpt-astra'` / `'deepseek-fish'` 硬编码回退；准备阶段失败通过 `lastFailure` 精确归因到目标节点及对应成员，杜绝误报上游成员。
  - `web/app.js`：工作台默认角色选择器与角色预设已补齐独立 `统筹师` / `架构师`，全局（设置页）、项目弹窗、工作流编辑器、工作台均支持独立分配与互换；工作台仅提交用户显式覆盖值。
- **解析规则**：区分「继承角色（`bindingMode: 'role'`）」「固定成员（`bindingMode: 'fixed'`）」与「旧版兼容（`bindingMode: undefined`）」；外部 MCP 调用者身份不等于工作流统筹师；显式选择的成员失效时按 fail-fast 清晰报错，禁止静默改派。

### 执行状态转换与恢复作用域规则表（P2.0.4 基线）

| 操作 | `runOrigin` | `executionScopeId` | 可继承的执行上下文 |
|---|---|---|---|
| 新建任务 | `fresh` | 新任务自身 ID | 无 |
| 复制为新任务 `duplicate` | `duplicate` | 新任务自身 ID | 无（`sourceRunId` 仅用于展示来源） |
| 保留改动重新执行 `keep_changes` | `keep_changes` | 新任务自身 ID | 无 |
| 延长超时重试 `extend_timeout` | `extend_timeout` | 新任务自身 ID | 无 |
| 从失败阶段继续 `continue_stage` | `continue_stage` | 沿用原任务的执行范围 | 仅范围内的步骤输出、审计意见、轮次、实际前驱 |

- **原子进入节点**：`commitStepEntry` 在成员校验、检查点、证据采集等可能失败的操作之前，同步持久化目标节点、轮次、入口方式（`start` / `linear` / `loop_back`）、实际前驱与重试计数，并标记 `stepPhase = 'preparing'`；发起模型调用时为 `dispatched`，节点输出落盘后为 `completed`。准备阶段失败后恢复不增加 `stepRetryCount`。
- **游标一致性**：`continue_stage` 校验任务当前节点、轮次与执行游标一致，且节点存在于冻结步骤中，否则返回 HTTP 400，不静默回退到首节点。
- **祖先追溯边界**：遇到 `fresh` / `duplicate` / `keep_changes` / `extend_timeout` 范围根或跨 `executionScopeId` 时停止；旧版无范围字段的记录仍按有界（最多 32 层）防环的 `sourceRunId` 追溯兼容。

---

## 2. 技术栈与运行时约束

| 维度 | 技术选型与实现细节 |
|---|---|
| **后端语言** | TypeScript (`^5.8.2`)，编译目标 Node.js 24 (`target: node24`) |
| **运行时与唯一第三方依赖** | Node.js 原生 `http`/`crypto`/`fs`/`child_process` + `ws` (`^8.18.0`) |
| **前端界面** | 零外部构建框架的原生 HTML / CSS / Vanilla JS（`web/index.html`、`web/styles.css`、`web/workflow-canvas.js`、`web/app.js`），通过 `scripts/embed-assets.mjs` 内嵌至 `src/generated/assets.ts` |
| **图标与主题** | 统一 Lucide SVG 图标、支持 Deep Dark / Light / Follow System 三套主题、简洁模式（默认）与专业模式切换 |
| **单文件打包链路** | `scripts/embed-assets.mjs` → `esbuild` 打包为 `dist/bundle.cjs` → Node.js 24 SEA (`--experimental-sea-config`) → `postject` 注入生成单文件可执行程序（`dist/ai-combazation-v2.exe`） |
| **MCP 接入** | 内置 Streamable HTTP (`/mcp`) 与 `--mcp-stdio`（本地 CLI 代理到运行中的 Hub） |
| **默认监听端口** | `127.0.0.1:18765`（端口冲突或双开时支持单实例唤醒并自动打开工作台；隔离测试与命令行可通过 `--port 0` 或独立端口与 `--data-dir` 启动） |

---

## 3. 目录结构与核心模块

```text
AI Combazation/
├── package.json                 # 构建、类型检查、嵌入式打包与测试脚本
├── tsconfig.json                # TypeScript 编译配置 (tsc --noEmit)
├── README.md                    # 基础项目说明
├── PROJECT_CONTEXT.md           # 本文档：背景、架构与约束
├── DEVELOPMENT_STATUS.md        # 当前开发状态、版本与验证记录
├── P2_ROADMAP.md                # P2.1–P2.4 详细规划与验收标准
├── HANDOFF.md                   # 新对话接手指南与常用命令
├── src/
│   ├── index.ts                 # CLI 入口、参数解析(--port/--data-dir/--mcp-stdio/--no-open)、单实例检测、Hub 启动
│   ├── hub.ts                   # Hub 核心运行态管理（运行锁、暂停/恢复唤醒、SSE/WS 事件流、代理状态）
│   ├── types.ts                 # 全量共享类型定义（Agent、Pipeline、Capabilities、Snapshot、NodeExecution、RunRecord、lastFailure）
│   ├── errors.ts                # 领域错误定义（ValidationError）
│   ├── role-resolution.ts       # P2.1-A 四级角色与成员解析器（task→workflow→project→global、只读/写入门禁、接管与总结成员解析）
│   ├── gate-artifact.ts         # P2.1-B2 人工门禁 fail-closed 工作区完整性校验器与独立 baselines/ 目录管理
│   ├── workflow-graph.ts        # P2.1-B1/B2 双向工作流图编译器（WorkflowGraph<->PipelineStep[] 无损往返、human_gate 解锁、共享预算校验、敏感字段脱敏 diff）
│   ├── handoff-relay.ts         # P2.1-C 共享文件接力协议（协作.md、state.json、receipts/、rejected/、密钥拦截脱敏、--relay-cli 引导）
│   ├── store.ts                 # 本地 JSON 持久化存储（config.json、v2→v3 备份迁移、projects、runs/*.json、回收站软删除与兼容迁移）
│   ├── orchestrator.ts          # 协作编排核心引擎（startPipelineRun、executePipeline、门禁校验、审计官接管收尾、retryRun、pause/resume/control）
│   ├── pipeline-engine.ts       # P2.0 工作流引擎（目的推导、能力计算、静态校验、按节点冻结快照、双花括号模板渲染）
│   ├── server.ts                # HTTP + WebSocket 服务、静态资源分发、全量 REST API 与请求鉴权/脱敏拦截
│   ├── diagnostics.ts           # 中文错误诊断分类、步骤中文标签、只读通道真实能力评估 (evaluateAgentReadOnlyCapability)
│   ├── detector.ts              # 本机 CLI/环境检测（Codex、DeepSeek Harness、Node、Antigravity）及 6 态分级检测
│   ├── workspace-snapshot.ts    # 工作区文件变更采集（Git Diff + 非 Git 目录哈希快照对比，隔离原有脏改动与本次改动）
│   ├── checkpoints.ts           # 代码检查点快照、影响范围预估与用户确认式安全回滚
│   ├── clipboard.ts             # 剪贴板监听与中继辅助
│   ├── assets.ts                # 静态资源与浏览器扩展产物释放（兼容 SEA 单文件内嵌与本地开发目录）
│   ├── adapters/                # 6+1 通道适配器
│   │   ├── index.ts             # 通道分发与统一接口
│   │   ├── cli.ts               # 原生 CLI 调度（DSH --patch YAML、Codex exec --sandbox、自定义 CLI 环境变量注入）
│   │   ├── api.ts               # REST API 调度（OpenAI Compatible / DeepSeek / Gemini / Ollama 及 reasoning_effort 透传）
│   │   ├── mcp-adapter.ts       # Antigravity / 外部 MCP 协作通道
│   │   ├── web-bridge.ts        # WebSocket 浏览器桥接通道
│   │   ├── folder-bridge.ts     # 文件夹双向收发桥接通道
│   │   └── clipboard-relay.ts   # 剪贴板中继通道
│   ├── mcp/
│   │   ├── protocol.ts          # MCP 工具定义与请求处理（运行任务、工作流校验/提示词预览、团队查询等）
│   │   └── stdio-proxy.ts       # `--mcp-stdio` 标准输入输出代理至本机 Hub `/mcp`
│   ├── model-discovery/         # 统一模型自动发现与缓存模块
│   │   ├── index.ts             # 多通道模型发现汇总、能力查询、持久化缓存读写
│   │   ├── codex.ts             # Codex (`codex app-server --listen stdio://` model/list -> debug fallback)
│   │   ├── deepseek.ts          # DeepSeek Harness (解析 dsh 模块内置目录与 Provider 区分，不窃取凭证)
│   │   ├── openai-compatible.ts # OpenAI Compatible `{BaseURL}/models` 规范化与分页
│   │   ├── gemini.ts            # Gemini API `models.list`
│   │   ├── ollama.ts            # Ollama `/api/tags`
│   │   ├── generic.ts           # MCP / 外部控制通道能力映射
│   │   ├── cache.ts             # 按客户端+Provider+账号环境隔离的模型缓存与用户收藏/自定义名合并
│   │   └── types.ts             # 模型条目、来源枚举、推理等级联动数据结构
│   └── generated/               # 自动生成的内嵌前端资源（Git 忽略，勿手改）
├── web/                         # 前端工作台单页应用
│   ├── index.html               # 三栏布局骨架、工作台、AI 团队、工作流、任务中心、设置与弹窗结构
│   ├── styles.css               # 深浅色变量体系、响应式规则（含 1280x720 关键操作区适配）
│   └── app.js                   # 全量交互状态管理、工作台、AI 群聊、工作流列表/参数、实时详情面板、故障恢复卡片
├── bridge/                      # 浏览器桥接脚本与 Chrome 扩展清单
├── scripts/                     # 资源内嵌、esbuild 打包与 Node SEA 可执行文件生成脚本
├── tests/
│   ├── integration.test.mjs     # 全量端到端集成回归测试（Scenarios 0–34 + Bonus + V2 EXE 冒烟与单实例唤醒）
│   ├── workflow-graph-corpus.test.mjs # P2.1-B1 图编译器语料库回归（--seed / --replay / --minimize，104 合法 + 37 异常模板 + 5/20/50/100 节点性能基准）
│   └── e2e-real-cli.test.mjs    # 本机真实 CLI 端到端验证脚本（需本机真实授权环境）
├── docs/
│   └── P2.1-B2-HUMAN-GATE-DESIGN.md # P2.1-B2 人工确认状态机、锁释放重校验与验收用例设计（仅设计文档，未实施代码）
└── dist/                        # 构建输出（Git 忽略：dist/ai-combazation-v2.exe 等）
```

---

## 4. 数据持久化与目录结构

Hub 默认将运行状态保存于 `%USERPROFILE%\.ai-combazation`（Linux 为 `~/.ai-combazation`），测试或隔离环境可通过 `--data-dir <路径>` 完全隔离：
- `config.json`：AI 成员配置（含受后端托管的 API Key）、工作流模板（`pipelines`）、项目配置（`projects`）、模型缓存（`modelCache`）、全局设置（`settings`）及最近目录记录。
- `runs/<runId>.json`：任务完整记录（消息流、节点执行记录 `nodeExecutions`、冻结执行快照 `pipelineSnapshot`、每轮文件与测试快照、收尾批次记录 `finalizationHistory`、交付报告摘要与错误分类 `errorInfo`）。
- 工作流检查点存储：关联任务运行时的项目代码备份与回滚点，回滚前必须保护用户任务启动前已有的未提交改动。

---

## 5. 核心开发与安全约束

1. **全平台 BYOK、本地凭据安全与发布隔离（公开发布强制前置红线，独立阶段验收）**
   - API Key、Token、Cookie 等敏感凭据只能由后端（`store.ts` / `server.ts` / `adapters/api.ts`）读取和使用；前端列表（`sanitizeAgentForClient`）、模型缓存、日志、快照（仅 `credentialRef`）、导出、MCP 与诊断包**严禁泄露明文密钥**。
   - **公开发布前独立安全阶段强制要求**（见 [P2_ROADMAP.md](file:///I:/Antigravity/Antigravity%20Project/AI%20Combazation/P2_ROADMAP.md) `阶段 Release-Gate`）：
     - 全新安装零开发者账号/密钥/缓存/工作区/历史/默认付费回退，全平台遵守 BYOK；
     - `config.json`（成员）与 `model-prefs.json`（服务商）最终仅存凭据引用，Windows 经系统凭据管理器/DPAPI 保护、Linux 对应安全存储；旧版明文迁移可校验、可回退并清点历史备份/临时副本；未实现真实加密存储前，界面与 `src/hub.ts` 必须如实标注存储方式；
     - `src/adapters/cli.ts` 与 `testCommand` 按通道和用途传递最小化环境变量，禁止全量继承父进程环境；
     - 发布必须走白名单洁净构建 + Git 历史/跟踪文件/`bundle.cjs`/最终安装包扫描 + 全新无凭据冷启动验收；变更 API `Base URL` 禁止把旧密钥发往新地址；对外部 CLI 不得抽取/代理原始登录凭据。
2. **数据与历史兼容（V1 / P0 / P1 / P2.0）**
   - 保留 `backups/v1.0.0` 及既有 `dist/ai-combazation.exe`（若存在），不得丢失历史任务数据或破坏旧版 `config.json` 与 `runs/*.json` 解析（新增类型字段一律设计为向后兼容的可选字段）。
   - 删除任务默认走回收站软删除（`trash`），**严禁删除磁盘上的项目源代码与交付成果目录**。
3. **进程与锁文件保护（Windows 构建特别约束）**
   - Antigravity / 宿主客户端可能会以 `--mcp-stdio` 参数运行并锁定 `dist/ai-combazation-v2.exe`。
   - **构建或重启服务前，绝对禁止终止命令行含 `--mcp-stdio` 的进程**。更换可执行文件时应先重命名被占用的旧文件为 `dist/ai-combazation-v2.prev-<timestamp>.exe`，再构建新的 `dist/ai-combazation-v2.exe`。
4. **质量门禁与只读权限诚实性**
   - 严禁仅因 CLI 退出码为 0 或文本含 `[VERDICT: APPROVE]` 就无条件标记 `completed`。自动放行必须满足：合法终审通过 + 已配必要自动化测试全部退出码为 0 + 无未处理阻断错误 + 需要交付文件的流程存在真实变更。
   - 严禁对不具备只读沙箱的通道伪造「只读保护」；任务运行或暂停期间如冻结成员被降级或修改通道/CLI 预设，必须明确报错拦截，禁止静默替换。
5. **真实状态呈现与测试隔离**
   - 禁止伪造模型列表、连接成功状态或进度百分比；无法自动获取的能力字段必须保持未配置/空。
   - 禁止修改 Codex 独立验收脚本断言，禁止使用用户真实工作数据目录运行破坏性测试（必须使用独立临时 `--data-dir` 与临时工作区）。
