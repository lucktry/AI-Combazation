import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const rootDir = process.cwd();
const reqMod = createRequire(path.join(rootDir, 'package.json'));
const esbuild = reqMod('esbuild');

// Parse CLI flags: --seed <N> --replay <caseId> --minimize
const argv = process.argv.slice(2);
const seedIdx = argv.indexOf('--seed');
const SEED = seedIdx >= 0 && argv[seedIdx + 1] ? Number(argv[seedIdx + 1]) : 20261222;
const replayIdx = argv.indexOf('--replay');
const HAS_REPLAY_FLAG = replayIdx >= 0;
const REPLAY_ID = HAS_REPLAY_FLAG ? (argv[replayIdx + 1] ?? '') : null;
const PRINT_DIGESTS = argv.includes('--digests');
const RUN_MINIMIZER_DEMO = argv.includes('--minimize') || !HAS_REPLAY_FLAG;
if (HAS_REPLAY_FLAG && (!REPLAY_ID || REPLAY_ID.startsWith('--'))) {
  console.error('FAIL --replay requires a non-empty caseId argument');
  process.exit(1);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rng) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Independent structural diff reporter (does NOT depend on production comparator)
function formatStructuralDiff(expectedSteps, actualSteps) {
  const lines = [];
  if (expectedSteps.length !== actualSteps.length) {
    lines.push(`length mismatch: expected=${expectedSteps.length}, actual=${actualSteps.length}`);
  }
  const fields = [
    'id',
    'name',
    'stepType',
    'bindingMode',
    'roleSlot',
    'agentId',
    'promptTemplate',
    'modelOverride',
    'reasoningEffortOverride',
    'systemPromptOverride',
    'timeoutSec',
    'testCommand',
    'readOnly',
    'strictReadOnly',
    'onFailure',
    'approvePattern',
    'rejectPattern',
    'auditFormatRetryLimit',
    'loopTargetStepId',
    'maxRounds',
  ];
  const n = Math.max(expectedSteps.length, actualSteps.length);
  for (let i = 0; i < n; i++) {
    const e = expectedSteps[i];
    const a = actualSteps[i];
    if (!e || !a) {
      lines.push(`step[${i}]: missing ${!e ? 'expected' : 'actual'}`);
      continue;
    }
    for (const f of fields) {
      const ev = e[f] === undefined ? undefined : e[f];
      const av = a[f] === undefined ? undefined : a[f];
      if (ev !== av) {
        lines.push(`step[${i}](${e.id}).${f}: expected=${JSON.stringify(ev)} vs actual=${JSON.stringify(av)}`);
      }
    }
  }
  return lines;
}

// Deterministic delta-shrinking minimizer for failing linear graphs
function minimizeFailingGraph(graph, isFailingPredicate) {
  let best = structuredClone(graph);
  let shrunk = true;
  while (shrunk) {
    shrunk = false;
    const execNodes = best.nodes.filter((n) => n.kind !== 'start' && n.kind !== 'end');
    if (execNodes.length <= 1) break;
    for (const candidate of execNodes) {
      const incoming = best.edges.filter((e) => e.target === candidate.id && e.sourcePort !== 'reject');
      const outgoing = best.edges.filter((e) => e.source === candidate.id && e.sourcePort !== 'reject');
      if (incoming.length !== 1 || outgoing.length !== 1) continue;
      const trial = structuredClone(best);
      trial.nodes = trial.nodes.filter((n) => n.id !== candidate.id);
      trial.edges = trial.edges.filter((e) => e.source !== candidate.id && e.target !== candidate.id);
      trial.edges.push({
        id: `min_${incoming[0].source}_${outgoing[0].target}`,
        source: incoming[0].source,
        sourcePort: incoming[0].sourcePort,
        target: outgoing[0].target,
        targetPort: 'in',
      });
      if (isFailingPredicate(trial)) {
        best = trial;
        shrunk = true;
        break;
      }
    }
  }
  return best;
}

