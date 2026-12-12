// ==UserScript==
// @name         AI Combazation Browser Bridge
// @namespace    https://github.com/ai-combazation/bridge
// @version      1.0.0
// @description  Connect web-based AI tools (DeepSeek, ChatGPT/Codex, Claude, Gemini, etc.) to AI Combazation Hub via WebSocket
// @match        https://*/*
// @match        http://*/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  if (window.__AI_COMBAZATION_BRIDGE_LOADED__) return;
  window.__AI_COMBAZATION_BRIDGE_LOADED__ = true;

  const DEFAULT_WS_URL = '__DEFAULT_WS_URL__'.startsWith('ws')
    ? '__DEFAULT_WS_URL__'
    : 'ws://127.0.0.1:18765/ws/bridge';

  const KNOWN_AI_HOSTS = [
    'deepseek.com',
    'chatgpt.com',
    'chat.openai.com',
    'claude.ai',
    'gemini.google.com',
    'aistudio.google.com',
    'kimi.moonshot.cn',
    'poe.com',
    'tongyi.aliyun.com',
    'chat.qwen.ai',
    'doubao.com',
    'yuanbao.tencent.com',
  ];

  const HOST = location.hostname.toLowerCase();
  const STORAGE_KEY = `combazation_bridge_cfg_${HOST}`;
  const ENABLED_KEY = `combazation_bridge_enabled_${HOST}`;

  const isKnownAiHost = KNOWN_AI_HOSTS.some((h) => HOST === h || HOST.endsWith('.' + h));
  const explicitlyEnabled = localStorage.getItem(ENABLED_KEY) === '1';

  // Only auto-mount on known AI hosts or when user opted in for this host
  if (!isKnownAiHost && !explicitlyEnabled) {
    window.__COMB_ENABLE_BRIDGE__ = () => {
      localStorage.setItem(ENABLED_KEY, '1');
      mountBridge();
    };
    return;
  }

  mountBridge();

  function mountBridge() {
    if (document.getElementById('combazation-bridge-root')) return;

    function loadCfg() {
      try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      } catch {
        return {};
      }
    }

    function saveCfg(patch) {
      const next = { ...loadCfg(), ...patch };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    }

    let cfg = loadCfg();
    let ws = null;
    let connected = false;
    let activeTaskId = null;
    let pickerMode = null;
    let collapsed = cfg.collapsed !== false;
    let settleTimer = null;
    let observer = null;

    const root = document.createElement('div');
    root.id = 'combazation-bridge-root';
    root.style.cssText = [
      'position:fixed',
      'right:18px',
      'bottom:18px',
      'z-index:2147483647',
      'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
      'font-size:12px',
      'color:#e2e8f0',
    ].join(';');

    const shadow = root.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .pill {
          display:flex; align-items:center; gap:8px;
          background:rgba(15,23,42,0.92); backdrop-filter:blur(10px);
          border:1px solid rgba(148,163,184,0.28); border-radius:999px;
          padding:7px 12px; cursor:pointer; box-shadow:0 8px 24px rgba(0,0,0,0.4);
          color:#f8fafc; font-weight:600;
        }
        .dot { width:8px; height:8px; border-radius:50%; background:#64748b; }
        .dot.on { background:#22c55e; box-shadow:0 0 8px #22c55e; }
        .dot.busy { background:#f59e0b; box-shadow:0 0 8px #f59e0b; }
        .panel {
          width:310px; background:rgba(15,23,42,0.96); backdrop-filter:blur(12px);
          border:1px solid rgba(148,163,184,0.28); border-radius:12px;
          padding:12px; box-shadow:0 16px 40px rgba(0,0,0,0.55);
          display:flex; flex-direction:column; gap:8px;
        }
        .header { display:flex; justify-content:space-between; align-items:center; font-weight:700; font-size:13px; }
        .row { display:flex; gap:6px; align-items:center; }
        label { font-size:11px; color:#94a3b8; display:block; margin-bottom:2px; }
        input, select {
          width:100%; box-sizing:border-box; background:#1e293b; color:#f1f5f9;
          border:1px solid rgba(148,163,184,0.28); border-radius:6px; padding:5px 8px;
          font-size:12px; outline:none;
        }
        button {
          background:#2563eb; color:#fff; border:none; border-radius:6px;
          padding:6px 10px; font-size:11px; font-weight:600; cursor:pointer;
        }
        button.sec { background:#334155; color:#e2e8f0; }
        button.warn { background:#d97706; }
        button.ok { background:#059669; }
        button:disabled { opacity:0.5; cursor:not-allowed; }
        .status-box {
          background:#0f172a; border:1px solid rgba(148,163,184,0.2); border-radius:6px;
          padding:6px 8px; font-size:11px; color:#cbd5e1; word-break:break-word;
        }
        .small-grid { display:grid; grid-template-columns:1fr 1fr 1fr; gap:4px; }
        .sel-info { font-size:10px; color:#94a3b8; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
        .hidden { display:none !important; }
      </style>
      <div class="pill" id="pill">
        <span class="dot" id="pillDot"></span>
        <span>Combazation</span>
        <span id="pillTag" style="color:#94a3b8;font-weight:400;">未连接</span>
      </div>
      <div class="panel hidden" id="panel">
        <div class="header">
          <div class="row"><span class="dot" id="panelDot"></span><span>AI Combazation Bridge</span></div>
          <button class="sec" id="collapseBtn" style="padding:2px 8px;">收起</button>
        </div>
        <div>
          <label>Hub WebSocket 地址</label>
          <input id="wsInput" type="text" />
        </div>
        <div>
          <label>绑定 Agent ID</label>
          <div class="row">
            <select id="agentSelect" style="flex:1;"></select>
            <input id="agentCustom" type="text" placeholder="或手动输入ID" style="width:110px;" />
          </div>
        </div>
        <div class="row">
          <button id="connectBtn" style="flex:1;">连接 Hub</button>
          <button id="sendLatestBtn" class="ok" style="flex:1;" disabled>立即回传最新回复</button>
        </div>
        <div>
          <label>页面元素选择器（支持点击页面拾取）</label>
          <div class="small-grid">
            <button class="sec" id="pickInput">选输入框</button>
            <button class="sec" id="pickSend">选发送键</button>
            <button class="sec" id="pickOutput">选回复区</button>
          </div>
          <div class="sel-info" id="selSummary"></div>
        </div>
        <div class="status-box" id="statusBox">就绪</div>
      </div>
    `;

    document.documentElement.appendChild(root);

    const pill = shadow.getElementById('pill');
    const panel = shadow.getElementById('panel');
    const pillDot = shadow.getElementById('pillDot');
    const panelDot = shadow.getElementById('panelDot');
    const pillTag = shadow.getElementById('pillTag');
    const collapseBtn = shadow.getElementById('collapseBtn');
    const wsInput = shadow.getElementById('wsInput');
    const agentSelect = shadow.getElementById('agentSelect');
    const agentCustom = shadow.getElementById('agentCustom');
    const connectBtn = shadow.getElementById('connectBtn');
    const sendLatestBtn = shadow.getElementById('sendLatestBtn');
    const pickInput = shadow.getElementById('pickInput');
    const pickSend = shadow.getElementById('pickSend');
    const pickOutput = shadow.getElementById('pickOutput');
    const selSummary = shadow.getElementById('selSummary');
    const statusBox = shadow.getElementById('statusBox');

    wsInput.value = cfg.wsUrl || DEFAULT_WS_URL;
    const defaultAgents = [
      { id: 'deepseek-fish', name: '大肥鱼 DeepSeek-V4.1-Flash' },
      { id: 'gpt-astra', name: 'GPT 6.3 Astra' },
      { id: 'gemini-hydrogen', name: 'Gemini 4 Neon' },
    ];
    populateAgents(defaultAgents);
    if (cfg.agentId) {
      agentSelect.value = cfg.agentId;
      if (agentSelect.value !== cfg.agentId) agentCustom.value = cfg.agentId;
    }

    function populateAgents(list) {
      const current = agentCustom.value.trim() || agentSelect.value || cfg.agentId || 'deepseek-fish';
      agentSelect.innerHTML = '';
      for (const a of list) {
        const opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = `${a.name} (${a.id})`;
        agentSelect.appendChild(opt);
      }
      agentSelect.value = current;
    }

    function getSelectedAgentId() {
      return agentCustom.value.trim() || agentSelect.value || 'deepseek-fish';
    }

    function setCollapsed(val) {
      collapsed = val;
      saveCfg({ collapsed });
      pill.classList.toggle('hidden', !collapsed);
      panel.classList.toggle('hidden', collapsed);
    }
    setCollapsed(collapsed);

    function setStatus(text, state = 'idle') {
      statusBox.textContent = text;
      pillTag.textContent =
        state === 'on' ? getSelectedAgentId() : state === 'busy' ? '生成中...' : '未连接';
      for (const dot of [pillDot, panelDot]) {
        dot.classList.remove('on', 'busy');
        if (state === 'on') dot.classList.add('on');
        if (state === 'busy') dot.classList.add('busy');
      }
    }

    function updateSelSummary() {
      selSummary.textContent = `框:${cfg.inputSel || '自动'} | 发:${cfg.sendSel || '自动'} | 答:${cfg.outputSel || '自动'}`;
    }
    updateSelSummary();

    pill.addEventListener('click', () => setCollapsed(false));
    collapseBtn.addEventListener('click', () => setCollapsed(true));

    function buildCssSelector(el) {
      if (!el || el.nodeType !== 1) return '';
      if (el.id) return `#${CSS.escape(el.id)}`;
      const parts = [];
      let cur = el;
      let depth = 0;
      while (cur && cur.nodeType === 1 && depth < 5) {
        let part = cur.tagName.toLowerCase();
        if (cur.dataset && cur.dataset.testid) {
          part += `[data-testid="${CSS.escape(cur.dataset.testid)}"]`;
          parts.unshift(part);
          break;
        }
        const siblings = cur.parentElement
          ? Array.from(cur.parentElement.children).filter((c) => c.tagName === cur.tagName)
          : [];
        if (siblings.length > 1) {
          part += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
        }
        parts.unshift(part);
        cur = cur.parentElement;
        depth += 1;
      }
      return parts.join(' > ');
    }

    function startPicker(targetKey, label) {
      pickerMode = targetKey;
      setStatus(`请点击页面上的「${label}」元素（按 Esc 取消）`, connected ? 'on' : 'idle');

      const onMouseOver = (e) => {
        if (root.contains(e.target)) return;
        e.target.style.outline = '2px solid #38bdf8';
      };
      const onMouseOut = (e) => {
        if (root.contains(e.target)) return;
        e.target.style.outline = '';
      };
      const cleanup = () => {
        pickerMode = null;
        document.removeEventListener('mouseover', onMouseOver, true);
        document.removeEventListener('mouseout', onMouseOut, true);
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('keydown', onKey, true);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') {
          cleanup();
          setStatus('已取消拾取', connected ? 'on' : 'idle');
        }
      };
      const onClick = (e) => {
        if (root.contains(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        e.target.style.outline = '';
        const sel = buildCssSelector(e.target);
        cfg = saveCfg({ [targetKey]: sel });
        updateSelSummary();
        cleanup();
        setStatus(`已保存 ${label} 选择器: ${sel}`, connected ? 'on' : 'idle');
      };

      document.addEventListener('mouseover', onMouseOver, true);
      document.addEventListener('mouseout', onMouseOut, true);
      document.addEventListener('click', onClick, true);
      document.addEventListener('keydown', onKey, true);
    }

    pickInput.addEventListener('click', () => startPicker('inputSel', '输入框'));
    pickSend.addEventListener('click', () => startPicker('sendSel', '发送按钮'));
    pickOutput.addEventListener('click', () => startPicker('outputSel', 'AI回复区'));

    function findInputElement() {
      if (cfg.inputSel) {
        const el = document.querySelector(cfg.inputSel);
        if (el) return el;
      }
      const candidates = [
        'textarea#prompt-textarea',
        'textarea[placeholder]',
        'div[contenteditable="true"][role="textbox"]',
        'div[contenteditable="true"]',
        'textarea',
      ];
      for (const sel of candidates) {
        const els = Array.from(document.querySelectorAll(sel)).filter(
          (el) => !root.contains(el) && el.offsetParent !== null
        );
        if (els.length > 0) return els[els.length - 1];
      }
      return null;
    }

    function findSendButton(inputEl) {
      if (cfg.sendSel) {
        const el = document.querySelector(cfg.sendSel);
        if (el) return el;
      }
      const candidates = [
        'button[data-testid="send-button"]',
        'button[aria-label*="Send" i]',
        'button[aria-label*="发送"]',
        'div[role="button"][aria-label*="Send" i]',
        'div[role="button"][aria-label*="发送"]',
      ];
      for (const sel of candidates) {
        const el = document.querySelector(sel);
        if (el && !root.contains(el)) return el;
      }
      if (inputEl && inputEl.form) {
        const btn = inputEl.form.querySelector('button[type="submit"], button:not([disabled])');
        if (btn) return btn;
      }
      return null;
    }

    function extractAllAssistantMessages() {
      if (cfg.outputSel) {
        const els = Array.from(document.querySelectorAll(cfg.outputSel)).filter(
          (el) => !root.contains(el)
        );
        if (els.length > 0) {
          return els.map((el) => (el.innerText || el.textContent || '').trim()).filter(Boolean);
        }
      }
      const candidates = [
        '[data-message-author-role="assistant"]',
        '.ds-markdown',
        '.markdown-body',
        'message-content',
        'article',
      ];
      for (const sel of candidates) {
        const els = Array.from(document.querySelectorAll(sel)).filter(
          (el) => !root.contains(el) && (el.innerText || '').trim().length > 0
        );
        if (els.length > 0) {
          return els.map((el) => (el.innerText || '').trim());
        }
      }
      return [];
    }

    function setInputText(el, text) {
      el.focus();
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        const proto =
          el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) {
          setter.call(el, text);
        } else {
          el.value = text;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        // contenteditable
        el.textContent = '';
        const ok = document.execCommand && document.execCommand('insertText', false, text);
        if (!ok) {
          el.textContent = text;
        }
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
      }
    }

    function isGenerating() {
      const stopSelectors = [
        'button[data-testid="stop-button"]',
        'button[aria-label*="Stop" i]',
        'button[aria-label*="停止"]',
      ];
      return stopSelectors.some((s) => {
        const el = document.querySelector(s);
        return Boolean(el && el.offsetParent !== null);
      });
    }

    function stopWatching() {
      if (settleTimer) {
        clearInterval(settleTimer);
        settleTimer = null;
      }
      if (observer) {
        observer.disconnect();
        observer = null;
      }
    }

    function submitResult(taskId, content) {
      stopWatching();
      activeTaskId = null;
      sendLatestBtn.disabled = true;
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'result', taskId, content }));
        setStatus(`已回传任务 ${taskId} 的回复（${content.length} 字符）`, 'on');
      }
    }

    async function handleDispatch(msg) {
      const { taskId, prompt, systemPrompt } = msg;
      stopWatching();
      activeTaskId = taskId;
      sendLatestBtn.disabled = false;
      setStatus(`收到任务 ${taskId}，正在注入输入框...`, 'busy');

      const combined = systemPrompt && systemPrompt.trim()
        ? `[角色设定]\n${systemPrompt.trim()}\n\n${prompt}`
        : prompt;

      const inputEl = findInputElement();
      if (!inputEl) {
        setStatus(`未找到输入框！请点击「选输入框」手动指定，或完成后点击「立即回传最新回复」`, 'busy');
        return;
      }

      const beforeMessages = extractAllAssistantMessages();
      const beforeCount = beforeMessages.length;
      const beforeLast = beforeMessages[beforeMessages.length - 1] || '';

      setInputText(inputEl, combined);
      await new Promise((r) => setTimeout(r, 250));

      const sendBtn = findSendButton(inputEl);
      if (sendBtn && !sendBtn.disabled) {
        sendBtn.click();
      } else {
        inputEl.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true })
        );
      }

      setStatus(`已发送任务 ${taskId}，等待 AI 输出完成...`, 'busy');

      let lastText = '';
      let lastChangedAt = Date.now();
      let sawNewOutput = false;

      const checkOutput = () => {
        if (!activeTaskId || activeTaskId !== taskId) return;
        const msgs = extractAllAssistantMessages();
        const latest = msgs[msgs.length - 1] || '';
        if (msgs.length > beforeCount || (latest && latest !== beforeLast)) {
          sawNewOutput = true;
        }
        if (sawNewOutput && latest !== lastText) {
          lastText = latest;
          lastChangedAt = Date.now();
        }
        if (sawNewOutput && lastText.trim().length > 0 && !isGenerating()) {
          if (Date.now() - lastChangedAt >= 2600) {
            submitResult(taskId, lastText);
          }
        }
      };

      observer = new MutationObserver(() => {
        checkOutput();
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      settleTimer = setInterval(checkOutput, 700);
    }

    sendLatestBtn.addEventListener('click', () => {
      if (!activeTaskId) return;
      const msgs = extractAllAssistantMessages();
      const latest = msgs[msgs.length - 1];
      if (!latest) {
        setStatus('未检测到回复文本，请先点击「选回复区」指定消息容器', 'busy');
        return;
      }
      submitResult(activeTaskId, latest);
    });

    function connectWs() {
      if (ws) {
        try { ws.close(); } catch {}
        ws = null;
      }
      const wsUrl = wsInput.value.trim() || DEFAULT_WS_URL;
      const agentId = getSelectedAgentId();
      cfg = saveCfg({ wsUrl, agentId });
      setStatus(`正在连接 ${wsUrl}...`, 'idle');

      try {
        ws = new WebSocket(wsUrl);
      } catch (err) {
        setStatus(`WebSocket 创建失败: ${err.message}`, 'idle');
        return;
      }

      ws.addEventListener('open', () => {
        connected = true;
        connectBtn.textContent = '断开连接';
        ws.send(
          JSON.stringify({
            type: 'register',
            agentId,
            meta: { url: location.href, title: document.title },
          })
        );
        setStatus(`已连接 Hub，绑定为 ${agentId}`, 'on');
      });

      ws.addEventListener('message', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'registered' && Array.isArray(msg.agents)) {
            populateAgents(msg.agents);
          } else if (msg.type === 'dispatch') {
            void handleDispatch(msg);
          }
        } catch {}
      });

      ws.addEventListener('close', () => {
        connected = false;
        connectBtn.textContent = '连接 Hub';
        setStatus('与 Hub 连接已断开', 'idle');
      });

      ws.addEventListener('error', () => {
        setStatus('连接 Hub 出错，请确认 ai-combazation 正在运行', 'idle');
      });
    }

    connectBtn.addEventListener('click', () => {
      if (connected && ws) {
        ws.close();
      } else {
        connectWs();
      }
    });

    // Heartbeat ping
    setInterval(() => {
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'ping', meta: { url: location.href } }));
      }
    }, 15000);

    if (cfg.wsUrl && cfg.agentId) {
      connectWs();
    }
  }
})();
