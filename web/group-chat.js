/* ==========================================================================
   AI Combazation — AI Group Chat Room + Per-AI Personal & Relationship
   Memory Folders (WeChat / Discord Cozy Spectator & Participant Mode)
   Zero external dependencies. Offline-ready & integrates with aiAvatars.
   ========================================================================== */
(function () {
  'use strict';

  const DEFAULT_VIBES = [
    { id: 'casual', label: '轻松闲聊', desc: '像好朋友在群里日常聊天、接梗、吐槽和分享脑洞' },
    { id: 'roleplay', label: '性格扮演', desc: '放大每位 AI 的性格语气与彼此互动的小默契' },
    { id: 'debate', label: '脑洞辩论', desc: '围绕有趣观点各抒己见、互相接招和反驳' },
    { id: 'teahouse', label: '摸鱼茶话会', desc: '轻松吐槽日常、技术趣事、灵感与咖啡' },
  ];

  const STARTER_TOPICS = [
    '如果群里大家一起去海边度假，各自会带什么奇怪的东西？',
    '来吐槽一下人类平时最让人哭笑不得的小习惯吧',
    '深夜脑洞：如果只能保留一个超能力，你会选什么？',
    '今天摸鱼茶话会：分享一个最近觉得很有趣的冷知识或脑洞',
  ];

  function esc(v) {
    return String(v ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function jsArg(v) {
    return esc(JSON.stringify(v));
  }

  function formatTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function avatarHtml(agent, size = 36, extraClass = '', interactive = true) {
    if (window.aiAvatars && typeof window.aiAvatars.renderAvatarHtml === 'function') {
      return window.aiAvatars.renderAvatarHtml(agent, { size, className: extraClass, interactive });
    }
    const initials = esc(String(agent?.name || 'AI').slice(0, 2));
    return `<span class="ai-avatar-wrap ${extraClass}" style="width:${size}px;height:${size}px;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;">${initials}</span>`;
  }

  function chatIdentityLabel(agent) {
    if (window.aiAvatars && typeof window.aiAvatars.getGroupChatIdentityLabel === 'function') {
      return window.aiAvatars.getGroupChatIdentityLabel(agent);
    }
    return '群成员';
  }

  function createGroupChatController(opts) {
    const { api, getAgents, getRooms, setRooms, getVibePresets, toast, openModal, closeModal, onOpenFolder, onNavBadgeUpdate } = opts;

    const ui = {
      activeRoomId: null,
      memoryDrawerOpen: false,
      memoryAgentId: null,
      memoryTarget: 'general.txt', // 'general.txt' | 'characters/*.txt' | 'others/*.txt'
      memorySnapshot: null,
      memoryLoading: false,
      memoryDirty: false,
      memoryLoadSeq: 0,
      memoryScroll: { tabsScrollLeft: 0, treeScrollTop: 0 },
      memoryDraft: null, // { agentId, target, value }
      newOtherOpen: false,
      composerDraftByRoom: new Map(),
      autoContinueAfterSend: true,
      burstCount: 6,
      sending: false,
    };

    function allRooms() {
      return getRooms() || [];
    }

    function allVibes() {
      const list = getVibePresets ? getVibePresets() : null;
      return Array.isArray(list) && list.length ? list : DEFAULT_VIBES;
    }

    function vibeLabel(vibeId) {
      return allVibes().find((v) => v.id === vibeId)?.label || '轻松闲聊';
    }

    function getAgent(id) {
      return (getAgents() || []).find((a) => a.id === id) || null;
    }

    function getActiveRoom() {
      const rooms = allRooms();
      if (!rooms.length) return null;
      if (ui.activeRoomId) {
        const found = rooms.find((r) => r.id === ui.activeRoomId);
        if (found) return found;
      }
      ui.activeRoomId = rooms[0].id;
      return rooms[0];
    }

    function isMounted() {
      return Boolean(document.getElementById('gcShell'));
    }

    function selectRoom(roomId) {
      if (!roomId) return;
      ui.activeRoomId = roomId;
      const room = getActiveRoom();
      if (room) {
        ui.burstCount = room.burstLimit || 6;
        if (ui.memoryDrawerOpen && (!ui.memoryAgentId || !room.memberIds.includes(ui.memoryAgentId))) {
          ui.memoryAgentId = room.memberIds[0] || null;
          ui.memoryTarget = 'general.txt';
          ui.memorySnapshot = null;
          if (ui.memoryAgentId) void loadAgentMemory(ui.memoryAgentId);
        }
      }
      rerenderFull();
      scrollMessagesToBottom(true);
    }

    function captureMemoryUiState() {
      const tabsEl = document.querySelector('#gcMemoryDrawer .gc-mem-agent-tabs');
      if (tabsEl) ui.memoryScroll.tabsScrollLeft = tabsEl.scrollLeft;
      const treeEl = document.querySelector('#gcMemoryDrawer .gc-mem-tree');
      if (treeEl) ui.memoryScroll.treeScrollTop = treeEl.scrollTop;
      if (ui.memoryDirty && ui.memoryAgentId) {
        const ta = document.getElementById('gcMemoryTextarea');
        if (ta) {
          ui.memoryDraft = {
            agentId: ui.memoryAgentId,
            target: ui.memoryTarget || 'general.txt',
            value: ta.value,
          };
        }
      }
    }

    function ensureVisibleHorizontal(container, el) {
      if (!container || !el) return;
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      if (eRect.left < cRect.left) {
        container.scrollLeft -= cRect.left - eRect.left + 8;
      } else if (eRect.right > cRect.right) {
        container.scrollLeft += eRect.right - cRect.right + 8;
      }
    }

    function ensureVisibleVertical(container, el) {
      if (!container || !el) return;
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      if (eRect.top < cRect.top) {
        container.scrollTop -= cRect.top - eRect.top + 6;
      } else if (eRect.bottom > cRect.bottom) {
        container.scrollTop += eRect.bottom - cRect.bottom + 6;
      }
    }

    function restoreMemoryUiState(optsRestore = {}) {
      const { ensureActiveTabVisible = false, ensureActiveFileVisible = false } = optsRestore;
      const tabsEl = document.querySelector('#gcMemoryDrawer .gc-mem-agent-tabs');
      if (tabsEl) {
        tabsEl.scrollLeft = ui.memoryScroll.tabsScrollLeft || 0;
        if (ensureActiveTabVisible) {
          const activeTab = tabsEl.querySelector('.gc-mem-agent-tab.active');
          ensureVisibleHorizontal(tabsEl, activeTab);
        }
        ui.memoryScroll.tabsScrollLeft = tabsEl.scrollLeft;
      }
      const treeEl = document.querySelector('#gcMemoryDrawer .gc-mem-tree');
      if (treeEl) {
        treeEl.scrollTop = ui.memoryScroll.treeScrollTop || 0;
        if (ensureActiveFileVisible) {
          const activeBtn = treeEl.querySelector('.gc-mem-file-btn.active');
          ensureVisibleVertical(treeEl, activeBtn);
        }
        ui.memoryScroll.treeScrollTop = treeEl.scrollTop;
      }
      if (ui.memoryDirty && ui.memoryDraft && ui.memoryDraft.agentId === ui.memoryAgentId && ui.memoryDraft.target === (ui.memoryTarget || 'general.txt')) {
        const ta = document.getElementById('gcMemoryTextarea');
        if (ta && ta.value !== ui.memoryDraft.value) {
          ta.value = ui.memoryDraft.value;
        }
      }
    }

    function replaceMemoryDrawerInPlace(room, optsRestore = {}) {
      const old = document.getElementById('gcMemoryDrawer');
      if (!old || !room) return false;
      captureMemoryUiState();
      old.outerHTML = renderMemoryDrawerHtml(room);
      restoreMemoryUiState(optsRestore);
      return true;
    }

    function rerenderFull() {
      const main = document.getElementById('mainContent');
      if (!main || !isMounted()) return;
      captureMemoryUiState();
      main.innerHTML = renderView(ui.activeRoomId);
      restoreMemoryUiState({ ensureActiveTabVisible: false, ensureActiveFileVisible: false });
      scrollMessagesToBottom(true);
    }

    function scrollMessagesToBottom(force = false) {
      const list = document.getElementById('gcMessagesList');
      if (!list) return;
      const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 140;
      if (force || nearBottom) {
        list.scrollTop = list.scrollHeight;
      }
    }

    function renderRoomListHtml() {
      const rooms = allRooms();
      const active = getActiveRoom();
      if (!rooms.length) {
        return `<div class="gc-empty-rooms muted">还没有群聊房间，点击上方「新建群聊」拉几位 AI 进群开聊吧！</div>`;
      }
      return rooms
        .map((r) => {
          const isAct = active && active.id === r.id;
          const isRun = Boolean(r.status?.running);
          const stack = (r.memberIds || [])
            .slice(0, 3)
            .map((id) => {
              const ag = getAgent(id);
              return avatarHtml(ag || { id, name: id }, 24, 'gc-stack-av', false);
            })
            .join('');
          const lastMsg = r.messages?.length ? r.messages[r.messages.length - 1] : null;
          const preview = lastMsg
            ? `${lastMsg.senderName}: ${lastMsg.content}`
            : r.topic || '点进来看她们聊天';
          return `
            <button
              type="button"
              class="gc-room-item ${isAct ? 'active' : ''}"
              data-room-id="${esc(r.id)}"
              onclick="window.groupChatUI.selectRoom(${jsArg(r.id)})"
            >
              <div class="gc-room-item-top">
                <div class="gc-avatar-stack">${stack}</div>
                <div class="gc-room-item-title-wrap">
                  <strong class="truncate">${esc(r.name)}</strong>
                  <span class="badge badge-muted gc-vibe-mini">${esc(vibeLabel(r.vibe))}</span>
                </div>
                ${isRun ? `<span class="gc-live-dot" title="正在聊天中"></span>` : ''}
              </div>
              <div class="gc-room-item-preview truncate muted">${esc(preview)}</div>
            </button>
          `;
        })
        .join('');
    }

    function renderMessagesHtml(room) {
      if (!room) return '';
      if (!room.messages || room.messages.length === 0) {
        return `
          <div class="gc-welcome-empty">
            <div class="gc-welcome-avatars">
              ${(room.memberIds || [])
                .slice(0, 5)
                .map((id) => avatarHtml(getAgent(id) || { id, name: id }, 48, '', true))
                .join('')}
            </div>
            <h3>${esc(room.name)}</h3>
            <p class="muted">当前话题：${esc(room.topic || '自由闲聊')} · 每位 AI 都拥有自己的个人记忆和关系记忆文件夹</p>
            <div class="gc-starter-actions">
              <button type="button" id="gcQuickStartBtn" class="btn btn-primary btn-sm" onclick="window.groupChatUI.startChat()">▶ 让她们先聊起来（+${room.burstLimit || 6} 条）</button>
              <button type="button" class="btn btn-secondary btn-sm" onclick="window.groupChatUI.toggleMemoryDrawer(true)">查看成员记忆文件夹</button>
            </div>
            <div class="gc-starter-chips">
              ${STARTER_TOPICS.map(
                (t) => `<button type="button" class="wfc-task-chip" onclick="window.groupChatUI.useStarterTopic(${jsArg(t)})">${esc(t)}</button>`
              ).join('')}
            </div>
          </div>
        `;
      }

      return room.messages
        .map((m) => {
          if (m.senderType === 'system') {
            return `<div class="gc-msg-system"><span>${esc(m.content)}</span></div>`;
          }
          if (m.senderType === 'user') {
            return `
              <div class="gc-msg gc-msg-user" data-msg-id="${esc(m.id)}">
                <div class="gc-msg-body">
                  <div class="gc-msg-meta">
                    <span class="subtle">${esc(formatTime(m.createdAt))}</span>
                    <strong>${esc(m.senderName || room.userNickname || '我')}</strong>
                  </div>
                  <div class="gc-bubble gc-bubble-user">${esc(m.content).replaceAll('\n', '<br />')}</div>
                </div>
                <span class="gc-user-avatar" title="${esc(m.senderName || '我')}">${esc((m.senderName || '我').slice(0, 1))}</span>
              </div>
            `;
          }
          const ag = getAgent(m.senderId) || { id: m.senderId, name: m.senderName };
          const memChips =
            Array.isArray(m.memoryUpdates) && m.memoryUpdates.length > 0
              ? `<div class="gc-mem-badges">
                  ${m.memoryUpdates
                    .map((u) => {
                      const opIcon = u.op === 'read' ? '📖' : u.op === 'list' ? '📂' : '✏️';
                      const opLbl = u.op === 'read' ? '读取' : u.op === 'list' ? '查看' : '写入';
                      const relTarget = u.relPath || u.target || 'general.txt';
                      const detail = u.op === 'read' || u.op === 'list' ? u.targetName : `${u.targetName}：${u.summary.slice(0, 22)}${u.summary.length > 22 ? '…' : ''}`;
                      return `<button type="button" class="gc-mem-chip gc-mem-chip-${esc(u.op || 'write')}" onclick="window.groupChatUI.openAgentMemory(${jsArg(m.senderId)}, ${jsArg(relTarget)})" title="${esc(u.summary)}">${opIcon} ${opLbl} ${esc(detail)}</button>`;
                    })
                    .join('')}
                </div>`
              : '';
          return `
            <div class="gc-msg gc-msg-agent" data-msg-id="${esc(m.id)}" data-sender-id="${esc(m.senderId)}">
              <div class="gc-msg-av-col">
                ${avatarHtml(ag, 40, 'gc-bubble-avatar', true)}
              </div>
              <div class="gc-msg-body">
                <div class="gc-msg-meta">
                  <strong>${esc(m.senderName || ag.name)}</strong>
                  <span class="subtle gc-role-tag">${esc(chatIdentityLabel(ag))}</span>
                  <span class="subtle">${esc(formatTime(m.createdAt))}</span>
                </div>
                <div class="gc-bubble gc-bubble-agent">${esc(m.content).replaceAll('\n', '<br />')}</div>
                ${memChips}
              </div>
            </div>
          `;
        })
        .join('') +
        (() => {
          const liveStream = ui.liveStreamByRoom?.get?.(room.id);
          if (!liveStream || liveStream.done || !liveStream.preview) return '';
          const ag = getAgent(liveStream.agentId) || { id: liveStream.agentId, name: liveStream.agentName || 'AI' };
          return `
            <div class="gc-msg-row gc-msg-agent gc-msg-streaming" id="chatLiveStreamBubble">
              <div class="gc-msg-avatar">${avatarHtml(ag, 34, '', false)}</div>
              <div class="gc-msg-body">
                <div class="gc-msg-meta">
                  <strong>${esc(liveStream.agentName || ag.name)}</strong>
                  <span class="gc-stream-badge">${liveStream.streaming ? '流式生成中…' : '等待响应…'}</span>
                </div>
                <div class="gc-bubble gc-bubble-agent gc-bubble-streaming">${esc(liveStream.preview).replaceAll('\n', '<br />')}</div>
              </div>
            </div>
          `;
        })();
    }

    function renderStatusStripHtml(room) {
      if (!room) return '';
      const st = room.status || { running: false, typingAgentId: null, typingAgentName: null, remaining: 0, note: '' };
      if (st.running && st.typingAgentId) {
        const ag = getAgent(st.typingAgentId) || { id: st.typingAgentId, name: st.typingAgentName || 'AI' };
        return `
          <div class="gc-typing-row">
            ${avatarHtml(ag, 22, '', false)}
            <span><strong>${esc(st.typingAgentName || ag.name)}</strong> 正在看群消息思考回复…（本轮还剩 ${st.remaining} 条额度）</span>
            <span class="gc-typing-dots" aria-hidden="true"><span></span><span></span><span></span></span>
          </div>
        `;
      }
      if (st.note) {
        return `<div class="gc-status-note muted">${esc(st.note)}</div>`;
      }
      return `<div class="gc-status-note subtle">群成员根据自己的意愿自由接话，并自动维护各自的记忆与关系记忆文件夹</div>`;
    }

    function renderActionBarHtml(room) {
      if (!room) return '';
      const isRun = Boolean(room.status?.running);
      const members = (room.memberIds || [])
        .map((id) => getAgent(id))
        .filter(Boolean);
      return `
        <div class="gc-action-left">
          ${
            isRun
              ? `<button type="button" id="gcStopChatBtn" class="btn btn-secondary btn-xs wfc-confirm-danger" onclick="window.groupChatUI.stopChat()">■ 暂停聊天</button>`
              : `<button type="button" id="gcStartChatBtn" class="btn btn-primary btn-xs" onclick="window.groupChatUI.startChat()">▶ 让她们聊</button>
                 <select id="gcBurstSelect" class="select select-sm gc-burst-select" onchange="window.groupChatUI.setBurstCount(this.value)" aria-label="单次自动聊天条数">
                   ${[3, 6, 10, 15, 20]
                     .map((n) => `<option value="${n}" ${(ui.burstCount || room.burstLimit || 6) === n ? 'selected' : ''}>+${n} 条</option>`)
                     .join('')}
                 </select>`
          }
          <span class="gc-action-sep"></span>
          <span class="subtle" style="font-size:11.5px;">点名：</span>
          <div class="gc-mention-pills">
            ${members
              .map(
                (ag) =>
                  `<button type="button" class="gc-mention-chip" onclick="window.groupChatUI.insertMention(${jsArg(ag.name)})" title="在输入框插入 @${esc(ag.name)}">@${esc(ag.name)}</button>`
              )
              .join('')}
          </div>
        </div>
      `;
    }

    function renderMemoryDrawerHtml(room) {
      if (!room || !ui.memoryDrawerOpen) return '';
      const members = (room.memberIds || []).map((id) => getAgent(id)).filter(Boolean);
      if (!ui.memoryAgentId || !members.some((m) => m.id === ui.memoryAgentId)) {
        ui.memoryAgentId = members[0]?.id || null;
      }
      const snap = ui.memorySnapshot && ui.memorySnapshot.agentId === ui.memoryAgentId ? ui.memorySnapshot : null;
      if (ui.memoryAgentId && !snap && !ui.memoryLoading) {
        void loadAgentMemory(ui.memoryAgentId);
      }

      const allFiles = snap
        ? [snap.generalFile, ...(snap.characters || []), ...(snap.others || [])].filter(Boolean)
        : [];
      let activeFile = null;
      if (snap) {
        const t = ui.memoryTarget || 'general.txt';
        activeFile =
          allFiles.find((f) => f.relPath === t) ||
          (t === 'self' ? snap.generalFile : null) ||
          allFiles.find((f) => f.targetId === t) ||
          snap.generalFile;
        if (activeFile) ui.memoryTarget = activeFile.relPath;
      }
      const activeContent = activeFile ? activeFile.content || '' : '';
      const activeTitle = activeFile
        ? `${snap.agentName} · /memory/${activeFile.relPath}`
        : 'general.txt';
      const isCustomOther = Boolean(activeFile && activeFile.category === 'others');

      return `
        <aside class="gc-memory-drawer" id="gcMemoryDrawer" aria-label="成员记忆文件夹">
          <div class="gc-mem-head">
            <strong>Memory Files（自主记忆）</strong>
            <div style="display:flex;gap:4px;">
              ${
                snap?.folderPath
                  ? `<button type="button" id="gcOpenMemFolderBtn" class="btn btn-ghost btn-xs" onclick="window.groupChatUI.openMemoryFolder()" title="在文件资源管理器中打开她的 /memory/ 文件夹">打开目录</button>`
                  : ''
              }
              <button type="button" class="btn btn-ghost btn-xs" onclick="window.groupChatUI.toggleMemoryDrawer(false)">收起</button>
            </div>
          </div>

          <div class="gc-mem-agent-tabs">
            ${members
              .map(
                (ag) => `
                <button
                  type="button"
                  class="gc-mem-agent-tab ${ag.id === ui.memoryAgentId ? 'active' : ''}"
                  data-mem-agent-id="${esc(ag.id)}"
                  onclick="window.groupChatUI.openAgentMemory(${jsArg(ag.id)}, 'general.txt')"
                >
                  ${avatarHtml(ag, 22, '', false)}
                  <span class="truncate">${esc(ag.name)}</span>
                </button>`
              )
              .join('')}
          </div>

          ${
            snap
              ? `
            <div class="gc-mem-path mono subtle truncate" title="${esc(snap.folderPath)}">📁 ${esc(snap.folderPath)}</div>
            <div class="gc-mem-tree">
              <div class="gc-mem-group-lbl">📁 /memory/（核心通用记忆）</div>
              <button
                type="button"
                class="gc-mem-file-btn ${ui.memoryTarget === 'general.txt' ? 'active' : ''}"
                data-mem-target="general.txt"
                onclick="window.groupChatUI.selectMemoryTarget('general.txt')"
              >
                <span class="truncate">📄 general.txt</span>
                <span class="subtle mono" style="font-size:10.5px;">core</span>
              </button>

              <div class="gc-mem-group-lbl" style="margin-top:6px;">📁 characters/（人物与 AI 记忆）</div>
              ${(snap.characters || [])
                .map(
                  (c) => `
                  <button
                    type="button"
                    class="gc-mem-file-btn ${ui.memoryTarget === c.relPath ? 'active' : ''}"
                    data-mem-target="${esc(c.relPath)}"
                    onclick="window.groupChatUI.selectMemoryTarget(${jsArg(c.relPath)})"
                  >
                    <span class="truncate">${c.isUser ? '👤' : '✨'} ${esc(c.displayName)}</span>
                    <span class="subtle mono" style="font-size:10.5px;">${esc(c.fileName)}</span>
                  </button>`
                )
                .join('')}

              <div class="gc-mem-group-row" style="margin-top:6px;">
                <span class="gc-mem-group-lbl">📁 others/（自主主题记忆）</span>
                <button type="button" id="gcAddOtherMemBtn" class="btn btn-ghost btn-xs" style="padding:1px 6px;font-size:11px;" onclick="window.groupChatUI.toggleNewOtherInput()">+ 新建</button>
              </div>
              ${
                ui.newOtherOpen
                  ? `<div class="gc-new-other-row">
                      <input id="gcNewOtherName" class="input input-sm mono" style="flex:1;font-size:11.5px;height:26px;" placeholder="例如：dessert.txt" onkeydown="if(event.key==='Enter'){event.preventDefault();window.groupChatUI.createOtherMemoryFile();}" />
                      <button type="button" id="gcCreateOtherConfirmBtn" class="btn btn-primary btn-xs" onclick="window.groupChatUI.createOtherMemoryFile()">创建</button>
                    </div>`
                  : ''
              }
              ${(snap.others || [])
                .map(
                  (o) => `
                  <button
                    type="button"
                    class="gc-mem-file-btn ${ui.memoryTarget === o.relPath ? 'active' : ''}"
                    data-mem-target="${esc(o.relPath)}"
                    onclick="window.groupChatUI.selectMemoryTarget(${jsArg(o.relPath)})"
                  >
                    <span class="truncate">📝 ${esc(o.fileName)}</span>
                    <span class="subtle mono" style="font-size:10.5px;">${o.bytes}B</span>
                  </button>`
                )
                .join('')}
            </div>

            <div class="gc-mem-editor-wrap">
              <div class="gc-mem-editor-title mono truncate" title="${esc(activeTitle)}">${esc(activeTitle)}</div>
              <textarea
                id="gcMemoryTextarea"
                class="textarea gc-mem-textarea mono"
                rows="8"
                oninput="window.groupChatUI.markMemoryDirty()"
              >${esc(activeContent)}</textarea>
              <div class="gc-mem-editor-actions">
                <button type="button" id="gcSaveMemBtn" class="btn btn-primary btn-xs" onclick="window.groupChatUI.saveCurrentMemory()">保存记忆</button>
                <div style="display:flex;gap:4px;">
                  <button type="button" id="gcClearMemBtn" class="btn btn-ghost btn-xs" onclick="window.groupChatUI.clearCurrentMemory(false)">重置</button>
                  ${
                    isCustomOther
                      ? `<button type="button" id="gcDeleteOtherBtn" class="btn btn-ghost btn-xs" style="color:var(--error);" onclick="window.groupChatUI.clearCurrentMemory(true)">删除文件</button>`
                      : ''
                  }
                </div>
              </div>
            </div>
          `
              : `<div class="muted" style="padding:18px;font-size:12.5px;">正在读取 /memory/ 文件夹…</div>`
          }
        </aside>
      `;
    }

    function renderView(routeRoomId) {
      if (routeRoomId && allRooms().some((r) => r.id === routeRoomId)) {
        ui.activeRoomId = routeRoomId;
      }
      const room = getActiveRoom();
      const draftVal = room ? ui.composerDraftByRoom.get(room.id) || '' : '';
      const members = room ? (room.memberIds || []).map((id) => getAgent(id)).filter(Boolean) : [];

      return `
        <div class="gc-shell ${ui.memoryDrawerOpen ? 'mem-open' : ''}" id="gcShell">
          <div class="gc-rooms-pane">
            <div class="gc-rooms-head">
              <strong>AI 群聊室</strong>
              <button type="button" id="gcNewRoomBtn" class="btn btn-primary btn-xs" onclick="window.groupChatUI.openRoomModal(null)">+ 新建群聊</button>
            </div>
            <div class="gc-rooms-list" id="gcRoomList">
              ${renderRoomListHtml()}
            </div>
          </div>

          <div class="gc-main-pane">
            ${
              room
                ? `
              <div class="gc-chat-header">
                <div class="gc-chat-head-left">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <strong class="gc-room-title">${esc(room.name)}</strong>
                    <span class="badge badge-primary">${esc(vibeLabel(room.vibe))}</span>
                    <span class="subtle" style="font-size:12px;">${members.length} 位 AI + 你（${esc(room.userNickname || '我')}）</span>
                  </div>
                  <div class="gc-room-topic muted truncate" title="${esc(room.topic || '')}">话题：${esc(room.topic || '自由闲聊')}</div>
                </div>
                <div class="gc-chat-head-right">
                  <div class="gc-head-avatars">
                    ${members.map((ag) => avatarHtml(ag, 28, '', true)).join('')}
                  </div>
                  <button type="button" id="gcToggleMemBtn" class="btn ${ui.memoryDrawerOpen ? 'btn-primary' : 'btn-secondary'} btn-xs" onclick="window.groupChatUI.toggleMemoryDrawer()">成员记忆</button>
                  <button type="button" id="gcEditRoomBtn" class="btn btn-secondary btn-xs" onclick="window.groupChatUI.openRoomModal(${jsArg(room.id)})">群设置</button>
                  <button type="button" class="btn btn-ghost btn-xs" onclick="window.groupChatUI.exportMarkdown()" title="导出 Markdown 聊天记录">导出</button>
                  <button type="button" class="btn btn-ghost btn-xs" onclick="window.groupChatUI.clearMessages()" title="清空当前群聊消息（保留 AI 记忆文件夹）">清空</button>
                </div>
              </div>

              <div class="gc-messages-list" id="gcMessagesList">
                ${renderMessagesHtml(room)}
              </div>

              <div class="gc-status-bar" id="gcStatusBar">
                ${renderStatusStripHtml(room)}
              </div>

              <div class="gc-composer-wrap">
                <div class="gc-action-bar" id="gcActionBar">
                  ${renderActionBarHtml(room)}
                </div>
                <div class="gc-input-row">
                  <textarea
                    id="gcComposerInput"
                    class="textarea gc-composer-input"
                    rows="2"
                    placeholder="作为「${esc(room.userNickname || '我')}」发句话一起聊，或 @点名某位成员…（Enter 发送，Shift+Enter 换行）"
                    oninput="window.groupChatUI.onComposerInput(this.value)"
                    onkeydown="window.groupChatUI.onComposerKeyDown(event)"
                  >${esc(draftVal)}</textarea>
                  <div class="gc-send-col">
                    <button type="button" id="gcSendBtn" class="btn btn-primary btn-sm" onclick="window.groupChatUI.sendUserMessage()">发送</button>
                    <label class="gc-auto-reply-toggle" title="发完消息后自动让群里 AI 根据意愿接话">
                      <input type="checkbox" id="gcAutoReplyChk" ${ui.autoContinueAfterSend ? 'checked' : ''} onchange="window.groupChatUI.setAutoContinue(this.checked)" />
                      <span>发完接着聊</span>
                    </label>
                  </div>
                </div>
              </div>
            `
                : `
              <div class="gc-no-room-empty">
                <h2>创建一个 AI 群聊室，看她们自己聊天</h2>
                <p class="muted">拉 2 位以上 AI 成员进群，设定轻松闲聊 / 性格扮演 / 脑洞辩论 / 摸鱼茶话会氛围；你可以纯观战，也可以随时发消息插话或 @点名。每位 AI 都有独立的个人记忆与关系记忆文件夹。</p>
                <button type="button" id="gcCreateFirstRoomBtn" class="btn btn-primary" onclick="window.groupChatUI.openRoomModal(null)">+ 创建第一个 AI 群聊</button>
              </div>
            `
            }
          </div>

          ${renderMemoryDrawerHtml(room)}
        </div>
      `;
    }

    function patchLiveDom(optsPatch = {}) {
      if (!isMounted()) return;
      const room = getActiveRoom();
      const listEl = document.getElementById('gcRoomList');
      if (listEl) listEl.innerHTML = renderRoomListHtml();
      if (!room) {
        rerenderFull();
        return;
      }
      if (optsPatch.messages) {
        const msgEl = document.getElementById('gcMessagesList');
        if (msgEl) {
          msgEl.innerHTML = renderMessagesHtml(room);
          scrollMessagesToBottom(Boolean(optsPatch.forceScroll));
        }
      }
      if (optsPatch.status) {
        const stEl = document.getElementById('gcStatusBar');
        if (stEl) stEl.innerHTML = renderStatusStripHtml(room);
        const actEl = document.getElementById('gcActionBar');
        if (actEl) actEl.innerHTML = renderActionBarHtml(room);
      }
      if (optsPatch.memory && ui.memoryDrawerOpen) {
        const shell = document.getElementById('gcShell');
        if (shell && !ui.memoryDirty) {
          replaceMemoryDrawerInPlace(room, { ensureActiveTabVisible: false, ensureActiveFileVisible: false });
        }
      }
    }

    // -----------------------------------------------------------------------
    // Live WebSocket Event Handlers
    // -----------------------------------------------------------------------
    function handleWsEvent(event, payload) {
      if (event === 'chat:room_updated' && payload && payload.id) {
        const list = [...allRooms()];
        const idx = list.findIndex((r) => r.id === payload.id);
        if (idx >= 0) list[idx] = payload;
        else list.unshift(payload);
        setRooms(list);
        if (onNavBadgeUpdate) onNavBadgeUpdate();
        if (isMounted()) {
          if (!ui.activeRoomId || ui.activeRoomId === payload.id) {
            rerenderFull();
          } else {
            patchLiveDom();
          }
        }
        return true;
      }

      if (event === 'chat:room_deleted' && payload && payload.roomId) {
        const list = allRooms().filter((r) => r.id !== payload.roomId);
        setRooms(list);
        if (ui.activeRoomId === payload.roomId) {
          ui.activeRoomId = list[0]?.id || null;
        }
        if (onNavBadgeUpdate) onNavBadgeUpdate();
        if (isMounted()) rerenderFull();
        return true;
      }

      if (event === 'chat:stream' && payload && payload.roomId) {
        if (!ui.liveStreamByRoom) ui.liveStreamByRoom = new Map();
        if (payload.done) {
          ui.liveStreamByRoom.delete(payload.roomId);
        } else {
          ui.liveStreamByRoom.set(payload.roomId, payload);
        }
        if (isMounted() && ui.activeRoomId === payload.roomId) {
          patchLiveDom({ messages: true });
        }
        return true;
      }

      if (event === 'chat:message' && payload && payload.roomId) {
        if (ui.liveStreamByRoom && payload.senderType === 'agent') {
          ui.liveStreamByRoom.delete(payload.roomId);
        }
        const list = [...allRooms()];
        const room = list.find((r) => r.id === payload.roomId);
        if (room) {
          room.messages = Array.isArray(room.messages) ? room.messages : [];
          if (!room.messages.some((m) => m.id === payload.id)) {
            room.messages.push(payload);
            room.updatedAt = payload.createdAt || new Date().toISOString();
          }
          setRooms(list);
          if (isMounted()) {
            patchLiveDom({
              messages: ui.activeRoomId === payload.roomId,
              forceScroll: payload.senderType === 'user',
            });
          }
        }
        return true;
      }

      if (event === 'chat:status' && payload && payload.roomId) {
        const list = [...allRooms()];
        const room = list.find((r) => r.id === payload.roomId);
        if (room) {
          room.status = payload;
          setRooms(list);
        }
        if (onNavBadgeUpdate) onNavBadgeUpdate();
        if (isMounted()) {
          patchLiveDom({ status: ui.activeRoomId === payload.roomId });
        }
        return true;
      }

      if (event === 'chat:memory_updated' && payload && payload.agentId) {
        if (ui.memoryDrawerOpen && ui.memoryAgentId === payload.agentId && !ui.memoryDirty) {
          void loadAgentMemory(payload.agentId);
        }
        return true;
      }

      return false;
    }

    // -----------------------------------------------------------------------
    // User Actions & API Calls
    // -----------------------------------------------------------------------
    function onComposerInput(val) {
      const room = getActiveRoom();
      if (room) ui.composerDraftByRoom.set(room.id, val);
    }

    function onComposerKeyDown(ev) {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        void sendUserMessage();
      }
    }

    function insertMention(agentName) {
      const inp = document.getElementById('gcComposerInput');
      if (!inp) return;
      const token = `@${agentName} `;
      const cur = inp.value || '';
      const next = cur && !cur.endsWith(' ') ? `${cur} ${token}` : `${cur}${token}`;
      inp.value = next;
      onComposerInput(next);
      inp.focus();
    }

    function setAutoContinue(val) {
      ui.autoContinueAfterSend = Boolean(val);
    }

    function setBurstCount(raw) {
      ui.burstCount = Math.min(30, Math.max(1, Math.trunc(Number(raw) || 6)));
    }

    async function sendUserMessage() {
      const room = getActiveRoom();
      const inp = document.getElementById('gcComposerInput');
      if (!room || !inp || ui.sending) return;
      const content = inp.value.trim();
      if (!content) return;
      ui.sending = true;
      try {
        inp.value = '';
        ui.composerDraftByRoom.set(room.id, '');
        const res = await api(`/api/chat/rooms/${encodeURIComponent(room.id)}/messages`, {
          method: 'POST',
          body: JSON.stringify({
            content,
            autoContinue: ui.autoContinueAfterSend,
            replyCount: Math.min(ui.burstCount || room.burstLimit || 6, 10),
          }),
        });
        if (res?.message) {
          handleWsEvent('chat:message', res.message);
        }
        if (res?.status) {
          handleWsEvent('chat:status', res.status);
        }
      } catch (err) {
        inp.value = content;
        ui.composerDraftByRoom.set(room.id, content);
        toast(err.message || '发送消息失败', 'error');
      } finally {
        ui.sending = false;
      }
    }

    async function startChat(customCount) {
      const room = getActiveRoom();
      if (!room) return;
      const count = customCount || ui.burstCount || room.burstLimit || 6;
      try {
        const res = await api(`/api/chat/rooms/${encodeURIComponent(room.id)}/start`, {
          method: 'POST',
          body: JSON.stringify({ count }),
        });
        if (res?.status) handleWsEvent('chat:status', res.status);
      } catch (err) {
        toast(err.message || '启动群聊失败', 'error');
      }
    }

    async function useStarterTopic(topicText) {
      const room = getActiveRoom();
      if (!room) return;
      try {
        const res = await api(`/api/chat/rooms/${encodeURIComponent(room.id)}/start`, {
          method: 'POST',
          body: JSON.stringify({ count: ui.burstCount || room.burstLimit || 6, topic: topicText }),
        });
        if (res?.status) handleWsEvent('chat:status', res.status);
      } catch (err) {
        toast(err.message || '开始话题失败', 'error');
      }
    }

    async function stopChat() {
      const room = getActiveRoom();
      if (!room) return;
      try {
        const res = await api(`/api/chat/rooms/${encodeURIComponent(room.id)}/stop`, { method: 'POST' });
        if (res?.status) handleWsEvent('chat:status', res.status);
      } catch (err) {
        toast(err.message || '暂停失败', 'error');
      }
    }

    async function clearMessages() {
      const room = getActiveRoom();
      if (!room) return;
      try {
        const res = await api(`/api/chat/rooms/${encodeURIComponent(room.id)}/clear`, { method: 'POST' });
        if (res?.room) handleWsEvent('chat:room_updated', res.room);
        toast('已清空当前群聊记录（AI 记忆文件夹已保留）', 'info');
      } catch (err) {
        toast(err.message || '清空失败', 'error');
      }
    }

    function exportMarkdown() {
      const room = getActiveRoom();
      if (!room) return;
      const lines = [
        `# ${room.name}`,
        `> 氛围：${vibeLabel(room.vibe)} | 话题：${room.topic || '自由闲聊'}`,
        '',
        ...(room.messages || []).map((m) => `**${m.senderName}** (${formatTime(m.createdAt)}):\n${m.content}\n`),
      ];
      const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(room.name || 'ai-group-chat').replace(/[\\/:*?"<>|]/g, '_')}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('已导出 Markdown 聊天记录', 'success');
    }

    // -----------------------------------------------------------------------
    // Per-AI Memory Drawer
    // -----------------------------------------------------------------------
    async function loadAgentMemory(agentId) {
      if (!agentId) return;
      const seq = ++ui.memoryLoadSeq;
      ui.memoryLoading = true;
      try {
        const res = await api(`/api/chat/memories/${encodeURIComponent(agentId)}`);
        if (seq !== ui.memoryLoadSeq || ui.memoryAgentId !== agentId) {
          return; // discard stale async response
        }
        const incoming = res.memory || null;
        if (ui.memoryDirty && ui.memoryDraft && ui.memoryDraft.agentId === agentId) {
          // Keep user's unsaved textarea edits intact while refreshing metadata
          ui.memorySnapshot = incoming;
        } else {
          ui.memorySnapshot = incoming;
          ui.memoryDirty = false;
          ui.memoryDraft = null;
        }
      } catch (err) {
        if (seq === ui.memoryLoadSeq && ui.memoryAgentId === agentId) {
          toast(err.message || '读取记忆失败', 'error');
        }
      } finally {
        if (seq === ui.memoryLoadSeq) {
          ui.memoryLoading = false;
          if (isMounted() && ui.memoryDrawerOpen && ui.memoryAgentId === agentId) {
            const room = getActiveRoom();
            if (room) {
              replaceMemoryDrawerInPlace(room, {
                ensureActiveTabVisible: false,
                ensureActiveFileVisible: false,
              });
            }
          }
        }
      }
    }

    function toggleMemoryDrawer(forceVal) {
      const room = getActiveRoom();
      if (!room) return;
      ui.memoryDrawerOpen = typeof forceVal === 'boolean' ? forceVal : !ui.memoryDrawerOpen;
      if (ui.memoryDrawerOpen) {
        if (!ui.memoryAgentId || !room.memberIds.includes(ui.memoryAgentId)) {
          ui.memoryAgentId = room.memberIds[0] || null;
          ui.memoryTarget = 'general.txt';
          ui.memoryScroll.treeScrollTop = 0;
        }
        ui.memoryDirty = false;
        ui.memoryDraft = null;
        if (ui.memoryAgentId) void loadAgentMemory(ui.memoryAgentId);
      }
      rerenderFull();
      if (ui.memoryDrawerOpen) {
        restoreMemoryUiState({ ensureActiveTabVisible: true, ensureActiveFileVisible: true });
      }
    }

    function openAgentMemory(agentId, target = 'general.txt') {
      captureMemoryUiState();
      const wasOpen = ui.memoryDrawerOpen;
      const switchedAgent = ui.memoryAgentId !== agentId;
      ui.memoryDrawerOpen = true;
      ui.memoryAgentId = agentId;
      ui.memoryTarget = target || 'general.txt';
      ui.memoryDirty = false;
      ui.memoryDraft = null;
      ui.newOtherOpen = false;
      if (switchedAgent) {
        ui.memoryScroll.treeScrollTop = 0;
      }
      void loadAgentMemory(agentId);
      const room = getActiveRoom();
      if (wasOpen && room && document.getElementById('gcMemoryDrawer')) {
        replaceMemoryDrawerInPlace(room, {
          ensureActiveTabVisible: true,
          ensureActiveFileVisible: true,
        });
      } else {
        rerenderFull();
        restoreMemoryUiState({
          ensureActiveTabVisible: true,
          ensureActiveFileVisible: true,
        });
      }
    }

    function selectMemoryTarget(target) {
      captureMemoryUiState();
      ui.memoryTarget = target || 'general.txt';
      ui.memoryDirty = false;
      ui.memoryDraft = null;
      const room = getActiveRoom();
      if (room) {
        replaceMemoryDrawerInPlace(room, {
          ensureActiveTabVisible: false,
          ensureActiveFileVisible: true,
        });
      }
    }

    function toggleNewOtherInput() {
      captureMemoryUiState();
      ui.newOtherOpen = !ui.newOtherOpen;
      const room = getActiveRoom();
      if (room) {
        replaceMemoryDrawerInPlace(room, {
          ensureActiveTabVisible: false,
          ensureActiveFileVisible: false,
        });
      }
      if (ui.newOtherOpen) {
        setTimeout(() => document.getElementById('gcNewOtherName')?.focus(), 20);
      }
    }

    async function createOtherMemoryFile() {
      const targetAgentId = ui.memoryAgentId;
      if (!targetAgentId) return;
      const inp = document.getElementById('gcNewOtherName');
      const raw = (inp?.value || '').trim();
      if (!raw) {
        toast('请输入主题文件名（如 dessert.txt）', 'warning');
        return;
      }
      const cleanStem = raw.replace(/\.txt$/i, '').replace(/[\\/:*?"<>|]/g, '_');
      const relPath = `others/${cleanStem}.txt`;
      try {
        const res = await api(`/api/chat/memories/${encodeURIComponent(targetAgentId)}`, {
          method: 'PUT',
          body: JSON.stringify({ relPath, content: `# 主题记忆 (${relPath})\n\n` }),
        });
        if (ui.memoryAgentId === targetAgentId) {
          ui.memorySnapshot = res.memory || null;
          ui.memoryTarget = relPath;
          ui.newOtherOpen = false;
          ui.memoryDirty = false;
          ui.memoryDraft = null;
          const room = getActiveRoom();
          if (room) {
            replaceMemoryDrawerInPlace(room, {
              ensureActiveTabVisible: false,
              ensureActiveFileVisible: true,
            });
          }
        }
        toast(`已新建 ${relPath}`, 'success');
      } catch (err) {
        toast(err.message || '新建记忆文件失败', 'error');
      }
    }

    function markMemoryDirty() {
      ui.memoryDirty = true;
      const ta = document.getElementById('gcMemoryTextarea');
      if (ta && ui.memoryAgentId) {
        ui.memoryDraft = {
          agentId: ui.memoryAgentId,
          target: ui.memoryTarget || 'general.txt',
          value: ta.value,
        };
      }
    }

    async function saveCurrentMemory() {
      const targetAgentId = ui.memoryAgentId;
      const targetRelPath = ui.memoryTarget || 'general.txt';
      if (!targetAgentId) return;
      const ta = document.getElementById('gcMemoryTextarea');
      if (!ta) return;
      const valueToSave = ta.value;
      try {
        const res = await api(`/api/chat/memories/${encodeURIComponent(targetAgentId)}`, {
          method: 'PUT',
          body: JSON.stringify({ relPath: targetRelPath, content: valueToSave }),
        });
        if (ui.memoryAgentId === targetAgentId) {
          ui.memorySnapshot = res.memory || ui.memorySnapshot;
          if ((ui.memoryTarget || 'general.txt') === targetRelPath) {
            ui.memoryDirty = false;
            ui.memoryDraft = null;
          }
          const room = getActiveRoom();
          if (room) {
            replaceMemoryDrawerInPlace(room, {
              ensureActiveTabVisible: false,
              ensureActiveFileVisible: false,
            });
          }
        }
        toast('已保存到本地 /memory/ 文件夹', 'success');
      } catch (err) {
        toast(err.message || '保存记忆失败', 'error');
      }
    }

    async function clearCurrentMemory(deleteFile = false) {
      const targetAgentId = ui.memoryAgentId;
      const targetRelPath = ui.memoryTarget || 'general.txt';
      if (!targetAgentId) return;
      try {
        const qs = `relPath=${encodeURIComponent(targetRelPath)}${deleteFile ? '&delete=1' : ''}`;
        const res = await api(`/api/chat/memories/${encodeURIComponent(targetAgentId)}?${qs}`, {
          method: 'DELETE',
        });
        if (ui.memoryAgentId === targetAgentId) {
          ui.memorySnapshot = res.memory || null;
          if (deleteFile && (ui.memoryTarget || 'general.txt') === targetRelPath) {
            ui.memoryTarget = 'general.txt';
          }
          if ((ui.memoryTarget || 'general.txt') === targetRelPath || deleteFile) {
            ui.memoryDirty = false;
            ui.memoryDraft = null;
          }
          const room = getActiveRoom();
          if (room) {
            replaceMemoryDrawerInPlace(room, {
              ensureActiveTabVisible: false,
              ensureActiveFileVisible: false,
            });
          }
        }
        toast(deleteFile ? '已删除该主题记忆文件' : '已重置该记忆文件', 'info');
      } catch (err) {
        toast(err.message || '操作失败', 'error');
      }
    }

    function openMemoryFolder() {
      if (ui.memorySnapshot?.folderPath && onOpenFolder) {
        onOpenFolder(ui.memorySnapshot.folderPath);
      }
    }

    // -----------------------------------------------------------------------
    // Create / Edit / Delete Room Modal
    // -----------------------------------------------------------------------
    function openRoomModal(roomId = null) {
      const existing = roomId ? allRooms().find((r) => r.id === roomId) : null;
      const agents = getAgents() || [];
      const defaultSelected = existing
        ? new Set(existing.memberIds || [])
        : new Set(
            agents
              .filter((a) => a.adapter === 'api' || a.adapter === 'cli')
              .slice(0, 3)
              .map((a) => a.id)
          );
      if (!existing && defaultSelected.size < 2) {
        for (const a of agents.slice(0, 3)) defaultSelected.add(a.id);
      }
      const curVibe = existing?.vibe || 'casual';

      const bodyHtml = `
        <div class="gc-modal-form" data-edit-room-id="${esc(existing?.id || '')}">
          <div class="field-group">
            <label class="field-label">群聊名称</label>
            <input id="gcModalName" class="input input-sm" value="${esc(existing?.name || 'AI 姐妹闲聊群')}" placeholder="例如：深夜脑洞茶话会" />
          </div>
          <div class="field-group">
            <label class="field-label">开聊话题（可随时修改）</label>
            <input id="gcModalTopic" class="input input-sm" value="${esc(existing?.topic || STARTER_TOPICS[0])}" placeholder="抛出一个她们感兴趣的话题..." />
          </div>
          <div class="field-group">
            <label class="field-label">聊天氛围预设</label>
            <div class="gc-vibe-grid">
              ${allVibes()
                .map(
                  (v) => `
                <label class="gc-vibe-option">
                  <input type="radio" name="gcModalVibe" value="${esc(v.id)}" ${curVibe === v.id ? 'checked' : ''} />
                  <div>
                    <strong>${esc(v.label)}</strong>
                    <div class="subtle" style="font-size:11px;">${esc(v.desc)}</div>
                  </div>
                </label>`
                )
                .join('')}
            </div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <div class="field-group">
              <label class="field-label">你在群里的昵称</label>
              <input id="gcModalUserNick" class="input input-sm" value="${esc(existing?.userNickname || '我')}" placeholder="例如：我 / 群主" />
            </div>
            <div class="field-group">
              <label class="field-label">单次自动聊上限（1–30 条，防烧额度）</label>
              <input id="gcModalBurst" type="number" min="1" max="30" class="input input-sm" value="${existing?.burstLimit || 6}" />
            </div>
          </div>
          <div class="field-group">
            <label class="field-label">选择进群的 AI 成员（至少选 2 位，每人自动建立独立 memory 文件夹）</label>
            <div class="gc-member-picker-grid">
              ${agents
                .map((ag) => {
                  const autoCapable = ag.adapter === 'api' || ag.adapter === 'cli';
                  return `
                    <label class="gc-member-pick-card">
                      <input type="checkbox" name="gcModalMember" value="${esc(ag.id)}" ${defaultSelected.has(ag.id) ? 'checked' : ''} />
                      ${avatarHtml(ag, 32, '', false)}
                      <div class="gc-member-pick-info">
                        <strong class="truncate">${esc(ag.name)}</strong>
                        <span class="subtle truncate" style="font-size:11px;">${esc(chatIdentityLabel(ag))} · ${autoCapable ? '支持自动群聊' : ag.adapter}</span>
                      </div>
                    </label>
                  `;
                })
                .join('')}
            </div>
          </div>
          <div class="field-group">
            <label class="field-label">补充群规 / 氛围提示（可选）</label>
            <textarea id="gcModalCustomVibe" class="textarea" rows="2" placeholder="例如：大家都用轻松可爱的语气，每次回复不超过两句话...">${esc(existing?.customVibePrompt || '')}</textarea>
          </div>
        </div>
      `;

      const footerHtml = `
        ${
          existing
            ? `<button type="button" id="gcModalDeleteBtn" class="btn btn-ghost btn-sm" style="color:var(--error);margin-right:auto;" onclick="window.groupChatUI.deleteRoom(${jsArg(existing.id)})">删除此群聊</button>`
            : ''
        }
        <button type="button" class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
        <button type="button" id="gcModalSaveBtn" class="btn btn-primary btn-sm" onclick="window.groupChatUI.submitRoomModal(${jsArg(existing?.id || '')})">${existing ? '保存群设置' : '创建并进入群聊'}</button>
      `;

      openModal(existing ? `编辑群聊设置：${existing.name}` : '新建 AI 群聊室', bodyHtml, footerHtml);
    }

    async function submitRoomModal(editRoomId) {
      const name = document.getElementById('gcModalName')?.value?.trim() || 'AI 闲聊小群';
      const topic = document.getElementById('gcModalTopic')?.value?.trim() || '';
      const vibe = document.querySelector('input[name="gcModalVibe"]:checked')?.value || 'casual';
      const userNickname = document.getElementById('gcModalUserNick')?.value?.trim() || '我';
      const burstLimit = Number(document.getElementById('gcModalBurst')?.value) || 6;
      const customVibePrompt = document.getElementById('gcModalCustomVibe')?.value?.trim() || '';
      const memberIds = Array.from(document.querySelectorAll('input[name="gcModalMember"]:checked')).map((el) => el.value);

      if (memberIds.length < 2) {
        toast('请至少选择 2 位 AI 成员进群', 'warning');
        return;
      }

      try {
        const res = editRoomId
          ? await api(`/api/chat/rooms/${encodeURIComponent(editRoomId)}`, {
              method: 'PUT',
              body: JSON.stringify({ name, topic, vibe, userNickname, burstLimit, customVibePrompt, memberIds }),
            })
          : await api('/api/chat/rooms', {
              method: 'POST',
              body: JSON.stringify({ name, topic, vibe, userNickname, burstLimit, customVibePrompt, memberIds }),
            });
        closeModal();
        if (res?.room) {
          ui.activeRoomId = res.room.id;
          ui.burstCount = res.room.burstLimit || 6;
          handleWsEvent('chat:room_updated', res.room);
          rerenderFull();
        }
        toast(editRoomId ? '已更新群聊设置' : `已创建群聊「${name}」，每位成员记忆文件夹已就绪`, 'success');
      } catch (err) {
        toast(err.message || '保存群聊失败', 'error');
      }
    }

    async function deleteRoom(roomId) {
      if (!roomId) return;
      try {
        await api(`/api/chat/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE' });
        closeModal();
        handleWsEvent('chat:room_deleted', { roomId });
        toast('已删除群聊房间（成员的个人与关系记忆文件夹已保留）', 'info');
      } catch (err) {
        toast(err.message || '删除群聊失败', 'error');
      }
    }

    return {
      renderView,
      handleWsEvent,
      selectRoom,
      onComposerInput,
      onComposerKeyDown,
      insertMention,
      setAutoContinue,
      setBurstCount,
      sendUserMessage,
      startChat,
      useStarterTopic,
      stopChat,
      clearMessages,
      exportMarkdown,
      toggleMemoryDrawer,
      openAgentMemory,
      selectMemoryTarget,
      toggleNewOtherInput,
      createOtherMemoryFile,
      markMemoryDirty,
      saveCurrentMemory,
      clearCurrentMemory,
      openMemoryFolder,
      openRoomModal,
      submitRoomModal,
      deleteRoom,
    };
  }

  window.createGroupChatController = createGroupChatController;
})();
