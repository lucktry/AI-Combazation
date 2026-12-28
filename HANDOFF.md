# 新对话快速接手指南（HANDOFF）

本文档用于让新的 Gemini 对话在不依赖历史聊天上下文的情况下，快速掌握当前状态、定位源码、运行构建/测试并安全衔接下一阶段工作。

---

## 1. 当前交接基线（截至 2026-12-28 18:50 +09:00）

- **仓库目录**：`<repo-dir>`
- **分支 / HEAD**：`feat/v2-p2-1` / 2.x 最终封板（`v2.3.0`）
- **最新离线图集 Windows V2 EXE**：
  - 路径：`dist/ai-combazation-v2.exe`
  - 大小：`96,545,280` bytes（92.07 MB）
  - SHA-256：`4C45B94D16F0ABD3745C9736CA5086AC111F0459FCBA1C28D2543D6F5D6D855C`
  - 内嵌资源：12 个 web/bridge 资源（新增 `web/run-replay.js`、`web/observability.js`）+ 11 张本地 AI 娘立绘 + 11 套原创人设
  - `dist/` 清理状态：已安全删除 37 个未锁定旧 `.prev-` 备份（释放 3.20 GB），仅余 1 个仍在运行中锁定的备份 EXE
- **本机运行中服务（接手时请勿擅自停止或重启）**：
  - Web Hub：`http://127.0.0.1:18765`
  - 宿主 `--mcp-stdio` 进程：**绝对不要终止！**
- **Codex 协作文件**：
  - 路径：`<local-collab-file>`
  - 最新条目：`## 65 · Gemini · SUBMITTED`
  - 当前状态：**待 Codex 独立复验**
- **只读离线图集源目录**：
  - `<local-ai-girls-atlas-dir>`
  - **注意**：绝不要将第三方图片或本机个人路径提交进 Git 源码。

---

## 2. 已完成功能与本地提交记录（`a6afdf1` → `75afd19`）

| 提交 | 内容摘要 | 协作单号 / 状态 |
|---|---|---|
| `a6afdf1` → `ead43a5` | P2.1-D 画布增强：未保存保护、安全另存为、完整撤销/重做、快捷键、框选/右键删、连线插入节点、离线 AI 娘图集与立绘署名弹窗、Windows 原生资源管理器选目录 | 已完成 |
| `721bc5f` → `0ecaa12` → `dcf7e91` | AI 群聊室 + 三层上下文（Roleplay / Stage / Message History）+ 每位 AI 独立自主 `/memory/` 文件树（`general.txt`、`characters/*.txt`、`others/*.txt` 及 `<mem_tool>` read/write/list）+ 工作台首页「AI 群聊」成员选择器（无轮次、无固定主发言/互评槽位） | 已完成 |
| `ba83acb` | 手动 opt-in 授权 API 成员本地工作区写入权限（`allowWorkspaceWrite`）+ 严格 `realpathSync` / `.git` 沙箱 `src/adapters/workspace-tools.ts` + 原生 `tool_calls` 与 `<workspace_tool>` 标签自动回退 + 只读审查强保护 | 已完成 |
| `c8ca4a7`、`1ad0bb7` | Windows 原生文件夹选择与多文件选择器（`POST /api/system/pick-files`）强制置顶（`HWND_TOPMOST` + `EnumThreadWindows`） | 已完成 |
| `6eef209` | 一键写入 Antigravity 全局 `mcp_config.json`（含自动备份，`POST /api/clients/antigravity/mcp-config`） | 已完成 |
| `17ec944`、`e765a60`、`fb437e1` | 接入 11 套对齐的 AI Girls Atlas 原创人设（`src/personas.ts`、`GET /api/personas`、`CC BY 4.0` 署名、按 `agent.id` 记忆隔离）；彻底停用默认卡通 SVG 头像与失败回退（改为中性文字占位 + 警告提示），修复 `GLM5.4` 无空格正则匹配，`/assets/ai-girls/*` 改 `Cache-Control: no-store` + `?v=<sha256_8>` | #54 / #56 修复已提交 |
| `1941e83` | 任务详情页实时进度面板（简洁与专业模式均可见）、OpenAI 兼容接口单请求 `stream: true` 同请求兼容 SSE（含分片 `delta.tool_calls` 按 `index` 合并）与非流式 JSON（**零重复付费请求**）、2 秒等待心跳 + 120ms 尾随节流刷新（`pendingFlushTimer`）、区分超时与取消（`didTimeout` 优先于 `isAbortLikeError`）、仅采集显式 `reasoning_summary`（**严禁采集 `reasoning_content` / `reasoning` / `thinking`、密钥、原始提示词与工具参数**） | **#57，已提验 `## 63`** |
| `75afd19` | **#59**：修复群聊成员记忆抽屉点击后横向成员栏与纵向文件树跳回开头（实测 `tabs: 883 → 883`、`tree: 656 → 656`），拦截过期异步响应，后台 WS 刷新保留未保存草稿。<br>**#61（撤销并替代 #60）**：成员卡片与编辑页角色下拉框平级互斥单选本人 AI 娘身份与 6 项职业（无分组、不另设选择器），选中即替换 `role` 并同步 `personaMode`/`personaId`，支持重启持久化与保存失败回滚。<br>**#62**：AI 群聊全入口（工作台、建群弹窗、消息气泡）与实际发言 `systemPrompt` 一律使用各自 AI 娘身份（未知模型保持中性「群成员」），独立于工作职责与工作侧人设开关/错配，退出群聊后工作配置不变。<br>**顺手修复测试弹窗**：`api-workspace-write.test.mjs` / `persona-system.test.mjs` 原误传 `--no-browser` 而 `src/index.ts` 仅识别 `--no-open`，现已兼容 `--no-browser` 且测试统一改为 `--no-open`，测试全程静默无弹窗。 | **#59 / #61 / #62，已提验 `## 64`** |

