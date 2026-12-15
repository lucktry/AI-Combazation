import type { Hub } from '../hub';
import { sendDirectMessage, startPipelineRun } from '../orchestrator';
import type { StepRunOverride } from '../types';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

const MCP_TOOLS = [
  {
    name: 'combazation_detect_clients',
    description:
      'Auto-detect locally installed AI clients (DeepSeek Harness, Codex, Antigravity), their CLI paths, versions, authentication/billing sources, and available channels.',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: {
          type: 'boolean',
          description: 'If true, re-runs live detection on disk instead of returning cached results',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'combazation_list_agents',
    description:
      'List all configured AI agents in AI Combazation (e.g. Gemini 4 Neon, 大肥鱼 DeepSeek-V4.1-Flash, GPT 6.3 Astra), their adapters, roles, and live online/waiting status.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'combazation_list_pipelines',
    description:
      'List available multi-agent collaboration pipelines and their step workflows (such as dev-audit-loop).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'combazation_send_message',
    description:
      'Send a direct message or task to another AI agent via its configured adapter (Browser Bridge, Clipboard Relay, Folder Bridge, CLI, API, or MCP) and optionally wait for its reply.',
    inputSchema: {
      type: 'object',
      properties: {
        to_agent: {
          type: 'string',
          description: 'Target agent ID (e.g. deepseek-fish, gpt-astra)',
        },
        message: {
          type: 'string',
          description: 'The prompt or instructions to send to the target agent',
        },
        from_agent: {
          type: 'string',
          description: 'Sender agent ID (defaults to caller agent or gemini-hydrogen)',
        },
        wait_for_reply: {
          type: 'boolean',
          description: 'Whether to wait until the target agent replies (default true)',
        },
        timeout_sec: {
          type: 'number',
          description: 'Max seconds to wait for reply (default 600)',
        },
      },
      required: ['to_agent', 'message'],
    },
  },
  {
    name: 'combazation_run_pipeline',
    description:
      'Execute a full multi-agent pipeline (e.g. dev-audit-loop: DeepSeek-V4.1-Flash implements -> GPT 6.3 Astra audits -> auto-rework on REJECT) with optional workspace files or git diff, and return the final output and audit trail.',
    inputSchema: {
      type: 'object',
      properties: {
        pipeline_id: {
          type: 'string',
          description: 'Pipeline ID (builtin or custom pipeline ID, e.g. dev-audit-loop, custom-...)',
        },
        expected_pipeline_version: {
          type: 'number',
          description: 'Optional expected workflow template version (returns conflict error if mismatched)',
        },
        input: {
          type: 'string',
          description: 'Main requirement, task description, or question for the pipeline',
        },
        initiator_agent: {
          type: 'string',
          description: 'External initiator / caller identity (optional; independent of workflow coordinator role)',
        },
        project_id: {
          type: 'string',
          description: 'Optional project ID for project-level default role resolution and context',
        },
        workspace_dir: {
          type: 'string',
          description: 'Optional workspace directory path for loading files or git diff',
        },
        workspace_files: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of file paths (relative to workspace_dir or absolute) to attach as context',
        },
        include_git_diff: {
          type: 'boolean',
          description: 'Whether to attach `git diff` from workspace_dir',
        },
        test_command: {
          type: 'string',
          description: 'Optional test command to run in workspace_dir before every audit round (e.g. "node --test")',
        },
        max_rounds: {
          type: 'number',
          description: 'Override maximum rework/audit rounds',
        },
        role_assignments: {
          type: 'object',
          description: 'Optional step-ID or role-to-agent overrides',
        },
        step_overrides: {
          type: 'object',
          description: 'Optional per-step one-time overrides (agentId, modelOverride, reasoningEffortOverride, timeoutSec)',
        },
        final_fix_by_auditor: {
          type: 'boolean',
          description: 'Optional override for auditor auto-finalization',
        },
        max_final_fix_rounds: {
          type: 'number',
          description: 'Optional override for auditor auto-finalization rounds (1-5)',
        },
        wait_for_completion: {
          type: 'boolean',
          description: 'If true (default), blocks until pipeline completes and returns full transcript; if false, returns run_id immediately',
        },
        timeout_sec: {
          type: 'number',
          description: 'Max seconds per step (default 600)',
        },
      },
      required: ['pipeline_id', 'input'],
    },
  },
  {
    name: 'combazation_read_inbox',
    description: 'Read pending tasks currently waiting for a specific agent.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: {
          type: 'string',
          description: 'Agent ID whose inbox to inspect (defaults to caller agent)',
        },
      },
    },
  },
  {
    name: 'combazation_wait_for_task',
    description:
      'Long-poll until a new pending task arrives for agent_id or timeout_sec elapses.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: {
          type: 'string',
          description: 'Agent ID waiting for tasks (defaults to caller agent)',
        },
        timeout_sec: {
          type: 'number',
          description: 'Long-poll timeout in seconds (default 30, max 120)',
        },
      },
    },
  },
  {
    name: 'combazation_reply',
    description: 'Submit a reply for a pending task ID.',
    inputSchema: {
      type: 'object',
      properties: {
        task_id: {
          type: 'string',
          description: 'The pending task ID to resolve',
        },
        content: {
          type: 'string',
          description: 'Reply text content',
        },
        verdict: {
          type: 'string',
          enum: ['APPROVE', 'REJECT'],
          description: 'Optional explicit audit verdict prefix',
        },
      },
      required: ['task_id', 'content'],
    },
  },
  {
    name: 'combazation_get_run',
    description: 'Retrieve the current status, messages, and finalOutput of a pipeline run by run_id.',
    inputSchema: {
      type: 'object',
      properties: {
        run_id: {
          type: 'string',
          description: 'Run ID to inspect',
        },
      },
      required: ['run_id'],
    },
  },
];

