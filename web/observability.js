(function () {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  function fmtNum(n) {
    const v = Number(n || 0);
    return Number.isFinite(v) ? v.toLocaleString('en-US') : '0';
  }

  function fmtMs(ms) {
    const v = Number(ms || 0);
    if (!Number.isFinite(v) || v <= 0) return '-';
    if (v < 1000) return `${Math.round(v)}ms`;
    return `${(v / 1000).toFixed(1)}s`;
  }

  async function renderView(container) {
    if (!container) return;
    container.innerHTML = `<div class="page-wrap"><div class="card"><div class="muted">正在统计用量与任务指标...</div></div></div>`;

    let data;
    try {
      const res = await fetch('/api/observability/usage');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
    } catch (err) {
      container.innerHTML = `<div class="page-wrap"><div class="card"><div style="color:var(--error);">加载用量统计失败：${esc(err?.message || err)}</div></div></div>`;
      return;
    }

    const t = data.totals || {};
    const successPct = `${((Number(t.successRate) || 0) * 100).toFixed(1)}%`;

    const agentRows = (data.byAgent || []).length
      ? data.byAgent
          .map(
            (a) => `
              <tr>
                <td><strong>${esc(a.agentName)}</strong> <span class="subtle">(${esc(a.adapter)})</span></td>
                <td>${fmtNum(a.messages)}</td>
                <td>${fmtNum(a.inputTokens)}</td>
                <td>${fmtNum(a.outputTokens)}</td>
                <td><strong>${fmtNum(a.totalTokens)}</strong></td>
                <td>$${Number(a.estimatedCostUsd || 0).toFixed(4)}</td>
              </tr>`
          )
          .join('')
      : `<tr><td colspan="6" class="subtle">暂无成员调用记录</td></tr>`;

    const modelRows = (data.byModel || []).length
      ? data.byModel
          .map(
            (m) => `
              <tr>
                <td class="mono">${esc(m.model)}</td>
                <td>${fmtNum(m.calls)}</td>
                <td>${fmtNum(m.inputTokens)}</td>
                <td>${fmtNum(m.outputTokens)}</td>
                <td><strong>${fmtNum(m.totalTokens)}</strong></td>
                <td>$${Number(m.estimatedCostUsd || 0).toFixed(4)}</td>
              </tr>`
          )
          .join('')
      : `<tr><td colspan="6" class="subtle">暂无模型调用记录</td></tr>`;

    const pipelineRows = (data.byPipeline || []).length
      ? data.byPipeline
          .map(
            (p) => `
              <tr>
                <td><strong>${esc(p.pipelineName)}</strong></td>
                <td>${fmtNum(p.runs)}</td>
                <td>${fmtNum(p.completed)}</td>
                <td>${fmtNum(p.failed)}</td>
                <td>${fmtNum(p.totalTokens)}</td>
              </tr>`
          )
          .join('')
      : `<tr><td colspan="5" class="subtle">暂无工作流运行记录</td></tr>`;

    container.innerHTML = `
      <div class="page-wrap">
        <div class="page-header-row" style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;">
          <div>
            <h2 style="margin:0;">用量统计与诊断</h2>
            <p class="subtle" style="margin:4px 0 0;font-size:12.5px;">${esc(data.costDisclaimer || '')}</p>
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="window.observabilityUI.refresh()">刷新</button>
            <button type="button" class="btn btn-primary btn-sm" onclick="window.observabilityUI.exportDiagnostics()">导出脱敏诊断包</button>
          </div>
        </div>

        <div class="obs-grid">
          <div class="obs-card card"><div class="obs-label">总任务数</div><div class="obs-value">${fmtNum(t.totalRuns)}</div><div class="obs-sub subtle">完成 ${fmtNum(t.completedRuns)} · 失败 ${fmtNum((t.failedRuns || 0) + (t.reviewFailedRuns || 0))}</div></div>
          <div class="obs-card card"><div class="obs-label">成功率</div><div class="obs-value">${esc(successPct)}</div><div class="obs-sub subtle">运行中 ${fmtNum(t.runningRuns)}</div></div>
          <div class="obs-card card"><div class="obs-label">平均耗时</div><div class="obs-value">${esc(fmtMs(t.avgDurationMs))}</div><div class="obs-sub subtle">按已完成/结束任务统计</div></div>
          <div class="obs-card card"><div class="obs-label">总 Token</div><div class="obs-value">${fmtNum(t.totalTokens)}</div><div class="obs-sub subtle">输入 ${fmtNum(t.totalInputTokens)} / 输出 ${fmtNum(t.totalOutputTokens)}</div></div>
          <div class="obs-card card"><div class="obs-label">估算 API 费用</div><div class="obs-value">$${Number(t.estimatedCostUsd || 0).toFixed(4)}</div><div class="obs-sub subtle">仅估算 API 通道</div></div>
        </div>

        <div class="card" style="margin-top:16px;">
          <h3 style="margin:0 0 10px;">按 AI 成员统计</h3>
          <div style="overflow-x:auto;">
            <table class="obs-table">
              <thead><tr><th>成员</th><th>调用次</th><th>输入 Tokens</th><th>输出 Tokens</th><th>总 Tokens</th><th>估算费用</th></tr></thead>
              <tbody>${agentRows}</tbody>
            </table>
          </div>
        </div>

        <div class="card" style="margin-top:16px;">
          <h3 style="margin:0 0 10px;">按模型统计</h3>
          <div style="overflow-x:auto;">
            <table class="obs-table">
              <thead><tr><th>模型</th><th>调用次</th><th>输入 Tokens</th><th>输出 Tokens</th><th>总 Tokens</th><th>估算费用</th></tr></thead>
              <tbody>${modelRows}</tbody>
            </table>
          </div>
        </div>

        <div class="card" style="margin-top:16px;">
          <h3 style="margin:0 0 10px;">按工作流统计</h3>
          <div style="overflow-x:auto;">
            <table class="obs-table">
              <thead><tr><th>工作流</th><th>运行次</th><th>完成</th><th>失败/审校未过</th><th>总 Tokens</th></tr></thead>
              <tbody>${pipelineRows}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  async function refresh() {
    const el = document.getElementById('mainContent');
    if (el) await renderView(el);
  }

  async function exportDiagnostics() {
    try {
      const res = await fetch('/api/observability/diagnostics');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ai-combazation-diagnostics-${Date.now()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      if (window.appUI?.toast) window.appUI.toast('已导出脱敏诊断包', 'success');
    } catch (err) {
      if (window.appUI?.toast) window.appUI.toast(`导出失败：${err?.message || err}`, 'error');
    }
  }

  window.observabilityUI = {
    renderView,
    refresh,
    exportDiagnostics,
  };
})();