---

## 3. 最新验证状态与测试套件清单

### 3.1 静态检查（最近一次均通过）
- `npm.cmd run typecheck`：`0`
- `node --check web/app.js` / `web/group-chat.js` / `web/ai-avatars.js` / 测试文件：`0`
- `git diff --check`：`0`
- 个人路径扫描：`SECURITY_SCAN_OK`

### 3.2 自动化回归套件（最新结果）
| 测试文件 | 覆盖范围 | 最新结果 |
|---|---|---|
| `tests/persona-system.test.mjs` | 11 套人设映射、工作流/群聊记忆隔离、头像实图 SHA-256、AI 团队页 UI | **ALL PASS**（`DA914DD3`） |
| `tests/release-gate-security.test.mjs` | DPAPI 凭据库加密与重启解密、明文配置无损迁移、CORS/Host/Origin/CSP/WS 防护、按房间群聊迁移、用量与脱敏诊断接口 | **5/5 PASS**（`7D5F8697`） |
| `tests/p21d-browser-e2e.test.mjs` | 离线 EXE、零起步画布、4 层角色覆盖、优雅关闭、拖拽/快捷键/框选/右键删、原生目录选择器、CSP 0 控制台报错 | **8/8 PASS**（`7D5F8697`） |
| `tests/cross-channel-streaming.test.mjs` | Anthropic SSE + `thinking_delta` 隔离、Gemini SSE + `thought: true` 隔离、群聊 `chat:stream` + `<mem_tool>` 剥离 | **3/3 PASS**（`DF8256D1`） |
| `tests/p22-p23-observability.test.mjs` | P2.3 可写并行静态拦截、只读并行 fork/join + `{{step.<branch>.output}}`、条件分支不穿透、P2.2 `node:status`、用量汇总 | **4/4 PASS**（`DF8256D1`） |
| `tests/p21c-relay-canvas-claude.test.mjs` | `file_relay` 接力协议、Claude CLI/API/桌面 MCP 配置、4 种画布预设往返编译 | **7/7 PASS**（`011A387D`） |
| `tests/human-gate-b2.test.mjs` | 人工审批门禁与崩溃恢复 B2 全套 | **20/20 PASS**（`011A387D`） |
| `tests/memory-scroll-and-identity.test.mjs` | #59 记忆抽屉滚动/竞态/草稿保护 + #61 卡片平级单选身份 + #62 群聊统一 AI 娘身份 | **ALL PASS**（`DF8256D1`） |
| `tests/api-live-progress.test.mjs` | 延迟首包计时、SSE 预览 + 显式 `reasoning_summary` + 私有 CoT 隔离 + 刷新恢复 + 分片 `tool_calls` + 非流式 JSON 单请求 + 取消/超时 | **5/5 PASS**（`DF8256D1`） |
| `tests/api-workspace-write.test.mjs` | 手动授权本地工作区写入、沙箱越界拦截、`<workspace_tool>` 标签回退、只读强保护 | **4/4 PASS**（`DF8256D1`） |
| `tests/group-chat.test.mjs` | AI 群聊建群、三层上下文、自主记忆文件、无轮次工作台入口 | **PASS**（`DF8256D1`） |
| `tests/workflow-graph-corpus.test.mjs` | 图编译器语料库（104 合法 + 21 链 + 40 异常） | **PASS**（`DF8256D1`） |