function makeValidCorpus(seed) {
  const rng = mulberry32(seed);
  const cases = [];
  const roles = ['coordinator', 'architect', 'developer', 'auditor', 'tester'];
  const startIds = ['__start__', 'entry_node', 'begin_flow', 'flow_in'];
  const endIds = ['__end__', 'finish_node', 'done_flow', 'flow_out'];

  // 4 built-in-shaped cases first
  cases.push({
    id: 'builtin-dev-audit',
    defaultMaxRounds: 3,
    viewport: { x: 10, y: 20, zoom: 1.2 },
    startId: '__start__',
    endId: '__end__',
    entryEdgeId: 'bi-entry-1',
    entryEdgeLabel: 'START_DEV',
    steps: [
      { id: 'implement', name: '开发实现', stepType: 'work', bindingMode: 'role', roleSlot: 'developer', agentId: '', promptTemplate: 'DEV {{input}} {{last_audit}}' },
      { id: 'audit', name: '代码审计', stepType: 'audit', bindingMode: 'role', roleSlot: 'auditor', agentId: '', promptTemplate: 'AUD {{prev_output}}', approvePattern: '^\\[VERDICT:\\s*APPROVE\\]', rejectPattern: '^\\[VERDICT:\\s*REJECT\\]', auditFormatRetryLimit: 2, loopTargetStepId: 'implement', maxRounds: 3 },
    ],
  });
  cases.push({
    id: 'builtin-roundtable',
    defaultMaxRounds: 2,
    viewport: { x: -5, y: 12, zoom: 0.9 },
    startId: 'rt_start',
    endId: 'rt_end',
    entryEdgeId: 'rt-e0',
    entryEdgeLabel: 'OPEN',
    steps: [
      { id: 'turn-a', name: '主发言', stepType: 'work', bindingMode: 'role', roleSlot: 'architect', agentId: '', promptTemplate: 'A {{input}}' },
      { id: 'turn-b', name: '互评', stepType: 'audit', bindingMode: 'role', roleSlot: 'auditor', agentId: '', promptTemplate: 'B {{prev_output}}', auditFormatRetryLimit: 2, loopTargetStepId: 'turn-a', maxRounds: 2 },
      { id: 'roundtable-summary', name: '汇总', stepType: 'work', bindingMode: 'role', roleSlot: 'coordinator', agentId: '', promptTemplate: 'S {{step.turn-a.output}} {{step.turn-b.output}}' },
    ],
  });
  cases.push({
    id: 'builtin-direct-relay',
    defaultMaxRounds: 1,
    viewport: { x: 0, y: 0, zoom: 1 },
    startId: '__start__',
    endId: '__end__',
    entryEdgeId: 'relay-wire',
    entryEdgeLabel: 'DIRECT',
    steps: [
      { id: 'relay', name: '传话', stepType: 'work', bindingMode: 'role', roleSlot: 'developer', agentId: '', promptTemplate: '{{input}}' },
    ],
  });
  cases.push({
    id: 'builtin-readonly-review',
    defaultMaxRounds: 1,
    viewport: { x: 42, y: 7, zoom: 1.5 },
    startId: 'ro_in',
    endId: 'ro_out',
    entryEdgeId: 'ro-wire',
    entryEdgeLabel: 'READ_ONLY',
    steps: [
      { id: 'readonly-review', name: '只读审查', stepType: 'audit', bindingMode: 'role', roleSlot: 'auditor', agentId: '', readOnly: true, strictReadOnly: true, promptTemplate: 'RO {{input}}' },
    ],
  });

  // 100 semantically distinct generated cases
  for (let i = 0; i < 100; i++) {
    const stepCount = 1 + (i % 5); // 1..5 steps
    const startId = startIds[i % startIds.length];
    const endId = endIds[Math.floor(i / 2) % endIds.length];
    const hasLoop = i % 2 === 0;
    const budget = 1 + (i % 10); // 1..10
    const auditIdx = hasLoop ? Math.floor(rng() * stepCount) : -1;
    const targetIdx = hasLoop ? Math.floor(rng() * (auditIdx + 1)) : -1;
    const steps = [];
    for (let s = 0; s < stepCount; s++) {
      const isAudit = s === auditIdx || (s > 0 && i % 11 === 0 && !hasLoop);
      const isNotify = !isAudit && s === stepCount - 1 && i % 3 === 0;
      const modePick = (i + s) % 3;
      const bindingMode = modePick === 0 ? undefined : modePick === 1 ? 'fixed' : 'role';
      // Sometimes make roleSlot equal stepId
      const roleSlot = bindingMode === 'role'
        ? (i % 7 === 0 && s === 0 ? roles[i % roles.length] : roles[(i + s) % roles.length])
        : undefined;
      const sid = bindingMode === 'role' && i % 7 === 0 && s === 0
        ? roleSlot
        : `c${i}_s${s}`;
      const step = {
        id: sid,
        name: `Case${i}-Step${s}`,
        stepType: isAudit ? 'audit' : isNotify ? 'notify' : 'work',
        agentId: bindingMode === 'role' ? '' : `agent-${(i + s) % 4}`,
        promptTemplate: `P_${i}_${s} {{input}}${s > 0 ? ' {{prev_output}}' : ''}`,
      };
      if (bindingMode) step.bindingMode = bindingMode;
      if (roleSlot) step.roleSlot = roleSlot;
      if (rng() > 0.45) step.modelOverride = `model-${i % 6}-${s}`;
      if (rng() > 0.5) step.reasoningEffortOverride = ['low', 'medium', 'high'][Math.floor(rng() * 3)];
      if (rng() > 0.55) step.systemPromptOverride = `SYS_${i}_${s}`;
      if (rng() > 0.5) step.timeoutSec = 30 + (i % 20) * 15;
      if (!isAudit && rng() > 0.65) step.testCommand = `node -e "/*${i}_${s}*/process.exit(0)"`;
      if (isAudit && rng() > 0.6) step.readOnly = true;
      if (isAudit && rng() > 0.7) step.strictReadOnly = true;
      if (!isAudit) {
        const failChoices = [undefined, 'fail', 'review_failed', 'continue'];
        const chosen = failChoices[(i + s) % failChoices.length];
        if (chosen) step.onFailure = chosen;
      } else {
        const audFail = [undefined, 'fail', 'review_failed'];
        const chosen = audFail[(i + s) % audFail.length];
        if (chosen) step.onFailure = chosen;
        if (rng() > 0.4) step.approvePattern = `^OK_${i}`;
        if (rng() > 0.4) step.rejectPattern = `^NO_${i}`;
        if (rng() > 0.4) step.auditFormatRetryLimit = i % 4;
      }
      if (s === auditIdx && hasLoop) {
        step.loopTargetStepId = targetIdx === s ? sid : steps[targetIdx].id;
        step.maxRounds = budget;
      }
      steps.push(step);
    }

    cases.push({
      id: `gen-${String(i).padStart(3, '0')}`,
      defaultMaxRounds: hasLoop ? budget : 1,
      viewport: { x: (i % 13) * 5 - 30, y: (i % 7) * 8 - 20, zoom: Number((0.6 + (i % 10) * 0.12).toFixed(2)) },
      startId,
      endId,
      entryEdgeId: `custom-entry-${i}`,
      entryEdgeLabel: `ENTRY_LBL_${i}`,
      customRejectLabel: i % 4 === 0 ? `MY_CUSTOM_REJ_${i}` : undefined,
      steps,
    });
  }
  return cases;
}