function toolText(data: unknown, isError = false) {
  return {
    content: [
      {
        type: 'text',
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      },
    ],
    isError,
  };
}

export async function handleMcpRequest(
  hub: Hub,
  req: JsonRpcRequest,
  callerAgentId?: string
): Promise<JsonRpcResponse | null> {
  const effectiveAgent = callerAgentId?.trim() || 'mcp-caller';
  if (hub.store.getAgent(effectiveAgent)?.adapter === 'mcp') {
    hub.touchMcpAgent(effectiveAgent);
  }

  // JSON-RPC notifications have no id and expect no response payload
  if (req.id === undefined) {
    return null;
  }

  const id = req.id ?? null;

  try {
    switch (req.method) {
      case 'initialize': {
        const clientProto =
          typeof req.params?.protocolVersion === 'string'
            ? req.params.protocolVersion
            : '2024-11-05';
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: clientProto,
            capabilities: {
              tools: { listChanged: false },
            },
            serverInfo: {
              name: 'ai-combazation',
              version: '1.0.0',
            },
          },
        };
      }

      case 'ping': {
        return { jsonrpc: '2.0', id, result: {} };
      }

      case 'tools/list': {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            tools: MCP_TOOLS,
          },
        };
      }

      case 'tools/call': {
        const toolName = String(req.params?.name ?? '');
        const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
        const result = await executeToolCall(hub, toolName, args, effectiveAgent);
        return {
          jsonrpc: '2.0',
          id,
          result,
        };
      }

      default: {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32601,
            message: `Method not found: ${req.method}`,
          },
        };
      }
    }
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32603,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

