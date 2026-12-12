# AI Combazation · 跨应用多 AI 原生 CLI 全自动协作中枢

**AI Combazation** 是一个跨平台（Windows 单文件 `.exe` & Linux 单文件二进制）的多 AI 通信与工作流编排中枢。支持启动时自动检测本机 **DeepSeek Harness (`dsh`)**、**Codex (`codex`)** 与 **Antigravity**，优先复用客户端现有登录授权（无需重复填写 API Key），全自动通过 `stdin` / `stdout` 调度多 AI 完成 **开发 → 真实 Git Diff 与测试采集 → 只读沙箱审计 → 自动返工 → 最终交付**，彻底告别手动复制粘贴。

---

## 核心特性

1. **原生 CLI 全自动接入（零复制粘贴）**：
   - **DeepSeek Harness (`dsh headless -`)**：自动定位 `H:\nodejs\node_global\node_modules\@deepseek-ai\dsh\lib\bin.js`，通过系统真实 `node.exe` 执行，默认复用桌面端 `deepseek-account` 账号登录授权，支持工作目录、模型、推理强度、会话 ID 与 `--json` 实时事件流。
   - **Codex (`codex exec -`)**：升级兼容的多路径自动探测（优先 `CODEX_CLI_PATH`、`~/.codex/config.toml`、按更新时间排序的 `OpenAI\Codex\bin\*\codex.exe`、`~/.codex/.sandbox-bin` 等，跳过受保护 `WindowsApps`），复用 `ChatGPT` 官方订阅登录授权，审计角色默认启用 `--sandbox read-only`。
   - **Antigravity (`MCP`)**：内置 Stdio 与 Streamable HTTP MCP Server，支持一键写入 `~/.gemini/config/mcp_config.json`。

2. **严谨的自动审计返工闭环**：
   - 仅当明确收到 `[VERDICT: APPROVE]` 时标记 `completed`。
   - 收到 `[VERDICT: REJECT]` 自动附带原因与每轮最新 `git diff` / 自动化测试结果返工。
   - 未识别出审计结论时自动触发格式纠正重试（限制次数）；超过最大轮次或重试仍无效时标为 `review_failed`，等待人工接管放行或追加返工。
   - 最终交付物包含完整实现、审计结论、修改历史、测试结果以及实际模型/授权/费用来源追踪。

3. **保留全部多通道扩展能力**：
   - 保留 `mcp`、`cli`、`api`、`web_bridge`、`clipboard_relay`、`folder_bridge` 六种通道，并预留 `desktop_ui` 作为未来兼容封闭桌面软件的备用通道。
   - 支持暂停、继续、中止、中途插话及人工接管，支持实时查看执行日志流。

---

## 快速开始

### Windows（直接运行 `.exe`）
双击运行 `dist/ai-combazation.exe`（或终端执行 `.\dist\ai-combazation.exe`），默认打开 `http://127.0.0.1:18765`。

### Linux（构建单文件二进制）
```bash
npm install
npm run build:exe
./dist/ai-combazation
```

---

## 开发、构建与验收测试

```bash
npm.cmd run typecheck                 # TypeScript 严格类型检查
npm.cmd run build:exe                 # 构建 Windows 单文件 dist/ai-combazation.exe
node tests/integration.test.mjs       # 确定性集成测试（检测、超时、异常退出、格式重试、review_failed、人工中止、.exe 冒烟）
node tests/e2e-real-cli.test.mjs      # 真实 DeepSeek Harness + 真实 Codex 端到端全自动闭环测试
```