function buildGraphFromCase(c, rng, shouldShuffle) {
  const nodes = [
    { id: c.startId, kind: 'start', name: `Start-${c.id}`, position: { x: 40, y: 120 } },
    ...c.steps.map((s, idx) => {
      const node = {
        id: s.id,
        kind: s.stepType,
        name: s.name,
        position: { x: 240 + idx * 220, y: 120 + (idx % 2) * 60 },
        agentId: s.agentId,
        promptTemplate: s.promptTemplate,
      };
      if (s.bindingMode !== undefined) node.bindingMode = s.bindingMode;
      if (s.roleSlot !== undefined) node.roleSlot = s.roleSlot;
      if (s.modelOverride !== undefined) node.modelOverride = s.modelOverride;
      if (s.reasoningEffortOverride !== undefined) node.reasoningEffortOverride = s.reasoningEffortOverride;
      if (s.systemPromptOverride !== undefined) node.systemPromptOverride = s.systemPromptOverride;
      if (s.timeoutSec !== undefined) node.timeoutSec = s.timeoutSec;
      if (s.testCommand !== undefined) node.testCommand = s.testCommand;
      if (s.readOnly === true) node.readOnly = true;
      if (s.strictReadOnly === true) node.strictReadOnly = true;
      if (s.onFailure !== undefined) node.onFailure = s.onFailure;
      if (s.approvePattern !== undefined) node.approvePattern = s.approvePattern;
      if (s.rejectPattern !== undefined) node.rejectPattern = s.rejectPattern;
      if (s.auditFormatRetryLimit !== undefined) node.auditFormatRetryLimit = s.auditFormatRetryLimit;
      if (s.maxRounds !== undefined) node.maxRounds = s.maxRounds;
      return node;
    }),
    { id: c.endId, kind: 'end', name: `End-${c.id}`, position: { x: 240 + c.steps.length * 220, y: 120 } },
  ];

  const edges = [
    {
      id: c.entryEdgeId,
      source: c.startId,
      sourcePort: 'out',
      target: c.steps[0].id,
      targetPort: 'in',
      label: c.entryEdgeLabel,
    },
  ];
  c.steps.forEach((s, idx) => {
    const nextId = idx + 1 < c.steps.length ? c.steps[idx + 1].id : c.endId;
    const isAudit = s.stepType === 'audit';
    edges.push({
      id: `fwd-${c.id}-${idx}`,
      source: s.id,
      sourcePort: isAudit ? 'approve' : 'out',
      target: nextId,
      targetPort: 'in',
      ...(isAudit ? { label: `OK_EDGE_${idx}` } : {}),
    });
    if (s.loopTargetStepId) {
      edges.push({
        id: `rej-${c.id}-${idx}`,
        source: s.id,
        sourcePort: 'reject',
        target: s.loopTargetStepId,
        targetPort: 'in',
        maxRounds: s.maxRounds,
        ...(c.customRejectLabel ? { label: c.customRejectLabel } : {}),
      });
    }
  });

  return {
    schemaVersion: 1,
    viewport: c.viewport,
    nodes: shouldShuffle ? shuffle(nodes, rng) : nodes,
    edges: shouldShuffle ? shuffle(edges, rng) : edges,
  };
}