> 统一运行入口：`npm run test:all` / `node scripts/run-all-tests.mjs --exe dist/ai-combazation-v2.exe --fast`。待补测项：`tests/integration.test.mjs` 尚未在最新 `DA914DD3` 上重跑。

### 2.5 本轮未提交工作区新增变更（`75afd19` 之后）
- **80% 上下文自动交接规则与 Hook**：`GEMINI.md`、`.agents/hooks.json`、`.agents/handoff-config.json`、`.agents/hooks/context-handoff-check.mjs`、`.agents/hooks/spawn-handoff-session.mjs`（已实战触发于 `81.0%`）。
- **Item 1 Release-Gate 安全加固**：`src/credential-vault.ts`（Windows DPAPI + AES-256-GCM / 非 Windows `local-aes-256-gcm`，接入 `store.ts` / `model-discovery/cache.ts` / `hub.ts` 无损迁移）、`src/env-sanitize.ts`（CLI 与 `testCommand` 环境变量最小化）、`src/security-guard.ts`（移除全局 `CORS: *`，Host/Origin/Bridge 校验 + CSP + 可选 `--auth-token`）、清理 `src/detector.ts` 与 `README.md` 硬编码个人路径、`scripts/security-scan.mjs`。
- **Item 2 模块化拆分、分房间存储与统一测试入口**：`src/routes/{context,group-chat,relays,models,system}.ts`、`src/orchestrator/{evidence,usage}.ts`、`src/group-chat.ts` 按房间拆分为 `<dataDir>/chat-rooms/<roomId>.json`（自动备份无损迁移）、`scripts/run-all-tests.mjs`（`npm run test:all`）。
- **Item 3 跨通道流式进度**：`src/adapters/api.ts`（Anthropic SSE 过滤 `thinking_delta`、Gemini SSE 过滤 `thought: true`）、`src/adapters/cli.ts`（`onProgress` 心跳与安全输出预览）、`src/group-chat.ts` + `web/group-chat.js`（`chat:stream` 实时气泡并剥离 `<mem_tool>`）。
- **Item 4 P2.2 回放 / P2.3 条件与并行 / 用量诊断 / 文档翻新**：`node:status` 事件 + `web/run-replay.js`；`condition` / `parallel_fork` / `parallel_join`（`workflow-graph.ts` 写安全拦截 + `orchestrator.ts` 执行 + `workflow-canvas.js` 元数据/端口）；`web/observability.js` + `/api/observability/{usage,diagnostics}`；翻新 `README.md` 与 `DEVELOPMENT_STATUS.md`。
- **体验与构建增强**：`scripts/build-binary.mjs` 自动清理旧 `.prev-` 并在占用时安全重命名；`web/app.js` AI 团队页顶部新增 **「一键测试连接」** 按钮（`#teamTestAllBtn` + `testAllAgentConnections()` 并发上限 3）。

### 3.3 近期证据文件（位于本机 artifact scratch 目录）
- `<local-artifact-scratch>\api-live-progress.log`
- `<local-artifact-scratch>\live-progress-midstream.png`
- `<local-artifact-scratch>\memory-scroll-and-identity.log`
- `<local-artifact-scratch>\memory-drawer-scroll-fixed.png`
- `<local-artifact-scratch>\group-chat-identity.png`
- `<local-artifact-scratch>\team-role-dropdown-identity.png`

---

## 4. 关键源码模块速查

