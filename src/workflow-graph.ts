import type {
  PipelineConfig,
  PipelineStep,
  WorkflowGraph,
  WorkflowGraphEdge,
  WorkflowGraphNode,
  WorkflowGraphNodeKind,
  WorkflowGraphSourcePort,
} from './types';

export const WORKFLOW_GRAPH_RESERVED_IDS = new Set([
  '__start__',
  '__end__',
  'start',
  'end',
  'init',
  'hub',
  'human',
  'system',
  'auditor-fix',
  'final-audit',
]);

const EXECUTABLE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const KNOWN_NODE_KINDS = new Set<WorkflowGraphNodeKind>([
  'start',
  'work',
  'audit',
  'notify',
  'human_gate',
  'condition',
  'parallel_fork',
  'parallel_join',
  'end',
]);
const KNOWN_SOURCE_PORTS = new Set<WorkflowGraphSourcePort>([
  'out',
  'approve',
  'reject',
  'true',
  'false',
]);
const KNOWN_CONDITION_FIELDS = new Set([
  'last_verdict',
  'test_exit_code',
  'has_changed_files',
  'prev_output_contains',
]);
const KNOWN_JOIN_STRATEGIES = new Set(['all_settled', 'all_success', 'first_success']);
const DEFAULT_REJECT_LABEL_RE = /^REJECT\s*\/\s*最多\s*\d+\s*轮$/;
const SENSITIVE_OR_LONG_DIFF_FIELDS = new Set([
  'promptTemplate',
  'systemPromptOverride',
  'testCommand',
]);

function edgeMatchKey(source: string, sourcePort: string, target: string, targetPort: string): string {
  return `${source}::${sourcePort}::${target}::${targetPort}`;
}

export interface GraphCompileResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  steps: PipelineStep[];
  graph: WorkflowGraph;
  rejectBudget?: number;
}

export interface GraphDecompileResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  graph?: WorkflowGraph;
  steps: PipelineStep[];
}