function makeBaseValidGraph() {
  return {
    schemaVersion: 1,
    viewport: { x: 10, y: 10, zoom: 1.1 },
    nodes: [
      { id: '__start__', kind: 'start', name: 'Start', position: { x: 0, y: 0 } },
      { id: 'w1', kind: 'work', name: 'Work', position: { x: 200, y: 0 }, agentId: 'a1', bindingMode: 'fixed', promptTemplate: 'SECRET_TOKEN_PROMPT {{input}}' },
      { id: 'a1', kind: 'audit', name: 'Audit', position: { x: 400, y: 0 }, agentId: 'a2', bindingMode: 'fixed', promptTemplate: '{{prev_output}}', maxRounds: 2 },
      { id: '__end__', kind: 'end', name: 'End', position: { x: 600, y: 0 } },
    ],
    edges: [
      { id: 'e0', source: '__start__', sourcePort: 'out', target: 'w1', targetPort: 'in', label: 'ENTRY' },
      { id: 'e1', source: 'w1', sourcePort: 'out', target: 'a1', targetPort: 'in' },
      { id: 'e2', source: 'a1', sourcePort: 'approve', target: '__end__', targetPort: 'in' },
      { id: 'e3', source: 'a1', sourcePort: 'reject', target: 'w1', targetPort: 'in', maxRounds: 2 },
    ],
  };
}

