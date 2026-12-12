(() => {
  'use strict';

  const ADAPTER_LABELS = {
    mcp: 'MCP 接口',
    web_bridge: '浏览器桥接',
    clipboard_relay: '剪贴板中继',
    folder_bridge: '文件夹桥接',
    cli: '原生 CLI',
    api: 'REST API',
    desktop_ui: '桌面模拟(备用)',
  };

  const state = {
    agents: [],
    statuses: [],
    detectedClients: [],
    pipelines: [],
    settings: {},
    pendingTasks: [],
    runs: [],
    clipboardCandidate: null,
    serverInfo: null,
    selectedRunId: null,
    selectedPipelineId: 'dev-audit-loop',
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function renderSafeMarkdown(text) {
    const escaped = escapeHtml(text || '');
    const codeBlocks = [];
    const withPlaceholders = escaped.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push(
        `<pre><div style="font-size:10px;color:#94a3b8;margin-bottom:4px;">${lang || 'code'}</div><code>${code}</code></pre>`
      );
      return `@@CODEBLOCK_${idx}@@`;
    });

    let html = withPlaceholders
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/^### (.+)$/gm, '<h4 style="margin:6px 0;">$1</h4>')
      .replace(/^## (.+)$/gm, '<h3 style="margin:8px 0;">$1</h3>')
      .replace(/\n/g, '<br/>');

    codeBlocks.forEach((block, idx) => {
      html = html.replace(`@@CODEBLOCK_${idx}@@`, block);
    });
    return html;
  }

  function toast(msg) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    $('toastContainer').appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  function getAgent(id) {
    return state.agents.find((a) => a.id === id);
  }

  function getStatus(id) {
    return state.statuses.find((s) => s.agentId === id);
  }

  function renderDetectedClients() {
    const grid = $('detectedClientsGrid');
    grid.innerHTML = '';
    if (!state.detectedClients || state.detectedClients.length === 0) {
      grid.innerHTML = '<div class="hint-text">正在检测本机客户端...</div>';
      return;
    }

    for (const c of state.detectedClients) {
      const tile = document.createElement('div');
      tile.className = 'client-tile';
      const authOk = c.authStatus === 'authenticated';
      const pathText = c.entryPath || c.executablePath || '未检测到';
      const channelsText = (c.availableChannels || [])
        .map((ch) => ADAPTER_LABELS[ch] || ch)
        .join(' / ');

      tile.innerHTML = `
        <div class="client-tile-head">
          <div style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:13px;">
            <span class="status-dot ${c.installed ? 'online' : ''}"></span>
            <span>${escapeHtml(c.name)}</span>
          </div>
          <span class="adapter-tag">${escapeHtml(c.version || (c.installed ? '已安装' : '未安装'))}</span>
        </div>
        <span class="client-auth-pill ${authOk ? 'ok' : 'warn'}">${escapeHtml(c.authMethod || c.authStatus)}</span>
        <div class="client-meta">路径: ${escapeHtml(pathText)}</div>
        <div class="client-meta">费用/额度: ${escapeHtml(c.billingSource || '-')} · 模型: ${escapeHtml(c.defaultModel || '-')}</div>
        <div class="client-meta">可用通道: ${escapeHtml(channelsText)}</div>
        <div class="client-actions">
          <button class="btn-xs secondary test-client-btn">🧪 测试连接</button>
          <button class="btn-xs apply-client-btn">${c.id === 'antigravity' ? '⚡ 一键写入 MCP' : '⚡ 一键设为原生 CLI'}</button>
        </div>
      `;

      const testBtn = tile.querySelector('.test-client-btn');
      testBtn.addEventListener('click', async () => {
        testBtn.disabled = true;
        try {
          const res = await api(`/api/clients/${encodeURIComponent(c.id)}/test`, {
            method: 'POST',
            body: JSON.stringify({ livePromptTest: false }),
          });
          toast(res.message || (res.ok ? '检测通过' : '未就绪'));
        } catch (err) {
          toast(`测试失败: ${err.message}`);
        } finally {
          testBtn.disabled = false;
        }
      });

      const applyBtn = tile.querySelector('.apply-client-btn');
      applyBtn.addEventListener('click', async () => {
        applyBtn.disabled = true;
        try {
          const res = await api(`/api/clients/${encodeURIComponent(c.id)}/apply`, {
            method: 'POST',
            body: JSON.stringify({ writeAntigravityMcpFile: c.id === 'antigravity' }),
          });
          toast(res.message || '已配置');
        } catch (err) {
          toast(`配置失败: ${err.message}`);
        } finally {
          applyBtn.disabled = false;
        }
      });

      grid.appendChild(tile);
    }
  }

  function renderSidebar() {
    const agentList = $('agentList');
    agentList.innerHTML = '';
    for (const agent of state.agents) {
      const st = getStatus(agent.id);
      const card = document.createElement('div');
      card.className = 'agent-card';
      card.innerHTML = `
        <div class="agent-top">
          <div class="avatar" style="background:${escapeHtml(agent.color || '#38bdf8')}">${escapeHtml(agent.avatar || agent.name.slice(0, 2))}</div>
          <div class="agent-info">
            <div class="agent-name">
              <span class="status-dot ${st?.online ? 'online' : ''}" title="${escapeHtml(st?.detail || '')}"></span>
              <span>${escapeHtml(agent.name)}</span>
            </div>
            <div class="agent-role">${escapeHtml(st?.detail || agent.role || agent.id)}</div>
          </div>
          <span class="adapter-tag">${escapeHtml(ADAPTER_LABELS[agent.adapter] || agent.adapter)}</span>
        </div>
        ${st?.waitingTaskCount ? `<div style="margin-top:6px;"><span class="waiting-badge">⏳ ${st.waitingTaskCount} 个待处理任务</span></div>` : ''}
      `;
      card.addEventListener('click', () => openAgentModal(agent));
      agentList.appendChild(card);
    }

    const pipelineList = $('pipelineList');
    pipelineList.innerHTML = '';
    for (const p of state.pipelines) {
      const card = document.createElement('div');
      card.className = `pipeline-card ${state.selectedPipelineId === p.id ? 'active' : ''}`;
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong style="font-size:13px;">${escapeHtml(p.name)}</strong>
          <button class="btn-xs edit-pipe-btn">编辑</button>
        </div>
        <div style="font-size:11px;color:#94a3b8;margin-top:3px;">${escapeHtml(p.steps.map((s) => getAgent(s.agentId)?.name || s.agentId).join(' → '))}</div>
      `;
      card.addEventListener('click', (e) => {
        if (e.target.closest('.edit-pipe-btn')) {
          e.stopPropagation();
          openPipelineModal(p);
          return;
        }
        state.selectedPipelineId = p.id;
        $('launchPipelineSelect').value = p.id;
        syncLauncherControls();
        renderSidebar();
      });
      pipelineList.appendChild(card);
    }

    const runList = $('runList');
    runList.innerHTML = '';
    for (const r of state.runs) {
      const card = document.createElement('div');
      card.className = `run-card ${state.selectedRunId === r.id ? 'active' : ''}`;
      const statusColor =
        r.status === 'completed'
          ? '#34d399'
          : r.status === 'review_failed' || r.status === 'failed' || r.status === 'aborted'
            ? '#f87171'
            : '#fbbf24';
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong style="font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(r.pipelineName)}</strong>
          <span style="font-size:10.5px;color:${statusColor};">${escapeHtml(r.status)}</span>
        </div>
        <div style="font-size:11px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;">${escapeHtml(r.input)}</div>
      `;
      card.addEventListener('click', () => {
        state.selectedRunId = r.id;
        renderSidebar();
        renderActiveRun();
      });
      runList.appendChild(card);
    }
  }

  function syncLauncherControls() {
    const sel = $('launchPipelineSelect');
    const prev = sel.value || state.selectedPipelineId;
    sel.innerHTML = '';
    for (const p of state.pipelines) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      sel.appendChild(opt);
    }
    if (state.pipelines.some((p) => p.id === prev)) {
      sel.value = prev;
    }
    state.selectedPipelineId = sel.value;

    const currentPipe = state.pipelines.find((p) => p.id === sel.value);
    $('pipelineDescHint').textContent = currentPipe ? currentPipe.description : '';

    const targetWrap = $('targetOverrideWrap');
    const targetSel = $('launchTargetSelect');
    if (currentPipe && currentPipe.steps.length === 1) {
      targetWrap.classList.remove('hidden');
      const curTarget = targetSel.value;
      targetSel.innerHTML = '';
      for (const a of state.agents) {
        const opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = `${a.name} (${ADAPTER_LABELS[a.adapter] || a.adapter})`;
        targetSel.appendChild(opt);
      }
      targetSel.value = curTarget || currentPipe.steps[0].agentId;
    } else {
      targetWrap.classList.add('hidden');
    }
  }

  function renderRelayZone() {
    const zone = $('activeRelayZone');
    const waiting = state.pendingTasks.filter((t) => t.status === 'waiting' || t.status === 'claimed');
    if (waiting.length === 0) {
      zone.classList.add('hidden');
      zone.innerHTML = '';
      return;
    }

    zone.classList.remove('hidden');
    zone.innerHTML = '';

    for (const task of waiting) {
      const agent = getAgent(task.agentId);
      const card = document.createElement('div');
      card.className = 'relay-card';

      const candidate =
        state.clipboardCandidate && state.clipboardCandidate.taskId === task.id
          ? state.clipboardCandidate
          : null;

      const adapterTip =
        task.adapter === 'clipboard_relay'
          ? '已自动写入系统剪贴板，请粘贴到目标窗口；回复复制后可自动捕获。'
          : task.adapter === 'web_bridge'
            ? '等待浏览器桥接自动回传（或在此手动回传）。'
            : task.adapter === 'folder_bridge'
              ? `已写入文件夹收件箱 (${task.metadata?.inboxDir || 'inbox'})，等待 outbox/${task.id}.md。`
              : '等待 MCP 客户端调用 combazation_reply，也可在此手动代答。';

      card.innerHTML = `
        <div class="relay-header">
          <div>
            <strong>⏳ 等待「${escapeHtml(agent?.name || task.agentId)}」响应</strong>
            <span class="adapter-tag">${escapeHtml(ADAPTER_LABELS[task.adapter] || task.adapter)}</span>
            <span style="font-size:11px;color:#94a3b8;margin-left:6px;">${escapeHtml(task.id)}</span>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn-sm secondary copy-task-btn">📋 重新复制提示词</button>
          </div>
        </div>
        <div style="font-size:12px;color:#fde68a;">${escapeHtml(adapterTip)}</div>
        <div class="relay-prompt-preview">${escapeHtml(task.prompt)}</div>
        ${
          candidate
            ? `
          <div class="clipboard-banner">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="color:#34d399;">✨ 剪贴板捕获到新回复预览：</strong>
              <div style="display:flex;gap:6px;">
                <button class="btn-sm success accept-clip-btn">✔ 采纳并传给下一位</button>
                <button class="btn-sm secondary discard-clip-btn">忽略</button>
              </div>
            </div>
            <div style="font-size:12px;max-height:100px;overflow-y:auto;white-space:pre-wrap;">${escapeHtml(candidate.preview)}</div>
          </div>
        `
            : ''
        }
        <textarea class="manual-reply-input" rows="3" placeholder="在这里粘贴「${escapeHtml(agent?.name || task.agentId)}」的回复..."></textarea>
        <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
          <button class="btn-sm success submit-approve-btn">✅ APPROVE 并提交</button>
          <button class="btn-sm warning submit-reject-btn">🔁 REJECT 退回重做</button>
          <button class="btn-sm primary submit-reply-btn">📤 直接提交回复</button>
        </div>
      `;

      const textarea = card.querySelector('.manual-reply-input');
      card.querySelector('.copy-task-btn').addEventListener('click', async () => {
        try {
          await navigator.clipboard?.writeText(task.prompt).catch(() => {});
          await api(`/api/tasks/${encodeURIComponent(task.id)}/recopy`, { method: 'POST', body: '{}' });
          toast('已将提示词复制到系统剪贴板');
        } catch (err) {
          toast(`复制失败: ${err.message}`);
        }
      });

      const acceptBtn = card.querySelector('.accept-clip-btn');
      if (acceptBtn && candidate) {
        acceptBtn.addEventListener('click', async () => {
          try {
            await api(`/api/tasks/${encodeURIComponent(task.id)}/reply`, {
              method: 'POST',
              body: JSON.stringify({ content: candidate.fullText }),
            });
            state.clipboardCandidate = null;
            toast('已提交剪贴板回复');
          } catch (err) {
            toast(err.message);
          }
        });
      }

      const discardBtn = card.querySelector('.discard-clip-btn');
      if (discardBtn) {
        discardBtn.addEventListener('click', async () => {
          state.clipboardCandidate = null;
          await api('/api/clipboard/discard', {
            method: 'POST',
            body: JSON.stringify({ taskId: task.id }),
          }).catch(() => {});
          renderRelayZone();
        });
      }

      const submitReply = async (verdict) => {
        const content = textarea.value.trim();
        if (!content) {
          toast('请先粘贴或输入回复内容');
          return;
        }
        try {
          await api(`/api/tasks/${encodeURIComponent(task.id)}/reply`, {
            method: 'POST',
            body: JSON.stringify({ content, verdict }),
          });
          toast('已提交回复');
        } catch (err) {
          toast(err.message);
        }
      };

      card.querySelector('.submit-reply-btn').addEventListener('click', () => submitReply(undefined));
      card.querySelector('.submit-approve-btn').addEventListener('click', () => submitReply('APPROVE'));
      card.querySelector('.submit-reject-btn').addEventListener('click', () => submitReply('REJECT'));

      zone.appendChild(card);
    }
  }

  function renderRunLogs(run) {
    const details = $('liveLogsDetails');
    const pre = $('liveLogsOutput');
    const countSpan = $('liveLogsCount');
    const logs = run?.logs || [];
    if (!run || logs.length === 0) {
      details.classList.add('hidden');
      countSpan.textContent = '0';
      pre.textContent = '';
      return;
    }
    details.classList.remove('hidden');
    countSpan.textContent = String(logs.length);
    pre.textContent = logs
      .map(
        (l) =>
          `[${new Date(l.timestamp).toLocaleTimeString()}] [R${l.round}] [${l.agentId}/${l.stream}] ${l.text}`
      )
      .join('\n');
    pre.scrollTop = pre.scrollHeight;
  }

  function renderDeliveryBox(run) {
    const box = $('deliverySummaryBox');
    const d = run?.delivery;
    if (!d) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    const provHtml = (d.provenance || [])
      .map(
        (p) =>
          `<span class="adapter-tag">${escapeHtml(p.agentName)}: ${escapeHtml(p.model || '-')} (${escapeHtml(p.billingSource || p.authSource || p.adapter)})</span>`
      )
      .join(' ');
    const filesText = d.changedFiles?.length ? d.changedFiles.join(', ') : '无 Git 变更';
    const testText = d.latestTestResult
      ? `${d.latestTestResult.command} → exit ${d.latestTestResult.exitCode}`
      : '未配置测试命令';
    box.innerHTML = `
      <div><strong>📦 交付摘要</strong> · 最终状态: <b>${escapeHtml(d.status)}</b>${d.finalVerdict ? ` · 审计结论: <b>${escapeHtml(d.finalVerdict)}</b>` : ''}</div>
      <div>变更文件: ${escapeHtml(filesText)} · 测试结果: ${escapeHtml(testText)}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">${provHtml}</div>
    `;
  }

  function renderActiveRun() {
    const run = state.runs.find((r) => r.id === state.selectedRunId);
    if (!run) {
      $('activeRunTitle').textContent = '等待发起协作任务';
      $('activeRunMeta').textContent = '';
      $('runControls').style.display = 'none';
      $('stepProgressBar').classList.add('hidden');
      $('reviewFailedBanner').classList.add('hidden');
      $('deliverySummaryBox').classList.add('hidden');
      $('liveLogsDetails').classList.add('hidden');
      $('injectBar').classList.add('hidden');
      return;
    }

    $('activeRunTitle').textContent = `${run.pipelineName}`;
    $('activeRunMeta').textContent = `ID: ${run.id} · 状态: ${run.status} · 第 ${run.round}/${run.maxRounds} 轮${run.workspaceDir ? ` · 目录: ${run.workspaceDir}` : ''}${run.error ? ` · ${run.error}` : ''}`;
    $('runControls').style.display = 'flex';

    const isActive = run.status === 'running' || run.status === 'paused' || run.status === 'waiting_input';
    $('pauseRunBtn').style.display = run.status === 'running' ? 'inline-block' : 'none';
    $('resumeRunBtn').style.display = run.status === 'paused' ? 'inline-block' : 'none';
    $('abortRunBtn').style.display = isActive ? 'inline-block' : 'none';
    $('injectBar').classList.toggle('hidden', !isActive);

    const rfBanner = $('reviewFailedBanner');
    if (run.status === 'review_failed') {
      rfBanner.classList.remove('hidden');
      $('reviewFailedReason').textContent = run.error || '达到最大轮次或结论格式无法识别';
    } else {
      rfBanner.classList.add('hidden');
    }

    renderDeliveryBox(run);
    renderRunLogs(run);

    const pipe = state.pipelines.find((p) => p.id === run.pipelineId);
    const bar = $('stepProgressBar');
    if (pipe && pipe.steps.length > 0) {
      bar.classList.remove('hidden');
      bar.innerHTML = '';
      const activeIdx = pipe.steps.findIndex((s) => s.id === run.currentStepId);
      pipe.steps.forEach((step, idx) => {
        const agent = getAgent(step.agentId);
        const chip = document.createElement('div');
        const isCurrent = isActive && step.id === run.currentStepId;
        const isDone = run.status === 'completed' || (activeIdx > idx && isActive);
        chip.className = `step-chip ${isCurrent ? 'active' : isDone ? 'done' : ''}`;
        chip.textContent = `${idx + 1}. ${step.name} (${agent?.name || step.agentId})`;
        bar.appendChild(chip);
      });
    } else {
      bar.classList.add('hidden');
    }

    const stream = $('messageStream');
    stream.innerHTML = '';
    for (const msg of run.messages) {
      const fromAgent = getAgent(msg.fromAgentId);
      const toAgent = getAgent(msg.toAgentId);
      const isDispatch = msg.role === 'system' && msg.metadata?.kind === 'dispatch';
      const color = fromAgent?.color || (msg.fromAgentId === 'human' ? '#38bdf8' : '#64748b');

      const card = document.createElement('div');
      card.className = `msg-card ${isDispatch ? 'dispatch' : ''}`;
      card.style.borderLeftColor = color;
      card.innerHTML = `
        <div class="msg-header">
          <div class="msg-route">
            <span style="color:${escapeHtml(color)}">${escapeHtml(fromAgent?.name || msg.fromAgentId)}</span>
            <span style="color:#64748b;">→</span>
            <span>${escapeHtml(toAgent?.name || msg.toAgentId)}</span>
            <span style="color:#64748b;font-weight:400;">· 第 ${msg.round} 轮${isDispatch ? ' (下发指令)' : ''}</span>
            ${msg.verdict ? `<span class="verdict-badge ${msg.verdict}">${msg.verdict}</span>` : ''}
            ${msg.metadata?.model ? `<span class="adapter-tag">${escapeHtml(msg.metadata.model)}</span>` : ''}
          </div>
          <div style="color:#94a3b8;font-size:11px;">
            ${msg.durationMs ? `${(msg.durationMs / 1000).toFixed(1)}s · ` : ''}${new Date(msg.timestamp).toLocaleTimeString()}
          </div>
        </div>
        <div class="msg-body">${renderSafeMarkdown(msg.content)}</div>
      `;
      stream.appendChild(card);
    }
    stream.scrollTop = stream.scrollHeight;
  }

  function openModal(title, renderFn) {
    $('modalTitle').textContent = title;
    const body = $('modalBody');
    body.innerHTML = '';
    renderFn(body);
    $('modalBackdrop').classList.remove('hidden');
  }

  function closeModal() {
    $('modalBackdrop').classList.add('hidden');
  }

  $('modalCloseBtn').addEventListener('click', closeModal);
  $('modalBackdrop').addEventListener('click', (e) => {
    if (e.target === $('modalBackdrop')) closeModal();
  });

  function openAgentModal(existing) {
    const isNew = !existing;
    const agent = existing
      ? JSON.parse(JSON.stringify(existing))
      : {
          id: `agent-${Date.now().toString(36)}`,
          name: '',
          role: '',
          color: '#38bdf8',
          avatar: 'AI',
          adapter: 'cli',
          systemPrompt: '',
          config: { cliPreset: 'generic' },
        };

    openModal(isNew ? '新增 AI 成员' : `配置成员：${agent.name}`, (body) => {
      body.innerHTML = `
        <div class="form-grid">
          <div><label>成员 ID (唯一英文标识)</label><input id="agId" type="text" value="${escapeHtml(agent.id)}" ${isNew ? '' : 'disabled'} /></div>
          <div><label>显示名称</label><input id="agName" type="text" value="${escapeHtml(agent.name)}" placeholder="如 大肥鱼 DeepSeek-V4.1-Flash" /></div>
          <div><label>角色分工</label><input id="agRole" type="text" value="${escapeHtml(agent.role)}" placeholder="如 执行开发 / 严肃审计官" /></div>
          <div><label>代表色 & 图标</label><div style="display:flex;gap:6px;"><input id="agColor" type="text" value="${escapeHtml(agent.color)}" style="flex:1;" /><input id="agAvatar" type="text" value="${escapeHtml(agent.avatar)}" style="width:70px;" /></div></div>
        </div>
        <div>
          <label>通信适配器</label>
          <select id="agAdapter">
            <option value="cli">原生命令行 CLI（DeepSeek Harness / Codex / 自定义命令，全自动）</option>
            <option value="mcp">MCP 接口（Antigravity / Cursor / Claude）</option>
            <option value="api">REST API（OpenAI 兼容 / Gemini API）</option>
            <option value="web_bridge">浏览器桥接（网页版 AI）</option>
            <option value="clipboard_relay">剪贴板中继（通用手动兜底）</option>
            <option value="folder_bridge">文件夹桥接（inbox/outbox 文件交换）</option>
            <option value="desktop_ui">desktop_ui 桌面模拟（预留未来扩展备用）</option>
          </select>
        </div>
        <div id="adapterSpecificFields"></div>
        <div>
          <label>默认角色 System Prompt</label>
          <textarea id="agSysPrompt" rows="3">${escapeHtml(agent.systemPrompt || '')}</textarea>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            ${!isNew ? `<button class="btn danger" id="agDeleteBtn">删除成员</button>` : ''}
            ${!isNew ? `<button class="btn secondary" id="agTestBtn">🧪 真实发送测试</button>` : ''}
          </div>
          <div style="display:flex;gap:8px;">
            <button class="btn secondary" id="agCancelBtn">取消</button>
            <button class="btn primary" id="agSaveBtn">保存配置</button>
          </div>
        </div>
      `;

      const adapterSel = body.querySelector('#agAdapter');
      adapterSel.value = agent.adapter;
      const fieldsDiv = body.querySelector('#adapterSpecificFields');

      function renderAdapterFields() {
        const type = adapterSel.value;
        const c = agent.config || {};
        if (type === 'cli') {
          const preset = c.cliPreset || 'generic';
          fieldsDiv.innerHTML = `
            <div class="form-grid">
              <div>
                <label>CLI 预设类型</label>
                <select id="cfgCliPreset">
                  <option value="dsh">原生 DeepSeek Harness (dsh headless -)</option>
                  <option value="codex">原生 Codex (codex exec -)</option>
                  <option value="generic">通用命令行工具</option>
                </select>
              </div>
              <div><label>模型名称（留空沿用客户端默认）</label><input id="cfgCliModel" type="text" value="${escapeHtml(c.cliModel || '')}" placeholder="如 deepseek-flash / gpt-6.3-astra" /></div>
            </div>
            <div id="cliPresetExtraFields" style="margin-top:8px;"></div>
            <div class="form-grid" style="margin-top:8px;">
              <div><label>默认工作目录</label><input id="cfgCliCwd" type="text" value="${escapeHtml(c.cliCwd || '')}" placeholder="留空则使用任务启动时选择的目录" /></div>
              <div><label>超时时间（秒）</label><input id="cfgCliTimeout" type="number" min="10" max="3600" value="${escapeHtml(String(c.cliTimeoutSec || 900))}" /></div>
              <div><label>指定会话 ID（可选）</label><input id="cfgCliSession" type="text" value="${escapeHtml(c.cliSessionId || '')}" placeholder="留空自动新建会话" /></div>
              <div style="display:flex;flex-direction:column;justify-content:end;gap:4px;">
                <label class="checkbox-inline" style="margin:0;"><input id="cfgCliReuse" type="checkbox" ${c.cliReuseSession ? 'checked' : ''} /><span>返工轮复用同一会话</span></label>
                <label class="checkbox-inline" style="margin:0;"><input id="cfgCliJson" type="checkbox" ${c.cliUseJsonEvents !== false ? 'checked' : ''} /><span>启用 JSONL 事件日志流</span></label>
              </div>
            </div>
          `;
          const presetSel = fieldsDiv.querySelector('#cfgCliPreset');
          presetSel.value = preset;
          const extraDiv = fieldsDiv.querySelector('#cliPresetExtraFields');

          function renderPresetExtra() {
            const p = presetSel.value;
            if (p === 'dsh') {
              extraDiv.innerHTML = `
                <div class="form-grid">
                  <div><label>Node.js 路径</label><input id="cfgNodePath" type="text" value="${escapeHtml(c.nodePath || '')}" placeholder="自动检测 H:\\Nodejs\\node.exe" /></div>
                  <div><label>dsh 入口脚本 (bin.js)</label><input id="cfgDshBin" type="text" value="${escapeHtml(c.dshBinPath || '')}" placeholder="自动检测 dsh/lib/bin.js" /></div>
                  <div><label>授权/Provider</label><select id="cfgDshProvider"><option value="deepseek-account">deepseek-account（复用桌面账号登录）</option><option value="deepseek-official">deepseek-official（API Key）</option></select></div>
                  <div><label>推理强度</label><input id="cfgDshEffort" type="text" value="${escapeHtml(c.dshReasoningEffort || 'high')}" /></div>
                </div>
              `;
              extraDiv.querySelector('#cfgDshProvider').value = c.dshProvider || 'deepseek-account';
            } else if (p === 'codex') {
              extraDiv.innerHTML = `
                <div class="form-grid">
                  <div><label>codex 可执行文件（留空每次自动探测新版）</label><input id="cfgCliCmd" type="text" value="${escapeHtml(c.cliCommand || '')}" /></div>
                  <div><label>沙箱策略</label><select id="cfgCodexSandbox"><option value="read-only">read-only（审计只读推荐）</option><option value="workspace-write">workspace-write（允许修改工作区）</option><option value="danger-full-access">danger-full-access</option></select></div>
                </div>
              `;
              extraDiv.querySelector('#cfgCodexSandbox').value = c.codexSandbox || 'read-only';
            } else {
              extraDiv.innerHTML = `
                <div class="form-grid">
                  <div><label>命令 / 可执行文件</label><input id="cfgCliCmd" type="text" value="${escapeHtml(c.cliCommand || '')}" /></div>
                  <div><label>输入方式</label><select id="cfgCliMode"><option value="stdin">标准输入 (stdin)</option><option value="arg">命令行参数 ({{prompt}})</option></select></div>
                  <div style="grid-column:span 2;"><label>参数列表（空格分隔）</label><input id="cfgCliArgs" type="text" value="${escapeHtml((c.cliArgs || []).join(' '))}" /></div>
                </div>
              `;
              extraDiv.querySelector('#cfgCliMode').value = c.cliInputMode || 'stdin';
            }
          }
          renderPresetExtra();
          presetSel.addEventListener('change', renderPresetExtra);
        } else if (type === 'api') {
          fieldsDiv.innerHTML = `
            <div class="form-grid">
              <div><label>API 格式</label><select id="cfgApiFormat"><option value="openai">OpenAI 兼容 (DeepSeek / OpenAI / vLLM)</option><option value="gemini">Google Gemini REST</option></select></div>
              <div><label>模型名称</label><input id="cfgModel" type="text" value="${escapeHtml(c.model || '')}" placeholder="如 deepseek-chat / gpt-4o" /></div>
              <div><label>Base URL</label><input id="cfgApiBase" type="text" value="${escapeHtml(c.apiBaseUrl || '')}" placeholder="如 https://api.deepseek.com/v1" /></div>
              <div><label>API Key</label><input id="cfgApiKey" type="password" value="${escapeHtml(c.apiKey || '')}" placeholder="sk-..." /></div>
            </div>
          `;
          fieldsDiv.querySelector('#cfgApiFormat').value = c.apiFormat || 'openai';
        } else if (type === 'clipboard_relay') {
          fieldsDiv.innerHTML = `
            <label class="checkbox-inline" style="margin-top:4px;">
              <input id="cfgClipAuto" type="checkbox" ${c.clipboardAutoForward ? 'checked' : ''} />
              <span>自动采纳剪贴板变化并转发给下一位（不勾选则先在界面预览确认）</span>
            </label>
          `;
        } else if (type === 'folder_bridge') {
          fieldsDiv.innerHTML = `
            <div><label>桥接根目录（留空使用数据目录下的 bridge-folders）</label><input id="cfgFolderDir" type="text" value="${escapeHtml(c.folderDir || '')}" /></div>
          `;
        } else if (type === 'web_bridge') {
          fieldsDiv.innerHTML = `
            <div><label>目标网页提示地址（可选）</label><input id="cfgWebUrl" type="text" value="${escapeHtml(c.webUrlHint || '')}" placeholder="https://chat.deepseek.com" /></div>
          `;
        } else if (type === 'desktop_ui') {
          fieldsDiv.innerHTML = `<div class="hint-text">desktop_ui 为未来兼容完全封闭桌面软件的预留通道，当前尚未启用。</div>`;
        } else {
          fieldsDiv.innerHTML = `<div class="hint-text">请使用「Antigravity MCP 配置」将该 Hub 接入客户端。</div>`;
        }
      }

      renderAdapterFields();
      adapterSel.addEventListener('change', renderAdapterFields);

      body.querySelector('#agCancelBtn').addEventListener('click', closeModal);
      body.querySelector('#agSaveBtn').addEventListener('click', async () => {
        const nextConfig = { ...(agent.config || {}) };
        const type = adapterSel.value;
        if (type === 'cli') {
          const preset = fieldsDiv.querySelector('#cfgCliPreset').value;
          nextConfig.cliPreset = preset;
          nextConfig.cliModel = fieldsDiv.querySelector('#cfgCliModel').value.trim();
          nextConfig.cliCwd = fieldsDiv.querySelector('#cfgCliCwd').value.trim();
          nextConfig.cliTimeoutSec = Number(fieldsDiv.querySelector('#cfgCliTimeout').value) || 900;
          nextConfig.cliSessionId = fieldsDiv.querySelector('#cfgCliSession').value.trim();
          nextConfig.cliReuseSession = fieldsDiv.querySelector('#cfgCliReuse').checked;
          nextConfig.cliUseJsonEvents = fieldsDiv.querySelector('#cfgCliJson').checked;
          if (preset === 'dsh') {
            nextConfig.nodePath = fieldsDiv.querySelector('#cfgNodePath').value.trim();
            nextConfig.dshBinPath = fieldsDiv.querySelector('#cfgDshBin').value.trim();
            nextConfig.dshProvider = fieldsDiv.querySelector('#cfgDshProvider').value;
            nextConfig.dshReasoningEffort = fieldsDiv.querySelector('#cfgDshEffort').value.trim() || 'high';
          } else if (preset === 'codex') {
            nextConfig.cliCommand = fieldsDiv.querySelector('#cfgCliCmd').value.trim();
            nextConfig.codexSandbox = fieldsDiv.querySelector('#cfgCodexSandbox').value;
          } else {
            nextConfig.cliCommand = fieldsDiv.querySelector('#cfgCliCmd').value.trim();
            nextConfig.cliInputMode = fieldsDiv.querySelector('#cfgCliMode').value;
            const rawArgs = fieldsDiv.querySelector('#cfgCliArgs').value.trim();
            nextConfig.cliArgs = rawArgs ? rawArgs.split(/\s+/) : [];
          }
        } else if (type === 'api') {
          nextConfig.apiFormat = fieldsDiv.querySelector('#cfgApiFormat').value;
          nextConfig.model = fieldsDiv.querySelector('#cfgModel').value.trim();
          nextConfig.apiBaseUrl = fieldsDiv.querySelector('#cfgApiBase').value.trim();
          nextConfig.apiKey = fieldsDiv.querySelector('#cfgApiKey').value.trim();
        } else if (type === 'clipboard_relay') {
          nextConfig.clipboardAutoForward = fieldsDiv.querySelector('#cfgClipAuto').checked;
        } else if (type === 'folder_bridge') {
          nextConfig.folderDir = fieldsDiv.querySelector('#cfgFolderDir').value.trim();
        } else if (type === 'web_bridge') {
          nextConfig.webUrlHint = fieldsDiv.querySelector('#cfgWebUrl').value.trim();
        }

        const payload = {
          id: body.querySelector('#agId').value.trim(),
          name: body.querySelector('#agName').value.trim(),
          role: body.querySelector('#agRole').value.trim(),
          color: body.querySelector('#agColor').value.trim() || '#38bdf8',
          avatar: body.querySelector('#agAvatar').value.trim() || 'AI',
          adapter: type,
          systemPrompt: body.querySelector('#agSysPrompt').value,
          config: nextConfig,
        };

        try {
          if (isNew) {
            await api('/api/agents', { method: 'POST', body: JSON.stringify(payload) });
          } else {
            await api(`/api/agents/${encodeURIComponent(agent.id)}`, {
              method: 'PUT',
              body: JSON.stringify(payload),
            });
          }
          closeModal();
          toast('成员配置已保存');
        } catch (err) {
          toast(err.message);
        }
      });

      const delBtn = body.querySelector('#agDeleteBtn');
      if (delBtn) {
        delBtn.addEventListener('click', async () => {
          try {
            await api(`/api/agents/${encodeURIComponent(agent.id)}`, { method: 'DELETE' });
            closeModal();
            toast('已删除成员');
          } catch (err) {
            toast(err.message);
          }
        });
      }

      const testBtn = body.querySelector('#agTestBtn');
      if (testBtn) {
        testBtn.addEventListener('click', async () => {
          testBtn.disabled = true;
          try {
            const res = await api(`/api/agents/${encodeURIComponent(agent.id)}/test`, {
              method: 'POST',
              body: '{}',
            });
            toast(res.reply ? `真实回复: ${res.reply.slice(0, 80)}` : res.message || '测试完成');
          } catch (err) {
            toast(`测试失败: ${err.message}`);
          } finally {
            testBtn.disabled = false;
          }
        });
      }
    });
  }

  function openPipelineModal(existing) {
    const isNew = !existing;
    const pipe = existing
      ? JSON.parse(JSON.stringify(existing))
      : {
          id: `pipe-${Date.now().toString(36)}`,
          name: '自定义协作流',
          description: '',
          steps: [
            {
              id: 'step-1',
              name: '第一步处理',
              agentId: state.agents[0]?.id || 'deepseek-fish',
              stepType: 'work',
              promptTemplate: '{{input}}\n{{#if last_audit}}返工意见：\n{{last_audit}}{{/if}}',
            },
          ],
        };

    openModal(isNew ? '新建流水线' : `编辑流水线：${pipe.name}`, (body) => {
      body.innerHTML = `
        <div class="form-grid">
          <div><label>流水线 ID</label><input id="plId" type="text" value="${escapeHtml(pipe.id)}" ${isNew ? '' : 'disabled'} /></div>
          <div><label>名称</label><input id="plName" type="text" value="${escapeHtml(pipe.name)}" /></div>
        </div>
        <div><label>说明</label><input id="plDesc" type="text" value="${escapeHtml(pipe.description || '')}" /></div>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <label style="margin:0;">协作步骤（支持变量: {{input}}, {{context}}, {{changed_files}}, {{git_diff}}, {{test_results}}, {{prev_output}}, {{last_audit}}）</label>
          <button class="btn-xs" id="addStepBtn">+ 添加步骤</button>
        </div>
        <div id="stepsContainer" style="display:flex;flex-direction:column;gap:8px;"></div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;">
          <div>${!isNew ? '<button class="btn danger" id="plDeleteBtn">删除流水线</button>' : ''}</div>
          <div style="display:flex;gap:8px;">
            <button class="btn secondary" id="plCancelBtn">取消</button>
            <button class="btn primary" id="plSaveBtn">保存流水线</button>
          </div>
        </div>
      `;

      const container = body.querySelector('#stepsContainer');

      function renderSteps() {
        container.innerHTML = '';
        pipe.steps.forEach((step, idx) => {
          const item = document.createElement('div');
          item.className = 'step-editor-item';
          const agentOpts = state.agents
            .map((a) => `<option value="${escapeHtml(a.id)}" ${a.id === step.agentId ? 'selected' : ''}>${escapeHtml(a.name)}</option>`)
            .join('');
          item.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong>步骤 ${idx + 1} (${escapeHtml(step.id)})</strong>
              <button class="btn-xs danger remove-step">移除</button>
            </div>
            <div class="form-grid">
              <div><label>步骤名</label><input class="st-name" type="text" value="${escapeHtml(step.name)}" /></div>
              <div><label>执行 AI</label><select class="st-agent">${agentOpts}</select></div>
              <div><label>类型</label><select class="st-type"><option value="work">执行 (work)</option><option value="audit">审计 (audit，可退回循环)</option></select></div>
              <div><label>若 REJECT 跳回步骤 ID</label><input class="st-loop" type="text" value="${escapeHtml(step.loopTargetStepId || '')}" placeholder="如 implement" /></div>
            </div>
            <div><label>提示词模板</label><textarea class="st-tpl" rows="3">${escapeHtml(step.promptTemplate)}</textarea></div>
          `;
          item.querySelector('.st-type').value = step.stepType || 'work';
          item.querySelector('.st-name').addEventListener('input', (e) => { step.name = e.target.value; });
          item.querySelector('.st-agent').addEventListener('change', (e) => { step.agentId = e.target.value; });
          item.querySelector('.st-type').addEventListener('change', (e) => { step.stepType = e.target.value; });
          item.querySelector('.st-loop').addEventListener('input', (e) => { step.loopTargetStepId = e.target.value.trim(); });
          item.querySelector('.st-tpl').addEventListener('input', (e) => { step.promptTemplate = e.target.value; });
          item.querySelector('.remove-step').addEventListener('click', () => {
            pipe.steps.splice(idx, 1);
            renderSteps();
          });
          container.appendChild(item);
        });
      }

      renderSteps();
      body.querySelector('#addStepBtn').addEventListener('click', () => {
        pipe.steps.push({
          id: `step-${pipe.steps.length + 1}`,
          name: `步骤 ${pipe.steps.length + 1}`,
          agentId: state.agents[0]?.id || 'deepseek-fish',
          stepType: 'work',
          promptTemplate: '{{prev_output}}',
        });
        renderSteps();
      });

      body.querySelector('#plCancelBtn').addEventListener('click', closeModal);
      body.querySelector('#plSaveBtn').addEventListener('click', async () => {
        pipe.id = body.querySelector('#plId').value.trim();
        pipe.name = body.querySelector('#plName').value.trim();
        pipe.description = body.querySelector('#plDesc').value.trim();
        try {
          if (isNew) {
            await api('/api/pipelines', { method: 'POST', body: JSON.stringify(pipe) });
          } else {
            await api(`/api/pipelines/${encodeURIComponent(pipe.id)}`, {
              method: 'PUT',
              body: JSON.stringify(pipe),
            });
          }
          closeModal();
          toast('流水线已保存');
        } catch (err) {
          toast(err.message);
        }
      });

      const delBtn = body.querySelector('#plDeleteBtn');
      if (delBtn) {
        delBtn.addEventListener('click', async () => {
          try {
            await api(`/api/pipelines/${encodeURIComponent(pipe.id)}`, { method: 'DELETE' });
            closeModal();
            toast('流水线已删除');
          } catch (err) {
            toast(err.message);
          }
        });
      }
    });
  }

  $('openMcpModalBtn').addEventListener('click', () => {
    const info = state.serverInfo || {};
    const stdioSnippet = JSON.stringify(
      {
        mcpServers: {
          'ai-combazation': {
            command: info.mcpStdioCommand || 'ai-combazation.exe',
            args: info.mcpStdioArgs || ['--mcp-stdio', '--agent', 'gemini-hydrogen'],
          },
        },
      },
      null,
      2
    );

    openModal('Antigravity / Cursor / Claude MCP 配置向导', (body) => {
      body.innerHTML = `
        <p style="margin:0;color:#cbd5e1;font-size:13px;">
          接入后，Antigravity 里的 <b>Gemini 4 Neon</b> 即可直接调用
          <code>combazation_run_pipeline</code> 自动驱使大肥鱼 DeepSeek-V4.1-Flash 与 GPT 6.3 Astra 完成开发和审计！
        </p>
        <div style="display:flex;gap:8px;">
          <button class="btn primary" id="writeAgyMcpBtn">⚡ 一键写入 Antigravity mcp_config.json</button>
          <button class="btn secondary" id="copyMcpSnippetBtn">📋 复制配置 JSON</button>
        </div>
        <div>
          <label>方式一：Stdio MCP 配置（支持自动唤醒本地 Hub）</label>
          <div class="code-box" id="mcpStdioSnippet">${escapeHtml(stdioSnippet)}</div>
        </div>
        <div>
          <label>方式二：Streamable HTTP MCP 端点</label>
          <div class="code-box">${escapeHtml(info.mcpHttpUrl || 'http://127.0.0.1:18765/mcp')}?agent=gemini-hydrogen</div>
        </div>
      `;
      body.querySelector('#copyMcpSnippetBtn').addEventListener('click', async () => {
        await navigator.clipboard?.writeText(stdioSnippet).catch(() => {});
        toast('已复制 MCP 配置 JSON');
      });
      body.querySelector('#writeAgyMcpBtn').addEventListener('click', async () => {
        try {
          const res = await api('/api/clients/antigravity/apply', {
            method: 'POST',
            body: JSON.stringify({ writeAntigravityMcpFile: true }),
          });
          toast(res.message);
        } catch (err) {
          toast(`写入失败: ${err.message}`);
        }
      });
    });
  });

  $('openBridgeModalBtn').addEventListener('click', () => {
    const info = state.serverInfo || {};
    const scriptUrl = `${info.url || location.origin}/bridge/combazation-bridge.user.js`;
    openModal('浏览器桥接（连接网页版 AI）', (body) => {
      body.innerHTML = `
        <p style="margin:0;color:#cbd5e1;font-size:13px;">
          对于无原生 CLI、仅运行在网页端的 AI，可挂载 <b>Combazation Bridge</b>：
        </p>
        <div>
          <label>方式 A：油猴脚本（Tampermonkey / Violentmonkey）</label>
          <div style="display:flex;gap:8px;align-items:center;">
            <div class="code-box" style="flex:1;">${escapeHtml(scriptUrl)}</div>
            <a class="btn-sm primary" href="/bridge/combazation-bridge.user.js" target="_blank" style="text-decoration:none;">打开脚本</a>
          </div>
        </div>
        <div>
          <label>方式 B：导出 Chrome / Edge 未打包扩展目录</label>
          <div style="display:flex;gap:8px;align-items:center;">
            <button class="btn-sm primary" id="exportExtBtn">📦 一键导出扩展文件夹</button>
            <span id="extExportResult" style="font-size:12px;color:#34d399;"></span>
          </div>
        </div>
      `;
      body.querySelector('#exportExtBtn').addEventListener('click', async () => {
        try {
          const res = await api('/api/bridge/export-extension', { method: 'POST', body: '{}' });
          body.querySelector('#extExportResult').textContent = `已导出到: ${res.dir}`;
          toast('扩展已导出');
        } catch (err) {
          toast(err.message);
        }
      });
    });
  });

  $('openDirectMsgBtn').addEventListener('click', () => {
    openModal('快速 1 对 1 传话', (body) => {
      const opts = state.agents
        .map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)} (${escapeHtml(ADAPTER_LABELS[a.adapter] || a.adapter)})</option>`)
        .join('');
      body.innerHTML = `
        <div class="form-grid">
          <div><label>发送方</label><select id="dmFrom"><option value="human">人类操作者</option>${opts}</select></div>
          <div><label>接收方</label><select id="dmTo">${opts}</select></div>
        </div>
        <div><label>消息内容</label><textarea id="dmContent" rows="4" placeholder="输入要直接发给目标 AI 的指令..."></textarea></div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button class="btn secondary" id="dmCancel">取消</button>
          <button class="btn primary" id="dmSend">发送</button>
        </div>
      `;
      if (state.agents[1]) body.querySelector('#dmTo').value = state.agents[1].id;
      body.querySelector('#dmCancel').addEventListener('click', closeModal);
      body.querySelector('#dmSend').addEventListener('click', async () => {
        const content = body.querySelector('#dmContent').value.trim();
        if (!content) return toast('请输入消息内容');
        try {
          const res = await api('/api/messages/direct', {
            method: 'POST',
            body: JSON.stringify({
              fromAgentId: body.querySelector('#dmFrom').value,
              toAgentId: body.querySelector('#dmTo').value,
              content,
              waitForReply: false,
            }),
          });
          state.selectedRunId = res.runId;
          closeModal();
          toast('消息已派发');
        } catch (err) {
          toast(err.message);
        }
      });
    });
  });

  $('refreshClientsBtn').addEventListener('click', async () => {
    const btn = $('refreshClientsBtn');
    btn.disabled = true;
    try {
      const res = await api('/api/clients/detect', { method: 'POST', body: '{}' });
      state.detectedClients = res.clients || [];
      renderDetectedClients();
      toast('已完成客户端重新检测');
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  $('addAgentBtn').addEventListener('click', () => openAgentModal(null));
  $('addPipelineBtn').addEventListener('click', () => openPipelineModal(null));
  $('launchPipelineSelect').addEventListener('change', (e) => {
    state.selectedPipelineId = e.target.value;
    syncLauncherControls();
    renderSidebar();
  });

  $('clipboardWatcherToggle').addEventListener('change', async (e) => {
    try {
      await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ clipboardWatcherEnabled: e.target.checked }),
      });
      toast(e.target.checked ? '已开启剪贴板监听' : '已暂停剪贴板监听');
    } catch (err) {
      toast(err.message);
    }
  });

  $('startRunBtn').addEventListener('click', async () => {
    const input = $('launchInput').value.trim();
    if (!input) return toast('请先输入任务需求');
    const filesRaw = $('launchWorkspaceFiles').value.trim();
    const workspaceFiles = filesRaw
      ? filesRaw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean)
      : undefined;

    try {
      const res = await api('/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: $('launchPipelineSelect').value,
          input,
          workspaceDir: $('launchWorkspaceDir').value.trim() || undefined,
          testCommand: $('launchTestCommand').value.trim() || undefined,
          workspaceFiles,
          includeGitDiff: $('launchIncludeDiff').checked,
          maxRoundsOverride: Number($('launchMaxRounds').value) || 3,
          targetAgentOverride: $('targetOverrideWrap').classList.contains('hidden')
            ? undefined
            : $('launchTargetSelect').value,
        }),
      });
      state.selectedRunId = res.run.id;
      const idx = state.runs.findIndex((r) => r.id === res.run.id);
      if (idx >= 0) state.runs[idx] = res.run;
      else state.runs.unshift(res.run);
      renderSidebar();
      renderActiveRun();
      toast('已启动协作流水线');
    } catch (err) {
      toast(err.message);
    }
  });

  $('pauseRunBtn').addEventListener('click', () =>
    state.selectedRunId && api(`/api/runs/${encodeURIComponent(state.selectedRunId)}/pause`, { method: 'POST', body: '{}' })
  );
  $('resumeRunBtn').addEventListener('click', () =>
    state.selectedRunId && api(`/api/runs/${encodeURIComponent(state.selectedRunId)}/resume`, { method: 'POST', body: '{}' })
  );
  $('abortRunBtn').addEventListener('click', () =>
    state.selectedRunId && api(`/api/runs/${encodeURIComponent(state.selectedRunId)}/abort`, { method: 'POST', body: '{}' })
  );
  $('exportRunBtn').addEventListener('click', () => {
    if (state.selectedRunId) {
      window.open(`/api/runs/${encodeURIComponent(state.selectedRunId)}/export`, '_blank');
    }
  });

  $('takeoverApproveBtn').addEventListener('click', async () => {
    if (!state.selectedRunId) return;
    try {
      await api(`/api/runs/${encodeURIComponent(state.selectedRunId)}/takeover`, {
        method: 'POST',
        body: JSON.stringify({ action: 'approve', note: '人工复核后确认放行' }),
      });
      toast('已人工接管放行');
    } catch (err) {
      toast(err.message);
    }
  });

  $('takeoverExtraRoundBtn').addEventListener('click', async () => {
    if (!state.selectedRunId) return;
    try {
      await api(`/api/runs/${encodeURIComponent(state.selectedRunId)}/takeover`, {
        method: 'POST',
        body: JSON.stringify({ action: 'extra_round', note: '人工要求继续返工修复' }),
      });
      toast('已追加一轮返工');
    } catch (err) {
      toast(err.message);
    }
  });

  $('injectSendBtn').addEventListener('click', async () => {
    const content = $('injectInput').value.trim();
    if (!content || !state.selectedRunId) return;
    try {
      await api(`/api/runs/${encodeURIComponent(state.selectedRunId)}/inject`, {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      $('injectInput').value = '';
      toast('已注入人工指导');
    } catch (err) {
      toast(err.message);
    }
  });

  function applySnapshot(snap) {
    state.agents = snap.agents || [];
    state.statuses = snap.statuses || [];
    state.detectedClients = snap.detectedClients || [];
    state.pipelines = snap.pipelines || [];
    state.settings = snap.settings || {};
    state.pendingTasks = snap.pendingTasks || [];
    state.runs = snap.runs || [];
    state.clipboardCandidate = snap.clipboardCandidate || null;
    state.serverInfo = snap.serverInfo || null;
    $('clipboardWatcherToggle').checked = Boolean(state.settings.clipboardWatcherEnabled);
    if (!state.selectedRunId && state.runs.length > 0) {
      state.selectedRunId = state.runs[0].id;
    }
    syncLauncherControls();
    renderDetectedClients();
    renderSidebar();
    renderRelayZone();
    renderActiveRun();
  }

  function connectUiWs() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws/ui`);
    const pill = $('wsStatusPill');

    ws.addEventListener('open', () => {
      pill.textContent = 'Hub 实时在线';
      pill.classList.remove('offline');
    });

    ws.addEventListener('message', (ev) => {
      try {
        const { event, payload } = JSON.parse(ev.data);
        if (event === 'state:snapshot') {
          applySnapshot(payload);
        } else if (event === 'agents:status') {
          state.statuses = payload;
          renderSidebar();
        } else if (event === 'clients:detected') {
          state.detectedClients = payload;
          renderDetectedClients();
        } else if (event === 'run:updated') {
          const idx = state.runs.findIndex((r) => r.id === payload.id);
          if (idx >= 0) state.runs[idx] = payload;
          else state.runs.unshift(payload);
          if (!state.selectedRunId) state.selectedRunId = payload.id;
          renderSidebar();
          renderActiveRun();
        } else if (event === 'run:log') {
          const targetRun = state.runs.find((r) => r.id === payload.runId);
          if (targetRun) {
            targetRun.logs = Array.isArray(targetRun.logs) ? targetRun.logs : [];
            targetRun.logs.push(payload);
            if (targetRun.id === state.selectedRunId) {
              renderRunLogs(targetRun);
            }
          }
        } else if (event === 'task:created') {
          state.pendingTasks.push(payload);
          renderRelayZone();
        } else if (event === 'task:updated') {
          const idx = state.pendingTasks.findIndex((t) => t.id === payload.id);
          if (idx >= 0) state.pendingTasks[idx] = payload;
          renderRelayZone();
        } else if (event === 'task:resolved') {
          state.pendingTasks = state.pendingTasks.filter((t) => t.id !== payload.taskId);
          if (state.clipboardCandidate?.taskId === payload.taskId) {
            state.clipboardCandidate = null;
          }
          renderRelayZone();
        } else if (event === 'clipboard:captured') {
          state.clipboardCandidate = payload;
          renderRelayZone();
        } else if (event === 'clipboard:cleared') {
          if (!payload?.taskId || state.clipboardCandidate?.taskId === payload.taskId) {
            state.clipboardCandidate = null;
            renderRelayZone();
          }
        }
      } catch {}
    });

    ws.addEventListener('close', () => {
      pill.textContent = '已断开，重连中...';
      pill.classList.add('offline');
      setTimeout(connectUiWs, 2000);
    });
  }

  async function init() {
    try {
      const snap = await api('/api/state');
      applySnapshot(snap);
    } catch {}
    connectUiWs();
  }

  void init();
})();
