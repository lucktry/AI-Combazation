/* ==========================================================================
   AI Combazation P2.1-D — Native HTML+SVG 3-Pane Workflow Canvas Editor
   Zero external dependencies. Keeps legacy openPipelineEditorModal intact.
   Supports:
    - Original offline anime AI persona avatars + custom local PNG/JPG/WebP upload/reset
    - Pointer-based drag & drop from sidebar (pointer-accurate drop, node replacement,
      floating avatar ghost, Escape/invalid cancel, drop bounce, reduced motion)
    - Blank-area panning, pointer-anchored wheel zoom (50%-200%), 20px grid snap,
      and +-8px alignment helper lines
    - Concise 1366x768 layout with collapsible right inspector & live HTTP 200 validation
   ========================================================================== */
(function () {
  'use strict';

  const GRID_SIZE = 20;
  const SNAP_THRESHOLD = 8;
  const NODE_W = 196;
  const NODE_H = 82;
  const ENDPOINT_W = 110;
  const ENDPOINT_H = 50;

  const KIND_META = {
    start: { label: '开始', sub: '任务入口', badge: 'badge-muted', color: 'var(--text-subtle)' },
    work: { label: 'AI 做事', sub: '写代码 / 出方案 / 写文档', badge: 'badge-primary', color: 'var(--primary)' },
    audit: { label: 'AI 找茬复验', sub: '检查结果，不通过自动打回', badge: 'badge-purple', color: 'var(--purple)' },
    human_gate: { label: '等我点头确认', sub: '暂停等你批准再继续', badge: 'badge-warning', color: 'var(--warning)' },
    notify: { label: '汇总交付', sub: '整理最终结论', badge: 'badge-success', color: 'var(--success)' },
    end: { label: '结束', sub: '完成交付', badge: 'badge-muted', color: 'var(--text-subtle)' },
  };

  const DEFAULT_ROLE_LABELS = {
    developer: '开发工程师',
    auditor: '代码审计员',
    architect: '架构师',
    coordinator: '统筹师',
    reviewer: '复审员',
  };

  const QUICK_TASK_CHIPS = [
    {
      label: '写代码 / 改文件',
      kind: 'work',
      template: '请根据任务需求完成代码编写或修改，并简要说明改了什么：\n{{input}}\n{{#if last_audit}}\n需要修正的问题：\n{{last_audit}}\n{{/if}}',
    },
    {
      label: '查问题 / 找 Bug',
      kind: 'audit',
      template: '请认真检查上一环节的结果和改动，指出问题并给出结论（首行输出 [VERDICT: APPROVE] 或 [VERDICT: REJECT]）：\n{{prev_output}}',
    },
    {
      label: '出方案 / 拆需求',
      kind: 'work',
      template: '请帮我分析需求，给出清晰的执行方案和步骤：\n{{input}}',
    },
    {
      label: '做总结 / 写汇报',
      kind: 'notify',
      template: '请把前面所有步骤的结果整理成一份通俗易懂的最终汇报：\n{{prev_output}}',
    },
  ];

  function esc(v) {
    return String(v ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function snapGrid(v) {
    return Math.max(20, Math.round(v / GRID_SIZE) * GRID_SIZE);
  }

  function nodeDims(node) {
    if (node && (node.kind === 'start' || node.kind === 'end')) {
      return { w: ENDPOINT_W, h: ENDPOINT_H };
    }
    return { w: NODE_W, h: NODE_H };
  }

  function avatarHtml(agent, size = 32, extraClass = '', interactive = false) {
    if (window.aiAvatars && typeof window.aiAvatars.renderAvatarHtml === 'function') {
      return window.aiAvatars.renderAvatarHtml(agent, { size, className: extraClass, interactive });
    }
    const initials = esc(String(agent?.name || 'AI').slice(0, 2));
    return `<span class="ai-avatar-wrap ${extraClass}" style="width:${size}px;height:${size}px;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;">${initials}</span>`;
  }

  function makeDefaultGraphFromAgents(preset, agents) {
    const dev = agents.find((a) => a.adapter === 'cli' && a.config?.cliPreset === 'dsh') || agents[0];
    const aud = agents.find((a) => a.adapter === 'cli' && a.config?.cliPreset === 'codex') || agents[1] || agents[0];
    const relay = agents.find((a) => a.adapter === 'file_relay') || aud || dev;
    const devId = dev?.id || '';
    const audId = aud?.id || devId;
    const relayId = relay?.id || devId;

    if (preset === 'blank') {
      return {
        name: '空白画布工作流',
        purpose: 'custom',
        defaultMaxRounds: 3,
        graph: {
          schemaVersion: 1,
          viewport: { x: 0, y: 0, zoom: 1 },
          nodes: [
            { id: '__start__', kind: 'start', name: '开始', position: { x: 60, y: 180 } },
            { id: '__end__', kind: 'end', name: '交付完成', position: { x: 600, y: 180 } },
          ],
          edges: [],
        },
      };
    }

    if (preset === 'file_relay_pair') {
      return {
        name: '跨客户端共享文件接力',
        purpose: 'custom',
        defaultMaxRounds: 3,
        graph: {
          schemaVersion: 1,
          viewport: { x: 0, y: 0, zoom: 1 },
          nodes: [
            { id: '__start__', kind: 'start', name: '开始', position: { x: 40, y: 160 } },
            { id: 'dev', kind: 'work', name: '执行开发', position: { x: 220, y: 160 }, agentId: devId, bindingMode: devId ? 'fixed' : 'role', roleSlot: 'developer', promptTemplate: '请完成任务并说明改动摘要：\n{{input}}' },
            { id: 'review', kind: 'audit', name: '复验审查', position: { x: 480, y: 160 }, agentId: relayId, bindingMode: relayId ? 'fixed' : 'role', roleSlot: 'auditor', maxRounds: 3, promptTemplate: '请审查改动并在首行输出 [VERDICT: APPROVE] 或 [VERDICT: REJECT]：\n{{prev_output}}' },
            { id: '__end__', kind: 'end', name: '验收通过', position: { x: 740, y: 160 } },
          ],
          edges: [
            { id: 'e0', source: '__start__', sourcePort: 'out', target: 'dev', targetPort: 'in' },
            { id: 'e1', source: 'dev', sourcePort: 'out', target: 'review', targetPort: 'in', label: '共享文件交接' },
            { id: 'e2', source: 'review', sourcePort: 'approve', target: '__end__', targetPort: 'in', label: '通过' },
            { id: 'e3', source: 'review', sourcePort: 'reject', target: 'dev', targetPort: 'in', maxRounds: 3, label: '退回修改' },
          ],
        },
      };
    }

    if (preset === 'dev_audit_gate') {
      return {
        name: '开发 → 复验 → 人工确认 → 交付',
        purpose: 'code_dev',
        defaultMaxRounds: 3,
        graph: {
          schemaVersion: 1,
          viewport: { x: 0, y: 0, zoom: 1 },
          nodes: [
            { id: '__start__', kind: 'start', name: '开始', position: { x: 40, y: 160 } },
            { id: 'dev', kind: 'work', name: '开发实现', position: { x: 200, y: 160 }, agentId: devId, bindingMode: 'role', roleSlot: 'developer', promptTemplate: '需求：\n{{input}}\n{{#if last_audit}}\n退回意见：\n{{last_audit}}\n{{/if}}' },
            { id: 'audit', kind: 'audit', name: '复验审计', position: { x: 440, y: 160 }, agentId: audId, bindingMode: 'role', roleSlot: 'auditor', maxRounds: 3, promptTemplate: '请审查改动，首行输出 [VERDICT: APPROVE] 或 [VERDICT: REJECT]：\n{{prev_output}}' },
            { id: 'gate', kind: 'human_gate', name: '人工批准', position: { x: 680, y: 160 }, maxRounds: 3, promptTemplate: '确认成果与验收结论后批准交付' },
            { id: '__end__', kind: 'end', name: '交付完成', position: { x: 920, y: 160 } },
          ],
          edges: [
            { id: 'e0', source: '__start__', sourcePort: 'out', target: 'dev', targetPort: 'in' },
            { id: 'e1', source: 'dev', sourcePort: 'out', target: 'audit', targetPort: 'in', label: '交付审查' },
            { id: 'e2', source: 'audit', sourcePort: 'approve', target: 'gate', targetPort: 'in', label: '提交人工' },
            { id: 'e3', source: 'audit', sourcePort: 'reject', target: 'dev', targetPort: 'in', maxRounds: 3, label: '退回修改' },
            { id: 'e4', source: 'gate', sourcePort: 'approve', target: '__end__', targetPort: 'in', label: '批准交付' },
            { id: 'e5', source: 'gate', sourcePort: 'reject', target: 'dev', targetPort: 'in', maxRounds: 3, label: '人工退回' },
          ],
        },
      };
    }

    // Default: dev_audit
    return {
      name: '双 AI 开发与复验',
      purpose: 'code_dev',
      defaultMaxRounds: 3,
      graph: {
        schemaVersion: 1,
        viewport: { x: 0, y: 0, zoom: 1 },
        nodes: [
          { id: '__start__', kind: 'start', name: '开始', position: { x: 40, y: 160 } },
          { id: 'dev', kind: 'work', name: '开发实现', position: { x: 220, y: 160 }, agentId: devId, bindingMode: 'role', roleSlot: 'developer', promptTemplate: '需求：\n{{input}}\n{{#if last_audit}}\n返工意见：\n{{last_audit}}\n{{/if}}' },
          { id: 'audit', kind: 'audit', name: '复验审计', position: { x: 480, y: 160 }, agentId: audId, bindingMode: 'role', roleSlot: 'auditor', maxRounds: 3, promptTemplate: '请审查以下改动，首行必须输出 [VERDICT: APPROVE] 或 [VERDICT: REJECT]：\n{{prev_output}}' },
          { id: '__end__', kind: 'end', name: '通过交付', position: { x: 740, y: 160 } },
        ],
        edges: [
          { id: 'e0', source: '__start__', sourcePort: 'out', target: 'dev', targetPort: 'in' },
          { id: 'e1', source: 'dev', sourcePort: 'out', target: 'audit', targetPort: 'in', label: '交付复验' },
          { id: 'e2', source: 'audit', sourcePort: 'approve', target: '__end__', targetPort: 'in', label: '通过' },
          { id: 'e3', source: 'audit', sourcePort: 'reject', target: 'dev', targetPort: 'in', maxRounds: 3, label: '退回修改' },
        ],
      },
    };
  }

  function createController(opts) {
    const { api, getAgents, getRoles, getDefaultRoles, toast, onSaved, onUseInHome, onAgentsChanged } = opts;
    let ctx = null;
    let validateTimer = null;
    let textHistoryTimer = null;
    let pendingTextHistoryKey = null;
    let dragState = null; // existing node move drag
    let panState = null; // blank-area pan
    let memberDrag = null; // pointer-based sidebar whole-card drag (member / role / step)
    let suppressNextClickUntil = 0;
    let lastNodeDraggedAt = 0;
    let isSaving = false;
    let globalListenersBound = false;

    function captureDocumentSnapshot() {
      if (!ctx) return null;
      const g = clone(ctx.graph || { schemaVersion: 1, nodes: [], edges: [] });
      delete g.viewport;
      return {
        name: String(ctx.name ?? ''),
        description: String(ctx.description ?? ''),
        purpose: String(ctx.purpose ?? 'custom'),
        defaultMaxRounds: Number(ctx.defaultMaxRounds) || 3,
        defaultAutoFinalFix: Boolean(ctx.defaultAutoFinalFix),
        defaultMaxFinalFixRounds: Number(ctx.defaultMaxFinalFixRounds) || 0,
        graph: g,
      };
    }

    function serializeDocumentSnapshot() {
      const snap = captureDocumentSnapshot();
      return snap ? JSON.stringify(snap) : '';
    }

    function isDirty() {
      return Boolean(ctx && serializeDocumentSnapshot() !== ctx.savedBaseline);
    }

    function updateDirtyIndicator() {
      const dirty = isDirty();
      const badge = document.getElementById('wfcDirtyBadge');
      if (badge) {
        badge.classList.toggle('hidden', !dirty);
      }
      const saveBtn = document.getElementById('wfcSaveBtn');
      if (saveBtn) {
        saveBtn.dataset.dirty = dirty ? '1' : '0';
      }
    }

    function updateToolbarControls() {
      const undoBtn = document.getElementById('wfcUndoBtn');
      const redoBtn = document.getElementById('wfcRedoBtn');
      const hasPendingText = Boolean(
        pendingTextHistoryKey &&
          ctx &&
          ctx.historyIdx >= 0 &&
          serializeDocumentSnapshot() !== ctx.history[ctx.historyIdx]?._sig
      );
      if (undoBtn) undoBtn.disabled = !ctx || (ctx.historyIdx <= 0 && !hasPendingText);
      if (redoBtn) redoBtn.disabled = !ctx || (ctx.historyIdx >= ctx.history.length - 1 && !hasPendingText);
    }

    function setSaveButtonsDisabled(disabled) {
      for (const id of ['wfcSaveBtn', 'wfcSaveAsBtn', 'wfcSaveAndUseBtn']) {
        const b = document.getElementById(id);
        if (b) {
          b.disabled = Boolean(disabled);
          if (disabled) b.setAttribute('aria-busy', 'true');
          else b.removeAttribute('aria-busy');
        }
      }
    }

    function pushHistory(opts = {}) {
      if (!ctx) return;
      if (!opts.skipFlush) {
        flushPendingHistory();
      }
      const snap = captureDocumentSnapshot();
      const sig = JSON.stringify(snap);
      if (ctx.historyIdx >= 0 && ctx.history[ctx.historyIdx]?._sig === sig) {
        updateDirtyIndicator();
        updateToolbarControls();
        return;
      }
      ctx.history = ctx.history.slice(0, ctx.historyIdx + 1);
      ctx.history.push({ ...snap, _sig: sig });
      if (ctx.history.length > 50) ctx.history.shift();
      ctx.historyIdx = ctx.history.length - 1;
      updateDirtyIndicator();
      updateToolbarControls();
    }

    function flushPendingHistory() {
      clearTimeout(textHistoryTimer);
      textHistoryTimer = null;
      if (!pendingTextHistoryKey || !ctx) {
        pendingTextHistoryKey = null;
        return;
      }
      pendingTextHistoryKey = null;
      pushHistory({ skipFlush: true });
    }

    function scheduleTextHistoryCommit(fieldKey) {
      if (!ctx) return;
      if (pendingTextHistoryKey && pendingTextHistoryKey !== fieldKey) {
        flushPendingHistory();
      }
      pendingTextHistoryKey = fieldKey;
      clearTimeout(textHistoryTimer);
      textHistoryTimer = setTimeout(() => {
        flushPendingHistory();
      }, 650);
      updateDirtyIndicator();
      updateToolbarControls();
    }

    function restoreHistoryEntry(entry) {
      if (!ctx || !entry) return;
      const keepViewport = clone(ctx.graph?.viewport || { x: 0, y: 0, zoom: 1 });
      ctx.graph = { ...clone(entry.graph), viewport: keepViewport };
      ctx.name = String(entry.name ?? '');
      ctx.description = String(entry.description ?? '');
      ctx.purpose = String(entry.purpose ?? 'custom');
      ctx.defaultMaxRounds = Number(entry.defaultMaxRounds) || 3;
      ctx.defaultAutoFinalFix = Boolean(entry.defaultAutoFinalFix);
      ctx.defaultMaxFinalFixRounds = Number(entry.defaultMaxFinalFixRounds) || 0;
      if (ctx.selectedNodeId && !getNode(ctx.selectedNodeId)) {
        ctx.selectedNodeId = null;
      }
      if (ctx.selectedEdgeId && !getEdge(ctx.selectedEdgeId)) {
        ctx.selectedEdgeId = null;
      }
    }

    function scheduleValidate() {
      clearTimeout(validateTimer);
      validateTimer = setTimeout(async () => {
        if (!ctx) return;
        const execCount = (ctx.graph.nodes || []).filter((n) => n.kind !== 'start' && n.kind !== 'end').length;
        try {
          const res = await api('/api/pipelines/validate', {
            method: 'POST',
            body: JSON.stringify({
              id: ctx.id,
              name: (ctx.name || '').trim() || '未命名草稿',
              purpose: ctx.purpose || 'custom',
              graph: ctx.graph,
              defaultMaxRounds: Number(ctx.defaultMaxRounds) || 3,
              defaultAutoFinalFix: Boolean(ctx.defaultAutoFinalFix),
              defaultMaxFinalFixRounds: Number(ctx.defaultMaxFinalFixRounds) || 0,
            }),
          });
          if (execCount === 0) {
            ctx.validation = { valid: false, blank: true, pending: false, errors: [], count: 0 };
          } else if (res.valid) {
            ctx.validation = { valid: true, blank: false, pending: false, errors: [], count: execCount };
          } else {
            ctx.validation = {
              valid: false,
              blank: false,
              pending: false,
              errors: Array.isArray(res.errors) && res.errors.length ? res.errors : ['图校验未通过'],
              count: 0,
            };
          }
        } catch (err) {
          ctx.validation =
            execCount === 0
              ? { valid: false, blank: true, pending: false, errors: [], count: 0 }
              : { valid: false, blank: false, pending: false, errors: [err.message || '图校验未通过'], count: 0 };
        }
        updateValidationBadge();
      }, 200);
    }

    function updateValidationBadge() {
      const el = document.getElementById('wfcValidateBadge');
      if (!el || !ctx) return;
      const execCount = (ctx.graph.nodes || []).filter((n) => n.kind !== 'start' && n.kind !== 'end').length;
      const isBlank = execCount === 0;
      if (isBlank) {
        el.className = 'badge badge-muted';
        el.textContent = '待添加成员';
        el.title = '从左侧拖入一位 AI 成员开始，或点「换模板」快速套用';
      } else if (ctx.validation?.pending) {
        el.className = 'badge badge-muted';
        el.textContent = '检查中...';
        el.title = '正在校验工作流结构...';
      } else if (ctx.validation?.valid) {
        el.className = 'badge badge-success';
        el.textContent = `校验通过（${ctx.validation.count} 步）`;
        el.title = '图结构与轮次规则合法，所连即所跑';
      } else {
        el.className = 'badge badge-error';
        el.textContent = `待修正`;
        el.title = (ctx.validation?.errors || []).join('\n') || '连线或节点配置不完整';
      }
      const errBox = document.getElementById('wfcValidationBox');
      if (errBox) {
        if (!isBlank && !ctx.validation?.pending && !ctx.validation?.valid && ctx.validation?.errors?.length) {
          errBox.textContent = ctx.validation.errors.join('；');
          errBox.classList.remove('hidden');
        } else {
          errBox.textContent = '';
          errBox.classList.add('hidden');
        }
      }
      const emptyHint = document.getElementById('wfcEmptyHint');
      if (emptyHint) {
        emptyHint.classList.toggle('hidden', !isBlank);
      }
    }

    function getNode(id) {
      return ctx?.graph.nodes.find((n) => n.id === id);
    }

    function getEdge(id) {
      return ctx?.graph.edges.find((e) => e.id === id);
    }

    function getAgentById(agentId) {
      return getAgents().find((a) => a.id === agentId) || null;
    }

    function uniqueNodeId(base) {
      const clean = String(base || 'node').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 14) || 'node';
      let id = clean;
      let i = 1;
      while (getNode(id)) id = `${clean}_${i++}`;
      return id;
    }

    function uniqueEdgeId() {
      let i = ctx.graph.edges.length + 1;
      while (ctx.graph.edges.some((e) => e.id === `e_${i}`)) i += 1;
      return `e_${i}`;
    }

    function agentName(agentId) {
      const ag = getAgentById(agentId);
      return ag ? ag.name : agentId || '未指派';
    }

    function normalizedRoles() {
      const raw = getRoles() || [];
      if (!raw.length) {
        return Object.entries(DEFAULT_ROLE_LABELS).map(([id, label]) => ({ id, label }));
      }
      return raw.map((x) => {
        if (typeof x === 'string') return { id: x, label: DEFAULT_ROLE_LABELS[x] || x };
        return { id: x.id, label: x.label || DEFAULT_ROLE_LABELS[x.id] || x.id };
      });
    }

    function roleLabel(roleSlot) {
      const r = normalizedRoles().find((x) => x.id === roleSlot);
      return r ? r.label : DEFAULT_ROLE_LABELS[roleSlot] || roleSlot || '默认角色';
    }

    function resolveRoleDefaultAgent(roleSlot) {
      const agents = getAgents();
      if (!agents.length) return null;
      const defaults = typeof getDefaultRoles === 'function' ? (getDefaultRoles() || {}) : {};
      const boundId = defaults[roleSlot];
      if (boundId) {
        const found = agents.find((a) => a.id === boundId);
        if (found) return found;
      }
      const lbl = roleLabel(roleSlot);
      const byRole = agents.find((a) => String(a.role || '').includes(lbl) || (roleSlot === 'auditor' && /审计|review|qa/i.test(a.role || '')));
      return byRole || agents[0] || null;
    }

    function defaultKindForRole(roleSlot) {
      return roleSlot === 'auditor' || roleSlot === 'reviewer' ? 'audit' : 'work';
    }

    function defaultTaskNameForRole(roleSlot) {
      const map = {
        developer: '开发任务',
        auditor: '代码复验',
        architect: '架构设计',
        coordinator: '统筹拆解',
        reviewer: '方案复审',
      };
      return map[roleSlot] || roleLabel(roleSlot);
    }

    function portPos(node, side) {
      const x = Number(node.position?.x) || 0;
      const y = Number(node.position?.y) || 0;
      const { w, h } = nodeDims(node);
      if (side === 'in') return { x, y: y + h / 2 };
      if (side === 'reject') return { x: x + w / 2, y: y + h };
      return { x: x + w, y: y + h / 2 };
    }

    function computeStageSize() {
      let maxX = 1600;
      let maxY = 900;
      if (ctx?.graph?.nodes) {
        for (const n of ctx.graph.nodes) {
          const x = (Number(n.position?.x) || 0) + 240;
          const y = (Number(n.position?.y) || 0) + 200;
          if (x + 360 > maxX) maxX = x + 360;
          if (y + 260 > maxY) maxY = y + 260;
        }
      }
      if (ctx?.connecting) {
        if (ctx.connecting.mx + 200 > maxX) maxX = Math.ceil(ctx.connecting.mx + 200);
        if (ctx.connecting.my + 200 > maxY) maxY = Math.ceil(ctx.connecting.my + 200);
      }
      return { w: Math.ceil(maxX), h: Math.ceil(maxY) };
    }

    // Alignment helper lines (+-8px snap against sibling nodes' centers/edges)
    function findAlignments(rawX, rawY, w, h, excludeNodeId) {
      let x = rawX;
      let y = rawY;
      let guideX = null;
      let guideY = null;
      if (!ctx?.graph?.nodes) return { x, y, guideX, guideY };
      let bestDx = SNAP_THRESHOLD + 1;
      let bestDy = SNAP_THRESHOLD + 1;
      const cx = rawX + w / 2;
      const cy = rawY + h / 2;

      for (const n of ctx.graph.nodes) {
        if (n.id === excludeNodeId) continue;
        const nx = Number(n.position?.x) || 0;
        const ny = Number(n.position?.y) || 0;
        const nd = nodeDims(n);
        const ncx = nx + nd.w / 2;
        const ncy = ny + nd.h / 2;

        // Vertical guide (X alignment: left-to-left or center-to-center)
        const dLeft = Math.abs(rawX - nx);
        if (dLeft < bestDx) {
          bestDx = dLeft;
          x = nx;
          guideX = nx;
        }
        const dCx = Math.abs(cx - ncx);
        if (dCx < bestDx) {
          bestDx = dCx;
          x = Math.round(ncx - w / 2);
          guideX = ncx;
        }

        // Horizontal guide (Y alignment: top-to-top or center-to-center)
        const dTop = Math.abs(rawY - ny);
        if (dTop < bestDy) {
          bestDy = dTop;
          y = ny;
          guideY = ny;
        }
        const dCy = Math.abs(cy - ncy);
        if (dCy < bestDy) {
          bestDy = dCy;
          y = Math.round(ncy - h / 2);
          guideY = ncy;
        }
      }
      return { x: Math.max(10, x), y: Math.max(10, y), guideX, guideY };
    }

    function showHelperLines(guideX, guideY) {
      const stage = document.getElementById('wfcStage');
      if (!stage) return;
      let lx = document.getElementById('wfcHelperLineY');
      let ly = document.getElementById('wfcHelperLineX');
      if (guideX !== null && guideX !== undefined) {
        if (!lx) {
          lx = document.createElement('div');
          lx.id = 'wfcHelperLineY';
          lx.className = 'wfc-helper-line wfc-helper-line-v';
          stage.appendChild(lx);
        }
        lx.style.left = `${guideX}px`;
      } else if (lx) {
        lx.remove();
      }
      if (guideY !== null && guideY !== undefined) {
        if (!ly) {
          ly = document.createElement('div');
          ly.id = 'wfcHelperLineX';
          ly.className = 'wfc-helper-line wfc-helper-line-h';
          stage.appendChild(ly);
        }
        ly.style.top = `${guideY}px`;
      } else if (ly) {
        ly.remove();
      }
    }

    function clearHelperLines() {
      document.getElementById('wfcHelperLineX')?.remove();
      document.getElementById('wfcHelperLineY')?.remove();
    }

    function buildEdgesSvg() {
      if (!ctx) return '';
      const paths = [];
      for (const e of ctx.graph.edges) {
        const s = getNode(e.source);
        const t = getNode(e.target);
        if (!s || !t) continue;
        const isRej = e.sourcePort === 'reject';
        const p1 = portPos(s, isRej ? 'reject' : 'out');
        const p2 = portPos(t, 'in');
        let d = '';
        let lx = (p1.x + p2.x) / 2;
        let ly = (p1.y + p2.y) / 2 - 8;
        if (isRej) {
          const drop = Math.max(p1.y, p2.y) + 74;
          d = `M ${p1.x} ${p1.y} C ${p1.x} ${drop}, ${p2.x - 40} ${drop}, ${p2.x} ${p2.y}`;
          lx = (p1.x + p2.x) / 2;
          ly = drop - 10;
        } else {
          const dx = Math.max(50, Math.abs(p2.x - p1.x) * 0.45);
          d = `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`;
        }
        const selected = ctx.selectedEdgeId === e.id;
        const lbl = e.label || (isRej ? `退回 · ≤${e.maxRounds || ctx.defaultMaxRounds || 3}轮` : '交接');
        paths.push(`
          <g class="wfc-edge ${isRej ? 'reject' : 'forward'} ${selected ? 'selected' : ''}" data-edge-id="${esc(e.id)}" onclick="window.workflowCanvas.selectEdge('${esc(e.id)}')">
            <path class="wfc-edge-hit" d="${d}" />
            <path class="wfc-edge-line" d="${d}" marker-end="url(#${isRej ? 'wfc-arrow-rej' : 'wfc-arrow-fwd'})" />
            <rect class="wfc-edge-lbl-bg" x="${lx - 42}" y="${ly - 10}" width="84" height="20" rx="10" />
            <text class="wfc-edge-lbl" x="${lx}" y="${ly + 4}" text-anchor="middle">${esc(lbl.slice(0, 12))}</text>
          </g>
        `);
      }
      if (ctx.connecting) {
        const s = getNode(ctx.connecting.source);
        if (s) {
          const p1 = portPos(s, ctx.connecting.sourcePort === 'reject' ? 'reject' : 'out');
          const p2 = { x: ctx.connecting.mx, y: ctx.connecting.my };
          paths.push(`<path class="wfc-edge-temp" d="M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}" />`);
        }
      }
      const sz = computeStageSize();
      return `
        <svg class="wfc-svg" width="${sz.w}" height="${sz.h}">
          <defs>
            <marker id="wfc-arrow-fwd" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--primary)" />
            </marker>
            <marker id="wfc-arrow-rej" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--warning)" />
            </marker>
          </defs>
          ${paths.join('')}
        </svg>
      `;
    }

    function renderInspector() {
      if (!ctx) return '';
      if (ctx.selectedEdgeId) {
        const edge = getEdge(ctx.selectedEdgeId);
        if (!edge) return '<div class="muted">请选择节点或连线查看设置。</div>';
        const s = getNode(edge.source);
        const t = getNode(edge.target);
        const isRej = edge.sourcePort === 'reject';
        return `
          <div class="wfc-insp-section">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <strong>连线交接设置</strong>
              <button type="button" class="btn btn-ghost btn-xs" onclick="window.workflowCanvas.toggleInspector(false)">收起</button>
            </div>
            <div class="card-subtle" style="font-size:12.5px;">
              <div><strong>类型：</strong><span class="badge ${isRej ? 'badge-warning' : 'badge-primary'}">${isRej ? '退回修改线' : '正向交付线'}</span></div>
              <div style="margin-top:4px;"><strong>从：</strong>${esc(s?.name || edge.source)}</div>
              <div><strong>到：</strong>${esc(t?.name || edge.target)}</div>
            </div>
            <div class="wfc-handoff-mechanism">
              <strong>底层交接机制：共享文件协作协议</strong>
              <div class="muted" style="font-size:12px;line-height:1.5;">
                这条连线复用与 Gemini ↔ Codex 相同的协作机制：每次任务自动建立独立 <code>协作.md</code>，Hub 唯一写入状态并校验修订号（防冲突/防重放/防伪造），默认不跨线传递密钥、环境变量、头像或系统提示词。
              </div>
            </div>
            <div class="field-group">
              <label class="field-label">连线标签</label>
              <input class="input input-sm" value="${esc(edge.label || '')}" placeholder="${isRej ? '退回修改' : '交付下一步'}" oninput="window.workflowCanvas.updateEdge('${esc(edge.id)}', 'label', this.value)" onblur="window.workflowCanvas.flushPendingHistory()" />
            </div>
            ${
              isRej
                ? `
              <div class="field-group">
                <label class="field-label">共享总轮次上限（1–10）</label>
                <input type="number" class="input input-sm" min="1" max="10" value="${edge.maxRounds || ctx.defaultMaxRounds || 3}" onchange="window.workflowCanvas.updateBudget(this.value)" />
              </div>
            `
                : ''
            }
            <button type="button" class="btn btn-secondary btn-sm" style="color:var(--error);" onclick="window.workflowCanvas.deleteEdge('${esc(edge.id)}')">删除这条连线</button>
          </div>
        `;
      }

      const node = getNode(ctx.selectedNodeId);
      if (!node) {
        return `
          <div class="wfc-insp-section">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <strong>流程设置</strong>
              <button type="button" class="btn btn-ghost btn-xs" onclick="window.workflowCanvas.toggleInspector(false)">收起</button>
            </div>
            <div class="muted" style="font-size:12px;line-height:1.6;">
              <div>1. 把左侧 AI 成员拖到画布空白处，或拖到已有节点上直接换人</div>
              <div>2. 从节点右侧圆点拖到下一节点左侧连线（滚轮缩放，空白处拖动画布）</div>
              <div>3. 选中节点或连线即可编辑细节，按 Esc 取消拖拽</div>
            </div>
            <div class="field-group" style="margin-top:6px;">
              <label class="field-label">工作流名称</label>
              <input id="wfcInspNameInput" class="input input-sm" value="${esc(ctx.name)}" oninput="window.workflowCanvas.setMeta('name', this.value)" onblur="window.workflowCanvas.flushPendingHistory()" />
            </div>
            <div class="field-group">
              <label class="field-label">总轮次上限（1–10）</label>
              <input type="number" class="input input-sm" min="1" max="10" value="${ctx.defaultMaxRounds || 3}" onchange="window.workflowCanvas.updateBudget(this.value)" />
            </div>
          </div>
        `;
      }

      const km = KIND_META[node.kind] || KIND_META.work;
      if (node.kind === 'start' || node.kind === 'end') {
        return `
          <div class="wfc-insp-section">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <strong>${esc(km.label)}节点</strong>
              <button type="button" class="btn btn-ghost btn-xs" onclick="window.workflowCanvas.toggleInspector(false)">收起</button>
            </div>
            <div class="field-group">
              <label class="field-label">名称</label>
              <input class="input input-sm" value="${esc(node.name || '')}" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'name', this.value)" onblur="window.workflowCanvas.flushPendingHistory()" />
            </div>
            <div class="muted" style="font-size:12px;">入口/终点节点不可删除。</div>
          </div>
        `;
      }

      const isGate = node.kind === 'human_gate';
      const isAudit = node.kind === 'audit';
      const agents = getAgents();
      const roles = normalizedRoles();
      const boundAgent = !isGate && node.bindingMode !== 'role' ? getAgentById(node.agentId) : null;
      const rejectEdge = ctx.graph.edges.find((e) => e.source === node.id && e.sourcePort === 'reject');
      const targetOpts = ctx.graph.nodes
        .filter((n) => n.kind !== 'start' && n.kind !== 'end' && n.id !== node.id)
        .map((n) => `<option value="${esc(n.id)}" ${rejectEdge?.target === n.id ? 'selected' : ''}>${esc(n.name || n.id)}</option>`)
        .join('');

      return `
        <div class="wfc-insp-section">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="display:flex;align-items:center;gap:6px;">
              <strong>${esc(km.label)}</strong>
              <span class="badge ${km.badge}">${esc(km.label)}</span>
            </div>
            <button type="button" class="btn btn-ghost btn-xs" onclick="window.workflowCanvas.toggleInspector(false)">收起</button>
          </div>
          <div class="field-group">
            <label class="field-label">① 这一步叫什么</label>
            <input class="input input-sm" value="${esc(node.name || '')}" placeholder="比如：写代码 / 查问题" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'name', this.value)" onblur="window.workflowCanvas.flushPendingHistory()" />
          </div>
          ${
            !isGate
              ? `
            <div class="field-group">
              <label class="field-label">② 谁来做</label>
              <select class="select select-sm" onchange="window.workflowCanvas.updateNode('${esc(node.id)}', 'bindingMode', this.value, true)">
                <option value="fixed" ${node.bindingMode === 'fixed' || !node.bindingMode ? 'selected' : ''}>指定固定 AI 成员</option>
                <option value="role" ${node.bindingMode === 'role' ? 'selected' : ''}>按角色默认分配</option>
              </select>
            </div>
            ${
              node.bindingMode === 'role'
                ? `
              <div class="field-group">
                <label class="field-label">选择角色</label>
                <select class="select select-sm" data-field="roleSlot" onchange="window.workflowCanvas.updateNode('${esc(node.id)}', 'roleSlot', this.value, true)">
                  ${roles.map((r) => `<option value="${esc(r.id)}" ${(node.roleSlot || (isAudit ? 'auditor' : 'developer')) === r.id ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}
                </select>
              </div>
            `
                : `
              <div class="field-group">
                <label class="field-label">选择 AI 成员</label>
                <select class="select select-sm" data-field="agentId" onchange="window.workflowCanvas.updateNode('${esc(node.id)}', 'agentId', this.value, true)">
                  <option value="" ${!node.agentId ? 'selected' : ''}>-- 请选择 AI 成员 --</option>
                  ${node.agentId && !agents.some((a) => a.id === node.agentId) ? `<option value="${esc(node.agentId)}" selected>⚠️ 缺失成员 (${esc(node.agentId)})</option>` : ''}
                  ${agents.map((a) => `<option value="${esc(a.id)}" ${node.agentId === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
                </select>
              </div>
              ${
                boundAgent
                  ? `
                <div class="wfc-avatar-bar">
                  ${avatarHtml(boundAgent, 36, '', true)}
                  <div style="flex:1;min-width:0;">
                    <div class="truncate" style="font-size:12px;font-weight:600;">${esc(boundAgent.name)}</div>
                    <div class="subtle" style="font-size:11px;">${boundAgent.avatarFile ? '已使用本地自定义头像' : esc(window.aiAvatars?.getPersonaLabel?.(boundAgent) || '原创拟人头像')}</div>
                  </div>
                  <button type="button" class="btn btn-ghost btn-xs" onclick="window.aiAvatars && window.aiAvatars.openPortraitFromEl(this.parentElement.querySelector('.ai-avatar-wrap'))" title="查看完整立绘与署名">立绘</button>
                  <label class="btn btn-secondary btn-xs" style="cursor:pointer;margin:0;" title="上传本地 PNG/JPEG/WebP 头像（≤512KB）">
                    换头像
                    <input type="file" accept="image/png,image/jpeg,image/webp" style="display:none;" onchange="window.workflowCanvas.uploadAvatar('${esc(boundAgent.id)}', this)" />
                  </label>
                  ${
                    boundAgent.avatarFile
                      ? `<button type="button" class="btn btn-ghost btn-xs" onclick="window.workflowCanvas.resetAvatar('${esc(boundAgent.id)}')">恢复</button>`
                      : ''
                  }
                </div>
              `
                  : ''
              }
            `
            }
          `
              : `<div class="muted" style="font-size:12px;">这一步不需要选 AI。流程走到这里会暂停，等你检查后点「批准」或「退回」。</div>`
          }
          <div class="field-group">
            <label class="field-label">${isGate ? '③ 给自己的检查提醒（可选）' : '③ 让他干嘛（直接点快捷按钮或写大白话）'}</label>
            ${
              !isGate
                ? `<div class="wfc-chip-row">
                    ${QUICK_TASK_CHIPS.map(
                      (c, idx) =>
                        `<button type="button" class="wfc-task-chip" onclick="window.workflowCanvas.applyQuickTask('${esc(node.id)}', ${idx})">${esc(c.label)}</button>`
                    ).join('')}
                  </div>`
                : ''
            }
            <textarea class="textarea" data-field="promptTemplate" rows="3" placeholder="${isGate ? '提醒自己重点检查哪些内容...' : '直接写大白话，不需要懂任何代码语法...'}" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'promptTemplate', this.value)" onblur="window.workflowCanvas.flushPendingHistory()">${esc(node.promptTemplate || '')}</textarea>
            ${
              !isGate
                ? `<div class="wfc-chip-row" style="margin-top:4px;">
                    ${['{{input}}', '{{prev_output}}', '{{last_audit}}', '{{changed_files}}', '{{test_results}}']
                      .map(
                        (ph) =>
                          `<button type="button" class="wfc-task-chip mono" style="font-size:11px;" onclick="window.workflowCanvas.insertPlaceholder('${esc(node.id)}', '${esc(ph)}')">${esc(ph)}</button>`
                      )
                      .join('')}
                    <button type="button" class="wfc-task-chip" id="wfcPreviewPromptBtn" onclick="window.workflowCanvas.previewPrompt('${esc(node.id)}')">实时预览</button>
                  </div>
                  <div id="wfcPromptPreviewBox" class="card-subtle mono hidden" style="margin-top:6px;font-size:11.5px;white-space:pre-wrap;max-height:130px;overflow:auto;"></div>`
                : ''
            }
          </div>
          ${
            isAudit || isGate
              ? `
            <div class="field-group">
              <label class="field-label">不通过时退回给谁</label>
              <select class="select select-sm" data-field="rejectTarget" onchange="window.workflowCanvas.setRejectTarget('${esc(node.id)}', this.value)">
                <option value="">不自动退回</option>
                ${targetOpts}
              </select>
            </div>
            <div class="field-group">
              <label class="field-label">最多来回改几次（总轮次 1–10）</label>
              <input type="number" class="input input-sm" data-field="maxRounds" min="1" max="10" value="${node.maxRounds || ctx.defaultMaxRounds || 3}" onchange="window.workflowCanvas.updateBudget(this.value)" />
            </div>
          `
              : ''
          }
          <details class="wfc-advanced">
            <summary>高级设置（模型 / 推理 / 系统提示词 / 测试 / 超时 / 只读）</summary>
            <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">
              <div class="field-group">
                <label class="field-label">节点 ID（稳定标识）</label>
                <input class="input input-sm mono" value="${esc(node.id)}" disabled />
              </div>
              ${
                !isGate
                  ? `
                <div class="field-group">
                  <label class="field-label">模型覆盖（可选）</label>
                  <input class="input input-sm mono" data-field="modelOverride" value="${esc(node.modelOverride || '')}" placeholder="留空沿用成员默认" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'modelOverride', this.value || undefined)" onblur="window.workflowCanvas.flushPendingHistory()" />
                </div>
                <div class="field-group">
                  <label class="field-label">推理等级覆盖（可选）</label>
                  <select class="select select-sm" data-field="reasoningEffortOverride" onchange="window.workflowCanvas.updateNode('${esc(node.id)}', 'reasoningEffortOverride', this.value || undefined)">
                    <option value="" ${!node.reasoningEffortOverride ? 'selected' : ''}>留空沿用成员默认</option>
                    <option value="low" ${node.reasoningEffortOverride === 'low' ? 'selected' : ''}>low</option>
                    <option value="medium" ${node.reasoningEffortOverride === 'medium' ? 'selected' : ''}>medium</option>
                    <option value="high" ${node.reasoningEffortOverride === 'high' ? 'selected' : ''}>high</option>
                    <option value="xhigh" ${node.reasoningEffortOverride === 'xhigh' ? 'selected' : ''}>xhigh</option>
                  </select>
                </div>
                <div class="field-group">
                  <label class="field-label">节点级系统提示词覆盖（可选）</label>
                  <textarea class="textarea" data-field="systemPromptOverride" rows="2" placeholder="留空沿用成员默认系统提示词" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'systemPromptOverride', this.value || undefined)" onblur="window.workflowCanvas.flushPendingHistory()">${esc(node.systemPromptOverride || '')}</textarea>
                </div>
                <div class="field-group">
                  <label class="field-label">测试命令 testCommand（可选）</label>
                  <input class="input input-sm mono" data-field="testCommand" value="${esc(node.testCommand || '')}" placeholder="例如：npm test" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'testCommand', this.value || undefined)" onblur="window.workflowCanvas.flushPendingHistory()" />
                </div>
                <div class="field-group">
                  <label class="field-label">单步超时（秒）</label>
                  <input type="number" class="input input-sm" data-field="timeoutSec" min="10" max="3600" value="${node.timeoutSec ?? ''}" placeholder="留空沿用默认" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'timeoutSec', this.value ? Number(this.value) : undefined)" />
                </div>
                <div class="field-group">
                  <label class="field-label">失败处理策略</label>
                  <select class="select select-sm" data-field="onFailure" onchange="window.workflowCanvas.updateNode('${esc(node.id)}', 'onFailure', this.value || undefined)">
                    <option value="fail" ${!node.onFailure || node.onFailure === 'fail' ? 'selected' : ''}>立即停止并报错 (fail)</option>
                    <option value="review_failed" ${node.onFailure === 'review_failed' ? 'selected' : ''}>转入人工验收 (review_failed)</option>
                    ${!isAudit ? `<option value="continue" ${node.onFailure === 'continue' ? 'selected' : ''}>记录失败并继续 (continue)</option>` : ''}
                  </select>
                </div>
                <label style="display:flex;align-items:center;gap:6px;font-size:12px;">
                  <input type="checkbox" data-field="strictReadOnly" ${node.strictReadOnly ? 'checked' : ''} onchange="window.workflowCanvas.updateNode('${esc(node.id)}', 'strictReadOnly', this.checked || undefined)" />
                  <span>强制只读保护</span>
                </label>
              `
                  : ''
              }
            </div>
          </details>
          <button type="button" class="btn btn-secondary btn-sm" style="color:var(--error);" onclick="window.workflowCanvas.deleteNode('${esc(node.id)}')">删除这一步</button>
        </div>
      `;
    }

    function renderOverlay(opts = {}) {
      const root = document.getElementById('wfcOverlayRoot');
      if (!root) return;
      if (!ctx) {
        root.remove();
        return;
      }
      const zoom = ctx.graph.viewport?.zoom || 1;
      const justDroppedId = ctx.lastDroppedNodeId || null;
      ctx.lastDroppedNodeId = null;

      const nodesHtml = ctx.graph.nodes
        .map((n) => {
          const km = KIND_META[n.kind] || KIND_META.work;
          const sel = ctx.selectedNodeId === n.id;
          const isEndp = n.kind === 'start' || n.kind === 'end';
          const isGate = n.kind === 'human_gate';
          const ag = !isEndp && !isGate
            ? (n.bindingMode === 'role' ? resolveRoleDefaultAgent(n.roleSlot) : getAgentById(n.agentId))
            : null;
          const who = isGate
            ? '人工确认'
            : n.bindingMode === 'role'
              ? `角色 · ${roleLabel(n.roleSlot)}`
              : agentName(n.agentId);
          const droppedCls = justDroppedId === n.id ? ' wfc-just-dropped' : '';
          return `
            <div
              class="wfc-node ${esc(n.kind)} ${sel ? 'selected' : ''}${droppedCls}"
              data-node-id="${esc(n.id)}"
              data-binding-mode="${esc(n.bindingMode || '')}"
              data-role-slot="${esc(n.roleSlot || '')}"
              data-agent-id="${esc(n.agentId || '')}"
              style="left:${Number(n.position?.x) || 0}px;top:${Number(n.position?.y) || 0}px;"
              onmousedown="window.workflowCanvas.onNodeMouseDown(event, '${esc(n.id)}')"
              onclick="window.workflowCanvas.selectNode('${esc(n.id)}', event)"
            >
              ${n.kind !== 'start' ? `<div class="wfc-port wfc-port-in" data-port="in" title="拖到这里连接" onmousedown="event.stopPropagation();event.preventDefault()" onclick="event.stopPropagation()" onmouseup="window.workflowCanvas.onPortMouseUp(event, '${esc(n.id)}', 'in')"></div>` : ''}
              ${
                isEndp
                  ? `<div class="wfc-node-head"><span class="wfc-node-dot" style="background:${km.color};"></span><strong class="truncate">${esc(n.name || km.label)}</strong></div>`
                  : `<div class="wfc-node-card-inner">
                      ${!isGate ? avatarHtml(ag || { id: n.agentId || n.roleSlot, name: who }, 36, 'wfc-node-avatar') : `<span class="wfc-gate-icon" aria-hidden="true">✋</span>`}
                      <div class="wfc-node-meta">
                        <div class="wfc-node-head">
                          <span class="wfc-node-dot" style="background:${km.color};"></span>
                          <strong class="truncate">${esc(n.name || km.label)}</strong>
                        </div>
                        <div class="wfc-node-sub truncate">${esc(who)}</div>
                      </div>
                    </div>`
              }
              ${n.kind !== 'end' ? `<div class="wfc-port wfc-port-out" data-port="${n.kind === 'audit' || n.kind === 'human_gate' ? 'approve' : 'out'}" title="从这里拖出正向连线" onmousedown="window.workflowCanvas.onPortMouseDown(event, '${esc(n.id)}', '${n.kind === 'audit' || n.kind === 'human_gate' ? 'approve' : 'out'}')" onclick="event.stopPropagation()"></div>` : ''}
              ${n.kind === 'audit' || n.kind === 'human_gate' ? `<div class="wfc-port wfc-port-rej" data-port="reject" title="从这里拖出退回连线" onmousedown="window.workflowCanvas.onPortMouseDown(event, '${esc(n.id)}', 'reject')" onclick="event.stopPropagation()"></div>` : ''}
            </div>
          `;
        })
        .join('');

      const inspOpen = Boolean(ctx.inspectorOpen);
      const execCount = (ctx.graph.nodes || []).filter((n) => n.kind !== 'start' && n.kind !== 'end').length;
      const stageSize = computeStageSize();
      const existingShell = document.getElementById('wfcShell');

      if (existingShell && !opts.fullRebuild) {
        const nameInp = document.getElementById('wfcNameInput');
        if (nameInp && nameInp.value !== String(ctx.name ?? '')) {
          nameInp.value = String(ctx.name ?? '');
        }
        const verEl = document.getElementById('wfcVersionBadge');
        if (verEl) verEl.textContent = `v${ctx.version || 1}`;
        const inspBtn = document.getElementById('wfcToggleInspBtn');
        if (inspBtn) inspBtn.textContent = inspOpen ? '收起属性' : '属性';
        const zoomPct = document.getElementById('wfcZoomPct');
        if (zoomPct) zoomPct.textContent = `${Math.round(zoom * 100)}%`;

        const stage = document.getElementById('wfcStage');
        if (stage) {
          stage.style.width = `${stageSize.w}px`;
          stage.style.height = `${stageSize.h}px`;
          stage.style.transform = `scale(${zoom})`;
          stage.innerHTML = `${buildEdgesSvg()}${nodesHtml}`;
        }

        const bodyEl = document.getElementById('wfcBody');
        if (bodyEl) {
          bodyEl.className = `wfc-body ${inspOpen ? 'inspector-open' : 'inspector-collapsed'}`;
          let inspEl = document.getElementById('wfcInspector');
          if (inspOpen) {
            const prevRightTop = inspEl ? inspEl.scrollTop : 0;
            if (!inspEl) {
              inspEl = document.createElement('div');
              inspEl.className = 'wfc-right';
              inspEl.id = 'wfcInspector';
              bodyEl.appendChild(inspEl);
            }
            inspEl.innerHTML = renderInspector();
            inspEl.scrollTop = prevRightTop;
          } else if (inspEl) {
            inspEl.remove();
          }
        }

        if (opts.refreshSidebar) {
          const leftEl = document.querySelector('.wfc-left');
          const prevLeftTop = leftEl ? leftEl.scrollTop : 0;
          const groupsEl = document.getElementById('wfcLeftGroups');
          if (groupsEl) groupsEl.innerHTML = renderSidebarGroupsHtml();
          if (leftEl) leftEl.scrollTop = prevLeftTop;
        }

        updateValidationBadge();
        updateDirtyIndicator();
        updateToolbarControls();
        if (isSaving) setSaveButtonsDisabled(true);
        return;
      }

      const prevWrap = document.getElementById('wfcStageWrap');
      const prevScrollLeft = prevWrap ? prevWrap.scrollLeft : 0;
      const prevScrollTop = prevWrap ? prevWrap.scrollTop : 0;
      const prevLeft = document.querySelector('.wfc-left');
      const prevLeftScrollTop = prevLeft ? prevLeft.scrollTop : 0;
      const prevRight = document.getElementById('wfcInspector');
      const prevRightScrollTop = prevRight ? prevRight.scrollTop : 0;
      const sidebarQ = String(ctx.sidebarQuery || '');

      root.innerHTML = `
        <div class="wfc-shell" id="wfcShell">
          <div class="wfc-topbar">
            <div class="wfc-topbar-left">
              <button type="button" id="wfcBackBtn" class="btn btn-ghost btn-sm" onclick="window.workflowCanvas.requestClose()">← 返回</button>
              <input id="wfcNameInput" class="input input-sm wfc-name-input" value="${esc(ctx.name)}" oninput="window.workflowCanvas.setMeta('name', this.value)" onblur="window.workflowCanvas.flushPendingHistory()" />
              <span id="wfcVersionBadge" class="badge badge-muted mono">v${ctx.version || 1}</span>
              <span id="wfcDirtyBadge" class="badge badge-warning wfc-dirty-badge ${isDirty() ? '' : 'hidden'}" title="当前画布有尚未保存的修改">未保存</span>
              <span id="wfcValidateBadge" class="badge badge-muted">检查中...</span>
            </div>
            <div class="wfc-topbar-right">
              <select id="wfcPresetSelect" class="select select-sm wfc-preset-select" onchange="window.workflowCanvas.requestApplyPreset(this.value, this)">
                <option value="">换模板...</option>
                <option value="dev_audit">写代码 + 自动找茬</option>
                <option value="dev_audit_gate">做完让我点头再交</option>
                <option value="file_relay_pair">跨客户端文件接力</option>
                <option value="blank">空白画布自己拼</option>
              </select>
              <button type="button" class="btn btn-secondary btn-xs" onclick="window.workflowCanvas.autoLayout()">整理排版</button>
              <button type="button" id="wfcUndoBtn" class="btn btn-secondary btn-xs" onclick="window.workflowCanvas.undo()" title="撤销（画布焦点 Ctrl/Cmd+Z）">撤销</button>
              <button type="button" id="wfcRedoBtn" class="btn btn-secondary btn-xs" onclick="window.workflowCanvas.redo()" title="重做（画布焦点 Ctrl/Cmd+Shift+Z / Ctrl+Y）">重做</button>
              <button type="button" id="wfcNoticesBtn" class="btn btn-ghost btn-xs" onclick="window.aiAvatars && window.aiAvatars.openNoticesModal()" title="查看本地 AI 拟人立绘署名与第三方许可">立绘署名</button>
              <button type="button" id="wfcToggleInspBtn" class="btn btn-ghost btn-xs" onclick="window.workflowCanvas.toggleInspector()" title="展开或收起右侧属性栏">${inspOpen ? '收起属性' : '属性'}</button>
              <button type="button" id="wfcSaveBtn" class="btn btn-secondary btn-sm" data-dirty="${isDirty() ? '1' : '0'}" onclick="window.workflowCanvas.save(false)" title="保存工作流（Ctrl/Cmd+S）">保存工作流</button>
              ${ctx.isEdit ? `<button type="button" id="wfcSaveAsBtn" class="btn btn-secondary btn-sm" onclick="window.workflowCanvas.saveAsNew()">另存为模板</button>` : ''}
              <button type="button" id="wfcSaveAndUseBtn" class="btn btn-primary btn-sm" onclick="window.workflowCanvas.save(true)">保存并在工作台使用</button>
            </div>
          </div>
          <div class="wfc-body ${inspOpen ? 'inspector-open' : 'inspector-collapsed'}" id="wfcBody">
            <div class="wfc-left">
              <div class="wfc-sidebar-search-wrap">
                <input
                  id="wfcSidebarSearch"
                  type="text"
                  class="input input-sm wfc-sidebar-search-input"
                  value="${esc(sidebarQ)}"
                  placeholder="筛选成员、职责或环节..."
                  aria-label="筛选成员、职责或环节"
                  oninput="window.workflowCanvas.setSidebarSearch(this.value)"
                />
                <button
                  type="button"
                  id="wfcSidebarSearchClear"
                  class="wfc-sidebar-search-clear ${sidebarQ.trim() ? '' : 'hidden'}"
                  onclick="window.workflowCanvas.clearSidebarSearch()"
                  title="清空筛选并恢复位置"
                  aria-label="清空筛选"
                >×</button>
              </div>
              <div id="wfcLeftGroups" class="wfc-left-groups">
                ${renderSidebarGroupsHtml()}
              </div>
            </div>
            <div class="wfc-center-shell" id="wfcCenterShell">
              <div
                class="wfc-center"
                id="wfcStageWrap"
                onmousedown="window.workflowCanvas.onStageWrapMouseDown(event)"
                onmousemove="window.workflowCanvas.onStageMouseMove(event)"
                onmouseup="window.workflowCanvas.onStageMouseUp(event)"
                onwheel="window.workflowCanvas.onStageWheel(event)"
              >
                <div class="wfc-stage" id="wfcStage" style="width:${stageSize.w}px;height:${stageSize.h}px;transform:scale(${zoom});transform-origin:0 0;">
                  ${buildEdgesSvg()}
                  ${nodesHtml}
                </div>
              </div>
              <div id="wfcValidationBox" class="wfc-validation-err hidden"></div>
              <div id="wfcEmptyHint" class="wfc-empty-hint ${execCount === 0 ? '' : 'hidden'}">
                <span class="wfc-empty-hint-dot" aria-hidden="true"></span>
                <span>从左侧拖入一位 AI 成员开始，或点「换模板」快速套用</span>
              </div>
              <div class="wfc-float-bar" onmousedown="event.stopPropagation()">
                <button type="button" class="btn btn-secondary btn-xs" data-float-action="autoConnect" onclick="window.workflowCanvas.autoConnect()" title="按从左到右顺序自动串连">自动连线</button>
                <button type="button" class="btn btn-secondary btn-xs" data-float-action="zoomOut" onclick="window.workflowCanvas.zoomBy(-0.1)">−</button>
                <span id="wfcZoomPct" class="subtle mono" style="font-size:12px;min-width:36px;text-align:center;">${Math.round(zoom * 100)}%</span>
                <button type="button" class="btn btn-secondary btn-xs" data-float-action="zoomIn" onclick="window.workflowCanvas.zoomBy(0.1)">+</button>
                <button type="button" class="btn btn-secondary btn-xs" data-float-action="fitView" onclick="window.workflowCanvas.fitView()" title="适应画布">适应</button>
              </div>
            </div>
            ${inspOpen ? `<div class="wfc-right" id="wfcInspector">${renderInspector()}</div>` : ''}
          </div>
        </div>
      `;
      const nextWrap = document.getElementById('wfcStageWrap');
      if (nextWrap) {
        nextWrap.scrollLeft = prevScrollLeft;
        nextWrap.scrollTop = prevScrollTop;
      }
      const nextLeft = document.querySelector('.wfc-left');
      if (nextLeft) {
        nextLeft.scrollTop = prevLeftScrollTop;
      }
      const nextRight = document.getElementById('wfcInspector');
      if (nextRight) {
        nextRight.scrollTop = prevRightScrollTop;
      }
      updateValidationBadge();
      updateDirtyIndicator();
      updateToolbarControls();
      if (isSaving) setSaveButtonsDisabled(true);
    }

    function renderSidebarGroupsHtml() {
      if (!ctx) return '';
      const agents = getAgents();
      const roles = normalizedRoles();
      const stepKinds = ['work', 'audit', 'human_gate', 'notify'];
      const q = String(ctx.sidebarQuery || '').trim().toLowerCase();
      const groups = ctx.sidebarGroups || { members: true, roles: true, steps: true };

      const matchedAgents = q
        ? agents.filter((a) => {
            const hay = [
              a.name,
              a.id,
              a.role,
              a.adapter === 'file_relay' ? '共享文件 file_relay' : a.adapter,
              a.config?.cliPreset,
              a.config?.model,
              a.config?.modelDisplayName,
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase();
            return hay.includes(q);
          })
        : agents;

      const matchedRoles = q
        ? roles.filter((r) => {
            const defAg = resolveRoleDefaultAgent(r.id);
            const hay = [r.label, r.id, defAg?.name].filter(Boolean).join(' ').toLowerCase();
            return hay.includes(q);
          })
        : roles;

      const matchedSteps = q
        ? stepKinds.filter((k) => {
            const km = KIND_META[k] || {};
            const hay = [k, km.label, km.sub].filter(Boolean).join(' ').toLowerCase();
            return hay.includes(q);
          })
        : stepKinds;

      const memOpen = q ? matchedAgents.length > 0 : groups.members !== false;
      const roleOpen = q ? matchedRoles.length > 0 : groups.roles !== false;
      const stepOpen = q ? matchedSteps.length > 0 : groups.steps !== false;

      if (q && matchedAgents.length === 0 && matchedRoles.length === 0 && matchedSteps.length === 0) {
        return `<div class="wfc-sidebar-empty muted">未找到匹配「${esc(ctx.sidebarQuery.trim())}」的成员、角色或环节</div>`;
      }

      const memCount = q ? `${matchedAgents.length}/${agents.length}` : `${agents.length}`;
      const roleCount = q ? `${matchedRoles.length}/${roles.length}` : `${roles.length}`;
      const stepCount = q ? `${matchedSteps.length}/${stepKinds.length}` : `${stepKinds.length}`;

      return `
        <div class="wfc-sidebar-group" data-group="members">
          <button type="button" class="wfc-group-toggle" data-sidebar-group="members" aria-expanded="${memOpen ? 'true' : 'false'}" onclick="window.workflowCanvas.toggleSidebarGroup('members')">
            <span class="wfc-group-chevron">${memOpen ? '▾' : '▸'}</span>
            <span class="wfc-group-label">AI 成员</span>
            <span class="wfc-group-count mono">${memCount}</span>
          </button>
          ${
            memOpen
              ? `<div class="wfc-members">
                  ${matchedAgents
                    .map(
                      (a) => `<button type="button" class="wfc-member-btn wfc-draggable-card" data-drag-kind="member" data-agent-id="${esc(a.id)}" onmousedown="window.workflowCanvas.onMemberMouseDown(event, '${esc(a.id)}')" onclick="window.workflowCanvas.onSidebarCardClick(event, 'member', '${esc(a.id)}')" title="整卡可拖：拖到空白建节点，拖到已有节点换人，点头像看立绘，单击直接加入">
                        ${avatarHtml(a, 34, 'wfc-member-avatar')}
                        <span class="wfc-member-info">
                          <strong class="truncate">${esc(a.name)}</strong>
                          <span class="subtle truncate" style="font-size:11px;">${esc(a.role || '成员')} · ${esc(a.adapter === 'file_relay' ? '共享文件' : a.adapter === 'cli' ? (a.config?.cliPreset || 'cli') : a.adapter)}</span>
                        </span>
                      </button>`
                    )
                    .join('')}
                </div>`
              : ''
          }
        </div>
        <div class="wfc-sidebar-group" data-group="roles">
          <button type="button" class="wfc-group-toggle" data-sidebar-group="roles" aria-expanded="${roleOpen ? 'true' : 'false'}" onclick="window.workflowCanvas.toggleSidebarGroup('roles')">
            <span class="wfc-group-chevron">${roleOpen ? '▾' : '▸'}</span>
            <span class="wfc-group-label">按角色拖入</span>
            <span class="wfc-group-count mono">${roleCount}</span>
          </button>
          ${
            roleOpen
              ? `<div class="wfc-roles">
                  ${matchedRoles
                    .map((r) => {
                      const defAg = resolveRoleDefaultAgent(r.id);
                      const sub = defAg ? `按职责绑定 · 默认 ${defAg.name}` : '按职责绑定 · 自动匹配';
                      return `<button type="button" class="wfc-role-btn wfc-draggable-card" data-drag-kind="role" data-role-slot="${esc(r.id)}" onmousedown="window.workflowCanvas.onRoleMouseDown(event, '${esc(r.id)}')" onclick="window.workflowCanvas.onSidebarCardClick(event, 'role', '${esc(r.id)}')" title="整卡可拖：拖到空白按角色建节点，拖到已有节点切换为按该角色执行，单击直接加入">
                        ${avatarHtml(defAg || { id: r.id, name: r.label }, 32, 'wfc-role-avatar')}
                        <span class="wfc-member-info">
                          <strong class="truncate">${esc(r.label)}</strong>
                          <span class="subtle truncate" style="font-size:11px;">${esc(sub)}</span>
                        </span>
                      </button>`;
                    })
                    .join('')}
                </div>`
              : ''
          }
        </div>
        <div class="wfc-sidebar-group" data-group="steps">
          <button type="button" class="wfc-group-toggle" data-sidebar-group="steps" aria-expanded="${stepOpen ? 'true' : 'false'}" onclick="window.workflowCanvas.toggleSidebarGroup('steps')">
            <span class="wfc-group-chevron">${stepOpen ? '▾' : '▸'}</span>
            <span class="wfc-group-label">加一个环节</span>
            <span class="wfc-group-count mono">${stepCount}</span>
          </button>
          ${
            stepOpen
              ? `<div class="wfc-palette">
                  ${matchedSteps
                    .map(
                      (k) => `<button type="button" class="wfc-palette-btn wfc-draggable-card" data-drag-kind="step" data-step-kind="${k}" style="flex-direction:column;align-items:flex-start;gap:2px;" onmousedown="window.workflowCanvas.onStepMouseDown(event, '${k}')" onclick="window.workflowCanvas.onSidebarCardClick(event, 'step', '${k}')" title="整卡可拖到画布空白处放置，或单击自动加入">
                        <strong>+ ${esc(KIND_META[k].label)}</strong>
                        <span class="subtle" style="font-size:11px;font-weight:400;">${esc(KIND_META[k].sub)}</span>
                      </button>`
                    )
                    .join('')}
                </div>`
              : ''
          }
        </div>
      `;
    }

    function setSidebarSearch(val) {
      if (!ctx) return;
      const leftEl = document.querySelector('.wfc-left');
      const prevTrim = String(ctx.sidebarQuery || '').trim();
      const nextRaw = String(val ?? '');
      const nextTrim = nextRaw.trim();
      if (!prevTrim && nextTrim) {
        ctx.sidebarPreFilterScrollTop = leftEl ? leftEl.scrollTop : 0;
      }
      ctx.sidebarQuery = nextRaw;
      const groupsEl = document.getElementById('wfcLeftGroups');
      if (groupsEl) {
        groupsEl.innerHTML = renderSidebarGroupsHtml();
      }
      const clearBtn = document.getElementById('wfcSidebarSearchClear');
      if (clearBtn) {
        clearBtn.classList.toggle('hidden', !nextTrim);
      }
      if (leftEl) {
        if (prevTrim && !nextTrim) {
          if (typeof ctx.sidebarPreFilterScrollTop === 'number') {
            leftEl.scrollTop = ctx.sidebarPreFilterScrollTop;
          }
          ctx.sidebarPreFilterScrollTop = null;
        } else if (nextTrim) {
          leftEl.scrollTop = 0;
        }
      }
    }

    function clearSidebarSearch() {
      if (!ctx) return;
      const inp = document.getElementById('wfcSidebarSearch');
      if (inp) inp.value = '';
      setSidebarSearch('');
    }

    function toggleSidebarGroup(groupKey) {
      if (!ctx || !groupKey) return;
      const leftEl = document.querySelector('.wfc-left');
      const prevTop = leftEl ? leftEl.scrollTop : 0;
      ctx.sidebarGroups = ctx.sidebarGroups || { members: true, roles: true, steps: true };
      ctx.sidebarGroups[groupKey] = !ctx.sidebarGroups[groupKey];
      const groupsEl = document.getElementById('wfcLeftGroups');
      if (groupsEl) {
        groupsEl.innerHTML = renderSidebarGroupsHtml();
      }
      if (leftEl) {
        leftEl.scrollTop = prevTop;
      }
    }

    function ensureRoot() {
      let root = document.getElementById('wfcOverlayRoot');
      if (!root) {
        root = document.createElement('div');
        root.id = 'wfcOverlayRoot';
        root.className = 'wfc-overlay';
        document.body.appendChild(root);
      }
      return root;
    }

    async function open(pipeline = null, preset = 'dev_audit') {
      const agents = getAgents();
      if (pipeline && pipeline.id) {
        let g = pipeline.graph ? clone(pipeline.graph) : null;
        if (!g && Array.isArray(pipeline.steps)) {
          try {
            const dec = await api('/api/pipelines/decompile-graph', {
              method: 'POST',
              body: JSON.stringify({ steps: pipeline.steps, defaultMaxRounds: pipeline.defaultMaxRounds || 3 }),
            });
            g = dec.graph;
          } catch {
            g = makeDefaultGraphFromAgents(preset, agents).graph;
          }
        }
        ctx = {
          isEdit: true,
          id: pipeline.id,
          version: pipeline.version || 1,
          name: pipeline.name || '自定义工作流',
          description: pipeline.description || '',
          purpose: pipeline.purpose || 'custom',
          expectedRevision: pipeline.revision || 1,
          defaultMaxRounds: pipeline.defaultMaxRounds || 3,
          defaultAutoFinalFix: Boolean(pipeline.defaultAutoFinalFix),
          defaultMaxFinalFixRounds: pipeline.defaultMaxFinalFixRounds ?? 0,
          graph: g || makeDefaultGraphFromAgents(preset, agents).graph,
          selectedNodeId: null,
          selectedEdgeId: null,
          inspectorOpen: false,
          lastDroppedNodeId: null,
          validation: { valid: false, pending: true, errors: [], count: 0 },
          history: [],
          historyIdx: -1,
          connecting: null,
          savedBaseline: '',
          sidebarQuery: '',
          sidebarPreFilterScrollTop: null,
          sidebarGroups: { members: true, roles: true, steps: true },
        };
      } else {
        const seed = makeDefaultGraphFromAgents(preset, agents);
        ctx = {
          isEdit: false,
          id: `canvas-wf-${Date.now().toString(36)}`,
          version: 1,
          name: seed.name,
          description: '通过可视化画布创建（连线复用共享文件交接协议）',
          purpose: seed.purpose,
          expectedRevision: null,
          defaultMaxRounds: seed.defaultMaxRounds,
          defaultAutoFinalFix: false,
          defaultMaxFinalFixRounds: 0,
          graph: seed.graph,
          selectedNodeId: null,
          selectedEdgeId: null,
          inspectorOpen: false,
          lastDroppedNodeId: null,
          validation: { valid: false, pending: true, errors: [], count: 0 },
          history: [],
          historyIdx: -1,
          connecting: null,
          savedBaseline: '',
          sidebarQuery: '',
          sidebarPreFilterScrollTop: null,
          sidebarGroups: { members: true, roles: true, steps: true },
        };
      }
      clearTimeout(textHistoryTimer);
      textHistoryTimer = null;
      pendingTextHistoryKey = null;
      isSaving = false;
      ctx.savedBaseline = serializeDocumentSnapshot();
      pushHistory({ skipFlush: true });
      bindGlobalCanvasListeners();
      ensureRoot();
      renderOverlay({ fullRebuild: true });
      scheduleValidate();
    }

    function isTextEditableTarget(el) {
      if (!el || typeof el !== 'object') return false;
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (tag === 'INPUT') {
        const t = String(el.type || 'text').toLowerCase();
        return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file'].includes(t);
      }
      return Boolean(el.isContentEditable);
    }

    function closeConfirmModal() {
      document.getElementById('wfcConfirmModal')?.remove();
    }

    function openConfirmModal(opts = {}) {
      closeConfirmModal();
      const modal = document.createElement('div');
      modal.id = 'wfcConfirmModal';
      modal.className = 'wfc-confirm-backdrop';
      modal.setAttribute('role', 'alertdialog');
      modal.setAttribute('aria-modal', 'true');
      modal.innerHTML = `
        <div class="wfc-confirm-card" onclick="event.stopPropagation()">
          <strong class="wfc-confirm-title">${esc(opts.title || '确认操作')}</strong>
          <p class="wfc-confirm-msg">${esc(opts.message || '')}</p>
          <div class="wfc-confirm-actions">
            <button type="button" id="wfcConfirmCancelBtn" class="btn btn-secondary btn-sm">${esc(opts.cancelLabel || '继续编辑')}</button>
            <button type="button" id="wfcConfirmDiscardBtn" class="btn btn-primary btn-sm wfc-confirm-danger">${esc(opts.discardLabel || '放弃修改')}</button>
          </div>
        </div>
      `;
      const cancel = () => {
        closeConfirmModal();
        if (typeof opts.onCancel === 'function') opts.onCancel();
      };
      const discard = () => {
        closeConfirmModal();
        if (typeof opts.onDiscard === 'function') opts.onDiscard();
      };
      modal.addEventListener('click', cancel);
      modal.querySelector('#wfcConfirmCancelBtn')?.addEventListener('click', cancel);
      modal.querySelector('#wfcConfirmDiscardBtn')?.addEventListener('click', discard);
      document.body.appendChild(modal);
      modal.querySelector('#wfcConfirmCancelBtn')?.focus();
    }

    function onBeforeUnload(ev) {
      if (!ctx || !isDirty()) return;
      ev.preventDefault();
      ev.returnValue = '';
    }

    function onGlobalKeyDown(ev) {
      if (!ctx) return;
      if (document.getElementById('wfcConfirmModal')) {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          closeConfirmModal();
        }
        return;
      }
      if (document.getElementById('aiPortraitModal') || document.getElementById('aiNoticesModal')) {
        return;
      }
      if (memberDrag) return;
      const mod = (ev.ctrlKey || ev.metaKey) && !ev.altKey;
      if (!mod) return;
      const key = String(ev.key || '').toLowerCase();
      if (key === 's') {
        ev.preventDefault();
        void save(false);
        return;
      }
      if (key === 'z' || key === 'y') {
        if (isTextEditableTarget(ev.target)) return;
        const overlay = document.getElementById('wfcOverlayRoot');
        const active = document.activeElement;
        if (active && active !== document.body && overlay && !overlay.contains(active)) return;
        ev.preventDefault();
        if (key === 'y' || ev.shiftKey) {
          redo();
        } else {
          undo();
        }
      }
    }

    function bindGlobalCanvasListeners() {
      if (globalListenersBound) return;
      globalListenersBound = true;
      window.addEventListener('beforeunload', onBeforeUnload);
      window.addEventListener('keydown', onGlobalKeyDown);
    }

    function unbindGlobalCanvasListeners() {
      if (!globalListenersBound) return;
      globalListenersBound = false;
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('keydown', onGlobalKeyDown);
    }

    function cleanupMemberDragDom() {
      window.__aiAvatarSuppressHover = false;
      document.getElementById('wfcDragGhost')?.remove();
      document.getElementById('wfcDropPreview')?.remove();
      clearHelperLines();
      document.querySelectorAll('.wfc-draggable-card.dragging, .wfc-member-btn.dragging').forEach((el) => el.classList.remove('dragging'));
      document.querySelectorAll('.wfc-node.drop-target, .wfc-node.drop-invalid').forEach((el) => {
        el.classList.remove('drop-target', 'drop-invalid');
        el.removeAttribute('data-drop-hint');
      });
    }

    function forceClose() {
      clearTimeout(validateTimer);
      clearTimeout(textHistoryTimer);
      textHistoryTimer = null;
      pendingTextHistoryKey = null;
      closeConfirmModal();
      cleanupMemberDragDom();
      unbindGlobalCanvasListeners();
      if (memberDrag) {
        window.removeEventListener('mousemove', memberDrag.onMove);
        window.removeEventListener('mouseup', memberDrag.onUp);
        window.removeEventListener('keydown', memberDrag.onKey);
        memberDrag = null;
      }
      dragState = null;
      panState = null;
      isSaving = false;
      ctx = null;
      const root = document.getElementById('wfcOverlayRoot');
      if (root) root.remove();
    }

    function requestClose() {
      if (!ctx || isSaving) return false;
      flushPendingHistory();
      if (!isDirty()) {
        forceClose();
        return true;
      }
      openConfirmModal({
        title: '有尚未保存的画布修改',
        message: '当前工作流包含未保存的改动。如果现在返回，这些修改将会丢失（草稿不会保存到浏览器本地存储）。',
        cancelLabel: '继续编辑',
        discardLabel: '放弃修改并返回',
        onDiscard: () => forceClose(),
      });
      return false;
    }

    function close(force = false) {
      if (force === true) {
        forceClose();
        return true;
      }
      return requestClose();
    }

    function toggleInspector(forceVal) {
      if (!ctx) return;
      ctx.inspectorOpen = typeof forceVal === 'boolean' ? forceVal : !ctx.inspectorOpen;
      renderOverlay();
    }

    function requestApplyPreset(preset, selectEl) {
      if (selectEl) selectEl.value = '';
      if (!ctx || !preset || isSaving) return;
      flushPendingHistory();
      if (!isDirty()) {
        applyPreset(preset);
        return;
      }
      openConfirmModal({
        title: '切换模板将替换当前修改',
        message: '当前画布包含尚未保存的修改。是否放弃当前内容并套用新模板？（切换后仍可通过「撤销」恢复原状）',
        cancelLabel: '继续编辑',
        discardLabel: '放弃并切换模板',
        onDiscard: () => applyPreset(preset),
      });
    }

    function applyPreset(preset) {
      if (!ctx || !preset) return;
      flushPendingHistory();
      const seed = makeDefaultGraphFromAgents(preset, getAgents());
      const keepViewport = clone(ctx.graph?.viewport || { x: 0, y: 0, zoom: 1 });
      ctx.graph = { ...seed.graph, viewport: keepViewport };
      if (!ctx.isEdit) ctx.name = seed.name;
      ctx.purpose = seed.purpose || 'custom';
      ctx.defaultMaxRounds = seed.defaultMaxRounds;
      ctx.selectedNodeId = null;
      ctx.selectedEdgeId = null;
      ctx.inspectorOpen = false;
      ctx.validation = { valid: false, pending: true, errors: [], count: 0 };
      pushHistory({ skipFlush: true });
      renderOverlay();
      scheduleValidate();
    }

    function addNode(kind, extra = {}) {
      if (!ctx) return;
      const count = ctx.graph.nodes.filter((n) => n.kind !== 'start' && n.kind !== 'end').length;
      const agents = getAgents();
      const id = uniqueNodeId(kind === 'human_gate' ? 'gate' : kind);
      const hasExplicitPos = extra.position && typeof extra.position.x === 'number' && typeof extra.position.y === 'number';
      const node = {
        id,
        kind,
        name: extra.name || `${KIND_META[kind]?.label || kind} ${count + 1}`,
        position: hasExplicitPos ? { x: extra.position.x, y: extra.position.y } : { x: 200 + (count % 4) * 230, y: 160 },
        ...(kind !== 'human_gate'
          ? {
              agentId: extra.bindingMode === 'role' ? '' : (extra.agentId || agents[0]?.id || ''),
              bindingMode: extra.bindingMode || (extra.agentId ? 'fixed' : 'role'),
              roleSlot: extra.roleSlot || (kind === 'audit' ? 'auditor' : 'developer'),
              promptTemplate:
                kind === 'audit'
                  ? '请审查改动，首行输出 [VERDICT: APPROVE] 或 [VERDICT: REJECT]：\n{{prev_output}}'
                  : kind === 'notify'
                    ? '请把前面所有步骤的结果整理成清晰的最终汇报：\n{{prev_output}}'
                    : '请根据需求完成工作：\n{{input}}',
            }
          : { promptTemplate: '' }),
        ...(kind === 'audit' || kind === 'human_gate' ? { maxRounds: ctx.defaultMaxRounds || 3 } : {}),
      };

      ctx.graph.nodes.push(node);

      if (!hasExplicitPos) {
        // Click-to-add path: auto-insert cleanly before __end__ and keep tidy horizontal layout
        const startNode = ctx.graph.nodes.find((n) => n.kind === 'start');
        const endNode = ctx.graph.nodes.find((n) => n.kind === 'end');
        const prevWorkNode = [...ctx.graph.nodes].reverse().find((n) => n.kind === 'work' && n.id !== id);
        if (endNode) {
          const toEndEdges = ctx.graph.edges.filter((e) => e.target === endNode.id && e.sourcePort !== 'reject');
          const newOutPort = kind === 'audit' || kind === 'human_gate' ? 'approve' : 'out';
          if (toEndEdges.length > 0) {
            for (const ed of toEndEdges) {
              ed.target = id;
              ed.targetPort = 'in';
            }
          } else if (startNode) {
            ctx.graph.edges.push({
              id: uniqueEdgeId(),
              source: startNode.id,
              sourcePort: 'out',
              target: id,
              targetPort: 'in',
            });
          }
          ctx.graph.edges.push({
            id: uniqueEdgeId(),
            source: id,
            sourcePort: newOutPort,
            target: endNode.id,
            targetPort: 'in',
            label: '交接',
          });
        }

        if (kind === 'audit' && prevWorkNode && !ctx.graph.edges.some((e) => e.sourcePort === 'reject')) {
          ctx.graph.edges.push({
            id: uniqueEdgeId(),
            source: id,
            sourcePort: 'reject',
            target: prevWorkNode.id,
            targetPort: 'in',
            maxRounds: Number(ctx.defaultMaxRounds) || 3,
            label: '退回修改',
          });
        }

        const ordered = [
          startNode,
          ...ctx.graph.nodes.filter((n) => n.kind !== 'start' && n.kind !== 'end'),
          endNode,
        ].filter(Boolean);
        ordered.forEach((n, idx) => {
          n.position = { x: 40 + idx * 240, y: 160 };
        });
      }

      ctx.selectedNodeId = id;
      ctx.selectedEdgeId = null;
      ctx.inspectorOpen = extra.openInspector !== undefined ? Boolean(extra.openInspector) : true;
      ctx.lastDroppedNodeId = extra.animateDrop ? id : null;
      pushHistory();
      renderOverlay();
      scheduleValidate();
    }

    function applyQuickTask(nodeId, chipIdx) {
      const n = getNode(nodeId);
      const chip = QUICK_TASK_CHIPS[chipIdx];
      if (!n || !chip) return;
      n.promptTemplate = chip.template;
      pushHistory();
      renderOverlay();
      scheduleValidate();
    }

    function insertPlaceholder(nodeId, ph) {
      const n = getNode(nodeId);
      if (!n) return;
      n.promptTemplate = `${n.promptTemplate || ''}${n.promptTemplate && !String(n.promptTemplate).endsWith('\n') ? '\n' : ''}${ph}`;
      pushHistory();
      renderOverlay();
      scheduleValidate();
    }

    async function previewPrompt(nodeId) {
      const n = getNode(nodeId);
      if (!n || !ctx) return;
      const box = document.getElementById('wfcPromptPreviewBox');
      if (!box) return;
      try {
        const validStepIds = (ctx.graph.nodes || [])
          .filter((x) => x.kind !== 'start' && x.kind !== 'end')
          .map((x) => x.id);
        const res = await api('/api/pipelines/preview-prompt', {
          method: 'POST',
          body: JSON.stringify({
            promptTemplate: n.promptTemplate || '',
            sampleVars: {
              input: '示例任务需求：完成模块化功能并补充单元测试',
              prev_output: '示例上一步产出摘要',
              last_audit: '[VERDICT: REJECT] 请补充错误处理',
              changed_files: 'src/demo.ts',
              test_results: 'exit=0',
            },
            validStepIds,
          }),
        });
        const warn =
          Array.isArray(res.unknownVariables) && res.unknownVariables.length
            ? `⚠️ 未识别占位符：${res.unknownVariables.join(', ')}\n---\n`
            : '';
        box.textContent = `${warn}${res.rendered || '（空提示词）'}`;
        box.classList.remove('hidden');
      } catch (err) {
        box.textContent = `预览失败：${err.message || err}`;
        box.classList.remove('hidden');
      }
    }

    function addMemberNode(agentId, position = null) {
      const ag = getAgentById(agentId);
      if (!ag) return;
      const isAud = /审计|review|qa/i.test(ag.role || '');
      const taskName = isAud ? '代码复验' : '开发任务';
      addNode(isAud ? 'audit' : 'work', {
        name: taskName,
        agentId: ag.id,
        bindingMode: 'fixed',
        position,
        animateDrop: Boolean(position),
        openInspector: !position,
      });
    }

    function addRoleNode(roleSlot, position = null) {
      if (!roleSlot) return;
      const kind = defaultKindForRole(roleSlot);
      addNode(kind, {
        name: defaultTaskNameForRole(roleSlot),
        bindingMode: 'role',
        roleSlot,
        position,
        animateDrop: Boolean(position),
        openInspector: !position,
      });
    }

    function replaceNodeAgent(nodeId, agentId) {
      if (!ctx || !nodeId || !agentId) return false;
      const n = getNode(nodeId);
      const ag = getAgentById(agentId);
      if (!n || !ag) return false;
      if (['start', 'end', 'human_gate'].includes(n.kind)) {
        toast(`「${n.name || KIND_META[n.kind]?.label}」不需要绑定 AI 成员`, 'info');
        return false;
      }
      const prevName = agentName(n.agentId);
      n.bindingMode = 'fixed';
      n.agentId = ag.id;
      // If node title was previously auto-named after the old member, keep it synced; preserve custom task titles!
      if (n.name && prevName && n.name.trim() === prevName.trim()) {
        n.name = ag.name;
      }
      ctx.selectedNodeId = n.id;
      ctx.selectedEdgeId = null;
      ctx.lastDroppedNodeId = n.id;
      pushHistory();
      renderOverlay();
      scheduleValidate();
      toast(`已将「${n.name || KIND_META[n.kind]?.label}」替换为「${ag.name}」`, 'success');
      return true;
    }

    function replaceNodeRole(nodeId, roleSlot) {
      if (!ctx || !nodeId || !roleSlot) return false;
      const n = getNode(nodeId);
      if (!n) return false;
      if (['start', 'end', 'human_gate'].includes(n.kind)) {
        toast(`「${n.name || KIND_META[n.kind]?.label}」不需要绑定 AI 角色`, 'info');
        return false;
      }
      const prevName = agentName(n.agentId);
      n.bindingMode = 'role';
      n.roleSlot = roleSlot;
      n.agentId = '';
      if (n.name && prevName && n.name.trim() === prevName.trim()) {
        n.name = defaultTaskNameForRole(roleSlot);
      }
      ctx.selectedNodeId = n.id;
      ctx.selectedEdgeId = null;
      ctx.lastDroppedNodeId = n.id;
      pushHistory();
      renderOverlay();
      scheduleValidate();
      toast(`已将「${n.name || KIND_META[n.kind]?.label}」切换为按角色执行：${roleLabel(roleSlot)}`, 'success');
      return true;
    }

    function deleteNode(id) {
      if (!ctx) return;
      const n = getNode(id);
      if (!n || n.kind === 'start' || n.kind === 'end') return;
      ctx.graph.nodes = ctx.graph.nodes.filter((x) => x.id !== id);
      ctx.graph.edges = ctx.graph.edges.filter((e) => e.source !== id && e.target !== id);
      ctx.selectedNodeId = null;
      pushHistory();
      renderOverlay();
      scheduleValidate();
    }

    function deleteEdge(id) {
      if (!ctx) return;
      ctx.graph.edges = ctx.graph.edges.filter((e) => e.id !== id);
      ctx.selectedEdgeId = null;
      pushHistory();
      renderOverlay();
      scheduleValidate();
    }

    function selectNode(id, ev) {
      if (!ctx) return;
      if (dragState?.moved || Date.now() - lastNodeDraggedAt < 220) return;
      const av = ev?.target?.closest?.('.ai-avatar-wrap');
      if (av && window.aiAvatars?.openPortraitFromEl) {
        window.aiAvatars.openPortraitFromEl(av);
        return;
      }
      ctx.selectedNodeId = id;
      ctx.selectedEdgeId = null;
      ctx.inspectorOpen = true;
      renderOverlay();
    }

    function selectEdge(id) {
      if (!ctx) return;
      ctx.selectedEdgeId = id;
      ctx.selectedNodeId = null;
      ctx.inspectorOpen = true;
      renderOverlay();
    }

    function setMeta(k, v) {
      if (!ctx) return;
      ctx[k] = v;
      if (k === 'name') {
        const topInp = document.getElementById('wfcNameInput');
        if (topInp && document.activeElement !== topInp && topInp.value !== String(v ?? '')) {
          topInp.value = String(v ?? '');
        }
        const inspInp = document.getElementById('wfcInspNameInput');
        if (inspInp && document.activeElement !== inspInp && inspInp.value !== String(v ?? '')) {
          inspInp.value = String(v ?? '');
        }
      }
      scheduleTextHistoryCommit(`meta:${k}`);
    }

    function updateNode(id, key, val, rerender = false) {
      const n = getNode(id);
      if (!n) return;
      const discrete =
        rerender ||
        ['bindingMode', 'roleSlot', 'agentId', 'reasoningEffortOverride', 'onFailure', 'strictReadOnly', 'timeoutSec'].includes(key);
      if (discrete) {
        flushPendingHistory();
      }
      if (val === undefined) delete n[key];
      else n[key] = val;
      if (key === 'bindingMode' && val === 'role' && !n.roleSlot) {
        n.roleSlot = n.kind === 'audit' ? 'auditor' : 'developer';
      }
      if (discrete) {
        pushHistory({ skipFlush: true });
      } else {
        scheduleTextHistoryCommit(`node:${id}:${key}`);
      }
      if (rerender) renderOverlay();
      else {
        const el = document.querySelector(`[data-node-id="${CSS.escape(id)}"] .wfc-node-head strong`);
        if (key === 'name' && el) el.textContent = val || '';
      }
      scheduleValidate();
    }

    function updateEdge(id, key, val) {
      const e = getEdge(id);
      if (!e) return;
      e[key] = val;
      scheduleTextHistoryCommit(`edge:${id}:${key}`);
      scheduleValidate();
    }

    function setRejectTarget(nodeId, targetId) {
      if (!ctx) return;
      ctx.graph.edges = ctx.graph.edges.filter((e) => !(e.source === nodeId && e.sourcePort === 'reject'));
      if (targetId) {
        ctx.graph.edges.push({
          id: uniqueEdgeId(),
          source: nodeId,
          sourcePort: 'reject',
          target: targetId,
          targetPort: 'in',
          maxRounds: Number(ctx.defaultMaxRounds) || 3,
          label: '退回修改',
        });
      }
      pushHistory();
      renderOverlay();
      scheduleValidate();
    }

    function updateBudget(raw) {
      if (!ctx) return;
      const n = Math.min(10, Math.max(1, Math.trunc(Number(raw) || 3)));
      ctx.defaultMaxRounds = n;
      for (const nd of ctx.graph.nodes) {
        if (nd.kind === 'audit' || nd.kind === 'human_gate') nd.maxRounds = n;
      }
      for (const ed of ctx.graph.edges) {
        if (ed.sourcePort === 'reject') ed.maxRounds = n;
      }
      pushHistory();
      renderOverlay();
      scheduleValidate();
    }

    function autoConnect() {
      if (!ctx) return;
      const start = ctx.graph.nodes.find((n) => n.kind === 'start');
      const end = ctx.graph.nodes.find((n) => n.kind === 'end');
      const middle = ctx.graph.nodes
        .filter((n) => n.kind !== 'start' && n.kind !== 'end')
        .sort((a, b) => (a.position?.x || 0) - (b.position?.x || 0));
      const seq = [start, ...middle, end].filter(Boolean);
      const rejects = ctx.graph.edges.filter((e) => e.sourcePort === 'reject');
      const nextEdges = [];
      for (let i = 0; i < seq.length - 1; i++) {
        const s = seq[i];
        const t = seq[i + 1];
        nextEdges.push({
          id: `e_auto_${i}`,
          source: s.id,
          sourcePort: s.kind === 'audit' || s.kind === 'human_gate' ? 'approve' : 'out',
          target: t.id,
          targetPort: 'in',
          label: i === 0 ? '' : '交接',
        });
      }
      ctx.graph.edges = [...nextEdges, ...rejects];
      pushHistory();
      renderOverlay();
      scheduleValidate();
    }

    function autoLayout() {
      if (!ctx) return;
      const start = ctx.graph.nodes.find((n) => n.kind === 'start');
      const end = ctx.graph.nodes.find((n) => n.kind === 'end');
      const middle = ctx.graph.nodes.filter((n) => n.kind !== 'start' && n.kind !== 'end');
      const ordered = [start, ...middle, end].filter(Boolean);
      ordered.forEach((n, idx) => {
        n.position = { x: 40 + idx * 240, y: 160 };
      });
      pushHistory();
      renderOverlay();
    }

    function zoomBy(delta) {
      if (!ctx) return;
      ctx.graph.viewport = ctx.graph.viewport || { x: 0, y: 0, zoom: 1 };
      ctx.graph.viewport.zoom = Math.min(2.0, Math.max(0.5, Number((ctx.graph.viewport.zoom + delta).toFixed(2))));
      renderOverlay();
    }

    function fitView() {
      if (!ctx) return;
      const wrap = document.getElementById('wfcStageWrap');
      ctx.graph.viewport = ctx.graph.viewport || { x: 0, y: 0, zoom: 1 };
      if (wrap && ctx.graph.nodes?.length) {
        let maxX = 400;
        let maxY = 260;
        for (const n of ctx.graph.nodes) {
          maxX = Math.max(maxX, (Number(n.position?.x) || 0) + 240);
          maxY = Math.max(maxY, (Number(n.position?.y) || 0) + 140);
        }
        const scaleX = (wrap.clientWidth - 40) / maxX;
        const scaleY = (wrap.clientHeight - 40) / maxY;
        ctx.graph.viewport.zoom = Math.min(1.0, Math.max(0.5, Number(Math.min(scaleX, scaleY).toFixed(2))));
      } else {
        ctx.graph.viewport.zoom = 1;
      }
      renderOverlay();
      const nextWrap = document.getElementById('wfcStageWrap');
      if (nextWrap) {
        nextWrap.scrollLeft = 0;
        nextWrap.scrollTop = 0;
      }
    }

    function undo() {
      if (!ctx) return;
      flushPendingHistory();
      if (ctx.historyIdx <= 0) return;
      ctx.historyIdx -= 1;
      restoreHistoryEntry(ctx.history[ctx.historyIdx]);
      renderOverlay();
      scheduleValidate();
    }

    function redo() {
      if (!ctx) return;
      flushPendingHistory();
      if (ctx.historyIdx >= ctx.history.length - 1) return;
      ctx.historyIdx += 1;
      restoreHistoryEntry(ctx.history[ctx.historyIdx]);
      renderOverlay();
      scheduleValidate();
    }

    async function uploadAvatar(agentId, inputEl) {
      const file = inputEl?.files?.[0];
      if (!file) return;
      try {
        if (window.aiAvatars?.verifyLocalImageFile) {
          await window.aiAvatars.verifyLocalImageFile(file);
        } else if (file.size > 512 * 1024) {
          throw new Error('头像图片不能超过 512 KB');
        }
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        const dataBase64 = btoa(bin);
        await api(`/api/agents/${encodeURIComponent(agentId)}/avatar`, {
          method: 'POST',
          body: JSON.stringify({ dataBase64 }),
        });
        if (onAgentsChanged) await onAgentsChanged();
        renderOverlay({ refreshSidebar: true });
        toast('已更新成员本地自定义头像', 'success');
      } catch (err) {
        toast(err.message || '头像上传失败', 'error');
      } finally {
        if (inputEl) inputEl.value = '';
      }
    }

    async function resetAvatar(agentId) {
      try {
        await api(`/api/agents/${encodeURIComponent(agentId)}/avatar`, { method: 'DELETE' });
        if (onAgentsChanged) await onAgentsChanged();
        renderOverlay({ refreshSidebar: true });
        toast('已恢复默认原创拟人头像', 'success');
      } catch (err) {
        toast(err.message || '恢复默认头像失败', 'error');
      }
    }

    // ----------------------------------------------------------------------
    // Pointer-based Sidebar Whole-Card Drag (members, roles, step kinds)
    // Entire card (avatar, title, role text, blank padding, borders) is draggable.
    // ----------------------------------------------------------------------
    function findNodeUnderPoint(clientX, clientY) {
      const els = document.querySelectorAll('#wfcStage .wfc-node');
      for (const el of els) {
        const r = el.getBoundingClientRect();
        if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
          return { el, id: el.dataset.nodeId, node: getNode(el.dataset.nodeId) };
        }
      }
      return null;
    }

    function ensureDragGhost(visual) {
      let ghost = document.getElementById('wfcDragGhost');
      if (!ghost) {
        ghost = document.createElement('div');
        ghost.id = 'wfcDragGhost';
        ghost.className = 'wfc-drag-ghost';
        ghost.innerHTML = `${visual.iconHtml}<div class="wfc-ghost-meta"><strong>${esc(visual.title)}</strong><span>${esc(visual.sub)}</span></div>`;
        document.body.appendChild(ghost);
      }
      return ghost;
    }

    function showDropPreview(visual, x, y) {
      const stage = document.getElementById('wfcStage');
      if (!stage) return;
      let prev = document.getElementById('wfcDropPreview');
      if (!prev) {
        prev = document.createElement('div');
        prev.id = 'wfcDropPreview';
        prev.className = 'wfc-drop-preview';
        prev.innerHTML = `${visual.previewIconHtml}<div class="wfc-node-meta"><strong>松手放置于此</strong><span class="subtle">${esc(visual.title)}</span></div>`;
        stage.appendChild(prev);
      }
      prev.style.left = `${x}px`;
      prev.style.top = `${y}px`;
    }

    function hideDropPreview() {
      document.getElementById('wfcDropPreview')?.remove();
    }

    function buildDragVisual(descriptor) {
      if (descriptor.kind === 'member') {
        const ag = getAgentById(descriptor.agentId);
        if (!ag) return null;
        return {
          title: ag.name,
          sub: ag.role || 'AI 成员',
          replaceHint: `替换为 ${ag.name}`,
          iconHtml: avatarHtml(ag, 38, 'wfc-ghost-avatar'),
          previewIconHtml: avatarHtml(ag, 34),
          canReplace: true,
        };
      }
      if (descriptor.kind === 'role') {
        const lbl = roleLabel(descriptor.roleSlot);
        const defAg = resolveRoleDefaultAgent(descriptor.roleSlot);
        return {
          title: lbl,
          sub: defAg ? `按角色绑定 · ${defAg.name}` : '按角色绑定',
          replaceHint: `按角色切换为 ${lbl}`,
          iconHtml: avatarHtml(defAg || { id: descriptor.roleSlot, name: lbl }, 38, 'wfc-ghost-avatar'),
          previewIconHtml: avatarHtml(defAg || { id: descriptor.roleSlot, name: lbl }, 34),
          canReplace: true,
        };
      }
      if (descriptor.kind === 'step') {
        const km = KIND_META[descriptor.stepKind] || KIND_META.work;
        const badgeIcon =
          descriptor.stepKind === 'human_gate'
            ? '<span class="wfc-gate-icon" aria-hidden="true">✋</span>'
            : `<span class="wfc-step-drag-badge" style="background:${km.color};" aria-hidden="true">+</span>`;
        return {
          title: km.label,
          sub: km.sub || '流程环节',
          replaceHint: '',
          iconHtml: badgeIcon,
          previewIconHtml: badgeIcon,
          canReplace: false,
        };
      }
      return null;
    }

    function startSidebarCardDrag(ev, descriptor) {
      if (ev.button !== 0 || !ctx) return;
      const visual = buildDragVisual(descriptor);
      if (!visual) return;
      ev.preventDefault();
      window.aiAvatars?.hideHoverPreview?.();
      const sourceBtn = ev.currentTarget;

      const state = {
        descriptor,
        visual,
        sourceBtn,
        startX: ev.clientX,
        startY: ev.clientY,
        active: false,
        cancelled: false,
        hoverNodeId: null,
        hoverReplaceable: false,
        dropPos: null,
      };

      const onMove = (moveEv) => {
        if (state.cancelled) return;
        const dx = moveEv.clientX - state.startX;
        const dy = moveEv.clientY - state.startY;
        if (!state.active && Math.hypot(dx, dy) < 4) return;
        if (!state.active) {
          state.active = true;
          window.__aiAvatarSuppressHover = true;
          window.aiAvatars?.hideHoverPreview?.();
          sourceBtn?.classList?.add('dragging');
        }
        const ghost = ensureDragGhost(visual);
        ghost.style.left = `${moveEv.clientX}px`;
        ghost.style.top = `${moveEv.clientY}px`;

        document.querySelectorAll('#wfcStage .wfc-node.drop-target, #wfcStage .wfc-node.drop-invalid').forEach((el) => {
          el.classList.remove('drop-target', 'drop-invalid');
          el.removeAttribute('data-drop-hint');
        });
        state.hoverNodeId = null;
        state.hoverReplaceable = false;
        state.dropPos = null;

        const wrap = document.getElementById('wfcStageWrap');
        const stage = document.getElementById('wfcStage');
        const wrapRect = wrap?.getBoundingClientRect();
        const inCanvas =
          wrapRect &&
          moveEv.clientX >= wrapRect.left &&
          moveEv.clientX <= wrapRect.right &&
          moveEv.clientY >= wrapRect.top &&
          moveEv.clientY <= wrapRect.bottom;

        if (!inCanvas || !stage) {
          hideDropPreview();
          clearHelperLines();
          return;
        }

        const hit = findNodeUnderPoint(moveEv.clientX, moveEv.clientY);
        if (hit && hit.node) {
          hideDropPreview();
          clearHelperLines();
          state.hoverNodeId = hit.id;
          if (visual.canReplace && !['start', 'end', 'human_gate'].includes(hit.node.kind)) {
            state.hoverReplaceable = true;
            hit.el.classList.add('drop-target');
            hit.el.setAttribute('data-drop-hint', visual.replaceHint);
          } else {
            hit.el.classList.add('drop-invalid');
            hit.el.setAttribute('data-drop-hint', visual.canReplace ? '不可绑定 AI' : '请拖到画布空白处');
          }
          return;
        }

        const zoom = ctx.graph.viewport?.zoom || 1;
        const stageRect = stage.getBoundingClientRect();
        const sx = (moveEv.clientX - stageRect.left) / zoom;
        const sy = (moveEv.clientY - stageRect.top) / zoom;
        const rawX = snapGrid(sx - NODE_W / 2);
        const rawY = snapGrid(sy - NODE_H / 2);
        const aligned = findAlignments(rawX, rawY, NODE_W, NODE_H, null);
        state.dropPos = { x: aligned.x, y: aligned.y };
        showDropPreview(visual, aligned.x, aligned.y);
        showHelperLines(aligned.guideX, aligned.guideY);
      };

      const onKey = (keyEv) => {
        if (keyEv.key === 'Escape') {
          state.cancelled = true;
          cleanupMemberDragDom();
        }
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        window.removeEventListener('keydown', onKey);
        memberDrag = null;
        cleanupMemberDragDom();

        if (state.cancelled) {
          suppressNextClickUntil = Date.now() + 260;
          return;
        }
        if (!state.active) {
          // Pure click (< 4px move): let onSidebarCardClick handle single click once (no duplicate!)
          return;
        }
        suppressNextClickUntil = Date.now() + 260;
        if (state.hoverNodeId) {
          if (state.hoverReplaceable) {
            if (descriptor.kind === 'member') replaceNodeAgent(state.hoverNodeId, descriptor.agentId);
            else if (descriptor.kind === 'role') replaceNodeRole(state.hoverNodeId, descriptor.roleSlot);
          }
          return;
        }
        if (state.dropPos) {
          if (descriptor.kind === 'member') {
            addMemberNode(descriptor.agentId, state.dropPos);
          } else if (descriptor.kind === 'role') {
            addRoleNode(descriptor.roleSlot, state.dropPos);
          } else if (descriptor.kind === 'step') {
            addNode(descriptor.stepKind, {
              position: state.dropPos,
              animateDrop: true,
              openInspector: false,
            });
          }
        }
      };

      state.onMove = onMove;
      state.onUp = onUp;
      state.onKey = onKey;
      memberDrag = state;
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      window.addEventListener('keydown', onKey);
    }

    function onMemberMouseDown(ev, agentId) {
      startSidebarCardDrag(ev, { kind: 'member', agentId });
    }

    function onRoleMouseDown(ev, roleSlot) {
      startSidebarCardDrag(ev, { kind: 'role', roleSlot });
    }

    function onStepMouseDown(ev, stepKind) {
      startSidebarCardDrag(ev, { kind: 'step', stepKind });
    }

    function onSidebarCardClick(ev, dragKind, targetId) {
      if (!ctx) return;
      if (Date.now() < suppressNextClickUntil) return;
      if (dragKind === 'member' || dragKind === 'role') {
        const av = ev?.target?.closest?.('.ai-avatar-wrap');
        if (av && window.aiAvatars?.openPortraitFromEl) {
          window.aiAvatars.openPortraitFromEl(av);
          return;
        }
      }
      if (dragKind === 'member') addMemberNode(targetId, null);
      else if (dragKind === 'role') addRoleNode(targetId, null);
      else if (dragKind === 'step') addNode(targetId);
    }

    // ----------------------------------------------------------------------
    // Canvas Pan, Wheel Zoom, Node Drag (with Grid Snap + Helper Lines), Port Connect
    // ----------------------------------------------------------------------
    function onStageWrapMouseDown(ev) {
      if (ev.button !== 0 || !ctx) return;
      flushPendingHistory();
      if (
        ev.target.closest?.('.wfc-node') ||
        ev.target.closest?.('.wfc-port') ||
        ev.target.closest?.('.wfc-edge') ||
        ev.target.closest?.('.wfc-float-bar')
      ) {
        return;
      }
      const wrap = document.getElementById('wfcStageWrap');
      if (!wrap) return;
      panState = {
        sx: ev.clientX,
        sy: ev.clientY,
        sl: wrap.scrollLeft,
        st: wrap.scrollTop,
      };
      wrap.classList.add('is-panning');
    }

    function onStageWheel(ev) {
      if (!ctx) return;
      ev.preventDefault();
      const wrap = document.getElementById('wfcStageWrap');
      if (!wrap) return;
      const oldZoom = ctx.graph.viewport?.zoom || 1;
      const delta = ev.deltaY < 0 ? 0.1 : -0.1;
      const nextZoom = Math.min(2.0, Math.max(0.5, Number((oldZoom + delta).toFixed(2))));
      if (nextZoom === oldZoom) return;

      const wrapRect = wrap.getBoundingClientRect();
      const ptrX = ev.clientX - wrapRect.left;
      const ptrY = ev.clientY - wrapRect.top;
      const stageX = (wrap.scrollLeft + ptrX) / oldZoom;
      const stageY = (wrap.scrollTop + ptrY) / oldZoom;

      ctx.graph.viewport = ctx.graph.viewport || { x: 0, y: 0, zoom: 1 };
      ctx.graph.viewport.zoom = nextZoom;
      renderOverlay();
      const nextWrap = document.getElementById('wfcStageWrap');
      if (nextWrap) {
        nextWrap.scrollLeft = Math.max(0, Math.round(stageX * nextZoom - ptrX));
        nextWrap.scrollTop = Math.max(0, Math.round(stageY * nextZoom - ptrY));
      }
    }

    function onNodeMouseDown(ev, id) {
      if (ev.button !== 0) return;
      if (ev.target.classList?.contains('wfc-port')) return;
      ev.stopPropagation();
      const n = getNode(id);
      if (!n) return;
      dragState = {
        id,
        sx: ev.clientX,
        sy: ev.clientY,
        ox: Number(n.position?.x) || 0,
        oy: Number(n.position?.y) || 0,
        moved: false,
      };
    }

    function onPortMouseDown(ev, source, sourcePort) {
      ev.preventDefault();
      ev.stopPropagation();
      if (!ctx) return;
      const stage = document.getElementById('wfcStage');
      const rect = stage?.getBoundingClientRect();
      const zoom = ctx.graph.viewport?.zoom || 1;
      ctx.connecting = {
        source,
        sourcePort,
        mx: rect ? (ev.clientX - rect.left) / zoom : 0,
        my: rect ? (ev.clientY - rect.top) / zoom : 0,
      };
      const svg = document.querySelector('#wfcStage svg.wfc-svg');
      if (svg) svg.outerHTML = buildEdgesSvg();
    }

    function onPortMouseUp(ev, target, targetPort) {
      ev.stopPropagation();
      if (!ctx?.connecting) return;
      const { source, sourcePort } = ctx.connecting;
      ctx.connecting = null;
      if (source !== target) {
        if (sourcePort === 'reject') {
          ctx.graph.edges = ctx.graph.edges.filter((e) => !(e.source === source && e.sourcePort === 'reject'));
        } else {
          ctx.graph.edges = ctx.graph.edges.filter((e) => !(e.source === source && e.sourcePort !== 'reject'));
        }
        ctx.graph.edges.push({
          id: uniqueEdgeId(),
          source,
          sourcePort,
          target,
          targetPort,
          ...(sourcePort === 'reject' ? { maxRounds: Number(ctx.defaultMaxRounds) || 3, label: '退回修改' } : { label: '交接' }),
        });
        pushHistory();
      }
      renderOverlay();
      scheduleValidate();
    }

    function onStageMouseMove(ev) {
      if (!ctx) return;
      if (panState) {
        const wrap = document.getElementById('wfcStageWrap');
        if (wrap) {
          wrap.scrollLeft = Math.max(0, panState.sl - (ev.clientX - panState.sx));
          wrap.scrollTop = Math.max(0, panState.st - (ev.clientY - panState.sy));
        }
        return;
      }
      const zoom = ctx.graph.viewport?.zoom || 1;
      if (dragState) {
        const dx = (ev.clientX - dragState.sx) / zoom;
        const dy = (ev.clientY - dragState.sy) / zoom;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragState.moved = true;
        if (!dragState.moved) return;
        const n = getNode(dragState.id);
        if (n) {
          const dims = nodeDims(n);
          const snappedX = snapGrid(dragState.ox + dx);
          const snappedY = snapGrid(dragState.oy + dy);
          const aligned = findAlignments(snappedX, snappedY, dims.w, dims.h, n.id);
          n.position = { x: aligned.x, y: aligned.y };
          showHelperLines(aligned.guideX, aligned.guideY);
          const el = document.querySelector(`[data-node-id="${CSS.escape(dragState.id)}"]`);
          if (el) {
            el.style.left = `${n.position.x}px`;
            el.style.top = `${n.position.y}px`;
          }
          const stage = document.getElementById('wfcStage');
          if (stage) {
            const sz = computeStageSize();
            stage.style.width = `${sz.w}px`;
            stage.style.height = `${sz.h}px`;
          }
          const svg = document.querySelector('#wfcStage svg.wfc-svg');
          if (svg) svg.outerHTML = buildEdgesSvg();
        }
      } else if (ctx.connecting) {
        const stage = document.getElementById('wfcStage');
        const rect = stage?.getBoundingClientRect();
        if (rect) {
          ctx.connecting.mx = (ev.clientX - rect.left) / zoom;
          ctx.connecting.my = (ev.clientY - rect.top) / zoom;
          const sz = computeStageSize();
          stage.style.width = `${sz.w}px`;
          stage.style.height = `${sz.h}px`;
          const svg = document.querySelector('#wfcStage svg.wfc-svg');
          if (svg) svg.outerHTML = buildEdgesSvg();
        }
      }
    }

    function onStageMouseUp() {
      if (panState) {
        document.getElementById('wfcStageWrap')?.classList.remove('is-panning');
        panState = null;
      }
      if (dragState) {
        clearHelperLines();
        if (dragState.moved) {
          lastNodeDraggedAt = Date.now();
          pushHistory();
        }
        dragState = null;
      }
      if (ctx?.connecting) {
        ctx.connecting = null;
        const svg = document.querySelector('#wfcStage svg.wfc-svg');
        if (svg) svg.outerHTML = buildEdgesSvg();
      }
    }

    async function save(runAfter, opts = {}) {
      if (!ctx || isSaving) return false;
      flushPendingHistory();
      const execCount = (ctx.graph.nodes || []).filter((n) => n.kind !== 'start' && n.kind !== 'end').length;
      if (execCount === 0) {
        toast('请先从左侧拖入至少一位 AI 成员再保存', 'warning');
        return false;
      }
      const asNew = Boolean(opts.asNew);
      const targetIsEdit = !asNew && Boolean(ctx.isEdit);
      const targetId = asNew
        ? `canvas-wf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
        : ctx.id;
      const baseName = (ctx.name || '').trim() || '画布工作流';
      const targetName = asNew
        ? baseName.includes('副本')
          ? baseName
          : `${baseName}（副本）`
        : baseName;

      isSaving = true;
      setSaveButtonsDisabled(true);
      try {
        const payload = {
          id: targetId,
          name: targetName,
          description: ctx.description,
          purpose: ctx.purpose,
          defaultMaxRounds: Number(ctx.defaultMaxRounds) || 3,
          defaultAutoFinalFix: Boolean(ctx.defaultAutoFinalFix),
          defaultMaxFinalFixRounds: Number(ctx.defaultMaxFinalFixRounds) || 0,
          expectedRevision: targetIsEdit ? ctx.expectedRevision : undefined,
          graph: ctx.graph,
        };
        const res = targetIsEdit
          ? await api(`/api/pipelines/${encodeURIComponent(targetId)}`, { method: 'PUT', body: JSON.stringify(payload) })
          : await api('/api/pipelines', { method: 'POST', body: JSON.stringify(payload) });
        const saved = res.pipeline;
        // Only switch current pipeline identity/version/name AFTER save succeeds!
        ctx.isEdit = true;
        ctx.id = saved.id;
        ctx.version = saved.version || 1;
        ctx.name = saved.name;
        ctx.expectedRevision = saved.revision || 1;
        ctx.savedBaseline = serializeDocumentSnapshot();
        toast(`已保存画布工作流「${saved.name}」（v${saved.version || 1}）`, 'success');
        forceClose();
        if (onSaved) await onSaved(saved);
        if (runAfter && onUseInHome) onUseInHome(saved.id);
        return true;
      } catch (err) {
        toast(err.message || '保存画布工作流失败', 'error');
        if (ctx) {
          ctx.validation = { valid: false, blank: false, pending: false, errors: [err.message || '保存失败'], count: 0 };
          updateValidationBadge();
          updateDirtyIndicator();
        }
        return false;
      } finally {
        isSaving = false;
        setSaveButtonsDisabled(false);
      }
    }

    async function saveAsNew() {
      return save(false, { asNew: true });
    }

    function getDebugState() {
      if (!ctx) return null;
      return {
        id: ctx.id,
        isEdit: ctx.isEdit,
        version: ctx.version,
        name: ctx.name,
        expectedRevision: ctx.expectedRevision,
        defaultMaxRounds: ctx.defaultMaxRounds,
        dirty: isDirty(),
        isSaving,
        historyLen: ctx.history.length,
        historyIdx: ctx.historyIdx,
      };
    }

    return {
      open,
      close,
      requestClose,
      isDirty,
      getDebugState,
      flushPendingHistory,
      toggleInspector,
      requestApplyPreset,
      applyPreset,
      setSidebarSearch,
      clearSidebarSearch,
      toggleSidebarGroup,
      addNode,
      addMemberNode,
      addRoleNode,
      replaceNodeAgent,
      replaceNodeRole,
      applyQuickTask,
      insertPlaceholder,
      previewPrompt,
      deleteNode,
      deleteEdge,
      selectNode,
      selectEdge,
      setMeta,
      updateNode,
      updateEdge,
      setRejectTarget,
      updateBudget,
      autoConnect,
      autoLayout,
      zoomBy,
      fitView,
      undo,
      redo,
      uploadAvatar,
      resetAvatar,
      onMemberMouseDown,
      onRoleMouseDown,
      onStepMouseDown,
      onSidebarCardClick,
      onStageWrapMouseDown,
      onStageWheel,
      onNodeMouseDown,
      onPortMouseDown,
      onPortMouseUp,
      onStageMouseMove,
      onStageMouseUp,
      save,
      saveAsNew,
    };
  }

  window.createWorkflowCanvasController = createController;
})();
