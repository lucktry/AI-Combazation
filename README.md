# AI Combazation · 跨应用多 AI 协作与编排中枢（V2）

**AI Combazation** 是一个跨平台（Windows 单文件 `.exe` & Linux 单文件二进制）的多 AI 通信、工作流编排与群聊协作中枢。支持原生 CLI、BYOK API、MCP、共享文件接力、浏览器桥接等多通道统一接入，提供三栏可视化工作流画布、AI 自主记忆群聊室、加密凭据库及实时进度/用量可观测性。

---

## 核心特性

1. **多通道统一接入（厂商解耦）**
   - **原生 CLI**：DeepSeek Harness (`dsh`)、Codex (`codex`)、Claude Code CLI (`claude`) 及自定义 CLI，优先复用官方客户端登录授权。
   - **API（BYOK）**：支持 OpenAI 兼容、Anthropic Claude、Google Gemini 与本地 Ollama；单请求自适应 SSE 流式与非流式 JSON，仅展示显式摘要，严禁采集私有推理链。
   - **MCP / 共享文件接力（`file_relay`）**：内置 Stdio 与 Streamable HTTP MCP Server，以及基于 `协作.md` + `state.json` 的原子文件接力协议。
   - **可选本地工作区写入工具**：按成员显式开启（`allowWorkspaceWrite`），内置 `realpath` 与 `.git` 沙箱保护。

2. **可视化工作流画布与 DAG 编排（P2.1 – P2.3）**
   - 原生 HTML+SVG 三栏画布编辑器，支持拖拽连线、撤销/重做、未保存草稿保护与实时 `compile-graph` 静态校验。
   - **人工确认门禁（`human_gate`）**：SHA-256 交付基线校验与崩溃恢复。
   - **条件分支（`condition`）与只读并行（`parallel_fork` / `parallel_join`）**：静态与运行时双层阻断多可写节点并发修改同一目录，支持 `all_settled` / `all_success` / `first_success` 汇合策略与 `{{step.<branchId>.output}}` 引用。
   - **实时执行视图与历史回放（P2.2）**：WebSocket `node:status` 实时高亮节点状态，支持逐步滑动回放。

3. **AI 群聊室与自主记忆系统**
   - 无轮次限制的自由群聊，支持三层上下文、每位成员独立 `/memory/` 文件树（`<mem_tool>` 读写/列举）与统一 AI 娘人设。
   - 支持群聊回复流式气泡预览（自动剥离未闭合的 `<mem_tool>` XML）。
   - 群聊数据按房间拆分为 `<dataDir>/chat-rooms/<roomId>.json`，支持从旧版单文件无损迁移。

4. **安全基线与可观测性（Release-Gate）**
   - **本地加密凭据库**：Windows 使用 DPAPI + AES-256-GCM 封装加密，Linux/其他平台使用受限权限 AES-256-GCM；旧版明文配置自动备份并无损迁移。
   - **子进程环境最小化**：CLI 与 `testCommand` 仅透传必要环境变量白名单，防止无关密钥泄露。
   - **本机 HTTP / WebSocket 安全防护**：严格 Host/Origin 校验（阻止跨站 CSRF 与 DNS Rebinding）、安全响应头与 CSP，并支持可选 `--auth-token` / `AI_COMBAZATION_API_TOKEN`。
   - **用量与诊断面板**：按成员 / 模型 / 工作流汇总 Token 与近似 API 费用估算，支持一键导出脱敏诊断包。

---

## 快速开始

### Windows
双击或运行构建产物 `dist/ai-combazation-v2.exe`（默认访问 `http://127.0.0.1:18765`）：
```powershell
.\dist\ai-combazation-v2.exe --host 127.0.0.1 --port 18765
```

### Linux
```bash
npm install
npm run build:exe
./dist/ai-combazation
```

---

## 开发、构建与验证

```bash
npm run typecheck             # TypeScript 类型检查
npm run security:scan         # 源码/产物个人路径与疑似密钥扫描
npm run build:bundle          # 打包 dist/bundle.cjs
npm run build:exe:v2          # 构建单文件 dist/ai-combazation-v2.exe
npm run test:all              # 运行统一自动化回归测试套件（支持 --fast / --exe / --filter）
```
