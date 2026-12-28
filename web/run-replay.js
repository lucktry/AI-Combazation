(function () {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const replayState = {
    selectedByRun: new Map(),
  };

  function getStatusColor(status) {
    if (status === 'completed') return '#22c55e';
    if (status === 'running') return '#3b82f6';
    if (status === 'waiting_input') return '#f59e0b';
    if (status === 'failed' || status === 'review_failed') return '#ef4444';
    return '#64748b';
  }

  function getStatusLabel(status) {
    const map = {
      completed: '已完成',
      running: '执行中',
      waiting_input: '待确认',
      failed: '失败',
      review_failed: '审校未过',
      pending: '待执行',
    };
    return map[status] || status || '待执行';
  }

  function deriveSteps(run) {
    const snapSteps = run?.pipelineSnapshot?.steps;
    if (Array.isArray(snapSteps) && snapSteps.length > 0) {
      return snapSteps.map((s) => ({
        id: s.id,
        name: s.name || s.id,
        stepType: s.stepType || 'work',
      }));
    }
    const graphNodes = run?.pipelineSnapshot?.graph?.nodes;
    if (Array.isArray(graphNodes) && graphNodes.length > 0) {
      return graphNodes
        .filter((n) => n.kind !== 'start' && n.kind !== 'end')
        .map((n) => ({
          id: n.id,
          name: n.name || n.id,
          stepType: n.kind || 'work',
        }));
    }
    const seen = new Set();
    const out = [];
    for (const ex of run?.nodeExecutions || []) {
      if (!seen.has(ex.stepId)) {
        seen.add(ex.stepId);
        out.push({ id: ex.stepId, name: ex.stepName || ex.stepId, stepType: ex.stepType || 'work' });
      }
    }
    return out;
  }

  function renderPanel(run, liveNodeMap) {
    if (!run) return '';
    const steps = deriveSteps(run);
    const execs = Array.isArray(run.nodeExecutions) ? run.nodeExecutions : [];
    if (steps.length === 0 && execs.length === 0) return '';

    const statusByStep = new Map();
    for (const ex of execs) {
      statusByStep.set(ex.stepId, ex.status || 'completed');
    }
    if (liveNodeMap && typeof liveNodeMap.forEach === 'function') {
      liveNodeMap.forEach((info, stepId) => {
        if (info?.status) statusByStep.set(stepId, info.status);
      });
    } else if (run.status === 'running' && run.currentStepId) {
      statusByStep.set(run.currentStepId, 'running');
    }

    const nodeW = 148;
    const nodeH = 54;
    const gap = 34;
    const padX = 18;
    const svgW = Math.max(420, padX * 2 + steps.length * nodeW + Math.max(0, steps.length - 1) * gap);
    const svgH = 88;

    const svgItems = steps
      .map((st, idx) => {
        const x = padX + idx * (nodeW + gap);
        const y = 17;
        const status = statusByStep.get(st.id) || 'pending';
        const color = getStatusColor(status);
        const isRunning = status === 'running';
        const arrow =
          idx < steps.length - 1
            ? `<line x1="${x + nodeW}" y1="${y + nodeH / 2}" x2="${x + nodeW + gap - 4}" y2="${y + nodeH / 2}" stroke="var(--border-strong, #475569)" stroke-width="2" marker-end="url(#replayArrow)" />`
            : '';
        return `
          ${arrow}
          <g class="replay-node ${isRunning ? 'is-running' : ''}" data-step-id="${esc(st.id)}">
            <rect x="${x}" y="${y}" width="${nodeW}" height="${nodeH}" rx="10" fill="var(--bg-elevated, #1e293b)" stroke="${color}" stroke-width="${isRunning ? '2.5' : '1.5'}" />
            <text x="${x + 10}" y="${y + 22}" fill="var(--text-primary, #f8fafc)" font-size="12" font-weight="600">${esc(st.name.slice(0, 11))}</text>
            <text x="${x + 10}" y="${y + 40}" fill="${color}" font-size="10.5">${esc(st.stepType)} · ${esc(getStatusLabel(status))}</text>
          </g>
        `;
      })
      .join('');

    let scrubberHtml = '';
    if (execs.length > 0) {
      const savedIdx = replayState.selectedByRun.get(run.id);
      const selIdx =
        typeof savedIdx === 'number' && savedIdx >= 0 && savedIdx < execs.length
          ? savedIdx
          : execs.length - 1;
      const ex = execs[selIdx];
      const durSec = ex.durationMs !== undefined ? `${(ex.durationMs / 1000).toFixed(1)}s` : '-';
      scrubberHtml = `
        <div class="replay-scrubber">
          <div class="replay-scrubber-bar">
            <button type="button" class="btn btn-ghost btn-xs" ${selIdx <= 0 ? 'disabled' : ''} onclick="window.runReplayUI.selectStep('${esc(run.id)}', ${selIdx - 1})">◀</button>
            <input type="range" min="0" max="${execs.length - 1}" value="${selIdx}" oninput="window.runReplayUI.selectStep('${esc(run.id)}', Number(this.value))" aria-label="回放步骤进度" />
            <button type="button" class="btn btn-ghost btn-xs" ${selIdx >= execs.length - 1 ? 'disabled' : ''} onclick="window.runReplayUI.selectStep('${esc(run.id)}', ${selIdx + 1})">▶</button>
            <span class="subtle" style="font-size:11.5px;white-space:nowrap;">第 ${selIdx + 1}/${execs.length} 条记录</span>
          </div>
          <div class="replay-detail-card">
            <span><strong>${esc(ex.stepName || ex.stepId)}</strong>（${esc(ex.agentName || ex.agentId)}）</span>
            <span class="subtle">第 ${ex.round || 1} 轮 · ${esc(ex.model || '默认模型')} · 耗时 ${esc(durSec)}${ex.verdict ? ` · 结论 ${esc(ex.verdict)}` : ''}</span>
          </div>
        </div>
      `;
    }

    return `
      <div class="replay-panel card">
        <div class="replay-panel-header">
          <span class="replay-title">流程执行视图与回放</span>
          <span class="subtle" style="font-size:11.5px;">共 ${steps.length} 个节点 · ${execs.length} 次执行</span>
        </div>
        <div class="replay-svg-wrap">
          <svg class="replay-svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" role="img" aria-label="工作流节点执行状态图">
            <defs>
              <marker id="replayArrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,0 L8,4 L0,8 Z" fill="var(--border-strong, #475569)" />
              </marker>
            </defs>
            ${svgItems}
          </svg>
        </div>
        ${scrubberHtml}
      </div>
    `;
  }

  function selectStep(runId, idx) {
    replayState.selectedByRun.set(runId, idx);
    if (window.appUI && typeof window.appUI.refreshReplayPanel === 'function') {
      window.appUI.refreshReplayPanel(runId);
    }
  }

  window.runReplayUI = {
    renderPanel,
    selectStep,
  };
})();