function makeInvalidCorpus() {
  const g = () => structuredClone(makeBaseValidGraph());
  const cases = [];
  const add = (id, fn, matchRe) => cases.push({ id, build: fn, matchRe });

  add('bad-bindingMode-fixd', () => { const x = g(); x.nodes[1].bindingMode = 'fixd'; return { type: 'compile', graph: x }; }, /bindingMode/);
  add('bad-bindingMode-empty', () => { const x = g(); x.nodes[1].bindingMode = ''; return { type: 'compile', graph: x }; }, /bindingMode/);
  add('bad-bindingMode-num', () => { const x = g(); x.nodes[1].bindingMode = 123; return { type: 'compile', graph: x }; }, /bindingMode/);
  add('bad-bindingMode-null', () => { const x = g(); x.nodes[1].bindingMode = null; return { type: 'compile', graph: x }; }, /bindingMode/);
  add('bad-onFailure-wait_human', () => { const x = g(); x.nodes[1].onFailure = 'wait_human'; return { type: 'compile', graph: x }; }, /onFailure/);
  add('bad-onFailure-loop', () => { const x = g(); x.nodes[2].onFailure = 'loop'; return { type: 'compile', graph: x }; }, /onFailure/);
  add('bad-onFailure-empty', () => { const x = g(); x.nodes[1].onFailure = ''; return { type: 'compile', graph: x }; }, /onFailure/);
  add('bad-readOnly-str', () => { const x = g(); x.nodes[2].readOnly = 'true'; return { type: 'compile', graph: x }; }, /readOnly/);
  add('bad-strictReadOnly-num', () => { const x = g(); x.nodes[2].strictReadOnly = 1; return { type: 'compile', graph: x }; }, /strictReadOnly/);
  add('bad-timeout-low', () => { const x = g(); x.nodes[1].timeoutSec = 5; return { type: 'compile', graph: x }; }, /timeoutSec/);
  add('bad-timeout-high', () => { const x = g(); x.nodes[1].timeoutSec = 4000; return { type: 'compile', graph: x }; }, /timeoutSec/);
  add('bad-timeout-float', () => { const x = g(); x.nodes[1].timeoutSec = 120.5; return { type: 'compile', graph: x }; }, /timeoutSec/);
  add('bad-maxRounds-zero', () => { const x = g(); x.edges[3].maxRounds = 0; x.nodes[2].maxRounds = 0; return { type: 'compile', graph: x }; }, /maxRounds/);
  add('bad-maxRounds-eleven', () => { const x = g(); x.edges[3].maxRounds = 11; x.nodes[2].maxRounds = 11; return { type: 'compile', graph: x }; }, /maxRounds/);
  add('bad-maxRounds-float', () => { const x = g(); x.edges[3].maxRounds = 2.5; x.nodes[2].maxRounds = 2.5; return { type: 'compile', graph: x }; }, /maxRounds/);
  add('bad-retryLimit-neg', () => { const x = g(); x.nodes[2].auditFormatRetryLimit = -1; return { type: 'compile', graph: x }; }, /auditFormatRetryLimit/);
  add('bad-modelOverride-num', () => { const x = g(); x.nodes[1].modelOverride = 99; return { type: 'compile', graph: x }; }, /modelOverride/);
  add('bad-testCommand-arr', () => { const x = g(); x.nodes[1].testCommand = ['npm']; return { type: 'compile', graph: x }; }, /testCommand/);
  add('bad-approvePattern-regex', () => { const x = g(); x.nodes[2].approvePattern = '[unclosed'; return { type: 'compile', graph: x }; }, /approvePattern/);
  add('bad-rejectPattern-regex', () => { const x = g(); x.nodes[2].rejectPattern = '(abc'; return { type: 'compile', graph: x }; }, /rejectPattern/);
  add('bad-viewport-zoom', () => { const x = g(); x.viewport = { x: 0, y: 0, zoom: 0 }; return { type: 'compile', graph: x }; }, /viewport/);
  add('dup-node-id', () => { const x = g(); x.nodes.push({ ...x.nodes[1] }); return { type: 'compile', graph: x }; }, /重复/);
  add('dup-edge-id', () => { const x = g(); x.edges.push({ ...x.edges[0] }); return { type: 'compile', graph: x }; }, /重复/);
  add('reserved-id-hub', () => { const x = g(); x.nodes[1].id = 'hub'; x.edges.forEach((e) => { if (e.source === 'w1') e.source = 'hub'; if (e.target === 'w1') e.target = 'hub'; }); return { type: 'compile', graph: x }; }, /保留/);
  add('reserved-id-auditor-fix', () => { const x = g(); x.nodes[1].id = 'auditor-fix'; x.edges.forEach((e) => { if (e.source === 'w1') e.source = 'auditor-fix'; if (e.target === 'w1') e.target = 'auditor-fix'; }); return { type: 'compile', graph: x }; }, /保留/);
  add('port-work-reject', () => { const x = g(); x.edges.push({ id: 'er', source: 'w1', sourcePort: 'reject', target: 'w1', targetPort: 'in', maxRounds: 2 }); return { type: 'compile', graph: x }; }, /out/);
  add('port-audit-out', () => { const x = g(); x.edges[2].sourcePort = 'out'; return { type: 'compile', graph: x }; }, /approve/);
  add('port-start-incoming', () => { const x = g(); x.edges.push({ id: 'es', source: 'w1', sourcePort: 'out', target: '__start__', targetPort: 'in' }); return { type: 'compile', graph: x }; }, /入边|多条/);
  add('port-end-outgoing', () => { const x = g(); x.edges.push({ id: 'ee', source: '__end__', sourcePort: 'out', target: 'w1', targetPort: 'in' }); return { type: 'compile', graph: x }; }, /出边/);
  add('dangling-edge', () => { const x = g(); x.edges.push({ id: 'ed', source: 'w1', sourcePort: 'out', target: 'ghost', targetPort: 'in' }); return { type: 'compile', graph: x }; }, /悬空/);
  add('unreachable-node', () => { const x = g(); x.nodes.push({ id: 'orphan', kind: 'work', name: 'Orphan', position: { x: 0, y: 90 }, agentId: 'a1', promptTemplate: 'x' }); return { type: 'compile', graph: x }; }, /不可达|孤立/);
  add('illegal-branch', () => { const x = g(); x.edges.push({ id: 'ef', source: 'w1', sourcePort: 'out', target: '__end__', targetPort: 'in' }); return { type: 'compile', graph: x }; }, /多条出边/);
  add('forward-cycle', () => { const x = g(); x.edges[2].target = 'w1'; return { type: 'compile', graph: x }; }, /环路|无法到达|汇入/);
  add('unknown-node-kind', () => { const x = g(); x.nodes[1].kind = 'unknown_kind'; return { type: 'compile', graph: x }; }, /未知节点类型|kind|node/);
  add('human-gate-strict-readonly', () => { const x = g(); x.nodes.splice(2, 0, { id: 'hg_bad', kind: 'human_gate', name: 'HG', position: { x: 300, y: 0 }, strictReadOnly: true }); return { type: 'compile', graph: x }; }, /strictReadOnly|human_gate/);
  add('human-gate-onfailure-continue', () => { const x = g(); x.nodes.splice(2, 0, { id: 'hg_bad2', kind: 'human_gate', name: 'HG', position: { x: 300, y: 0 }, onFailure: 'continue' }); return { type: 'compile', graph: x }; }, /onFailure|human_gate/);
  add('human-gate-budget-conflict', () => {
    const x = g();
    x.nodes.push({ id: 'hg_c', kind: 'human_gate', name: 'HG', position: { x: 500, y: 0 }, maxRounds: 4 });
    x.edges[2].target = 'hg_c';
    x.edges.push({ id: 'hg_fwd', source: 'hg_c', sourcePort: 'approve', target: '__end__', targetPort: 'in' });
    x.edges.push({ id: 'hg_rej', source: 'hg_c', sourcePort: 'reject', target: 'w1', targetPort: 'in', maxRounds: 4 });
    return { type: 'compile', graph: x };
  }, /冲突|预算|maxRounds/);
  add('non-lossless-work-loop', () => ({ type: 'decompile', steps: [{ id: 'w1', name: 'W', agentId: 'a1', stepType: 'work', promptTemplate: 'x', loopTargetStepId: 'w1', maxRounds: 2 }] }), /audit|非审计/);
  add('conflict-budget', () => ({ type: 'compile', graph: g(), defaultMaxRounds: 4 }), /冲突/);
  add('raw-pipeline-bad-binding', () => ({ type: 'rawPipeline', payload: { id: 'x', name: 'x', steps: [{ id: 'w1', name: 'w', agentId: 'a1', stepType: 'work', bindingMode: 'fixd', promptTemplate: 'x' }] } }), /bindingMode/);

  return cases;
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comb-b1-corpus-'));
try {
  const wgBundle = path.join(tmpDir, 'wg.cjs');
  const peBundle = path.join(tmpDir, 'pe.cjs');
  esbuild.buildSync({ entryPoints: [path.join(rootDir, 'src', 'workflow-graph.ts')], platform: 'node', format: 'cjs', bundle: true, outfile: wgBundle });
  esbuild.buildSync({ entryPoints: [path.join(rootDir, 'src', 'pipeline-engine.ts')], platform: 'node', format: 'cjs', bundle: true, outfile: peBundle });
  const wg = reqMod(wgBundle);
  const pe = reqMod(peBundle);

  const validCases = makeValidCorpus(SEED);
  validCases.forEach((c, origIdx) => {
    c.origIdx = origIdx;
  });
  const invalidCases = makeInvalidCorpus();
  const filteredValid = HAS_REPLAY_FLAG ? validCases.filter((c) => c.id === REPLAY_ID) : validCases;
  const filteredInvalid = HAS_REPLAY_FLAG ? invalidCases.filter((c) => c.id === REPLAY_ID) : invalidCases;
  if (HAS_REPLAY_FLAG && filteredValid.length + filteredInvalid.length === 0) {
    console.error(`FAIL unknown replay caseId: ${REPLAY_ID} (seed=${SEED})`);
    process.exit(1);
  }

  let validPassed = 0;
  let altChainsPassed = 0;
  for (const c of filteredValid) {
    const origIdx = c.origIdx;
    const caseRng = mulberry32((SEED ^ Math.imul(origIdx + 1, 0x9e3779b1)) >>> 0);
    const gShuffled = buildGraphFromCase(c, caseRng, true);
    const compiled = wg.compileWorkflowGraphToSteps(gShuffled, { defaultMaxRounds: c.defaultMaxRounds });
    if (!compiled.valid) {
      console.error(`FAIL valid case ${c.id} (seed=${SEED}, idx=${origIdx}). Replay: node tests/workflow-graph-corpus.test.mjs --seed ${SEED} --replay ${c.id}`);
      console.error('Errors:', compiled.errors);
      if (argv.includes('--minimize') || HAS_REPLAY_FLAG) {
        const minG = minimizeFailingGraph(gShuffled, (trial) => !wg.compileWorkflowGraphToSteps(trial, { defaultMaxRounds: c.defaultMaxRounds }).valid);
        console.error('Minimized real failure graph nodes:', minG.nodes.map((n) => `${n.id}:${n.kind}`));
      }
      process.exit(1);
    }
    const diffs = formatStructuralDiff(c.steps, compiled.steps);
    if (diffs.length > 0) {
      console.error(`FAIL structural diff on ${c.id} (seed=${SEED}, idx=${origIdx}). Replay: node tests/workflow-graph-corpus.test.mjs --seed ${SEED} --replay ${c.id}`);
      console.error(diffs.join('\n'));
      process.exit(1);
    }

    // Round-trip via syncWorkflowGraphFromSteps preserving custom start/end IDs, viewport, entry edge ID & label
    const syncedNoop = wg.syncWorkflowGraphFromSteps(compiled.steps, compiled.graph, c.defaultMaxRounds);
    assert.equal(syncedNoop.valid, true, `syncNoop failed on ${c.id}`);
    assert.equal(syncedNoop.graph.nodes.find((n) => n.kind === 'start').id, c.startId);
    assert.equal(syncedNoop.graph.nodes.find((n) => n.kind === 'end').id, c.endId);
    assert.deepEqual(syncedNoop.graph.viewport, c.viewport);
    const entryEdge = syncedNoop.graph.edges.find((e) => e.source === c.startId);
    assert.equal(entryEdge.id, c.entryEdgeId, `${c.id} lost custom entry edge ID`);
    assert.equal(entryEdge.label, c.entryEdgeLabel, `${c.id} lost custom entry edge label`);
    if (c.customRejectLabel) {
      const rejEdge = syncedNoop.graph.edges.find((e) => e.sourcePort === 'reject');
      if (rejEdge) assert.equal(rejEdge.label, c.customRejectLabel, `${c.id} lost custom reject label`);
    }

    // Alternating edit chain on every 5th case (by original index so --replay matches full run identically)
    const runAltChain = origIdx % 5 === 0;
    const insertedId = runAltChain ? `ins_${origIdx}` : null;
    if (runAltChain) {
      const editedSteps = structuredClone(compiled.steps);
      editedSteps[0].promptTemplate = `UPDATED_PROMPT_${c.id} {{input}}`;
      const sPrompt = wg.syncWorkflowGraphFromSteps(editedSteps, syncedNoop.graph, c.defaultMaxRounds);
      assert.equal(sPrompt.valid, true);
      assert.equal(sPrompt.graph.edges.find((e) => e.source === c.startId).id, c.entryEdgeId);

      // Insert a new notify node right before end
      const inserted = [...editedSteps, { id: insertedId, name: 'Inserted', stepType: 'notify', agentId: 'a-ins', bindingMode: 'fixed', promptTemplate: 'INS {{prev_output}}' }];
      const sIns = wg.syncWorkflowGraphFromSteps(inserted, sPrompt.graph, c.defaultMaxRounds);
      assert.equal(sIns.valid, true);
      assert.equal(new Set(sIns.graph.edges.map((e) => e.id)).size, sIns.graph.edges.length, 'Inserted edge IDs must be unique');

      // Delete inserted node -> edge returns to original topology cleanly without residual edges
      const sDel = wg.syncWorkflowGraphFromSteps(editedSteps, sIns.graph, c.defaultMaxRounds);
      assert.equal(sDel.valid, true);
      assert.ok(!sDel.graph.nodes.some((n) => n.id === insertedId), 'Deleted node must not remain');
      assert.ok(!sDel.graph.edges.some((e) => e.source === insertedId || e.target === insertedId), 'Deleted edges must not remain');
      assert.equal(sDel.graph.edges.find((e) => e.source === c.startId).label, c.entryEdgeLabel);

      // Budget sync on loop cases
      if (sDel.graph.edges.some((e) => e.sourcePort === 'reject')) {
        const nextBudget = c.defaultMaxRounds === 10 ? 2 : c.defaultMaxRounds + 1;
        const bSync = wg.syncWorkflowGraphBudget(sDel.graph, nextBudget);
        assert.equal(bSync.valid, true);
        const rej = bSync.graph.edges.find((e) => e.sourcePort === 'reject');
        assert.equal(rej.maxRounds, nextBudget);
        if (c.customRejectLabel) assert.equal(rej.label, c.customRejectLabel, 'Custom reject label must survive budget sync');
      }
      altChainsPassed++;
    }
    if (HAS_REPLAY_FLAG || PRINT_DIGESTS) {
      const digest = crypto
        .createHash('sha256')
        .update(JSON.stringify({ id: c.id, origIdx, gShuffled, steps: compiled.steps, runAltChain, insertedId }))
        .digest('hex')
        .slice(0, 16);
      console.log(`[corpus] DIGEST ${c.id} idx=${origIdx} alt=${runAltChain} inserted=${insertedId || 'none'} sha256=${digest}`);
    }
    validPassed++;
  }

  // Invalid counterexamples (37 cases)
  let invalidPassed = 0;
  for (const ic of filteredInvalid) {
    const spec = ic.build();
    let errs = [];
    if (spec.type === 'compile') {
      const r = wg.compileWorkflowGraphToSteps(spec.graph, { defaultMaxRounds: spec.defaultMaxRounds });
      assert.equal(r.valid, false, `Invalid case ${ic.id} unexpectedly passed compile`);
      errs = r.errors;
    } else if (spec.type === 'decompile') {
      const r = wg.decompileStepsToWorkflowGraph({ steps: spec.steps });
      assert.equal(r.valid, false, `Invalid case ${ic.id} unexpectedly passed decompile`);
      errs = r.errors;
    } else if (spec.type === 'rawPipeline') {
      errs = pe.validateRawPipelineInput(spec.payload);
      assert.ok(errs.length > 0, `Invalid case ${ic.id} unexpectedly passed validateRawPipelineInput`);
    }
    const joined = errs.join(' | ');
    assert.match(joined, ic.matchRe, `Invalid case ${ic.id} error mismatch: ${joined}`);
    invalidPassed++;
  }

  // Dual-input sensitive prompt diff redaction check
  if (!REPLAY_ID) {
    const dg = makeBaseValidGraph();
    const cBase = wg.compileWorkflowGraphToSteps(dg);
    const tampered = structuredClone(cBase.steps);
    tampered[0].promptTemplate = 'ULTRA_SECRET_BODY_DO_NOT_ECHO';
    const eq = wg.arePipelineStepsSemanticallyEqual(cBase.steps, tampered);
    assert.equal(eq.equal, false);
    assert.ok(!eq.diffs.join(' ').includes('ULTRA_SECRET_BODY_DO_NOT_ECHO'), 'Diff must NOT echo sensitive prompt body');
  }

  // Minimizer self-test (Bonus #1)
  if (RUN_MINIMIZER_DEMO) {
    const big = {
      schemaVersion: 1,
      nodes: [
        { id: '__start__', kind: 'start', name: 'S', position: { x: 0, y: 0 } },
        ...Array.from({ length: 8 }, (_, k) => ({
          id: `n${k}`,
          kind: 'work',
          name: `N${k}`,
          position: { x: (k + 1) * 180, y: 0 },
          agentId: 'a1',
          bindingMode: k === 5 ? 'fixd' : 'fixed',
          promptTemplate: 'ok',
        })),
        { id: '__end__', kind: 'end', name: 'E', position: { x: 1800, y: 0 } },
      ],
      edges: [
        { id: 'me0', source: '__start__', sourcePort: 'out', target: 'n0', targetPort: 'in' },
        ...Array.from({ length: 7 }, (_, k) => ({
          id: `me${k + 1}`,
          source: `n${k}`,
          sourcePort: 'out',
          target: `n${k + 1}`,
          targetPort: 'in',
        })),
        { id: 'me8', source: 'n7', sourcePort: 'out', target: '__end__', targetPort: 'in' },
      ],
    };
    const minimized = minimizeFailingGraph(big, (trial) => {
      const r = wg.compileWorkflowGraphToSteps(trial);
      return !r.valid && r.errors.some((e) => e.includes('bindingMode'));
    });
    const minExecCount = minimized.nodes.filter((n) => n.kind !== 'start' && n.kind !== 'end').length;
    assert.equal(minExecCount, 1, `Minimizer should shrink 8-node fault to 1 node, got ${minExecCount}`);
    console.log(`[corpus] PASS minimizer-demo (synthetic 8-node fault -> ${minExecCount} exec node n5)`);
  }

  // P2.1-B2: Agentless human_gate valid lossless round-trip check
  if (!REPLAY_ID) {
    const hgSteps = [
      { id: 'w1', name: 'Work', stepType: 'work', agentId: 'a1', bindingMode: 'fixed', promptTemplate: '{{input}}' },
      { id: 'a1', name: 'Audit', stepType: 'audit', agentId: 'a2', bindingMode: 'fixed', promptTemplate: '{{prev_output}}', loopTargetStepId: 'w1', maxRounds: 3 },
      { id: 'hg1', name: 'Confirm', stepType: 'human_gate', promptTemplate: '', loopTargetStepId: 'w1', maxRounds: 3 },
      { id: 'n1', name: 'Notify', stepType: 'notify', agentId: 'a1', bindingMode: 'fixed', promptTemplate: '{{prev_output}}' },
    ];
    const hgDec = wg.decompileStepsToWorkflowGraph({ steps: hgSteps, defaultMaxRounds: 3 });
    assert.equal(hgDec.valid, true, `human_gate decompile failed: ${hgDec.errors.join('; ')}`);
    const hgComp = wg.compileWorkflowGraphToSteps(hgDec.graph, { defaultMaxRounds: 3 });
    assert.equal(hgComp.valid, true, `human_gate compile failed: ${hgComp.errors.join('; ')}`);
    assert.equal(hgComp.steps.length, 4);
    assert.equal(hgComp.steps[2].stepType, 'human_gate');
    assert.equal(hgComp.steps[2].loopTargetStepId, 'w1');
    assert.equal(hgComp.steps[2].maxRounds, 3);
    console.log('[corpus] PASS human_gate agentless round-trip (coexisting audit+human_gate shared budget)');
  }

  // Bounded performance benchmark (Bonus #2)
  if (!REPLAY_ID) {
    const perfRows = [];
    for (const len of [5, 20, 50, 100]) {
      const steps = Array.from({ length: len }, (_, k) => ({
        id: `p_${k}`,
        name: `Perf Step ${k}`,
        stepType: k === len - 1 ? 'audit' : 'work',
        agentId: 'a1',
        bindingMode: 'fixed',
        promptTemplate: `STEP_${k} {{input}} {{prev_output}}`,
        ...(k === len - 1 ? { loopTargetStepId: 'p_0', maxRounds: 3 } : {}),
      }));
      const t0 = performance.now();
      const dec = wg.decompileStepsToWorkflowGraph({ steps, defaultMaxRounds: 3 });
      const t1 = performance.now();
      assert.equal(dec.valid, true);
      const comp = wg.compileWorkflowGraphToSteps(dec.graph, { defaultMaxRounds: 3 });
      const t2 = performance.now();
      assert.equal(comp.valid, true);
      const json = JSON.stringify(dec.graph);
      const t3 = performance.now();
      const row = {
        nodes: len,
        decompileMs: Number((t1 - t0).toFixed(2)),
        compileMs: Number((t2 - t1).toFixed(2)),
        serializeMs: Number((t3 - t2).toFixed(2)),
        bytes: Buffer.byteLength(json, 'utf8'),
      };
      perfRows.push(row);
      assert.ok(row.compileMs < 500 && row.decompileMs < 500, `Unexpected slow graph compilation: ${JSON.stringify(row)}`);
    }
    console.log('[corpus] PERF benchmark:', JSON.stringify(perfRows));
  }

  console.log(`[corpus] PASS seed=${SEED} valid=${validPassed}/${filteredValid.length} alternatingChains=${altChainsPassed} invalid=${invalidPassed}/${filteredInvalid.length}`);
} finally {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors
  }
}
