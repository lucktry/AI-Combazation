/* ==========================================================================
   AI Combazation P2.1-C — Native HTML+SVG 3-Pane Workflow Canvas Editor
   Zero external dependencies. Keeps legacy openPipelineEditorModal intact.
   ========================================================================== */
(function () {
  'use strict';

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
            { id: '__end__', kind: 'end', name: '交付完成', position: { x: 560, y: 180 } },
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
            { id: 'dev', kind: 'work', name: '执行开发', position: { x: 210, y: 160 }, agentId: devId, bindingMode: devId ? 'fixed' : 'role', roleSlot: 'developer', promptTemplate: '请完成任务并说明改动摘要：\n{{input}}' },
            { id: 'review', kind: 'audit', name: '复验审查', position: { x: 460, y: 160 }, agentId: relayId, bindingMode: relayId ? 'fixed' : 'role', roleSlot: 'auditor', maxRounds: 3, promptTemplate: '请审查改动并在首行输出 [VERDICT: APPROVE] 或 [VERDICT: REJECT]：\n{{prev_output}}' },
            { id: '__end__', kind: 'end', name: '验收通过', position: { x: 720, y: 160 } },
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
            { id: '__start__', kind: 'start', name: '开始', position: { x: 30, y: 160 } },
            { id: 'dev', kind: 'work', name: '开发实现', position: { x: 180, y: 160 }, agentId: devId, bindingMode: 'role', roleSlot: 'developer', promptTemplate: '需求：\n{{input}}\n{{#if last_audit}}\n退回意见：\n{{last_audit}}\n{{/if}}' },
            { id: 'audit', kind: 'audit', name: '复验审计', position: { x: 420, y: 160 }, agentId: audId, bindingMode: 'role', roleSlot: 'auditor', maxRounds: 3, promptTemplate: '请审查改动，首行输出 [VERDICT: APPROVE] 或 [VERDICT: REJECT]：\n{{prev_output}}' },
            { id: 'gate', kind: 'human_gate', name: '人工批准', position: { x: 660, y: 160 }, maxRounds: 3, promptTemplate: '确认成果与验收结论后批准交付' },
            { id: '__end__', kind: 'end', name: '交付完成', position: { x: 900, y: 160 } },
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

    // Default: dev_audit (双 AI 开发与复验)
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
    const { api, getAgents, getRoles, toast, onSaved, onUseInHome } = opts;
    let ctx = null; // active canvas editor state
    let validateTimer = null;
    let dragState = null;
    let draggingMemberId = null;

    function pushHistory() {
      if (!ctx) return;
      ctx.history = ctx.history.slice(0, ctx.historyIdx + 1);
      ctx.history.push(clone(ctx.graph));
      if (ctx.history.length > 30) ctx.history.shift();
      ctx.historyIdx = ctx.history.length - 1;
    }

    function scheduleValidate() {
      clearTimeout(validateTimer);
      validateTimer = setTimeout(async () => {
        if (!ctx) return;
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
          const execCount = (ctx.graph.nodes || []).filter((n) => n.kind !== 'start' && n.kind !== 'end').length;
          if (res.valid) {
            ctx.validation = { valid: true, errors: [], count: execCount };
          } else {
            ctx.validation = {
              valid: false,
              errors: Array.isArray(res.errors) && res.errors.length ? res.errors : ['图校验未通过'],
              count: 0,
            };
          }
        } catch (err) {
          ctx.validation = { valid: false, errors: [err.message || '图校验未通过'], count: 0 };
        }
        updateValidationBadge();
      }, 220);
    }

    function updateValidationBadge() {
      const el = document.getElementById('wfcValidateBadge');
      if (!el || !ctx) return;
      if (ctx.validation?.valid) {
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
        if (!ctx.validation?.valid && ctx.validation?.errors?.length) {
          errBox.textContent = ctx.validation.errors.join('；');
          errBox.classList.remove('hidden');
        } else {
          errBox.classList.add('hidden');
        }
      }
    }

    function getNode(id) {
      return ctx?.graph.nodes.find((n) => n.id === id);
    }

    function getEdge(id) {
      return ctx?.graph.edges.find((e) => e.id === id);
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
      const ag = getAgents().find((a) => a.id === agentId);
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

    function portPos(node, side) {
      const x = Number(node.position?.x) || 0;
      const y = Number(node.position?.y) || 0;
      const w = node.kind === 'start' || node.kind === 'end' ? 110 : 186;
      const h = node.kind === 'start' || node.kind === 'end' ? 50 : 78;
      if (side === 'in') return { x, y: y + h / 2 };
      if (side === 'reject') return { x: x + w / 2, y: y + h };
      return { x: x + w, y: y + h / 2 };
    }

    function computeStageSize() {
      let maxX = 1600;
      let maxY = 900;
      if (ctx?.graph?.nodes) {
        for (const n of ctx.graph.nodes) {
          const x = (Number(n.position?.x) || 0) + 220;
          const y = (Number(n.position?.y) || 0) + 180;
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
              <span class="badge ${isRej ? 'badge-warning' : 'badge-primary'}">${isRej ? '退回修改线' : '正向交付线'}</span>
            </div>
            <div class="card-subtle" style="font-size:12.5px;">
              <div><strong>从：</strong>${esc(s?.name || edge.source)}</div>
              <div><strong>到：</strong>${esc(t?.name || edge.target)}</div>
            </div>
            <div class="wfc-handoff-mechanism">
              <strong>底层交接机制：共享文件协作协议</strong>
              <div class="muted" style="font-size:12px;line-height:1.5;">
                这条连线复用与 Gemini ↔ Codex 相同的协作机制：每次任务自动建立独立 <code>协作.md</code>，Hub 唯一写入状态并校验修订号（防冲突/防重放/防伪造），默认不跨线传递密钥、环境变量或系统提示词。
              </div>
            </div>
            <div class="field-group">
              <label class="field-label">连线标签</label>
              <input class="input input-sm" value="${esc(edge.label || '')}" placeholder="${isRej ? '退回修改' : '交付下一步'}" oninput="window.workflowCanvas.updateEdge('${esc(edge.id)}', 'label', this.value)" />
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
            <strong>快速提示</strong>
            <div class="muted" style="font-size:12.5px;line-height:1.6;">
              <div>1. 从左侧点击或拖入节点 / AI 成员</div>
              <div>2. 从节点右侧圆点拖到下一节点左侧连线</div>
              <div>3. 点击任意连线查看<strong>共享文件交接机制</strong></div>
              <div>4. 点击「保存工作流」后即可在工作台一键运行</div>
            </div>
            <div class="field-group" style="margin-top:10px;">
              <label class="field-label">工作流名称</label>
              <input class="input input-sm" value="${esc(ctx.name)}" oninput="window.workflowCanvas.setMeta('name', this.value)" />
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
            <strong>${esc(km.label)}节点</strong>
            <div class="field-group">
              <label class="field-label">名称</label>
              <input class="input input-sm" value="${esc(node.name || '')}" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'name', this.value)" />
            </div>
            <div class="muted" style="font-size:12px;">入口/终点节点不可删除。</div>
          </div>
        `;
      }

      const isGate = node.kind === 'human_gate';
      const isAudit = node.kind === 'audit';
      const agents = getAgents();
      const roles = normalizedRoles();
      const rejectEdge = ctx.graph.edges.find((e) => e.source === node.id && e.sourcePort === 'reject');
      const targetOpts = ctx.graph.nodes
        .filter((n) => n.kind !== 'start' && n.kind !== 'end' && n.id !== node.id)
        .map((n) => `<option value="${esc(n.id)}" ${rejectEdge?.target === n.id ? 'selected' : ''}>${esc(n.name || n.id)}</option>`)
        .join('');

      return `
        <div class="wfc-insp-section">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong>${esc(km.label)}</strong>
            <span class="badge ${km.badge}">${esc(km.label)}</span>
          </div>
          <div class="field-group">
            <label class="field-label">① 这一步叫什么</label>
            <input class="input input-sm" value="${esc(node.name || '')}" placeholder="比如：写代码 / 查问题" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'name', this.value)" />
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
            <textarea class="textarea" data-field="promptTemplate" rows="3" placeholder="${isGate ? '提醒自己重点检查哪些内容...' : '直接写大白话，不需要懂任何代码语法...'}" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'promptTemplate', this.value)">${esc(node.promptTemplate || '')}</textarea>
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
                  <input class="input input-sm mono" data-field="modelOverride" value="${esc(node.modelOverride || '')}" placeholder="留空沿用成员默认" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'modelOverride', this.value || undefined)" />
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
                  <textarea class="textarea" data-field="systemPromptOverride" rows="2" placeholder="留空沿用成员默认系统提示词" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'systemPromptOverride', this.value || undefined)">${esc(node.systemPromptOverride || '')}</textarea>
                </div>
                <div class="field-group">
                  <label class="field-label">测试命令 testCommand（可选）</label>
                  <input class="input input-sm mono" data-field="testCommand" value="${esc(node.testCommand || '')}" placeholder="例如：npm test" oninput="window.workflowCanvas.updateNode('${esc(node.id)}', 'testCommand', this.value || undefined)" />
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

    function renderOverlay() {
      const root = document.getElementById('wfcOverlayRoot');
      if (!root) return;
      if (!ctx) {
        root.remove();
        return;
      }
      const zoom = ctx.graph.viewport?.zoom || 1;
      const agents = getAgents();
      const nodesHtml = ctx.graph.nodes
        .map((n) => {
          const km = KIND_META[n.kind] || KIND_META.work;
          const sel = ctx.selectedNodeId === n.id;
          const isEndp = n.kind === 'start' || n.kind === 'end';
          const who =
            n.kind === 'human_gate'
              ? '人工确认'
              : n.bindingMode === 'role'
                ? `角色 · ${roleLabel(n.roleSlot)}`
                : agentName(n.agentId);
          return `
            <div
              class="wfc-node ${esc(n.kind)} ${sel ? 'selected' : ''}"
              data-node-id="${esc(n.id)}"
              style="left:${Number(n.position?.x) || 0}px;top:${Number(n.position?.y) || 0}px;"
              onmousedown="window.workflowCanvas.onNodeMouseDown(event, '${esc(n.id)}')"
              onclick="window.workflowCanvas.selectNode('${esc(n.id)}')"
              ondragover="window.workflowCanvas.onNodeDragOver(event, '${esc(n.id)}')"
              ondragleave="window.workflowCanvas.onNodeDragLeave(event, '${esc(n.id)}')"
              ondrop="window.workflowCanvas.onNodeDrop(event, '${esc(n.id)}')"
            >
              ${n.kind !== 'start' ? `<div class="wfc-port wfc-port-in" data-port="in" title="拖到这里连接" onmousedown="event.stopPropagation();event.preventDefault()" onclick="event.stopPropagation()" onmouseup="window.workflowCanvas.onPortMouseUp(event, '${esc(n.id)}', 'in')"></div>` : ''}
              <div class="wfc-node-head">
                <span class="wfc-node-dot" style="background:${km.color};"></span>
                <strong class="truncate">${esc(n.name || km.label)}</strong>
              </div>
              ${!isEndp ? `<div class="wfc-node-sub truncate">${esc(who)}</div>` : ''}
              ${n.kind !== 'end' ? `<div class="wfc-port wfc-port-out" data-port="${n.kind === 'audit' || n.kind === 'human_gate' ? 'approve' : 'out'}" title="从这里拖出正向连线" onmousedown="window.workflowCanvas.onPortMouseDown(event, '${esc(n.id)}', '${n.kind === 'audit' || n.kind === 'human_gate' ? 'approve' : 'out'}')" onclick="event.stopPropagation()"></div>` : ''}
              ${n.kind === 'audit' || n.kind === 'human_gate' ? `<div class="wfc-port wfc-port-rej" data-port="reject" title="从这里拖出退回连线" onmousedown="window.workflowCanvas.onPortMouseDown(event, '${esc(n.id)}', 'reject')" onclick="event.stopPropagation()"></div>` : ''}
            </div>
          `;
        })
        .join('');

      const prevWrap = document.getElementById('wfcStageWrap');
      const prevScrollLeft = prevWrap ? prevWrap.scrollLeft : 0;
      const prevScrollTop = prevWrap ? prevWrap.scrollTop : 0;

      root.innerHTML = `
        <div class="wfc-shell">
          <div class="wfc-topbar">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
              <button type="button" class="btn btn-ghost btn-sm" onclick="window.workflowCanvas.close()">← 返回</button>
              <input id="wfcNameInput" class="input input-sm" style="width:230px;font-weight:600;" value="${esc(ctx.name)}" oninput="window.workflowCanvas.setMeta('name', this.value)" />
              <span id="wfcVersionBadge" class="badge badge-muted mono">v${ctx.version || 1}</span>
              <span id="wfcValidateBadge" class="badge badge-muted">检查中...</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <select class="select select-sm" style="width:160px;" onchange="window.workflowCanvas.applyPreset(this.value);this.value='';">
                <option value="">换模板...</option>
                <option value="dev_audit">写代码 + 自动找茬</option>
                <option value="dev_audit_gate">做完让我点头再交</option>
                <option value="file_relay_pair">跨客户端文件接力</option>
                <option value="blank">空白画布自己拼</option>
              </select>
              <button type="button" class="btn btn-secondary btn-xs" onclick="window.workflowCanvas.autoLayout()">整理排版</button>
              <button type="button" class="btn btn-secondary btn-xs" onclick="window.workflowCanvas.undo()">撤销</button>
              <button type="button" class="btn btn-secondary btn-xs" onclick="window.workflowCanvas.redo()">重做</button>
              <button type="button" id="wfcSaveBtn" class="btn btn-secondary btn-sm" onclick="window.workflowCanvas.save(false)">保存工作流</button>
              ${ctx.isEdit ? `<button type="button" id="wfcSaveAsBtn" class="btn btn-secondary btn-sm" onclick="window.workflowCanvas.saveAsNew()">另存为模板</button>` : ''}
              <button type="button" id="wfcSaveAndUseBtn" class="btn btn-primary btn-sm" onclick="window.workflowCanvas.save(true)">保存并在工作台使用</button>
            </div>
          </div>
          <div id="wfcValidationBox" class="wfc-validation-err hidden"></div>
          <div class="wfc-body">
            <div class="wfc-left">
              <div class="wfc-left-title">加一个环节（点一下自动连好）</div>
              <div class="wfc-palette">
                ${['work', 'audit', 'human_gate', 'notify']
                  .map(
                    (k) => `<button type="button" class="wfc-palette-btn" style="flex-direction:column;align-items:flex-start;gap:2px;" onclick="window.workflowCanvas.addNode('${k}')">
                      <strong>+ ${esc(KIND_META[k].label)}</strong>
                      <span class="subtle" style="font-size:11px;font-weight:400;">${esc(KIND_META[k].sub)}</span>
                    </button>`
                  )
                  .join('')}
              </div>
              <div class="wfc-left-title" style="margin-top:14px;">拖拽成员到卡片换人 · 点击直接加入</div>
              <div class="wfc-members">
                ${agents
                  .map(
                    (a) => `<button type="button" class="wfc-member-btn" draggable="true" data-agent-id="${esc(a.id)}" ondragstart="window.workflowCanvas.onMemberDragStart(event, '${esc(a.id)}')" ondragend="window.workflowCanvas.onMemberDragEnd(event)" onclick="window.workflowCanvas.addMemberNode('${esc(a.id)}')">
                      <span class="truncate"><strong>${esc(a.name)}</strong></span>
                      <span class="subtle" style="font-size:11px;">${esc(a.adapter === 'file_relay' ? '共享文件' : a.adapter === 'cli' ? (a.config?.cliPreset || 'cli') : a.adapter)}</span>
                    </button>`
                  )
                  .join('')}
              </div>
            </div>
            <div class="wfc-center" id="wfcStageWrap" onmousemove="window.workflowCanvas.onStageMouseMove(event)" onmouseup="window.workflowCanvas.onStageMouseUp(event)" ondragover="window.workflowCanvas.onStageDragOver(event)" ondrop="window.workflowCanvas.onStageDrop(event)">
              <div class="wfc-stage" id="wfcStage" style="width:${computeStageSize().w}px;height:${computeStageSize().h}px;transform:scale(${zoom});transform-origin:0 0;">
                ${buildEdgesSvg()}
                ${nodesHtml}
              </div>
              <div class="wfc-float-bar">
                <button type="button" class="btn btn-secondary btn-xs" onclick="window.workflowCanvas.autoConnect()" title="按从左到右顺序自动串连">自动连线</button>
                <button type="button" class="btn btn-secondary btn-xs" onclick="window.workflowCanvas.zoomBy(-0.1)">−</button>
                <span class="subtle" style="font-size:12px;">${Math.round(zoom * 100)}%</span>
                <button type="button" class="btn btn-secondary btn-xs" onclick="window.workflowCanvas.zoomBy(0.1)">+</button>
                <button type="button" class="btn btn-secondary btn-xs" onclick="window.workflowCanvas.fitView()" title="适应画布">适应</button>
              </div>
            </div>
            <div class="wfc-right" id="wfcInspector">${renderInspector()}</div>
          </div>
        </div>
      `;
      const nextWrap = document.getElementById('wfcStageWrap');
      if (nextWrap) {
        nextWrap.scrollLeft = prevScrollLeft;
        nextWrap.scrollTop = prevScrollTop;
      }
      updateValidationBadge();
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
          validation: { valid: true, errors: [], count: 0 },
          history: [],
          historyIdx: -1,
          connecting: null,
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
          validation: { valid: true, errors: [], count: 0 },
          history: [],
          historyIdx: -1,
          connecting: null,
        };
      }
      pushHistory();
      ensureRoot();
      renderOverlay();
      scheduleValidate();
    }

    function close() {
      ctx = null;
      const root = document.getElementById('wfcOverlayRoot');
      if (root) root.remove();
    }

    function applyPreset(preset) {
      if (!ctx || !preset) return;
      const seed = makeDefaultGraphFromAgents(preset, getAgents());
      ctx.graph = seed.graph;
      if (!ctx.isEdit) ctx.name = seed.name;
      ctx.defaultMaxRounds = seed.defaultMaxRounds;
      ctx.selectedNodeId = null;
      ctx.selectedEdgeId = null;
      pushHistory();
      renderOverlay();
      scheduleValidate();
    }

    function addNode(kind, extra = {}) {
      if (!ctx) return;
      const count = ctx.graph.nodes.filter((n) => n.kind !== 'start' && n.kind !== 'end').length;
      const agents = getAgents();
      const id = uniqueNodeId(kind === 'human_gate' ? 'gate' : kind);
      const node = {
        id,
        kind,
        name: extra.name || `${KIND_META[kind]?.label || kind} ${count + 1}`,
        position: { x: 200 + (count % 4) * 210, y: 160 },
        ...(kind !== 'human_gate'
          ? {
              agentId: extra.agentId || agents[0]?.id || '',
              bindingMode: extra.agentId ? 'fixed' : 'role',
              roleSlot: kind === 'audit' ? 'auditor' : 'developer',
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

      // Auto-insert cleanly before __end__ and wire edges automatically!
      const startNode = ctx.graph.nodes.find((n) => n.kind === 'start');
      const endNode = ctx.graph.nodes.find((n) => n.kind === 'end');
      const prevWorkNode = [...ctx.graph.nodes].reverse().find((n) => n.kind === 'work');
      ctx.graph.nodes.push(node);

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

      // If adding an audit node with a preceding work node and no reject loop yet, auto-add reject loop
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

      // Keep horizontal layout tidy automatically
      const ordered = [
        startNode,
        ...ctx.graph.nodes.filter((n) => n.kind !== 'start' && n.kind !== 'end'),
        endNode,
      ].filter(Boolean);
      ordered.forEach((n, idx) => {
        n.position = { x: 40 + idx * 230, y: 160 };
      });

      ctx.selectedNodeId = id;
      ctx.selectedEdgeId = null;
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
        const warn = Array.isArray(res.unknownVariables) && res.unknownVariables.length
          ? `⚠️ 未识别占位符：${res.unknownVariables.join(', ')}\n---\n`
          : '';
        box.textContent = `${warn}${res.rendered || '（空提示词）'}`;
        box.classList.remove('hidden');
      } catch (err) {
        box.textContent = `预览失败：${err.message || err}`;
        box.classList.remove('hidden');
      }
    }

    function addMemberNode(agentId) {
      const ag = getAgents().find((a) => a.id === agentId);
      if (!ag) return;
      const isAud = /审计|review|qa/i.test(ag.role || '');
      addNode(isAud ? 'audit' : 'work', { name: ag.name, agentId: ag.id });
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

    function selectNode(id) {
      if (!ctx) return;
      if (dragState?.moved) return;
      ctx.selectedNodeId = id;
      ctx.selectedEdgeId = null;
      renderOverlay();
    }

    function selectEdge(id) {
      if (!ctx) return;
      ctx.selectedEdgeId = id;
      ctx.selectedNodeId = null;
      renderOverlay();
    }

    function setMeta(k, v) {
      if (!ctx) return;
      ctx[k] = v;
    }

    function updateNode(id, key, val, rerender = false) {
      const n = getNode(id);
      if (!n) return;
      if (val === undefined) delete n[key];
      else n[key] = val;
      if (key === 'bindingMode' && val === 'role' && !n.roleSlot) {
        n.roleSlot = n.kind === 'audit' ? 'auditor' : 'developer';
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
        n.position = { x: 40 + idx * 230, y: 160 };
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
          maxX = Math.max(maxX, (Number(n.position?.x) || 0) + 230);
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
      if (!ctx || ctx.historyIdx <= 0) return;
      ctx.historyIdx -= 1;
      ctx.graph = clone(ctx.history[ctx.historyIdx]);
      renderOverlay();
      scheduleValidate();
    }

    function redo() {
      if (!ctx || ctx.historyIdx >= ctx.history.length - 1) return;
      ctx.historyIdx += 1;
      ctx.graph = clone(ctx.history[ctx.historyIdx]);
      renderOverlay();
      scheduleValidate();
    }

    function clearMemberDropStyles() {
      document.querySelectorAll('.wfc-node.drop-target, .wfc-node.drop-invalid').forEach((el) => {
        el.classList.remove('drop-target', 'drop-invalid');
      });
    }

    function onMemberDragStart(ev, agentId) {
      draggingMemberId = agentId;
      try {
        ev.dataTransfer?.setData('text/plain', agentId);
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'copy';
      } catch {}
      ev.currentTarget?.classList?.add('dragging');
    }

    function onMemberDragEnd(ev) {
      draggingMemberId = null;
      ev.currentTarget?.classList?.remove('dragging');
      clearMemberDropStyles();
    }

    function hasMemberDragData(ev) {
      if (draggingMemberId) return true;
      const types = ev.dataTransfer?.types;
      return Boolean(types && Array.from(types).includes('text/plain'));
    }

    function onNodeDragOver(ev, nodeId) {
      if (!hasMemberDragData(ev)) return;
      ev.stopPropagation();
      const n = getNode(nodeId);
      if (n && !['start', 'end', 'human_gate'].includes(n.kind)) {
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
        ev.currentTarget?.classList?.remove('drop-invalid');
        ev.currentTarget?.classList?.add('drop-target');
      } else {
        ev.currentTarget?.classList?.remove('drop-target');
        ev.currentTarget?.classList?.add('drop-invalid');
      }
    }

    function onNodeDragLeave(ev) {
      if (ev.relatedTarget && ev.currentTarget?.contains(ev.relatedTarget)) return;
      ev.currentTarget?.classList?.remove('drop-target', 'drop-invalid');
    }

    function onNodeDrop(ev, nodeId) {
      ev.preventDefault();
      ev.stopPropagation();
      ev.currentTarget?.classList?.remove('drop-target', 'drop-invalid');
      clearMemberDropStyles();
      const agentId = draggingMemberId || ev.dataTransfer?.getData('text/plain') || '';
      draggingMemberId = null;
      if (!ctx || !agentId) return;
      const n = getNode(nodeId);
      const ag = getAgents().find((a) => a.id === agentId);
      if (!n || !ag) return;
      if (['start', 'end', 'human_gate'].includes(n.kind)) {
        toast(`「${n.name || KIND_META[n.kind]?.label}」不需要绑定 AI 成员`, 'info');
        return;
      }
      n.bindingMode = 'fixed';
      n.agentId = ag.id;
      ctx.selectedNodeId = n.id;
      ctx.selectedEdgeId = null;
      pushHistory();
      renderOverlay();
      scheduleValidate();
      toast(`已指派「${ag.name}」负责「${n.name || KIND_META[n.kind]?.label}」`, 'success');
    }

    function onStageDragOver(ev) {
      if (!hasMemberDragData(ev)) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
    }

    function onStageDrop(ev) {
      ev.preventDefault();
      clearMemberDropStyles();
      const agentId = draggingMemberId || ev.dataTransfer?.getData('text/plain') || '';
      draggingMemberId = null;
      if (!ctx || !agentId) return;
      addMemberNode(agentId);
    }

    function onNodeMouseDown(ev, id) {
      if (ev.target.classList?.contains('wfc-port')) return;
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
      const zoom = ctx.graph.viewport?.zoom || 1;
      if (dragState) {
        const dx = (ev.clientX - dragState.sx) / zoom;
        const dy = (ev.clientY - dragState.sy) / zoom;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragState.moved = true;
        const n = getNode(dragState.id);
        if (n) {
          n.position = {
            x: Math.max(10, Math.round(dragState.ox + dx)),
            y: Math.max(10, Math.round(dragState.oy + dy)),
          };
          const el = document.querySelector(`[data-node-id="${CSS.escape(dragState.id)}"]`);
          if (el) { el.style.left = `${n.position.x}px`; el.style.top = `${n.position.y}px`; }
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
      if (dragState) {
        if (dragState.moved) pushHistory();
        dragState = null;
      }
      if (ctx?.connecting) {
        ctx.connecting = null;
        const svg = document.querySelector('#wfcStage svg.wfc-svg');
        if (svg) svg.outerHTML = buildEdgesSvg();
      }
    }

    async function save(runAfter) {
      if (!ctx) return;
      const btn = document.getElementById('wfcSaveBtn');
      if (btn) btn.disabled = true;
      try {
        const payload = {
          id: ctx.id,
          name: (ctx.name || '').trim() || '画布工作流',
          description: ctx.description,
          purpose: ctx.purpose,
          defaultMaxRounds: Number(ctx.defaultMaxRounds) || 3,
          defaultAutoFinalFix: Boolean(ctx.defaultAutoFinalFix),
          defaultMaxFinalFixRounds: Number(ctx.defaultMaxFinalFixRounds) || 0,
          expectedRevision: ctx.isEdit ? ctx.expectedRevision : undefined,
          graph: ctx.graph,
        };
        const res = ctx.isEdit
          ? await api(`/api/pipelines/${encodeURIComponent(ctx.id)}`, { method: 'PUT', body: JSON.stringify(payload) })
          : await api('/api/pipelines', { method: 'POST', body: JSON.stringify(payload) });
        const saved = res.pipeline;
        toast(`已保存画布工作流「${saved.name}」（v${saved.version || 1}）`, 'success');
        close();
        if (onSaved) await onSaved(saved);
        if (runAfter && onUseInHome) onUseInHome(saved.id);
      } catch (err) {
        toast(err.message || '保存画布工作流失败', 'error');
        ctx.validation = { valid: false, errors: [err.message || '保存失败'], count: 0 };
        updateValidationBadge();
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function saveAsNew() {
      if (!ctx) return;
      ctx.isEdit = false;
      ctx.id = `canvas-wf-${Date.now().toString(36)}`;
      ctx.expectedRevision = null;
      ctx.version = 1;
      if (!String(ctx.name || '').includes('副本')) {
        ctx.name = `${ctx.name || '画布工作流'}（副本）`;
      }
      await save(false);
    }

    return {
      open,
      close,
      applyPreset,
      addNode,
      addMemberNode,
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
      onMemberDragStart,
      onMemberDragEnd,
      onNodeDragOver,
      onNodeDragLeave,
      onNodeDrop,
      onStageDragOver,
      onStageDrop,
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