function clean(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function optClean(v: unknown): string | undefined {
  const s = clean(v);
  return s ? s : undefined;
}

export function normalizeWorkflowGraph(raw: WorkflowGraph): WorkflowGraph {
  const nodes: WorkflowGraphNode[] = Array.isArray(raw?.nodes)
    ? raw.nodes.map((n) => {
        const out: WorkflowGraphNode = {
          id: clean(n?.id),
          kind: clean(n?.kind) as WorkflowGraphNodeKind,
          position: {
            x: typeof n?.position?.x === 'number' ? n.position.x : Number.NaN,
            y: typeof n?.position?.y === 'number' ? n.position.y : Number.NaN,
          },
        };
        if (clean(n?.name)) out.name = clean(n.name);
        if (typeof n?.agentId === 'string') out.agentId = n.agentId.trim();
        // Preserve legacy bindingMode (undefined) vs explicit 'fixed' / 'role'
        if (n?.bindingMode === 'role' || n?.bindingMode === 'fixed') {
          out.bindingMode = n.bindingMode;
        }
        if (optClean(n?.roleSlot)) out.roleSlot = optClean(n.roleSlot);
        if (typeof n?.promptTemplate === 'string') out.promptTemplate = n.promptTemplate;
        if (typeof n?.rejectPattern === 'string' && n.rejectPattern.length > 0) {
          out.rejectPattern = n.rejectPattern;
        }
        if (typeof n?.approvePattern === 'string' && n.approvePattern.length > 0) {
          out.approvePattern = n.approvePattern;
        }
        if (typeof n?.auditFormatRetryLimit === 'number') {
          out.auditFormatRetryLimit = n.auditFormatRetryLimit;
        }
        if (optClean(n?.modelOverride)) out.modelOverride = optClean(n.modelOverride);
        if (optClean(n?.reasoningEffortOverride)) {
          out.reasoningEffortOverride = optClean(n.reasoningEffortOverride);
        }
        if (optClean(n?.systemPromptOverride)) {
          out.systemPromptOverride = optClean(n.systemPromptOverride);
        }
        if (typeof n?.timeoutSec === 'number') out.timeoutSec = n.timeoutSec;
        if (optClean(n?.testCommand)) out.testCommand = optClean(n.testCommand);
        if (n?.readOnly === true) out.readOnly = true;
        if (n?.strictReadOnly === true) out.strictReadOnly = true;
        if (n?.onFailure === 'fail' || n?.onFailure === 'review_failed' || n?.onFailure === 'continue') {
          out.onFailure = n.onFailure;
        }
        if (typeof n?.maxRounds === 'number') out.maxRounds = n.maxRounds;
        if (
          n?.conditionField === 'last_verdict' ||
          n?.conditionField === 'test_exit_code' ||
          n?.conditionField === 'has_changed_files' ||
          n?.conditionField === 'prev_output_contains'
        ) {
          out.conditionField = n.conditionField;
        }
        if (typeof n?.conditionValue === 'string') out.conditionValue = n.conditionValue;
        if (
          n?.joinStrategy === 'all_settled' ||
          n?.joinStrategy === 'all_success' ||
          n?.joinStrategy === 'first_success'
        ) {
          out.joinStrategy = n.joinStrategy;
        }
        if (typeof n?.maxConcurrency === 'number') out.maxConcurrency = n.maxConcurrency;
        return out;
      })
    : [];

  const edges: WorkflowGraphEdge[] = Array.isArray(raw?.edges)
    ? raw.edges.map((e) => {
        const out: WorkflowGraphEdge = {
          id: clean(e?.id),
          source: clean(e?.source),
          sourcePort: clean(e?.sourcePort) as WorkflowGraphSourcePort,
          target: clean(e?.target),
          targetPort: clean(e?.targetPort) as 'in',
        };
        if (typeof e?.maxRounds === 'number') out.maxRounds = e.maxRounds;
        if (optClean(e?.label)) out.label = optClean(e.label);
        return out;
      })
    : [];

  const viewport =
    raw?.viewport &&
    Number.isFinite(raw.viewport.x) &&
    Number.isFinite(raw.viewport.y) &&
    Number.isFinite(raw.viewport.zoom) &&
    raw.viewport.zoom > 0
      ? { x: raw.viewport.x, y: raw.viewport.y, zoom: raw.viewport.zoom }
      : undefined;

  return {
    schemaVersion: 1,
    ...(viewport ? { viewport } : {}),
    nodes,
    edges,
  };
}

const VALID_BINDING_MODES = new Set(['role', 'fixed']);
const VALID_ON_FAILURE = new Set(['fail', 'review_failed', 'continue']);

function checkRegexPattern(label: string, field: string, value: unknown, errors: string[]): void {
  if (value === undefined) return;
  if (typeof value !== 'string') {
    errors.push(`节点「${label}」字段 ${field} 必须是字符串`);
    return;
  }
  if (value.length === 0) return;
  try {
    new RegExp(value);
  } catch (err) {
    errors.push(
      `节点「${label}」字段 ${field} 不是合法的正则表达式：${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export function validateRawWorkflowGraphInput(rawGraph: unknown): string[] {
  const errors: string[] = [];
  if (!rawGraph || typeof rawGraph !== 'object' || Array.isArray(rawGraph)) {
    return ['工作流图（graph）必须是有效的对象'];
  }
  const g = rawGraph as Record<string, unknown>;
  if (g.viewport !== undefined) {
    const vp = g.viewport as Record<string, unknown>;
    if (
      !vp ||
      typeof vp !== 'object' ||
      Array.isArray(vp) ||
      typeof vp.x !== 'number' ||
      !Number.isFinite(vp.x) ||
      typeof vp.y !== 'number' ||
      !Number.isFinite(vp.y) ||
      typeof vp.zoom !== 'number' ||
      !Number.isFinite(vp.zoom) ||
      vp.zoom <= 0
    ) {
      errors.push('工作流图 viewport 必须包含有限数字 x、y 与大于 0 的 zoom');
    }
  }
  if (Array.isArray(g.nodes)) {
    g.nodes.forEach((rawNode, idx) => {
      if (!rawNode || typeof rawNode !== 'object' || Array.isArray(rawNode)) {
        errors.push(`第 ${idx + 1} 个节点必须是对象`);
        return;
      }
      const n = rawNode as Record<string, unknown>;
      const label = (typeof n.name === 'string' && n.name.trim()) || (typeof n.id === 'string' && n.id.trim()) || `第 ${idx + 1} 个节点`;
      if (n.bindingMode !== undefined) {
        if (typeof n.bindingMode !== 'string' || !VALID_BINDING_MODES.has(n.bindingMode)) {
          errors.push(
            `节点「${label}」字段 bindingMode 值非法：「${String(n.bindingMode)}」（仅允许省略表示 legacy，或显式指定 "role" / "fixed"）`
          );
        }
      }
      if (n.onFailure !== undefined) {
        if (typeof n.onFailure !== 'string' || !VALID_ON_FAILURE.has(n.onFailure)) {
          errors.push(
            `节点「${label}」字段 onFailure 值非法或当前不支持：「${String(n.onFailure)}」（仅允许 "fail" / "review_failed" / "continue"）`
          );
        }
      }
      for (const boolKey of ['readOnly', 'strictReadOnly'] as const) {
        if (n[boolKey] !== undefined && typeof n[boolKey] !== 'boolean') {
          errors.push(`节点「${label}」字段 ${boolKey} 必须是布尔值`);
        }
      }
      for (const strKey of [
        'name',
        'agentId',
        'roleSlot',
        'promptTemplate',
        'modelOverride',
        'reasoningEffortOverride',
        'systemPromptOverride',
        'testCommand',
      ] as const) {
        if (n[strKey] !== undefined && typeof n[strKey] !== 'string') {
          errors.push(`节点「${label}」字段 ${strKey} 必须是字符串`);
        }
      }
      checkRegexPattern(label, 'approvePattern', n.approvePattern, errors);
      checkRegexPattern(label, 'rejectPattern', n.rejectPattern, errors);
      if (n.timeoutSec !== undefined) {
        if (typeof n.timeoutSec !== 'number' || !Number.isInteger(n.timeoutSec) || n.timeoutSec < 10 || n.timeoutSec > 3600) {
          errors.push(`节点「${label}」字段 timeoutSec 必须为 10–3600 的整数`);
        }
      }
      if (n.maxRounds !== undefined) {
        if (typeof n.maxRounds !== 'number' || !Number.isInteger(n.maxRounds) || n.maxRounds < 1 || n.maxRounds > 10) {
          errors.push(`节点「${label}」字段 maxRounds 必须为 1–10 的整数`);
        }
      }
      if (n.auditFormatRetryLimit !== undefined) {
        if (
          typeof n.auditFormatRetryLimit !== 'number' ||
          !Number.isInteger(n.auditFormatRetryLimit) ||
          n.auditFormatRetryLimit < 0 ||
          n.auditFormatRetryLimit > 10
        ) {
          errors.push(`节点「${label}」字段 auditFormatRetryLimit 必须为 0–10 的整数`);
        }
      }
    });
  }
  if (Array.isArray(g.edges)) {
    g.edges.forEach((rawEdge, idx) => {
      if (!rawEdge || typeof rawEdge !== 'object' || Array.isArray(rawEdge)) {
        errors.push(`第 ${idx + 1} 条连线必须是对象`);
        return;
      }
      const e = rawEdge as Record<string, unknown>;
      const elabel = (typeof e.id === 'string' && e.id.trim()) || `第 ${idx + 1} 条连线`;
      if (e.label !== undefined && typeof e.label !== 'string') {
        errors.push(`连线「${elabel}」字段 label 必须是字符串`);
      }
      if (e.maxRounds !== undefined) {
        if (typeof e.maxRounds !== 'number' || !Number.isInteger(e.maxRounds) || e.maxRounds < 1 || e.maxRounds > 10) {
          errors.push(`连线「${elabel}」字段 maxRounds 必须为 1–10 的整数`);
        }
      }
    });
  }
  return errors;
}

export function compileWorkflowGraphToSteps(
  rawGraph: WorkflowGraph,
  options?: { defaultMaxRounds?: number }
): GraphCompileResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!rawGraph || typeof rawGraph !== 'object' || Array.isArray(rawGraph)) {
    return {
      valid: false,
      errors: ['工作流图（graph）必须是有效的对象'],
      warnings,
      steps: [],
      graph: { schemaVersion: 1, nodes: [], edges: [] },
    };
  }
  const rawErrors = validateRawWorkflowGraphInput(rawGraph);
  if (rawErrors.length > 0) {
    errors.push(...rawErrors);
  }
  if ((rawGraph as { schemaVersion?: unknown }).schemaVersion !== undefined && rawGraph.schemaVersion !== 1) {
    errors.push(`不支持的工作流图 schemaVersion：「${String((rawGraph as { schemaVersion?: unknown }).schemaVersion)}」，仅支持 1`);
  }
  if (!Array.isArray(rawGraph.nodes)) {
    errors.push('工作流图缺少 nodes 数组');
  }
  if (!Array.isArray(rawGraph.edges)) {
    errors.push('工作流图缺少 edges 数组');
  }

  const graph = normalizeWorkflowGraph(rawGraph);
  if (errors.length > 0 && (!Array.isArray(rawGraph.nodes) || !Array.isArray(rawGraph.edges))) {
    return { valid: false, errors, warnings, steps: [], graph };
  }

  // Dedicated P2.3 DAG compiler path when graph uses condition or parallel_fork/parallel_join nodes
  const hasDagControlNodes = graph.nodes.some(
    (n) => n.kind === 'condition' || n.kind === 'parallel_fork' || n.kind === 'parallel_join'
  );
  if (hasDagControlNodes) {
    return compileDagWorkflowGraph(graph, errors, warnings);
  }

  const nodeById = new Map<string, WorkflowGraphNode>();
  const startNodes: WorkflowGraphNode[] = [];
  const endNodes: WorkflowGraphNode[] = [];
  const execNodes: WorkflowGraphNode[] = [];

  graph.nodes.forEach((node, idx) => {
    const label = node.name || node.id || `第 ${idx + 1} 个节点`;
    if (!node.id) {
      errors.push(`第 ${idx + 1} 个节点缺少 ID`);
      return;
    }
    if (!EXECUTABLE_ID_RE.test(node.id)) {
      errors.push(`节点 ID「${node.id}」格式非法，只能包含字母、数字、下划线或连字符（1–64 位）`);
    }
    if (nodeById.has(node.id)) {
      errors.push(`存在重复的节点 ID：「${node.id}」`);
      return;
    }
    nodeById.set(node.id, node);

    if (!KNOWN_NODE_KINDS.has(node.kind)) {
      errors.push(`节点「${label}」使用了未知的节点类型「${String(node.kind)}」`);
      return;
    }
    if (!Number.isFinite(node.position.x) || !Number.isFinite(node.position.y)) {
      errors.push(`节点「${label}」缺少有效的画布坐标 position.x / position.y`);
    }

    if (node.kind === 'start') {
      if (
        node.id === 'end' ||
        node.id === '__end__' ||
        (WORKFLOW_GRAPH_RESERVED_IDS.has(node.id) && node.id !== 'start' && node.id !== '__start__')
      ) {
        errors.push(`入口节点（start）不能使用冲突的保留 ID「${node.id}」`);
      }
      startNodes.push(node);
      return;
    }
    if (node.kind === 'end') {
      if (
        node.id === 'start' ||
        node.id === '__start__' ||
        (WORKFLOW_GRAPH_RESERVED_IDS.has(node.id) && node.id !== 'end' && node.id !== '__end__')
      ) {
        errors.push(`终点节点（end）不能使用冲突的保留 ID「${node.id}」`);
      }
      endNodes.push(node);
      return;
    }

    if (WORKFLOW_GRAPH_RESERVED_IDS.has(node.id)) {
      errors.push(`可执行节点 ID「${node.id}」为系统保留标识，不允许使用`);
    }
    if (node.kind === 'human_gate') {
      if (node.onFailure === 'continue') {
        errors.push(`人工审批节点「${label}」（human_gate）不允许配置 onFailure: "continue"`);
      }
      if (node.strictReadOnly === true) {
        errors.push(`人工审批节点「${label}」（human_gate）不允许标记 strictReadOnly: true`);
      }
    }
    if (node.maxRounds !== undefined) {
      if (!Number.isInteger(node.maxRounds) || node.maxRounds < 1 || node.maxRounds > 10) {
        errors.push(`节点「${label}」的 maxRounds 必须为 1–10 的整数`);
      }
    }
    if (node.auditFormatRetryLimit !== undefined) {
      if (
        !Number.isInteger(node.auditFormatRetryLimit) ||
        node.auditFormatRetryLimit < 0 ||
        node.auditFormatRetryLimit > 10
      ) {
        errors.push(`节点「${label}」的 auditFormatRetryLimit 必须为 0–10 的整数`);
      }
    }
    if (node.timeoutSec !== undefined) {
      if (!Number.isInteger(node.timeoutSec) || node.timeoutSec < 10 || node.timeoutSec > 3600) {
        errors.push(`节点「${label}」的 timeoutSec 必须为 10–3600 的整数`);
      }
    }

    execNodes.push(node);
  });

  if (startNodes.length === 0) {
    errors.push('工作流图必须包含 1 个入口节点（kind: "start"）');
  } else if (startNodes.length > 1) {
    errors.push(`工作流图仅允许包含 1 个入口节点（kind: "start"），当前有 ${startNodes.length} 个`);
  }
  if (endNodes.length === 0) {
    errors.push('工作流图必须包含 1 个交付终点节点（kind: "end"）');
  } else if (endNodes.length > 1) {
    errors.push(`工作流图仅允许包含 1 个终点节点（kind: "end"），当前有 ${endNodes.length} 个`);
  }
  if (execNodes.length === 0) {
    errors.push('工作流图至少需要包含 1 个可执行业务节点（work / audit / notify）');
  }

  // Edge & Port validation
  const edgeIds = new Set<string>();
  const outgoingByNode = new Map<string, WorkflowGraphEdge[]>();
  const incomingForwardCount = new Map<string, number>();
  const forwardEdgeBySource = new Map<string, WorkflowGraphEdge>();
  const rejectEdges: WorkflowGraphEdge[] = [];
  const usedSourcePorts = new Set<string>();

  for (const node of graph.nodes) {
    if (node.id) {
      outgoingByNode.set(node.id, []);
      incomingForwardCount.set(node.id, 0);
    }
  }

  graph.edges.forEach((edge, idx) => {
    const elabel = edge.id || `第 ${idx + 1} 条连线`;
    if (!edge.id) {
      errors.push(`第 ${idx + 1} 条连线缺少 id`);
    } else if (edgeIds.has(edge.id)) {
      errors.push(`存在重复的连线 ID：「${edge.id}」`);
    } else {
      edgeIds.add(edge.id);
    }

    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);
    if (!src) {
      errors.push(`连线「${elabel}」悬空：源节点「${edge.source || '(空)'}」不存在`);
    }
    if (!tgt) {
      errors.push(`连线「${elabel}」悬空：目标节点「${edge.target || '(空)'}」不存在`);
    }
    if (!KNOWN_SOURCE_PORTS.has(edge.sourcePort)) {
      errors.push(`连线「${elabel}」使用了非法源端口「${String(edge.sourcePort)}」`);
    }
    if (edge.targetPort !== 'in') {
      errors.push(`连线「${elabel}」使用了非法目标端口「${String(edge.targetPort)}」，仅支持 "in"`);
    }
    if (edge.maxRounds !== undefined) {
      if (!Number.isInteger(edge.maxRounds) || edge.maxRounds < 1 || edge.maxRounds > 10) {
        errors.push(`连线「${elabel}」的 maxRounds 必须为 1–10 的整数`);
      }
      if (edge.sourcePort !== 'reject') {
        errors.push(`仅 reject 退回连线允许配置 maxRounds（连线「${elabel}」为 ${edge.sourcePort}）`);
      }
    }

    if (!src || !tgt) return;

    if (tgt.kind === 'start') {
      errors.push(`入口节点「${tgt.id}」不允许存在入边（连线「${elabel}」）`);
    }
    if (src.kind === 'end') {
      errors.push(`终点节点「${src.id}」不允许存在出边（连线「${elabel}」）`);
    }

    if (src.kind === 'start' || src.kind === 'work' || src.kind === 'notify') {
      if (edge.sourcePort !== 'out') {
        errors.push(
          `节点「${src.name || src.id}」（${src.kind}）仅支持源端口 "out"，不允许使用 "${edge.sourcePort}"（连线「${elabel}」）`
        );
      }
    } else if (src.kind === 'audit') {
      if (edge.sourcePort !== 'approve' && edge.sourcePort !== 'reject') {
        errors.push(
          `审计节点「${src.name || src.id}」（audit）仅支持源端口 "approve" 或 "reject"，不允许使用 "${edge.sourcePort}"（连线「${elabel}」）`
        );
      }
    } else if (src.kind === 'human_gate') {
      if (edge.sourcePort !== 'out' && edge.sourcePort !== 'approve' && edge.sourcePort !== 'reject') {
        errors.push(
          `人工审批节点「${src.name || src.id}」（human_gate）仅支持源端口 "out"、"approve" 或 "reject"，不允许使用 "${edge.sourcePort}"（连线「${elabel}」）`
        );
      }
    }

    const portKey = `${src.id}::${edge.sourcePort}`;
    if (usedSourcePorts.has(portKey)) {
      errors.push(
        `节点「${src.name || src.id}」的端口 "${edge.sourcePort}" 存在多条出边（P2.1-B1 不支持并行/条件分叉）`
      );
    } else {
      usedSourcePorts.add(portKey);
    }

    outgoingByNode.get(src.id)?.push(edge);
    if (edge.sourcePort === 'reject') {
      rejectEdges.push(edge);
      if (tgt.kind === 'end') {
        errors.push(`审计退回连线「${elabel}」不能指向终点节点「${tgt.id}」`);
      }
    } else if (edge.sourcePort === 'out' || edge.sourcePort === 'approve') {
      if (edge.source === edge.target) {
        errors.push(`正向连线「${elabel}」不能指向节点自身（无上限自循环）`);
      }
      incomingForwardCount.set(tgt.id, (incomingForwardCount.get(tgt.id) || 0) + 1);
      if (!forwardEdgeBySource.has(src.id)) {
        forwardEdgeBySource.set(src.id, edge);
      }
    }
  });

  // Check mandatory outgoing forward edge on every non-end node & illegal merges (fan-in > 1)
  for (const node of graph.nodes) {
    if (!node.id || !KNOWN_NODE_KINDS.has(node.kind)) continue;
    const label = node.name || node.id;
    const inFwd = incomingForwardCount.get(node.id) || 0;
    if (node.kind !== 'start' && inFwd > 1) {
      errors.push(`节点「${label}」存在多条正向汇入连线（fan-in=${inFwd}），P2.1-B1 不支持多路汇合`);
    }
    if (node.kind === 'audit') {
      const outs = outgoingByNode.get(node.id) || [];
      if (!outs.some((e) => e.sourcePort === 'approve')) {
        errors.push(`审计节点「${label}」缺少通过出口（sourcePort: "approve"）`);
      }
    } else if (node.kind === 'human_gate') {
      const outs = outgoingByNode.get(node.id) || [];
      const fwdOuts = outs.filter((e) => e.sourcePort === 'out' || e.sourcePort === 'approve');
      if (fwdOuts.length === 0) {
        errors.push(`人工审批节点「${label}」缺少正向出口（sourcePort: "out" 或 "approve"）`);
      } else if (fwdOuts.length > 1) {
        errors.push(`人工审批节点「${label}」同时存在多条正向出口（仅允许 1 条 "out" 或 "approve"）`);
      }
    } else if (node.kind === 'start' || node.kind === 'work' || node.kind === 'notify') {
      const outs = outgoingByNode.get(node.id) || [];
      if (!outs.some((e) => e.sourcePort === 'out')) {
        errors.push(`节点「${label}」（${node.kind}）缺少正向出口（sourcePort: "out"）`);
      }
    }
  }

  // Forward spine traversal: start -> ... -> end
  const orderedExecNodes: WorkflowGraphNode[] = [];
  const forwardIndexById = new Map<string, number>();
  if (startNodes.length === 1 && endNodes.length === 1) {
    const startNode = startNodes[0];
    const endNode = endNodes[0];
    const visited = new Set<string>();
    let cursor: WorkflowGraphNode | undefined = startNode;
    let reachedEnd = false;

    while (cursor) {
      if (visited.has(cursor.id)) {
        errors.push(`工作流正向链路存在环路，重复经过节点「${cursor.name || cursor.id}」（无上限死循环）`);
        break;
      }
      visited.add(cursor.id);

      if (cursor.id === endNode.id) {
        reachedEnd = true;
        break;
      }

      if (cursor.kind !== 'start') {
        forwardIndexById.set(cursor.id, orderedExecNodes.length);
        orderedExecNodes.push(cursor);
      }

      const fwdEdge = forwardEdgeBySource.get(cursor.id);
      if (!fwdEdge) break;
      cursor = nodeById.get(fwdEdge.target);
    }

    if (!reachedEnd && errors.length === 0) {
      errors.push('工作流正向路径无法到达终点节点（end）');
    }

    for (const node of graph.nodes) {
      if (node.id && !visited.has(node.id)) {
        errors.push(`存在不可达或孤立节点「${node.name || node.id}」（无法从入口 start 正向到达并抵达终点 end）`);
      }
    }
  }

  // Reject back-edge & unified total round budget validation (P2.1-B2: audit + human_gate share single total budget 1..10)
  let rejectBudget: number | undefined;
  const loopEdgeBySource = new Map<string, WorkflowGraphEdge>();
  for (const rEdge of rejectEdges) {
    const srcIdx = forwardIndexById.get(rEdge.source);
    const tgtIdx = forwardIndexById.get(rEdge.target);
    const srcNode = nodeById.get(rEdge.source);
    const tgtNode = nodeById.get(rEdge.target);
    if (srcIdx === undefined || tgtIdx === undefined || !srcNode || !tgtNode) {
      errors.push(`退回连线「${rEdge.id || rEdge.source}」连接的节点不在合法主路径上`);
      continue;
    }
    if (tgtIdx > srcIdx) {
      errors.push(
        `节点「${srcNode.name || srcNode.id}」的退回目标「${tgtNode.name || tgtNode.id}」不能指向后续下游节点（将造成非法跳步）`
      );
      continue;
    }
    if (srcNode.kind === 'human_gate' && tgtIdx === srcIdx) {
      errors.push(`人工审批节点「${srcNode.name || srcNode.id}」的退回目标不能指向自身`);
      continue;
    }
    if (typeof rEdge.maxRounds !== 'number' || !Number.isInteger(rEdge.maxRounds) || rEdge.maxRounds < 1 || rEdge.maxRounds > 10) {
      errors.push(
        `退回连线「${rEdge.id || rEdge.source}」必须显式配置 1–10 的整数总轮次预算 maxRounds（禁止无界回路）`
      );
      continue;
    }
    if (srcNode.maxRounds !== undefined && srcNode.maxRounds !== rEdge.maxRounds) {
      errors.push(
        `节点「${srcNode.name || srcNode.id}」上的 maxRounds（${srcNode.maxRounds}）与退回连线上的 maxRounds（${rEdge.maxRounds}）不一致`
      );
      continue;
    }
    if (rejectBudget !== undefined && rejectBudget !== rEdge.maxRounds) {
      errors.push(
        `多条退回连线的 maxRounds 冲突（${rejectBudget} vs ${rEdge.maxRounds}），P2.1-B2 仅支持统一总轮次预算（1–10）`
      );
      continue;
    }
    if (options?.defaultMaxRounds !== undefined && options.defaultMaxRounds !== rEdge.maxRounds) {
      errors.push(
        `工作流统一轮次预算 defaultMaxRounds（${options.defaultMaxRounds}）与退回连线 maxRounds（${rEdge.maxRounds}）冲突，当前仅支持单一总轮次预算（1–10）`
      );
      continue;
    }
    rejectBudget = rEdge.maxRounds;
    loopEdgeBySource.set(rEdge.source, rEdge);
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, steps: [], graph, rejectBudget };
  }

  const steps: PipelineStep[] = orderedExecNodes.map((node) => {
    const loopEdge = loopEdgeBySource.get(node.id);
    const step: PipelineStep = {
      id: node.id,
      name: node.name || node.id,
      agentId: node.agentId ?? '',
      promptTemplate: node.promptTemplate ?? '',
      stepType: node.kind as PipelineStep['stepType'],
    };
    if (node.rejectPattern !== undefined) step.rejectPattern = node.rejectPattern;
    if (node.approvePattern !== undefined) step.approvePattern = node.approvePattern;
    if (loopEdge) {
      step.loopTargetStepId = loopEdge.target;
      step.maxRounds = loopEdge.maxRounds;
    } else if (node.maxRounds !== undefined) {
      step.maxRounds = node.maxRounds;
    }
    if (node.auditFormatRetryLimit !== undefined) {
      step.auditFormatRetryLimit = node.auditFormatRetryLimit;
    }
    if (node.modelOverride !== undefined) step.modelOverride = node.modelOverride;
    if (node.reasoningEffortOverride !== undefined) {
      step.reasoningEffortOverride = node.reasoningEffortOverride;
    }
    if (node.systemPromptOverride !== undefined) step.systemPromptOverride = node.systemPromptOverride;
    if (node.timeoutSec !== undefined) step.timeoutSec = node.timeoutSec;
    if (node.testCommand !== undefined) step.testCommand = node.testCommand;
    if (node.readOnly === true) step.readOnly = true;
    if (node.strictReadOnly === true) step.strictReadOnly = true;
    if (node.bindingMode === 'role' || node.bindingMode === 'fixed') {
      step.bindingMode = node.bindingMode;
    }
    if (node.roleSlot !== undefined) step.roleSlot = node.roleSlot;
    if (node.onFailure !== undefined) step.onFailure = node.onFailure;
    return step;
  });

  return {
    valid: true,
    errors,
    warnings,
    steps,
    graph,
    rejectBudget,
  };
}

export function decompileStepsToWorkflowGraph(
  pipeline: Pick<PipelineConfig, 'steps' | 'defaultMaxRounds'> & { graph?: WorkflowGraph }
): GraphDecompileResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const rawSteps = Array.isArray(pipeline?.steps) ? pipeline.steps : [];

  if (rawSteps.length === 0) {
    return {
      valid: false,
      errors: ['工作流至少需要包含 1 个步骤，无法生成流程图'],
      warnings,
      steps: [],
    };
  }

  const stepIndexById = new Map<string, number>();
  rawSteps.forEach((step, idx) => {
    const sid = clean(step?.id);
    const label = clean(step?.name) || sid || `第 ${idx + 1} 步`;
    if (!sid) {
      errors.push(`第 ${idx + 1} 个步骤缺少步骤 ID，无法无损转换为图节点`);
      return;
    }
    if (!EXECUTABLE_ID_RE.test(sid)) {
      errors.push(`步骤 ID「${sid}」格式非法，无法转换为合法图节点`);
    }
    if (WORKFLOW_GRAPH_RESERVED_IDS.has(sid)) {
      errors.push(`步骤 ID「${sid}」与图保留标识冲突，无法无损转换为可编译流程图`);
    }
    if (stepIndexById.has(sid)) {
      errors.push(`存在重复步骤 ID「${sid}」，无法转换为流程图`);
    } else {
      stepIndexById.set(sid, idx);
    }

    const st = String(step?.stepType || '') as string;
    if (st !== 'work' && st !== 'audit' && st !== 'notify' && st !== 'human_gate') {
      errors.push(`步骤「${label}」包含不支持的节点类型「${st}」，无法无损反编译`);
    }

    if (st !== 'audit' && st !== 'human_gate' && clean(step?.loopTargetStepId)) {
      errors.push(
        `步骤「${label}」（${st}）配置了退回目标「${clean(step.loopTargetStepId)}」，当前图模型仅允许 audit / human_gate 节点拥有 reject 退回出口，已拒绝有损转换`
      );
    }
  });

  const loopSteps = rawSteps.filter((s) => clean(s?.loopTargetStepId).length > 0);
  let sharedLoopBudget: number | undefined;
  const loopBudgets = new Map<string, number>();
  for (const ls of loopSteps) {
    const sid = clean(ls.id);
    const targetId = clean(ls.loopTargetStepId);
    const curIdx = stepIndexById.get(sid);
    const tgtIdx = stepIndexById.get(targetId);
    if (tgtIdx === undefined) {
      errors.push(`步骤「${clean(ls.name) || sid}」的退回目标「${targetId}」不存在`);
      continue;
    }
    if (curIdx !== undefined && tgtIdx > curIdx) {
      errors.push(`步骤「${clean(ls.name) || sid}」的退回目标「${targetId}」不能指向后续下游步骤`);
      continue;
    }
    if (ls.stepType === 'human_gate' && curIdx !== undefined && tgtIdx === curIdx) {
      errors.push(`人工审批节点「${clean(ls.name) || sid}」的退回目标不能指向自身`);
      continue;
    }
    if (
      ls.maxRounds !== undefined &&
      pipeline.defaultMaxRounds !== undefined &&
      ls.maxRounds !== pipeline.defaultMaxRounds
    ) {
      errors.push(
        `步骤「${clean(ls.name) || sid}」的 maxRounds（${ls.maxRounds}）与模板 defaultMaxRounds（${pipeline.defaultMaxRounds}）冲突`
      );
      continue;
    }
    const budget = ls.maxRounds ?? pipeline.defaultMaxRounds;
    if (typeof budget !== 'number' || !Number.isInteger(budget) || budget < 1 || budget > 10) {
      errors.push(`步骤「${clean(ls.name) || sid}」的退回轮次上限必须为 1–10 的整数，无法无损反编译无界回路`);
      continue;
    }
    if (sharedLoopBudget !== undefined && sharedLoopBudget !== budget) {
      errors.push(`多条退回回路的轮次上限冲突（${sharedLoopBudget} vs ${budget}），P2.1-B2 仅支持统一总轮次预算（1–10）`);
      continue;
    }
    sharedLoopBudget = budget;
    loopBudgets.set(sid, budget);
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, steps: [] };
  }

  const existingNodeById = new Map<string, WorkflowGraphNode>();
  let existingStart: WorkflowGraphNode | undefined;
  let existingEnd: WorkflowGraphNode | undefined;
  if (Array.isArray(pipeline.graph?.nodes)) {
    for (const n of pipeline.graph.nodes) {
      const nid = clean(n?.id);
      if (!nid) continue;
      existingNodeById.set(nid, n);
      if (n.kind === 'start' && !existingStart) existingStart = n;
      if (n.kind === 'end' && !existingEnd) existingEnd = n;
    }
  }

  const pickValidPos = (node: WorkflowGraphNode | undefined, fallback: { x: number; y: number }) =>
    node && Number.isFinite(node.position?.x) && Number.isFinite(node.position?.y)
      ? { x: node.position.x, y: node.position.y }
      : fallback;

  const startNodeId =
    existingStart?.id && !stepIndexById.has(existingStart.id) && existingStart.id !== existingEnd?.id
      ? existingStart.id
      : '__start__';
  const endNodeId =
    existingEnd?.id && !stepIndexById.has(existingEnd.id) && existingEnd.id !== startNodeId
      ? existingEnd.id
      : '__end__';

  const startPos = pickValidPos(existingStart, { x: 80, y: 180 });
  const endPos = pickValidPos(existingEnd, { x: 80 + (rawSteps.length + 1) * 260, y: 180 });

  const nodes: WorkflowGraphNode[] = [
    {
      id: startNodeId,
      kind: 'start',
      name: optClean(existingStart?.name) || '开始',
      position: startPos,
    },
  ];

  rawSteps.forEach((step, idx) => {
    const sid = clean(step.id);
    const pos = pickValidPos(existingNodeById.get(sid), { x: 80 + (idx + 1) * 260, y: 180 });
    const node: WorkflowGraphNode = {
      id: sid,
      kind: step.stepType as WorkflowGraphNodeKind,
      name: clean(step.name) || sid,
      position: pos,
      agentId: typeof step.agentId === 'string' ? step.agentId.trim() : '',
      promptTemplate: typeof step.promptTemplate === 'string' ? step.promptTemplate : '',
    };
    if (step.bindingMode === 'role' || step.bindingMode === 'fixed') {
      node.bindingMode = step.bindingMode;
    }
    if (optClean(step.roleSlot)) node.roleSlot = optClean(step.roleSlot);
    if (typeof step.rejectPattern === 'string' && step.rejectPattern.length > 0) {
      node.rejectPattern = step.rejectPattern;
    }
    if (typeof step.approvePattern === 'string' && step.approvePattern.length > 0) {
      node.approvePattern = step.approvePattern;
    }
    if (typeof step.auditFormatRetryLimit === 'number') {
      node.auditFormatRetryLimit = step.auditFormatRetryLimit;
    }
    if (optClean(step.modelOverride)) node.modelOverride = optClean(step.modelOverride);
    if (optClean(step.reasoningEffortOverride)) {
      node.reasoningEffortOverride = optClean(step.reasoningEffortOverride);
    }
    if (optClean(step.systemPromptOverride)) {
      node.systemPromptOverride = optClean(step.systemPromptOverride);
    }
    if (typeof step.timeoutSec === 'number') node.timeoutSec = step.timeoutSec;
    if (optClean(step.testCommand)) node.testCommand = optClean(step.testCommand);
    if (step.readOnly === true) node.readOnly = true;
    if (step.strictReadOnly === true) node.strictReadOnly = true;
    if (step.onFailure) node.onFailure = step.onFailure;
    if (loopBudgets.has(sid)) {
      node.maxRounds = loopBudgets.get(sid);
    } else if (typeof step.maxRounds === 'number') {
      node.maxRounds = step.maxRounds;
    }
    nodes.push(node);
  });

  nodes.push({
    id: endNodeId,
    kind: 'end',
    name: optClean(existingEnd?.name) || '完成交付',
    position: endPos,
  });

  // Match existing edges strictly by (source, sourcePort, target, targetPort) — NEVER by array index.
  const existingEdgeByKey = new Map<string, WorkflowGraphEdge>();
  const reservedEdgeIds = new Set<string>();
  if (Array.isArray(pipeline.graph?.edges)) {
    for (const e of pipeline.graph.edges) {
      const eid = clean(e?.id);
      if (eid) reservedEdgeIds.add(eid);
      const key = edgeMatchKey(clean(e?.source), clean(e?.sourcePort), clean(e?.target), clean(e?.targetPort));
      if (!existingEdgeByKey.has(key)) {
        existingEdgeByKey.set(key, e);
      }
    }
  }
  const usedEdgeIds = new Set<string>();
  let edgeCounter = 1;
  const allocEdgeId = (preferred?: string): string => {
    const p = clean(preferred);
    if (p && !usedEdgeIds.has(p)) {
      usedEdgeIds.add(p);
      return p;
    }
    while (usedEdgeIds.has(`edge_${edgeCounter}`) || reservedEdgeIds.has(`edge_${edgeCounter}`)) {
      edgeCounter++;
    }
    const id = `edge_${edgeCounter++}`;
    usedEdgeIds.add(id);
    return id;
  };
  const buildEdge = (
    source: string,
    sourcePort: WorkflowGraphSourcePort,
    target: string,
    opts?: { defaultLabel?: string; maxRounds?: number }
  ): WorkflowGraphEdge => {
    const prev = existingEdgeByKey.get(edgeMatchKey(source, sourcePort, target, 'in'));
    const edge: WorkflowGraphEdge = {
      id: allocEdgeId(prev?.id),
      source,
      sourcePort,
      target,
      targetPort: 'in',
    };
    if (typeof opts?.maxRounds === 'number') {
      edge.maxRounds = opts.maxRounds;
      const prevLabel = optClean(prev?.label);
      if (prevLabel && !DEFAULT_REJECT_LABEL_RE.test(prevLabel)) {
        edge.label = prevLabel;
      } else if (opts.defaultLabel) {
        edge.label = opts.defaultLabel;
      }
    } else {
      const prevLabel = optClean(prev?.label);
      if (prevLabel) edge.label = prevLabel;
      else if (opts?.defaultLabel) edge.label = opts.defaultLabel;
    }
    return edge;
  };

  const edges: WorkflowGraphEdge[] = [];
  const firstStepId = clean(rawSteps[0].id);
  edges.push(buildEdge(startNodeId, 'out', firstStepId));

  rawSteps.forEach((step, idx) => {
    const sid = clean(step.id);
    const nextId = idx + 1 < rawSteps.length ? clean(rawSteps[idx + 1].id) : endNodeId;
    const isAudit = step.stepType === 'audit';
    const isGate = step.stepType === 'human_gate';
    let fwdPort: WorkflowGraphSourcePort = isAudit ? 'approve' : 'out';
    if (isGate) {
      const hadApprove = existingEdgeByKey.has(edgeMatchKey(sid, 'approve', nextId, 'in'));
      const hadOut = existingEdgeByKey.has(edgeMatchKey(sid, 'out', nextId, 'in'));
      fwdPort = hadApprove ? 'approve' : hadOut ? 'out' : clean(step.loopTargetStepId) ? 'approve' : 'out';
    }
    edges.push(
      buildEdge(sid, fwdPort, nextId, {
        defaultLabel: isAudit || (isGate && fwdPort === 'approve') ? 'APPROVE' : undefined,
      })
    );

    if ((isAudit || isGate) && clean(step.loopTargetStepId)) {
      const budget = loopBudgets.get(sid)!;
      edges.push(
        buildEdge(sid, 'reject', clean(step.loopTargetStepId), {
          maxRounds: budget,
          defaultLabel: `REJECT / 最多 ${budget} 轮`,
        })
      );
    }
  });

  const graph: WorkflowGraph = {
    schemaVersion: 1,
    ...(pipeline.graph?.viewport ? { viewport: pipeline.graph.viewport } : {}),
    nodes,
    edges,
  };

  // Verify deterministically via compileWorkflowGraphToSteps to guarantee lossless round-trip
  const check = compileWorkflowGraphToSteps(graph);
  if (!check.valid) {
    return {
      valid: false,
      errors: check.errors,
      warnings,
      steps: [],
    };
  }

  return {
    valid: true,
    errors: [],
    warnings,
    graph: check.graph,
    steps: check.steps,
  };
}

export function syncWorkflowGraphFromSteps(
  steps: PipelineStep[],
  existingGraph: WorkflowGraph,
  defaultMaxRounds?: number
): GraphDecompileResult {
  return decompileStepsToWorkflowGraph({
    steps,
    defaultMaxRounds,
    graph: existingGraph,
  });
}

export function syncWorkflowGraphBudget(
  existingGraph: WorkflowGraph,
  newMaxRounds: number
): { valid: boolean; errors: string[]; graph?: WorkflowGraph } {
  if (typeof newMaxRounds !== 'number' || !Number.isInteger(newMaxRounds) || newMaxRounds < 1 || newMaxRounds > 10) {
    return {
      valid: false,
      errors: [`工作流默认最大轮次必须为 1–10 的整数（收到：${String(newMaxRounds)}）`],
    };
  }
  const cloned = structuredClone(existingGraph);
  const rejectSourceIds = new Set<string>();
  for (const edge of cloned.edges) {
    if (edge.sourcePort === 'reject') {
      edge.maxRounds = newMaxRounds;
      const prevLabel = optClean(edge.label);
      if (!prevLabel || DEFAULT_REJECT_LABEL_RE.test(prevLabel)) {
        edge.label = `REJECT / 最多 ${newMaxRounds} 轮`;
      }
      rejectSourceIds.add(clean(edge.source));
    }
  }
  for (const node of cloned.nodes) {
    if (rejectSourceIds.has(clean(node.id))) {
      node.maxRounds = newMaxRounds;
    }
  }
  return { valid: true, errors: [], graph: cloned };
}

function canonicalStepView(
  step: PipelineStep,
  defaultMaxRounds?: number
): Record<string, unknown> {
  const loopTarget = clean(step.loopTargetStepId);
  const maxRounds = loopTarget ? step.maxRounds ?? defaultMaxRounds : step.maxRounds;
  return {
    id: clean(step.id),
    name: clean(step.name) || clean(step.id),
    agentId: clean(step.agentId),
    promptTemplate: String(step.promptTemplate || ''),
    stepType: step.stepType,
    bindingMode: step.bindingMode === 'role' || step.bindingMode === 'fixed' ? step.bindingMode : 'legacy',
    roleSlot: clean(step.roleSlot),
    rejectPattern: typeof step.rejectPattern === 'string' ? step.rejectPattern : '',
    approvePattern: typeof step.approvePattern === 'string' ? step.approvePattern : '',
    loopTargetStepId: loopTarget,
    maxRounds: maxRounds ?? null,
    auditFormatRetryLimit: step.auditFormatRetryLimit ?? null,
    modelOverride: clean(step.modelOverride),
    reasoningEffortOverride: clean(step.reasoningEffortOverride),
    systemPromptOverride: clean(step.systemPromptOverride),
    timeoutSec: step.timeoutSec ?? null,
    testCommand: clean(step.testCommand),
    readOnly: step.readOnly === true,
    strictReadOnly: step.strictReadOnly === true,
    onFailure: step.onFailure || 'fail',
  };
}

export function arePipelineStepsSemanticallyEqual(
  compiledSteps: PipelineStep[],
  providedSteps: PipelineStep[],
  options?: { defaultMaxRounds?: number }
): { equal: boolean; diffs: string[] } {
  const diffs: string[] = [];
  if (compiledSteps.length !== providedSteps.length) {
    diffs.push(
      `步骤数量不一致：graph 编译得到 ${compiledSteps.length} 步，但 steps 包含 ${providedSteps.length} 步`
    );
    return { equal: false, diffs };
  }

  for (let i = 0; i < compiledSteps.length; i++) {
    const a = canonicalStepView(compiledSteps[i], options?.defaultMaxRounds);
    const b = canonicalStepView(providedSteps[i], options?.defaultMaxRounds);
    for (const key of Object.keys(a)) {
      if (a[key] !== b[key]) {
        const sid = String(a.id || b.id);
        if (SENSITIVE_OR_LONG_DIFF_FIELDS.has(key)) {
          diffs.push(
            `第 ${i + 1} 步（${sid}）字段「${key}」内容冲突（graph 长度 ${String(a[key] ?? '').length} vs steps 长度 ${String(b[key] ?? '').length}）`
          );
        } else {
          diffs.push(
            `第 ${i + 1} 步（${sid}）字段「${key}」冲突：graph="${String(a[key])}" vs steps="${String(b[key])}"`
          );
        }
      }
    }
  }

  return { equal: diffs.length === 0, diffs };
}

export function isLayoutOnlyPipelineUpdate(
  existing: PipelineConfig,
  candidate: PipelineConfig
): boolean {
  if (!existing.graph || !candidate.graph) return false;
  const stepEq = arePipelineStepsSemanticallyEqual(existing.steps || [], candidate.steps || [], {
    defaultMaxRounds: existing.defaultMaxRounds,
  });
  if (!stepEq.equal) return false;

  const sameRoleMap =
    JSON.stringify(existing.defaultRoles || {}) === JSON.stringify(candidate.defaultRoles || {});

  return (
    clean(existing.name) === clean(candidate.name) &&
    clean(existing.description) === clean(candidate.description) &&
    existing.purpose === candidate.purpose &&
    Boolean(existing.readOnly) === Boolean(candidate.readOnly) &&
    Boolean(existing.requiresDeliverableFiles) === Boolean(candidate.requiresDeliverableFiles) &&
    (existing.defaultMaxRounds ?? null) === (candidate.defaultMaxRounds ?? null) &&
    Boolean(existing.defaultAutoFinalFix) === Boolean(candidate.defaultAutoFinalFix) &&
    (existing.defaultMaxFinalFixRounds ?? null) === (candidate.defaultMaxFinalFixRounds ?? null) &&
    clean(existing.defaultFinalReviewerId) === clean(candidate.defaultFinalReviewerId) &&
    (existing.defaultTimeoutSec ?? null) === (candidate.defaultTimeoutSec ?? null) &&
    clean(existing.defaultTestCommand) === clean(candidate.defaultTestCommand) &&
    sameRoleMap
  );
}

function compileDagWorkflowGraph(
  graph: WorkflowGraph,
  initialErrors: string[],
  warnings: string[]
): GraphCompileResult {
  const errors = [...initialErrors];
  const nodeById = new Map<string, WorkflowGraphNode>();
  const startNodes: WorkflowGraphNode[] = [];
  const endNodes: WorkflowGraphNode[] = [];

  for (const node of graph.nodes) {
    if (!node.id || !EXECUTABLE_ID_RE.test(node.id)) {
      errors.push(`节点 ID「${node.id}」格式非法`);
      continue;
    }
    if (nodeById.has(node.id)) {
      errors.push(`存在重复的节点 ID：「${node.id}」`);
      continue;
    }
    if (!KNOWN_NODE_KINDS.has(node.kind)) {
      errors.push(`节点「${node.name || node.id}」使用了未知的节点类型「${String(node.kind)}」`);
      continue;
    }
    nodeById.set(node.id, node);
    if (node.kind === 'start') startNodes.push(node);
    if (node.kind === 'end') endNodes.push(node);
  }

  if (startNodes.length !== 1) errors.push(`工作流必须包含且仅包含 1 个开始节点（start），当前为 ${startNodes.length} 个`);
  if (endNodes.length !== 1) errors.push(`工作流必须包含且仅包含 1 个结束节点（end），当前为 ${endNodes.length} 个`);

  const outEdges = new Map<string, WorkflowGraphEdge[]>();
  const inEdges = new Map<string, WorkflowGraphEdge[]>();
  for (const n of graph.nodes) {
    outEdges.set(n.id, []);
    inEdges.set(n.id, []);
  }
  for (const e of graph.edges) {
    if (!nodeById.has(e.source) || !nodeById.has(e.target)) {
      errors.push(`连线「${e.id}」引用了不存在的节点（${e.source} -> ${e.target}）`);
      continue;
    }
    if (!KNOWN_SOURCE_PORTS.has(e.sourcePort)) {
      errors.push(`连线「${e.id}」使用了非法出口端口「${String(e.sourcePort)}」`);
      continue;
    }
    outEdges.get(e.source)!.push(e);
    inEdges.get(e.target)!.push(e);
  }

  // Validate condition and parallel_fork/parallel_join nodes
  for (const node of graph.nodes) {
    const label = node.name || node.id;
    const outs = outEdges.get(node.id) || [];
    if (node.kind === 'condition') {
      if (!node.conditionField || !KNOWN_CONDITION_FIELDS.has(node.conditionField)) {
        errors.push(`条件节点「${label}」缺少合法的 conditionField`);
      }
      const trueEdges = outs.filter((e) => e.sourcePort === 'true');
      const falseEdges = outs.filter((e) => e.sourcePort === 'false');
      if (trueEdges.length !== 1 || falseEdges.length !== 1) {
        errors.push(`条件节点「${label}」必须且只能有 1 条 true 分支与 1 条 false 默认兜底分支`);
      }
    }
    if (node.kind === 'parallel_fork') {
      if (outs.length < 2 || outs.length > 6) {
        errors.push(`并行派发节点「${label}」必须连接 2–6 个并行分支节点，当前为 ${outs.length} 个`);
      }
      const branchNodes = outs.map((e) => nodeById.get(e.target)).filter((n): n is WorkflowGraphNode => Boolean(n));
      const writableCount = branchNodes.filter((b) => b.kind !== 'notify' && b.readOnly !== true).length;
      if (writableCount > 1) {
        errors.push(`并行分支安全限制：禁止多个可写节点并发修改同一工作目录，请将并行分析节点设为只读或改为串行`);
      }
      if (node.maxConcurrency !== undefined && (!Number.isInteger(node.maxConcurrency) || node.maxConcurrency < 1 || node.maxConcurrency > 6)) {
        errors.push(`并行派发节点「${label}」字段 maxConcurrency 必须为 1–6 的整数`);
      }
      if (node.joinStrategy !== undefined && !KNOWN_JOIN_STRATEGIES.has(node.joinStrategy)) {
        errors.push(`并行派发节点「${label}」字段 joinStrategy 非法`);
      }
      // Verify all branches converge into the same parallel_join node
      const joinTargets = new Set<string>();
      for (const b of branchNodes) {
        const bOuts = outEdges.get(b.id) || [];
        if (bOuts.length !== 1) {
          errors.push(`并行分支节点「${b.name || b.id}」必须有且仅有 1 条出口连向汇合节点（parallel_join）`);
          continue;
        }
        const targetNode = nodeById.get(bOuts[0].target);
        if (!targetNode || targetNode.kind !== 'parallel_join') {
          errors.push(`并行分支节点「${b.name || b.id}」必须连向 parallel_join 汇合节点`);
          continue;
        }
        joinTargets.add(targetNode.id);
      }
      if (joinTargets.size > 1) {
        errors.push(`并行派发节点「${label}」的所有分支必须汇合到同一个 parallel_join 节点`);
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, steps: [], graph };
  }

  // Topological order starting from start node
  const visited = new Set<string>();
  const orderedIds: string[] = [];
  const queue: string[] = [startNodes[0].id];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = nodeById.get(id)!;
    if (node.kind !== 'start' && node.kind !== 'end') {
      orderedIds.push(id);
    }
    const outs = outEdges.get(id) || [];
    for (const e of outs) {
      if (!visited.has(e.target)) {
        queue.push(e.target);
      }
    }
  }

  const steps: PipelineStep[] = orderedIds.map((id) => {
    const node = nodeById.get(id)!;
    const outs = outEdges.get(id) || [];
    const step: PipelineStep = {
      id: node.id,
      name: node.name || node.id,
      agentId: node.agentId || '',
      promptTemplate: node.promptTemplate || '{{input}}',
      stepType: node.kind as PipelineStep['stepType'],
      ...(node.bindingMode ? { bindingMode: node.bindingMode } : {}),
      ...(node.roleSlot ? { roleSlot: node.roleSlot } : {}),
      ...(node.modelOverride ? { modelOverride: node.modelOverride } : {}),
      ...(node.reasoningEffortOverride ? { reasoningEffortOverride: node.reasoningEffortOverride } : {}),
      ...(node.systemPromptOverride ? { systemPromptOverride: node.systemPromptOverride } : {}),
      ...(node.timeoutSec ? { timeoutSec: node.timeoutSec } : {}),
      ...(node.testCommand ? { testCommand: node.testCommand } : {}),
      ...(node.readOnly === true ? { readOnly: true } : {}),
      ...(node.strictReadOnly === true ? { strictReadOnly: true } : {}),
      ...(node.onFailure ? { onFailure: node.onFailure } : {}),
    };
    if (node.kind === 'condition') {
      step.conditionField = node.conditionField;
      step.conditionValue = node.conditionValue;
      step.trueTargetStepId = outs.find((e) => e.sourcePort === 'true')?.target;
      step.falseTargetStepId = outs.find((e) => e.sourcePort === 'false')?.target;
    } else if (node.kind === 'parallel_fork') {
      step.parallelBranchStepIds = outs.map((e) => e.target);
      step.joinStrategy = node.joinStrategy || 'all_settled';
      step.maxConcurrency = node.maxConcurrency || 3;
      const firstBranchOut = outs[0] ? (outEdges.get(outs[0].target) || [])[0] : undefined;
      step.joinTargetStepId = firstBranchOut?.target;
    } else if (outs.length === 1) {
      const targetNode = nodeById.get(outs[0].target);
      step.nextStepId = targetNode?.kind === 'end' ? '__end__' : outs[0].target;
    }
    return step;
  });

  return { valid: true, errors, warnings, steps, graph };
}
