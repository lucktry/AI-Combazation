# 项目工作规则（AI Combazation）

## 上下文达到 80% 自动交接规则

本仓库已启用项目级生命周期 Hook（`.agents/hooks.json` 的 `PreInvocation` 与 `Stop`），会在每轮模型调用前及正常停机时读取当前会话 `transcript.jsonl` 最新一次 `PLANNER_RESPONSE` 的 `input_tokens + cache_read_tokens` 来估算上下文占用。当达到 `.agents/handoff-config.json` 配置的阈值（默认 `80%`，基准上限 `512,000` tokens，即 `409,600` tokens，早于内置自动压缩触发）时，Hook 会自动注入 `[AUTO_HANDOFF_80_PERCENT]` 指令。

当收到 `[AUTO_HANDOFF_80_PERCENT]` 提示（或用户手动要求触发交接）时，必须按以下顺序立即执行：

1. **先完整更新 `HANDOFF.md`**：
   - 更新最新交接时间戳、分支 / HEAD / 未提交变更、最新构建产物与校验哈希、运行中且不可误杀的服务 PID、协作文件进度、已完成功能与测试验证状态、操作红线及明确下一步。
   - 严禁将 API Key、密钥或本机敏感个人路径提交到公开 Git 仓库。
2. **在当前项目下自动创建新会话并触发读取 `HANDOFF.md`**：
   - 运行命令：`node .agents/hooks/spawn-handoff-session.mjs`
   - 该脚本会自动读取 `$ANTIGRAVITY_PROJECT_ID`（缺失时经 `GetConversation` 反查 `metadata.projectId`），校验根目录 `HANDOFF.md` 非空后，调用 `ConversationService/CreateConversation` 在当前项目下创建新会话，并自动发送初始提示 `读取HANDOFF.md`。
   - 若沙箱限制导致无法连接本地 Antigravity 服务端口，仅对该命令请求放行重试一次。
3. **简短汇报并停止旧会话任务**：
   - 向用户简短汇报已更新的 `HANDOFF.md` 以及脚本返回的新会话链接 `[新会话](conversation://<new-conversation-id>)`。
   - 完成汇报后停止在当前旧会话继续推进重型开发或构建任务。

### 保护与配置说明

- **防循环去重**：同一会话默认只会触发一次自动交接（状态记录于当前会话 artifact 目录 `scratch/.auto_handoff_state.json`），且已创建过新会话后不会重复创建（除非显式传入 `--force`）。
- **服务与进程安全**：交接期间**绝不终止**含 `--mcp-stdio` 的宿主进程，也不得擅自重启正在运行的 Web Hub。
- **可调参数**：如需调整阈值、上下文上限或新会话默认模型 / 提示词 / 标签，请编辑 `.agents/handoff-config.json`（也支持环境变量 `AGY_AUTO_HANDOFF_THRESHOLD` 与 `AGY_AUTO_HANDOFF_MAX_TOKENS` 临时覆盖）。