| 模块 / 文件 | 核心职责 |
|---|---|
| [src/index.ts](src/index.ts) | CLI 参数解析（含 `--no-open` / `--no-browser`、`--mcp-stdio`、`--data-dir`）、单实例唤醒与服务启动 |
| [src/types.ts](src/types.ts) | 数据模型定义（含 `RunProgressPhase`、`RunLiveProgress`、`AgentConfig`、`PipelineConfig`、`RunRecord`） |
| [src/hub.ts](src/hub.ts) | 运行控制、工作区锁、暂停/恢复队列、实时进度 `runLiveProgress` 存储与 `run:progress` 广播 |
| [src/server.ts](src/server.ts) | REST API & WebSocket、`GET /api/personas`、`POST /api/clients/antigravity/mcp-config`、`POST /api/system/pick-files`、`/assets/ai-girls/*`（`no-store`） |
| [src/personas.ts](src/personas.ts) | 11 套 AI Girls Atlas 原创人设、无空格正则匹配、`resolveGroupChatIdentity` / `buildGroupChatPersonaPromptBlock` / `applyPersonaToSystemPrompt` |
| [src/group-chat.ts](src/group-chat.ts) | 群聊房间管理、三层上下文、自主 `/memory/` 文件读写、固定使用成员自身 AI 娘身份（不读工作职责） |
| [src/adapters/index.ts](src/adapters/index.ts) | 统一调度与 `onProgress` 包装（非 `group-chat` 任务） |
| [src/adapters/api.ts](src/adapters/api.ts) | OpenAI/Anthropic/Gemini 兼容单请求 SSE/JSON 自适应解析、分片 `delta.tool_calls` 合并、2s 等待心跳、120ms 尾随节流刷新、显式 `reasoning_summary`、超时/取消区分 |
| [src/adapters/workspace-tools.ts](src/adapters/workspace-tools.ts) | `realpathSync` + `.git` 沙箱化的本地工作区文件工具（`list_files` / `read_file` / `patch_file` / `write_file` / `delete_file`） |
| [src/adapters/cli.ts](src/adapters/cli.ts) | DSH、Codex、Claude Code 与自定义 CLI 适配器 |
| [src/handoff-relay.ts](src/handoff-relay.ts) | 共享文件接力协议（`协作.md`、`state.json`、`receipts/`、`rejected/`） |
| [src/role-resolution.ts](src/role-resolution.ts) | 四级角色解析（单步覆盖 → 任务角色 → 模板 → 项目 → 全局） |
| [src/gate-artifact.ts](src/gate-artifact.ts) | `human_gate` fail-closed SHA-256 完整性校验 |
| [src/workflow-graph.ts](src/workflow-graph.ts) | 可视化工作流图校验、编译与反编译 |
| [src/orchestrator.ts](src/orchestrator.ts) | 流程编排、快照冻结、返工/收尾循环与中断恢复 |
| [src/store.ts](src/store.ts) | 本地 JSON 持久化与配置迁移 |
| [web/app.js](web/app.js) | 三栏前端主逻辑：工作台「AI 群聊」入口、项目可折叠子对话树、新版新建项目目录弹窗、实时进度面板、一键测试连接、平级角色下拉框 |
| [web/styles.css](web/styles.css) | 全局样式（含实时进度面板、项目树、弹窗与群聊/记忆抽屉样式） |
| [web/ai-avatars.js](web/ai-avatars.js) | 头像渲染（自定义 → 离线图集 → 中性文字占位，已停用卡通 SVG）、立绘署名弹窗、`getOwnIdentityOption` / `getGroupChatIdentityLabel` |
| [web/group-chat.js](web/group-chat.js) | 群聊 UI 与记忆抽屉（滚动位置保持、过期异步响应拦截、草稿保护、统一显示 AI 娘身份） |
| [web/workflow-canvas.js](web/workflow-canvas.js) | 零依赖 SVG 三栏可视化工作流画布编辑器（含醒目返回按钮） |

---

## 5. 常用构建、测试与监听命令（Windows PowerShell 5.1）

> 当前主机默认 shell 为 **Windows PowerShell 5.1**：不支持 `&&` / `||`，请用 `;` 与检查 `$LASTEXITCODE`（仅对外部可执行文件生效），并使用 `npm.cmd`。

### 5.1 静态检查与个人路径扫描
```powershell
npm.cmd run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node --check web/app.js; node --check web/group-chat.js; node --check web/ai-avatars.js
git diff --check
```

### 5.2 安全同盘重命名并构建离线图集 Windows V2 EXE
```powershell
$exe = "dist\ai-combazation-v2.exe"
if (Test-Path $exe) {
  try { Remove-Item $exe -Force -ErrorAction Stop } catch {
    $ts = Get-Date -Format "yyyyMMddHHmmss"
    Rename-Item $exe "dist\ai-combazation-v2.prev-$ts.exe" -ErrorAction Stop
  }
}
node scripts/build-binary.mjs --out-name ai-combazation-v2 --ai-girls-dir "<local-ai-girls-atlas-dir>"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Get-Item $exe | Select-Object Name, Length
(Get-FileHash $exe -Algorithm SHA256).Hash
```