async function executeToolCall(
  hub: Hub,
  toolName: string,
  args: Record<string, unknown>,
  effectiveAgent: string
) {
  switch (toolName) {
    case 'combazation_detect_clients': {
      const clients =
        args.refresh === true || hub.getDetectedClients().length === 0
          ? await hub.refreshDetectedClients()
          : hub.getDetectedClients();
      return toolText({ clients });
    }

    case 'combazation_list_agents': {
      const agents = hub.store.listAgents();
      const statuses = hub.getAgentStatuses();
      const merged = agents.map((a) => ({
        ...a,
        config: {
          ...a.config,
          apiKey: a.config.apiKey ? '***configured***' : undefined,
        },
        status: statuses.find((s) => s.agentId === a.id),
      }));
      return toolText({ agents: merged });
    }

    case 'combazation_list_pipelines': {
      return toolText({ pipelines: hub.store.listPipelines() });
    }

    case 'combazation_send_message': {
      const toAgent = String(args.to_agent ?? '').trim();
      const message = String(args.message ?? '');
      if (!toAgent || !message) {
        return toolText('Missing required parameters: to_agent, message', true);
      }
      const fromAgent =
        typeof args.from_agent === 'string' && args.from_agent.trim()
          ? args.from_agent.trim()
          : effectiveAgent;
      const waitForReply = args.wait_for_reply !== false;
      const timeoutSec =
        typeof args.timeout_sec === 'number' ? args.timeout_sec : undefined;

      const res = await sendDirectMessage(hub, {
        fromAgentId: fromAgent,
        toAgentId: toAgent,
        content: message,
        waitForReply,
        timeoutSec,
      });
      return toolText(res);
    }

    case 'combazation_run_pipeline': {
      const pipelineId = String(args.pipeline_id ?? '').trim();
      const input = String(args.input ?? '');
      if (!pipelineId || !input) {
        return toolText('Missing required parameters: pipeline_id, input', true);
      }

      try {
        const { run, completion } = startPipelineRun(hub, {
          pipelineId,
          expectedPipelineVersion:
            typeof args.expected_pipeline_version === 'number'
              ? args.expected_pipeline_version
              : undefined,
          input,
          initiatorAgentId:
            typeof args.initiator_agent === 'string' && args.initiator_agent.trim()
              ? args.initiator_agent.trim()
              : effectiveAgent,
          callerIdentity: effectiveAgent,
          projectId:
            typeof args.project_id === 'string' && args.project_id.trim()
              ? args.project_id.trim()
              : undefined,
          workspaceDir:
            typeof args.workspace_dir === 'string' ? args.workspace_dir : undefined,
          workspaceFiles: Array.isArray(args.workspace_files)
            ? args.workspace_files.map(String)
            : undefined,
          includeGitDiff: args.include_git_diff === true,
          testCommand:
            typeof args.test_command === 'string' ? args.test_command : undefined,
          maxRoundsOverride:
            typeof args.max_rounds === 'number' ? args.max_rounds : undefined,
          roleAssignments:
            args.role_assignments && typeof args.role_assignments === 'object'
              ? (args.role_assignments as Record<string, string>)
              : undefined,
          stepOverrides:
            args.step_overrides && typeof args.step_overrides === 'object'
              ? (args.step_overrides as Record<string, StepRunOverride>)
              : undefined,
          finalFixByAuditor:
            typeof args.final_fix_by_auditor === 'boolean'
              ? args.final_fix_by_auditor
              : undefined,
          maxFinalFixRoundsOverride:
            typeof args.max_final_fix_rounds === 'number'
              ? args.max_final_fix_rounds
              : undefined,
          timeoutSec:
            typeof args.timeout_sec === 'number' ? args.timeout_sec : undefined,
        });

        if (args.wait_for_completion === false) {
          return toolText({
            runId: run.id,
            pipelineId: run.pipelineId,
            pipelineVersion: run.pipelineVersion,
            status: run.status,
          });
        }

        const finished = await completion;
        return toolText({
          runId: finished.id,
          pipelineId: finished.pipelineId,
          pipelineVersion: finished.pipelineVersion,
          status: finished.status,
          round: finished.round,
          maxRounds: finished.maxRounds,
          finalOutput: finished.finalOutput,
          delivery: finished.delivery,
          error: finished.error,
          messages: finished.messages.filter((m) => m.metadata?.kind !== 'dispatch'),
        });
      } catch (err) {
        return toolText(err instanceof Error ? err.message : String(err), true);
      }
    }

    case 'combazation_read_inbox': {
      const agentId =
        typeof args.agent_id === 'string' && args.agent_id.trim()
          ? args.agent_id.trim()
          : effectiveAgent;
      hub.touchMcpAgent(agentId);
      return toolText({ agentId, tasks: hub.listPendingTasks(agentId) });
    }

    case 'combazation_wait_for_task': {
      const agentId =
        typeof args.agent_id === 'string' && args.agent_id.trim()
          ? args.agent_id.trim()
          : effectiveAgent;
      hub.touchMcpAgent(agentId);
      const timeoutSec = Math.min(
        120,
        Math.max(1, typeof args.timeout_sec === 'number' ? args.timeout_sec : 30)
      );
      const task = await hub.waitForPendingTaskForAgent(agentId, timeoutSec * 1000);
      return toolText({ agentId, task });
    }

    case 'combazation_reply': {
      const taskId = String(args.task_id ?? '').trim();
      let content = String(args.content ?? '');
      if (!taskId || !content.trim()) {
        return toolText('Missing required parameters: task_id, content', true);
      }
      if (args.verdict === 'APPROVE' || args.verdict === 'REJECT') {
        if (!content.includes('[VERDICT:')) {
          content = `[VERDICT: ${args.verdict}]\n${content}`;
        }
      }
      const ok = hub.submitTaskResponse(taskId, content, {
        source: 'mcp',
        agentId: effectiveAgent,
      });
      if (!ok) {
        return toolText(`Task "${taskId}" not found or already resolved`, true);
      }
      return toolText({ ok: true, taskId });
    }

    case 'combazation_get_run': {
      const runId = String(args.run_id ?? '').trim();
      if (!runId) {
        return toolText('Missing required parameter: run_id', true);
      }
      const run = hub.store.getRun(runId);
      if (!run) {
        return toolText(`Run "${runId}" not found`, true);
      }
      return toolText(run);
    }

    default:
      return toolText(`Unknown tool: ${toolName}`, true);
  }
}