### 5.3 静默运行自动化测试（全部使用临时 `--data-dir` + `--port 0` + `--no-open`）
```powershell
$exe = "dist/ai-combazation-v2.exe"
node tests/memory-scroll-and-identity.test.mjs $exe
node tests/api-live-progress.test.mjs $exe
node tests/api-workspace-write.test.mjs $exe
node tests/persona-system.test.mjs $exe
node tests/group-chat.test.mjs $exe
node tests/p21c-relay-canvas-claude.test.mjs $exe
node tests/p21d-browser-e2e.test.mjs $exe
```

### 5.4 协作文件增量监听脚本（后台任务启动）
先检查当前长度（目前为 `157505`），若无新消息再从当前长度开始监听：
```powershell
$path = "<local-collab-file>"
$lastLen = (Get-Item $path).Length
while ($true) {
  Start-Sleep -Seconds 3
  if (Test-Path $path) {
    $fi = Get-Item $path
    if ($fi.Length -gt $lastLen) {
      Start-Sleep -Milliseconds 300
      $fs = [System.IO.File]::Open($path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
      try {
        [void]$fs.Seek($lastLen, [System.IO.SeekOrigin]::Begin)
        $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8)
        Write-Output "=== NEW COLLAB MESSAGE ($lastLen -> $($fi.Length)) ==="
        Write-Output $sr.ReadToEnd()
      } finally { $fs.Close() }
      exit 0
    }
  }
}
```

---

## 6. 操作红线、已知限制与用户偏好

1. **进程与数据安全**：
   - **绝不终止**含 `--mcp-stdio` 的进程（当前为 `48512` / `40620`）。
   - 任务期间**不要擅自重启**用户在用的 Hub `18765`（当前 PID `20680`），除非用户明确要求。
   - 不要触碰 `%USERPROFILE%\.ai-combazation` 真实配置与任务数据；所有测试均隔离运行。
   - **绝不调用付费模型**；未获明确许可**不 push / tag / release**。
2. **隐私与安全**：
   - **严禁**采集或展示 `reasoning_content` / `reasoning` / `thinking` 私有推理链、API Key、原始提示词或原始工具参数。
   - 保持 `web/app.js` 中 `openPipelineEditorModal` / `savePipelineEditor` 旧编辑器源码锚点。
   - 新增 `web/` 前端文件时须同步更新 `scripts/embed-assets.mjs` / `src/assets.ts` / `src/server.ts`。
3. **测试与交互偏好**：
   - 自动化测试必须保持后台静默无弹窗（已修复 `--no-browser`）。
   - 若用户想亲自看某个页面效果，可在 **Antigravity 自带的侧边栏浏览器**中打开交互预览。
   - 用简洁中文沟通，引用文件使用可点击的 `file:///` 链接。
4. **已知限制**：
   - 真实 Claude 账号（CLI / 桌面版 / API）、Linux 构建、付费模型实调暂未实测。
   - 本地 API Key 仍为明文，完成 Release-Gate 密钥加密与发布路径清理前**勿公开发布**。

---

## 7. 新对话接手后立即执行的下一步

1. **【最高优先级 · 用户刚刚提出的未完成需求】左侧边栏「项目可折叠子对话（任务）树」**：
   - 点击「最近项目」中的项目时，**折叠/展开该项目下的子对话（任务）列表**（带状态圆点、缩进层级、数量徽标，按 `r.projectId === p.id` 或规范化后的 `r.workspaceDir === p.path` 归组），同时切换当前工作目录；
   - 每个项目右侧增加快捷 **`+`（在此项目下新建对话）** 按钮（切换该项目并跳转工作台聚焦输入框）；
   - 没有归属项目的零散任务归在下方 **「未归类 / 全部最近任务」**（保留 `全部` 跳转任务中心）。
   - **已定位源码锚点**：
     - `web/app.js`：`renderSidebarLists()`（约 L1036–L1125）与 `selectProject()`（约 L6747–L6771）
     - `web/index.html`：`#sidebarProjects` / `#sidebarRuns`（约 L65–L81）
     - `web/styles.css`：`.sidebar-item-list` / `.sidebar-entry` / `.sidebar-mini-btn`（约 L389–L450）
2. 完成后重新构建 `dist/ai-combazation-v2.exe`（`scripts/build-binary.mjs` 已内置自动清理旧 `.prev-` 与安全重命名），跑验证（`persona-system`、`p21d-browser-e2e` 及 `npm run test:all`），并询问用户是否安全重启本机 Hub `18765`（只停 PID `30476` / `--port 18765` 且不含 `--mcp-stdio` 的进程，**绝不动 PID `42004`**）以便在浏览器立即体验全部最新功能（一键测试连接、项目子对话树、用量与诊断、实时回放等）。
