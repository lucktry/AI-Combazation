/* ==========================================================================
   AI Combazation V2.0 (Phase P0) — Production Frontend Application
   100% wired to local Hub REST & WebSocket APIs. Zero fake statuses/progress.
   ========================================================================== */

(function () {
  'use strict';

  // ------------------------------------------------------------------------
  // 1. Unified Lucide SVG Icon Library (Zero Emojis)
  // ------------------------------------------------------------------------
  const ICONS = {
    zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    panelLeft: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
    panelRight: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>',
    layout: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
    folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    folderOpen: '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    workflow: '<circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="12" cy="18" r="3"/><path d="M8.5 7.5 10.5 15"/><path d="M15.5 7.5 13.5 15"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    package: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    chevronLeft: '<path d="m15 18-6-6 6-6"/>',
    chevronRight: '<path d="m9 18 6-6-6-6"/>',
    menu: '<line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/>',
    play: '<polygon points="6 3 20 12 6 21 6 3"/>',
    pause: '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>',
    square: '<rect width="14" height="14" x="5" y="5" rx="2"/>',
    paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
    sliders: '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
    alertCircle: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
    alertTriangle: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    checkCircle: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
    fileCode: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="m10 13-2 2 2 2"/><path d="m14 17 2-2-2-2"/>',
    fileText: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    externalLink: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
    tablet: '<rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><line x1="12" x2="12.01" y1="18" y2="18"/>',
    smartphone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
    edit: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
    pin: '<line x1="12" x2="12" y1="17" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>',
    archive: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    gitCompare: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><path d="M11 18H8a2 2 0 0 1-2-2V9"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    messageCircle: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  };

  function icon(name, sizeClass = '') {
    const body = ICONS[name] || ICONS.zap;
    return `<svg class="svg-icon ${sizeClass}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function jsArg(val) {
    return escapeHtml(JSON.stringify(val));
  }

  function formatRelativeTime(iso) {
    if (!iso) return '—';
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '—';
    const diff = Date.now() - ms;
    if (diff < 60_000) return '刚刚';
    if (diff < 3600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
    if (diff < 86400_000) return `${Math.floor(diff / 3600_000)} 小时前`;
    return new Date(ms).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function formatDuration(ms) {
    const safe = Number.isFinite(ms) && ms > 0 ? ms : 0;
    const sec = Math.round(safe / 1000);
    if (sec < 60) return `${sec} 秒`;
    if (sec < 3600) {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return `${m} 分 ${String(s).padStart(2, '0')} 秒`;
    }
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return `${h} 小时 ${m} 分`;
  }

  function agentMonogram(agent) {
    if (!agent) return 'AI';
    const raw = (agent.avatar || agent.name || 'AI').replace(/[^\w\u4e00-\u9fa5]/g, '');
    return (raw.slice(0, 2) || 'AI').toUpperCase();
  }

  // ------------------------------------------------------------------------
  // 2. Application State & Persistence
  // ------------------------------------------------------------------------
  const LS = {
    theme: 'combazation.theme',
    uiMode: 'combazation.uiMode',
    sidebarCollapsed: 'combazation.sidebarCollapsed',
    rightWidth: 'combazation.rightWidth',
    activeProjectPath: 'combazation.activeProjectPath',
    activeProjectName: 'combazation.activeProjectName',
    lastCollabMode: 'combazation.lastCollabMode',
    lastRoles: 'combazation.lastRoles',
    lastRoute: 'combazation.lastRoute',
    maxRounds: 'combazation.maxRounds',
    finalFixByAuditor: 'combazation.finalFixByAuditor',
    finalFixMaxRounds: 'combazation.finalFixMaxRounds',
    finalReviewerId: 'combazation.finalReviewerId',
    recentDirs: 'combazation.recentDirs',
    favoriteDirs: 'combazation.favoriteDirs',
    draftPrompt: 'combazation.draft.prompt',
    draftTestCmd: 'combazation.draft.testCommand',
    draftReviewScope: 'combazation.draft.reviewScope',
    draftReviewFiles: 'combazation.draft.reviewFiles',
    selectedPipelineId: 'combazation.selectedPipelineId',
    selectedPipelineVersion: 'combazation.selectedPipelineVersion',
    expandedProjectIds: 'combazation.expandedProjectIds',
    lastNewProjectParentDir: 'combazation.lastNewProjectParentDir',
  };

  function normalizePathForMatch(p) {
    const s = String(p || '').trim().replace(/\//g, '\\');
    if (!s) return '';
    const cleaned = /^[a-zA-Z]:\\+$/.test(s) ? `${s.slice(0, 2)}\\` : s.replace(/\\+$/, '');
    return cleaned.toLowerCase();
  }

  function loadExpandedProjectsState() {
    try {
      const raw = readStorage(LS.expandedProjectIds, null);
      if (raw === null) return { set: new Set(), hasStored: false };
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return {
          set: new Set(parsed.filter((x) => typeof x === 'string' && x.trim())),
          hasStored: true,
        };
      }
    } catch {
      // ignore corrupted storage
    }
    return { set: new Set(), hasStored: false };
  }

  function saveExpandedProjects() {
    state.hasStoredExpandedProjects = true;
    writeStorage(LS.expandedProjectIds, JSON.stringify([...state.expandedProjects]));
  }

  const initialExpandedProjects = loadExpandedProjectsState();

  function readStorage(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v !== null ? v : fallback;
    } catch {
      return fallback;
    }
  }

  function writeStorage(key, val) {
    try {
      if (val === undefined || val === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(val));
    } catch {
      // ignore storage quota errors
    }
  }

  const state = {
    connected: false,
    agents: [],
    statuses: [],
    detectedClients: [],
    pipelines: [],
    projects: [],
    runs: [],
    trashedRuns: [],
    chatRooms: [],
    chatVibePresets: [],
    pendingTasks: [],
    workspaceLocks: [],
    settings: {
      clipboardWatcherEnabled: true,
      defaultWorkspaceDir: '',
      defaultTimeoutSec: 900,
      theme: 'system',
      uiMode: 'simple',
      rightPanelWidth: 380,
      leftSidebarCollapsed: false,
      defaultMaxRounds: 3,
      recentWorkspaceDirs: [],
      favoriteWorkspaceDirs: [],
    },
    serverInfo: null,

    // UI State
    route: { page: 'home', id: null },
    themePref: readStorage(LS.theme, 'system'),
    uiMode: readStorage(LS.uiMode, 'simple'),
    sidebarCollapsed: readStorage(LS.sidebarCollapsed, 'false') === 'true',
    mobileSidebarOpen: false,
    inspectorOpen: false, // Folded by default per confirmed V2.0 spec!
    inspectorWidth: Math.min(640, Math.max(300, Number(readStorage(LS.rightWidth, '380')) || 380)),
    inspectorTab: 'progress',
    resumeBannerDismissed: false,
    sidebarQuery: '',
    expandedProjects: initialExpandedProjects.set,
    hasStoredExpandedProjects: initialExpandedProjects.hasStored,
    expandedProjectAllRuns: new Set(),
    newProjectDraft: null,
    historyFilter: 'all',
    historyQuery: '',
    selectedRunIds: new Set(),
    runRoundFilter: 'all',
    previewViewport: 'desktop',
    testingAgents: new Set(),
    testingAllAgents: null,
    workspaceCache: new Map(), // runId -> workspace API response
    liveProgressByRun: new Map(), // runId -> RunLiveProgress
    liveNodeStatusByRun: new Map(), // runId -> Map<stepId, nodeStatus>
    runReasoningExpanded: new Set(), // runIds whose reasoning summary <details> is open
    pathStatus: null,
    showDirectPathInput: false,
    roundPopoverOpen: null, // 'dev' | 'final' | null
    chatMode: 'group', // 'group' | 'private'
    chatPrivateAgentId: '',
    chatQuote: null, // { id, author, preview } | null
    attachProjectContext: true,
    teamTab: 'members', // 'members' | 'models' | 'providers' | 'clients'
    modelsOverview: { groups: [], providers: [], dshProviders: [] },
    modelsLoaded: false,
    refreshingModels: false,
    modelSearch: '',
    modelFilter: 'all', // 'all' | 'favorite' | 'chat'
    agentForm: null,
    pipelineEditor: null,
    selectedHandoffId: null,

    // Home Composer Drafts (auto-saved to localStorage, never clobbered by background WS events)
    draft: {
      prompt: readStorage('combazation.draft.prompt', ''),
      workspaceMode: readStorage(LS.activeProjectPath, '') ? 'selected' : 'auto',
      workspacePath: readStorage(LS.activeProjectPath, ''),
      projectName: readStorage(LS.activeProjectName, '自动独立工作区'),
      collabMode: readStorage(LS.lastCollabMode, 'auto_dev_audit'),
      selectedPipelineId: readStorage(LS.selectedPipelineId, ''),
      selectedPipelineVersion: Number(readStorage(LS.selectedPipelineVersion, '0')) || null,
      showCustomOverrides: false,
      customOverrides: {},
      reviewScope: readStorage('combazation.draft.reviewScope', 'project'),
      reviewFilesText: readStorage('combazation.draft.reviewFiles', ''),
      contextFiles: [],
      showFilesInput: false,
      showAdvanced: false,
      testCommand: readStorage('combazation.draft.testCommand', ''),
      maxRounds: Math.min(10, Math.max(1, Number(readStorage('combazation.maxRounds', '3')) || 3)),
      timeoutMin: 15,
      includeGitDiff: true,
      finalFixByAuditor: readStorage('combazation.finalFixByAuditor', 'true') !== 'false',
      finalFixMaxRounds: Math.min(5, Math.max(1, Number(readStorage('combazation.finalFixMaxRounds', '2')) || 2)),
      finalReviewerId: readStorage('combazation.finalReviewerId', ''),
      groupChatMemberIds: (() => {
        try {
          const parsed = JSON.parse(readStorage('combazation.draft.groupChatMembers', '[]'));
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })(),
      groupChatMembersCustomized: readStorage('combazation.draft.groupChatMembersCustomized', 'false') === 'true',
      groupChatVibe: readStorage('combazation.draft.groupChatVibe', 'casual') || 'casual',
      roles: (() => {
        try {
          return JSON.parse(readStorage(LS.lastRoles, '{}')) || {};
        } catch {
          return {};
        }
      })(),
      chatInput: '',
    },
  };

  // ------------------------------------------------------------------------
  // 3. API & WebSocket Layer
  // ------------------------------------------------------------------------
  async function api(route, options = {}) {
    const res = await fetch(route, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    if (!res.ok) {
      throw new Error(data.error || `请求失败 (HTTP ${res.status})`);
    }
    return data;
  }

  function showToast(message, type = 'info', actionOpt = null) {
    const root = document.getElementById('toastRoot');
    if (!root) return;
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    const ic = type === 'success' ? 'checkCircle' : type === 'error' ? 'alertCircle' : 'zap';
    el.innerHTML = `${icon(ic, 'svg-icon-sm')}<span style="flex:1;">${escapeHtml(message)}</span>`;
    const actCb = actionOpt && (actionOpt.onClick || actionOpt.onAction);
    if (actCb && typeof actCb === 'function') {
      const btn = document.createElement('button');
      btn.className = 'btn btn-secondary btn-xs';
      btn.textContent = actionOpt.label || actionOpt.actionLabel || '撤销';
      btn.onclick = () => {
        actCb();
        el.remove();
      };
      el.appendChild(btn);
    }
    root.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s';
      setTimeout(() => el.remove(), 220);
    }, actionOpt ? 5500 : 3400);
  }

  let contextMenuActions = [];

  function closeContextMenu() {
    const el = document.getElementById('contextMenuRoot');
    if (el) {
      el.classList.add('hidden');
      el.innerHTML = '';
    }
    contextMenuActions = [];
  }

  function openContextMenu(eventOrX, clientYOrItems, maybeItems) {
    let clientX = 0;
    let clientY = 0;
    let items = [];
    if (eventOrX && typeof eventOrX === 'object' && Array.isArray(clientYOrItems)) {
      const ev = eventOrX;
      items = clientYOrItems;
      if (typeof ev.clientX === 'number' && typeof ev.clientY === 'number' && (ev.clientX !== 0 || ev.clientY !== 0)) {
        clientX = ev.clientX;
        clientY = ev.clientY;
      } else if (ev.currentTarget?.getBoundingClientRect) {
        const rc = ev.currentTarget.getBoundingClientRect();
        clientX = rc.left;
        clientY = rc.bottom + 4;
      } else if (ev.target?.getBoundingClientRect) {
        const rc = ev.target.getBoundingClientRect();
        clientX = rc.left;
        clientY = rc.bottom + 4;
      }
    } else {
      clientX = Number(eventOrX) || 0;
      clientY = Number(clientYOrItems) || 0;
      items = Array.isArray(maybeItems) ? maybeItems : [];
    }
    const el = document.getElementById('contextMenuRoot');
    if (!el) return;
    contextMenuActions = [];
    const html = (items || [])
      .map((item) => {
        if (item.divider || item.sep) return '<div class="context-menu-divider"></div>';
        const idx = contextMenuActions.length;
        contextMenuActions.push(item.onClick);
        const icName = item.icon || item.iconName;
        return `
          <button
            type="button"
            class="context-menu-item ${item.danger ? 'danger' : ''}"
            ${item.disabled ? 'disabled' : ''}
            ${item.title ? `title="${escapeHtml(item.title)}"` : ''}
            onclick="event.stopPropagation();window.appUI.execContextAction(${idx})"
          >
            ${icName ? icon(icName, 'svg-icon-sm') : ''}
            <span>${escapeHtml(item.label)}</span>
          </button>
        `;
      })
      .join('');
    el.innerHTML = html;
    el.classList.remove('hidden');

    const rect = el.getBoundingClientRect();
    const x = Math.min(Math.max(8, clientX), Math.max(8, window.innerWidth - rect.width - 10));
    const y = Math.min(Math.max(8, clientY), Math.max(8, window.innerHeight - rect.height - 10));
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  let ws = null;
  let wsReconnectTimer = null;

  function connectWs() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws/ui`;
    try {
      ws = new WebSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      state.connected = true;
      renderTopBar();
    };

    ws.onclose = () => {
      state.connected = false;
      renderTopBar();
      scheduleReconnect();
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        handleWsEvent(msg.event, msg.payload);
      } catch {
        // ignore malformed message
      }
    };
  }

  function scheduleReconnect() {
    if (wsReconnectTimer) return;
    wsReconnectTimer = setTimeout(() => {
      wsReconnectTimer = null;
      connectWs();
    }, 2000);
  }

  function applySnapshot(snap) {
    if (!snap) return;
    if (Array.isArray(snap.agents)) state.agents = snap.agents;
    if (Array.isArray(snap.statuses)) state.statuses = snap.statuses;
    if (Array.isArray(snap.detectedClients)) state.detectedClients = snap.detectedClients;
    if (Array.isArray(snap.pipelines)) state.pipelines = snap.pipelines;
    if (Array.isArray(snap.projects)) state.projects = snap.projects;
    if (Array.isArray(snap.runs)) state.runs = snap.runs;
    if (Array.isArray(snap.trashedRuns)) state.trashedRuns = snap.trashedRuns;
    if (snap.liveProgressMap && typeof snap.liveProgressMap === 'object') {
      state.liveProgressByRun = new Map(Object.entries(snap.liveProgressMap));
    }
    if (Array.isArray(snap.chatRooms)) state.chatRooms = snap.chatRooms;
    if (Array.isArray(snap.chatVibePresets)) state.chatVibePresets = snap.chatVibePresets;
    if (Array.isArray(snap.pendingTasks)) state.pendingTasks = snap.pendingTasks;
    if (Array.isArray(snap.workspaceLocks)) state.workspaceLocks = snap.workspaceLocks;
    if (snap.settings) {
      state.settings = { ...state.settings, ...snap.settings };
      if (!localStorage.getItem(LS.theme) && snap.settings.theme) {
        applyTheme(snap.settings.theme, false);
      }
      if (!localStorage.getItem(LS.uiMode) && snap.settings.uiMode) {
        state.uiMode = snap.settings.uiMode;
      }
      if (!localStorage.getItem(LS.maxRounds) && typeof snap.settings.defaultMaxRounds === 'number') {
        state.draft.maxRounds = Math.min(10, Math.max(1, snap.settings.defaultMaxRounds));
      }
      if (!localStorage.getItem(LS.finalFixByAuditor) && typeof snap.settings.autoFinalFixByAuditor === 'boolean') {
        state.draft.finalFixByAuditor = snap.settings.autoFinalFixByAuditor;
      }
      if (!localStorage.getItem(LS.finalFixMaxRounds) && typeof snap.settings.defaultMaxFinalFixRounds === 'number') {
        state.draft.finalFixMaxRounds = Math.min(5, Math.max(1, snap.settings.defaultMaxFinalFixRounds));
      }
    }
    if (snap.serverInfo) state.serverInfo = snap.serverInfo;

    ensureDefaultRoleDrafts();
    renderChrome();
    renderResumeBanner();
    // Never interrupt typing on home, settings, or group chat
    if (state.route.page !== 'home' && state.route.page !== 'settings' && state.route.page !== 'chat') {
      renderCurrentPage();
    } else if (!document.getElementById('mainContent')?.innerHTML.trim()) {
      renderCurrentPage();
    }
  }

  function handleWsEvent(event, payload) {
    if (event === 'state:snapshot') {
      applySnapshot(payload);
      return;
    }
    if (typeof event === 'string' && event.startsWith('chat:') && window.groupChatUI) {
      window.groupChatUI.handleWsEvent(event, payload);
      return;
    }
    if (event === 'agents:status' && Array.isArray(payload)) {
      state.statuses = payload;
      renderTopBar();
      if (state.route.page === 'team') renderCurrentPage();
      return;
    }
    if (event === 'clients:detected' && Array.isArray(payload)) {
      state.detectedClients = payload;
      if (state.route.page === 'team' || state.route.page === 'settings') renderCurrentPage();
      return;
    }
    if (event === 'workspace:locks' && Array.isArray(payload)) {
      state.workspaceLocks = payload;
      if (state.route.page === 'history') renderCurrentPage();
      return;
    }
    if (event === 'run:updated' && payload && payload.id) {
      const idx = state.runs.findIndex((r) => r.id === payload.id);
      const prevStatus = idx >= 0 ? state.runs[idx]?.status : null;
      if (idx >= 0) state.runs[idx] = payload;
      else state.runs.unshift(payload);
      if (
        prevStatus &&
        prevStatus !== payload.status &&
        (state.route.page !== 'run' || state.route.id !== payload.id)
      ) {
        if (payload.status === 'completed') {
          showToast(`后台任务「${payload.title || payload.pipelineName}」已完成交付`, 'success');
        } else if (payload.status === 'failed') {
          showToast(`后台任务「${payload.title || payload.pipelineName}」执行异常，请查看诊断`, 'error');
        }
      }
      renderSidebarLists();
      renderTopBar();
      renderResumeBanner();
      if ((state.route.page === 'run' || state.route.page === 'delivery') && state.route.id === payload.id) {
        if (payload.status === 'completed' || payload.status === 'failed' || payload.status === 'review_failed') {
          void fetchRunWorkspace(payload.id, true);
        }
        renderCurrentPage();
        renderRightInspector();
        ensureLiveProgressTicker();
      } else if (state.route.page === 'history') {
        renderCurrentPage();
      }
      return;
    }
    if (event === 'run:progress' && payload && payload.runId) {
      state.liveProgressByRun.set(payload.runId, payload);
      if (state.route.page === 'run' && state.route.id === payload.runId) {
        patchRunLiveProgressPanel(payload.runId);
        ensureLiveProgressTicker();
      }
      return;
    }
    if (event === 'node:status' && payload && payload.runId && payload.stepId) {
      let map = state.liveNodeStatusByRun.get(payload.runId);
      if (!map) {
        map = new Map();
        state.liveNodeStatusByRun.set(payload.runId, map);
      }
      map.set(payload.stepId, payload);
      if (state.route.page === 'run' && state.route.id === payload.runId) {
        refreshReplayPanel(payload.runId);
      }
      return;
    }
    if (event === 'run:log' && payload && payload.runId) {
      const run = state.runs.find((r) => r.id === payload.runId);
      if (run) {
        run.logs = Array.isArray(run.logs) ? run.logs : [];
        if (!run.logs.some((l) => l.id === payload.id)) {
          run.logs.push(payload);
        }
        if (state.route.page === 'run' && state.route.id === payload.runId) {
          patchRunActivityListOnly(run);
          renderRightInspector();
        }
      }
      return;
    }
    if (event === 'run:attention' && payload && payload.runId) {
      showToast(
        `任务「${payload.title || '协作任务'}」需要人工处理：${(payload.error || '自动收尾仍未通过').slice(0, 70)}`,
        'error'
      );
      renderResumeBanner();
      return;
    }
    if (event === 'task:created' || event === 'task:updated' || event === 'task:resolved') {
      void refreshStateSilent();
    }
  }

  async function refreshStateSilent() {
    try {
      const snap = await api('/api/state');
      applySnapshot(snap);
    } catch {
      // ignore transient error
    }
  }

  async function fetchModelsOverview(force = false) {
    if (state.modelsLoaded && !force) return state.modelsOverview;
    try {
      const data = await api('/api/models');
      state.modelsOverview = data || { groups: [], providers: [], dshProviders: [] };
      state.modelsLoaded = true;
      if (state.route.page === 'team' && (state.teamTab === 'models' || state.teamTab === 'providers')) {
        renderCurrentPage();
      }
      return state.modelsOverview;
    } catch {
      return state.modelsOverview;
    }
  }

  async function fetchRunWorkspace(runId, force = false) {
    if (!runId) return null;
    if (!force && state.workspaceCache.has(runId)) {
      return state.workspaceCache.get(runId);
    }
    try {
      const info = await api(`/api/runs/${encodeURIComponent(runId)}/workspace`);
      state.workspaceCache.set(runId, info);
      if ((state.route.page === 'run' || state.route.page === 'delivery') && state.route.id === runId) {
        renderRightInspector();
        if (state.route.page === 'delivery' || (state.route.page === 'run' && getRunById(runId)?.status === 'review_failed')) {
          renderCurrentPage();
        }
      }
      return info;
    } catch {
      return null;
    }
  }

  const STANDARD_ROLES = [
    { id: 'coordinator', label: '统筹师' },
    { id: 'architect', label: '架构师' },
    { id: 'developer', label: '开发工程师' },
    { id: 'auditor', label: '审计官' },
    { id: 'tester', label: '测试工程师' },
  ];

  const BINDING_SOURCE_LABELS = {
    task_step_override: '本次任务·节点指定',
    task_step_override_legacy: '本次任务·按步骤指定',
    task_role_override: '本次任务·角色指定',
    workflow_node_fixed: '工作流节点固定',
    workflow_step_legacy: '工作流步骤成员',
    workflow_template_role: '工作流模板默认',
    project_default_role: '项目默认角色',
    global_default_role: '全局默认角色',
    builtin_template_agent: '内置模板默认',
  };

  const BUILTIN_ROLE_KEYS = {
    implement: { slot: 'developer', primaryTaskKeys: ['developer'], primaryLayerKeys: ['developer'] },
    audit: { slot: 'auditor', primaryTaskKeys: ['auditor'], primaryLayerKeys: ['auditor'] },
    'readonly-review': { slot: 'auditor', primaryTaskKeys: ['reviewer', 'auditor'], primaryLayerKeys: ['reviewer', 'auditor'] },
    'turn-a': { slot: 'architect', primaryTaskKeys: ['participant_a', 'architect'], primaryLayerKeys: ['architect', 'participant_a'], fallbackKeys: ['developer'] },
    'turn-b': { slot: 'auditor', primaryTaskKeys: ['participant_b', 'auditor'], primaryLayerKeys: ['auditor', 'participant_b'] },
    'roundtable-summary': { slot: 'coordinator', primaryTaskKeys: ['coordinator'], primaryLayerKeys: ['coordinator'], fallbackKeys: ['participant_b', 'auditor'] },
    relay: { slot: 'developer', primaryTaskKeys: ['single', 'developer'], primaryLayerKeys: ['developer', 'single'] },
  };

  function pickRoleFromMap(map, keys) {
    if (!map) return null;
    for (const k of keys) {
      const v = typeof map[k] === 'string' ? map[k].trim() : '';
      if (v) return v;
    }
    return null;
  }

  function resolveStepBindingClient(pipeline, step, project, draftRoles, stepOverrides) {
    const mode = step.bindingMode === 'role' ? 'role' : step.bindingMode === 'fixed' ? 'fixed' : 'legacy';
    const ovrAgent = stepOverrides?.[step.id]?.agentId?.trim();
    const gRoles = state.settings?.defaultRoles || {};
    const pRoles = project?.defaultRoles || {};
    const tplRoles = pipeline?.defaultRoles || {};
    const builtin = Boolean(pipeline?.isBuiltin);
    const bInfo = builtin ? BUILTIN_ROLE_KEYS[step.id] : null;
    const roleSlot = (step.roleSlot || '').trim() || bInfo?.slot || step.id;

    let agentId = '';
    let source = '';
    if (mode === 'fixed') {
      if (ovrAgent) { agentId = ovrAgent; source = 'task_step_override'; }
      else { agentId = (step.agentId || '').trim(); source = 'workflow_node_fixed'; }
    } else if (mode === 'legacy') {
      if (ovrAgent) { agentId = ovrAgent; source = 'task_step_override'; }
      else if (draftRoles?.[step.id]?.trim()) { agentId = draftRoles[step.id].trim(); source = 'task_step_override_legacy'; }
      else {
        const taskHit = bInfo ? pickRoleFromMap(draftRoles, bInfo.primaryTaskKeys) : null;
        if (taskHit) { agentId = taskHit; source = 'task_role_override'; }
        else if ((step.agentId || '').trim()) { agentId = step.agentId.trim(); source = 'workflow_step_legacy'; }
        else if (bInfo) {
          const pHit = pickRoleFromMap(pRoles, bInfo.primaryLayerKeys);
          const gHit = pickRoleFromMap(gRoles, bInfo.primaryLayerKeys);
          if (pHit) { agentId = pHit; source = 'project_default_role'; }
          else if (gHit) { agentId = gHit; source = 'global_default_role'; }
          else if (bInfo.fallbackKeys?.length) {
            const ft = pickRoleFromMap(draftRoles, bInfo.fallbackKeys);
            const fp = pickRoleFromMap(pRoles, bInfo.fallbackKeys);
            const fg = pickRoleFromMap(gRoles, bInfo.fallbackKeys);
            if (ft) { agentId = ft; source = 'task_role_override'; }
            else if (fp) { agentId = fp; source = 'project_default_role'; }
            else if (fg) { agentId = fg; source = 'global_default_role'; }
          }
        }
      }
    } else {
      const primaryTaskKeys = bInfo ? Array.from(new Set([step.id, ...bInfo.primaryTaskKeys])) : [roleSlot];
      const primaryLayerKeys = bInfo ? Array.from(new Set([...bInfo.primaryLayerKeys, roleSlot])) : [roleSlot];
      if (ovrAgent) { agentId = ovrAgent; source = 'task_step_override'; }
      else {
        const tHit = pickRoleFromMap(draftRoles, primaryTaskKeys);
        const tplHit = pickRoleFromMap(tplRoles, primaryLayerKeys);
        const pHit = pickRoleFromMap(pRoles, primaryLayerKeys);
        const gHit = pickRoleFromMap(gRoles, primaryLayerKeys);
        if (tHit) { agentId = tHit; source = 'task_role_override'; }
        else if (tplHit) { agentId = tplHit; source = 'workflow_template_role'; }
        else if (pHit) { agentId = pHit; source = 'project_default_role'; }
        else if (gHit) { agentId = gHit; source = 'global_default_role'; }
        else if (bInfo?.fallbackKeys?.length) {
          const ft = pickRoleFromMap(draftRoles, bInfo.fallbackKeys);
          const ftpl = pickRoleFromMap(tplRoles, bInfo.fallbackKeys);
          const fp = pickRoleFromMap(pRoles, bInfo.fallbackKeys);
          const fg = pickRoleFromMap(gRoles, bInfo.fallbackKeys);
          if (ft) { agentId = ft; source = 'task_role_override'; }
          else if (ftpl) { agentId = ftpl; source = 'workflow_template_role'; }
          else if (fp) { agentId = fp; source = 'project_default_role'; }
          else if (fg) { agentId = fg; source = 'global_default_role'; }
        }
      }
    }

    const agent = agentId ? getAgent(agentId) : null;
    const strictReadOnly = Boolean(
      getPipelineCaps(pipeline).readOnly ||
      step.readOnly === true ||
      step.strictReadOnly === true ||
      (builtin && step.id === 'readonly-review')
    );
    const missing = Boolean(agentId && !agent);
    return {
      stepId: step.id,
      bindingMode: mode,
      roleSlot,
      agentId,
      agent,
      missing,
      source,
      sourceLabel: BINDING_SOURCE_LABELS[source] || (agentId ? '默认' : '未指派'),
      strictReadOnly,
    };
  }

  function resolveRolePreviewClient(slotKey, pipelineId, project) {
    const pl = pipelineId ? state.pipelines.find((p) => p.id === pipelineId) : null;
    const builtinStepMap = {
      'dev-audit-loop': { developer: 'implement', auditor: 'audit' },
      'code-review-only': { reviewer: 'readonly-review', auditor: 'readonly-review' },
      'two-ai-dialogue': { participant_a: 'turn-a', participant_b: 'turn-b', coordinator: 'roundtable-summary' },
      'direct-relay': { single: 'relay', developer: 'relay' },
    };
    const mappedStepId = pl?.isBuiltin ? builtinStepMap[pl.id]?.[slotKey] : null;
    const mappedStep = mappedStepId ? (pl.steps || []).find((s) => s.id === mappedStepId) : null;
    if (mappedStep) {
      const bound = resolveStepBindingClient(pl, mappedStep, project, {}, {});
      const shortLabels = {
        workflow_template_role: '工作流模板默认',
        project_default_role: '项目默认',
        global_default_role: '全局默认',
        workflow_node_fixed: '节点固定',
        workflow_step_legacy: '步骤默认',
      };
      return {
        agentId: bound.agentId,
        agent: bound.agent,
        sourceLabel: shortLabels[bound.source] || bound.sourceLabel || '未指派',
      };
    }

    const pRoles = project?.defaultRoles || {};
    const gRoles = state.settings?.defaultRoles || {};
    const tplRoles = pl?.defaultRoles || {};
    const keys = [slotKey];
    const tplHit = pickRoleFromMap(tplRoles, keys);
    if (tplHit) return { agentId: tplHit, agent: getAgent(tplHit), sourceLabel: '工作流模板默认' };
    const pHit = pickRoleFromMap(pRoles, keys);
    if (pHit) return { agentId: pHit, agent: getAgent(pHit), sourceLabel: '项目默认' };
    const gHit = pickRoleFromMap(gRoles, keys);
    if (gHit) return { agentId: gHit, agent: getAgent(gHit), sourceLabel: '全局默认' };
    return { agentId: '', agent: null, sourceLabel: '未指派' };
  }

  function renderFollowDefaultOptions(slotKey, explicitId, opts = {}) {
    const def = resolveRolePreviewClient(slotKey, opts.pipelineId, opts.project);
    const defLabel = def.agent
      ? `${def.agent.name} · ${def.sourceLabel}`
      : def.agentId
        ? `${def.agentId}（已失效！）· ${def.sourceLabel}`
        : '未配置默认';
    const head = `<option value="" ${!explicitId ? 'selected' : ''}>跟随默认（${escapeHtml(defLabel)}）</option>`;
    const items = state.agents
      .map((a) => {
        const ro = opts.showReadOnly ? getAgentReadOnlyInfo(a.id) : null;
        const suffix = ro && !ro.canEnforce ? '（无只读沙箱）' : '';
        return `<option value="${escapeHtml(a.id)}" ${a.id === explicitId ? 'selected' : ''}>${escapeHtml(a.name)}${suffix}</option>`;
      })
      .join('');
    return head + items;
  }

  function ensureDefaultRoleDrafts() {
    // Do NOT pre-fill state.draft.roles with global defaults: empty means "follow default" so template/project/global defaults work cleanly.
    const clean = {};
    for (const [k, v] of Object.entries(state.draft.roles || {})) {
      if (typeof v === 'string' && v.trim()) clean[k] = v.trim();
    }
    state.draft.roles = clean;
  }

  // ------------------------------------------------------------------------
  // 4. Theme & UI Mode Management
  // ------------------------------------------------------------------------
  function resolveTheme(pref) {
    if (pref === 'dark' || pref === 'light') return pref;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme(pref, persistBackend = true) {
    state.themePref = pref || 'system';
    const resolved = resolveTheme(state.themePref);
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themePref = state.themePref;
    writeStorage(LS.theme, state.themePref);
    renderTopBar();
    if (state.route.page === 'settings') renderCurrentPage();
    if (persistBackend) {
      void api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ theme: state.themePref }),
      }).catch(() => {});
    }
  }

  function cycleTheme() {
    const sysResolved = resolveTheme('system');
    const order = sysResolved === 'dark' ? ['system', 'light', 'dark'] : ['system', 'dark', 'light'];
    const next = order[(order.indexOf(state.themePref) + 1) % order.length];
    const labels = { system: '跟随系统', dark: '深色模式', light: '浅色模式' };
    applyTheme(next, true);
    showToast(`已切换主题：${labels[next]}`, 'info');
  }

  function setUiMode(mode, persistBackend = true) {
    state.uiMode = mode === 'pro' ? 'pro' : 'simple';
    writeStorage(LS.uiMode, state.uiMode);
    renderTopBar();
    renderCurrentPage();
    renderRightInspector();
    if (persistBackend) {
      void api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ uiMode: state.uiMode }),
      }).catch(() => {});
    }
  }

  // ------------------------------------------------------------------------
  // 5. Routing (Hash-based, survives F5 refresh cleanly)
  // ------------------------------------------------------------------------
  function parseHash() {
    const raw = (location.hash || '').replace(/^#\/?/, '').trim();
    if (!raw) return { page: 'home', id: null };
    const [page, ...rest] = raw.split('/');
    const id = rest.length ? decodeURIComponent(rest.join('/')) : null;
    const valid = ['home', 'chat', 'run', 'delivery', 'projects', 'team', 'workflows', 'history', 'settings'];
    return { page: valid.includes(page) ? page : 'home', id };
  }

  function navigate(page, id = null) {
    const hash = id ? `#/${page}/${encodeURIComponent(id)}` : `#/${page}`;
    writeStorage(LS.lastRoute, hash);
    if (location.hash !== hash) {
      location.hash = hash;
    } else {
      handleRouteChange();
    }
  }

  function handleRouteChange() {
    state.route = parseHash();
    state.mobileSidebarOpen = false;
    state.runRoundFilter = 'all';
    if ((state.route.page === 'run' || state.route.page === 'delivery') && state.route.id) {
      void fetchRunWorkspace(state.route.id, false);
    }
    if (state.route.page === 'run' && state.route.id) {
      void hydrateRunLiveProgress(state.route.id);
    }
    // Hide inspector on non-run/delivery pages
    if (state.route.page !== 'run' && state.route.page !== 'delivery') {
      state.inspectorOpen = false;
    }
    renderChrome();
    renderCurrentPage();
    renderRightInspector();
    ensureLiveProgressTicker();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // ------------------------------------------------------------------------
  // 6. Chrome Rendering (Resume Banner, Sidebar, Top Bar)
  // ------------------------------------------------------------------------
  function getRunById(id) {
    return state.runs.find((r) => r.id === id);
  }

  function getAgent(id) {
    return state.agents.find((a) => a.id === id);
  }

  function getAgentStatus(id) {
    return state.statuses.find((s) => s.agentId === id);
  }

  function runStatusMeta(run) {
    switch (run.status) {
      case 'running':
        return { label: '执行中', badge: 'badge-primary', dot: 'dot-primary' };
      case 'paused': {
        const busyOnThis = (state.agentStatuses || []).some((s) => s?.activeRunId === run.id);
        return {
          label: busyOnThis ? '正在暂停（当前步骤结束后暂停）' : '已暂停',
          badge: 'badge-warning',
          dot: 'dot-warning',
        };
      }
      case 'waiting_input':
        if (run.waitingSource === 'human_gate') {
          return {
            label: run.humanGate?.status === 'decision_recorded' ? '门禁核验中' : '等待人工确认',
            badge: 'badge-warning',
            dot: 'dot-warning',
          };
        }
        return { label: '等待人工处理', badge: 'badge-warning', dot: 'dot-warning' };
      case 'completed':
        if (run.forceApproved) return { label: '人工强制放行', badge: 'badge-warning', dot: 'dot-warning' };
        if (getRunCapsClient(run).purpose === 'code_review') {
          return { label: '审查完成', badge: 'badge-purple', dot: 'dot-purple' };
        }
        return { label: '已完成', badge: 'badge-success', dot: 'dot-success' };
      case 'review_failed':
        return { label: '审计未通过', badge: 'badge-warning', dot: 'dot-warning' };
      case 'failed':
        return { label: run.errorInfo?.categoryLabel || '执行失败', badge: 'badge-error', dot: 'dot-error' };
      case 'aborted':
        return { label: '已中止', badge: 'badge-muted', dot: 'dot-muted' };
      default:
        return { label: run.status || '未知', badge: 'badge-muted', dot: 'dot-muted' };
    }
  }

  function renderResumeBanner() {
    const el = document.getElementById('resumeBanner');
    if (!el) return;
    if (state.resumeBannerDismissed) {
      el.classList.add('hidden');
      return;
    }
    const viewedRunId =
      state.route.page === 'run' || state.route.page === 'delivery' ? state.route.id : null;
    const candidate = state.runs.find(
      (r) =>
        !r.archived &&
        r.id !== viewedRunId &&
        (r.status === 'running' ||
          r.status === 'paused' ||
          r.status === 'waiting_input' ||
          r.status === 'review_failed' ||
          r.status === 'failed')
    );
    if (!candidate) {
      el.classList.add('hidden');
      return;
    }
    const meta = runStatusMeta(candidate);
    const reason = candidate.errorInfo?.title || `${meta.label}（第 ${candidate.round}/${candidate.maxRounds} 轮）`;
    el.classList.remove('hidden');
    el.innerHTML = `
      <div class="resume-banner-text">
        ${icon('alertCircle', 'svg-icon-sm')}
        <span>检测到待处理/未完成任务：<strong>${escapeHtml(candidate.title || candidate.pipelineName)}</strong> — ${escapeHtml(reason)}</span>
      </div>
      <div class="resume-banner-actions">
        <button class="btn btn-primary btn-xs" onclick="window.appUI.navigate('run', ${jsArg(candidate.id)})">继续查看与处理</button>
        <button class="btn btn-ghost btn-xs" onclick="window.appUI.dismissResumeBanner()">暂不提示</button>
      </div>
    `;
  }

  function renderChrome() {
    const sidebar = document.getElementById('leftSidebar');
    const backdrop = document.getElementById('sidebarBackdrop');
    if (sidebar) {
      sidebar.classList.toggle('collapsed', state.sidebarCollapsed);
      sidebar.classList.toggle('mobile-open', state.mobileSidebarOpen);
    }
    if (backdrop) {
      backdrop.classList.toggle('hidden', !state.mobileSidebarOpen);
    }

    const runningCount = state.runs.filter((r) => r.status === 'running').length;
    const activeChats = (state.chatRooms || []).filter((r) => r.status?.running).length;
    const navItems = [
      { id: 'home', label: '工作台', ic: 'layout' },
      { id: 'chat', label: 'AI 群聊', ic: 'messageCircle', badge: activeChats > 0 ? '热聊中' : '' },
      { id: 'projects', label: '项目管理', ic: 'folder' },
      { id: 'team', label: 'AI 团队', ic: 'users' },
      { id: 'workflows', label: '工作流', ic: 'workflow' },
      { id: 'history', label: '任务中心', ic: 'history', badge: runningCount > 0 ? `${runningCount} 运行中` : '' },
      { id: 'delivery', label: '文件与成果', ic: 'package' },
      { id: 'observability', label: '用量与诊断', ic: 'history' },
      { id: 'settings', label: '系统设置', ic: 'settings' },
    ];

    const navEl = document.getElementById('primaryNav');
    if (navEl) {
      navEl.innerHTML = navItems
        .map((item) => {
          const active =
            state.route.page === item.id ||
            (item.id === 'history' && state.route.page === 'run');
          return `
            <button class="nav-item ${active ? 'active' : ''}" data-nav="${item.id}" onclick="window.appUI.navigate('${item.id}')" title="${item.label}">
              <span class="nav-item-left">
                ${icon(item.ic)}
                <span class="sidebar-label truncate">${item.label}</span>
              </span>
              ${item.badge ? `<span class="nav-badge sidebar-label">${item.badge}</span>` : ''}
            </button>
          `;
        })
        .join('');
    }

    renderSidebarLists();
    renderTopBar();
  }

  function renderSidebarLists() {
    const q = (state.sidebarQuery || '').trim().toLowerCase();
    const runMatchesQuery = (r) =>
      !q ||
      (r.title || '').toLowerCase().includes(q) ||
      (r.input || '').toLowerCase().includes(q) ||
      (r.pipelineName || '').toLowerCase().includes(q) ||
      r.id.toLowerCase().includes(q);
    const projMatchesQuery = (p) =>
      !q || p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q);

    const allActiveRuns = state.runs.filter((r) => !r.archived && !r.deletedAt);
    const allVisibleProjects = state.projects.filter((p) => !p.archived && !p.hiddenFromRecent);

    if (!state.hasStoredExpandedProjects && state.expandedProjects.size === 0 && allVisibleProjects.length > 0) {
      const activeNorm = normalizePathForMatch(state.draft.workspacePath);
      const matched = activeNorm
        ? allVisibleProjects.find((p) => normalizePathForMatch(p.path) === activeNorm)
        : null;
      state.expandedProjects.add((matched || allVisibleProjects[0]).id);
    }

    const runsByProjectId = new Map();
    const assignedRunIds = new Set();
    for (const p of allVisibleProjects) {
      const pNorm = normalizePathForMatch(p.path);
      const grouped = allActiveRuns.filter((r) => {
        if (r.projectId === p.id) return true;
        if (pNorm && r.workspaceDir && normalizePathForMatch(r.workspaceDir) === pNorm) return true;
        return false;
      });
      runsByProjectId.set(p.id, grouped);
      for (const r of grouped) assignedRunIds.add(r.id);
    }

    const renderSidebarRunRow = (r, isChild = false) => {
      const meta = runStatusMeta(r);
      const active = (state.route.page === 'run' || state.route.page === 'delivery') && state.route.id === r.id;
      const title = r.title || r.pipelineName;
      return `
        <div
          class="sidebar-entry ${isChild ? 'sidebar-run-child' : ''} ${active ? 'active' : ''}"
          style="cursor:pointer;"
          onclick="window.appUI.navigate('run', ${jsArg(r.id)})"
          oncontextmenu="event.preventDefault();event.stopPropagation();window.appUI.openRunContextMenu(event, ${jsArg(r.id)})"
          title="${escapeHtml(title)} (${escapeHtml(r.id)})"
        >
          <span class="sidebar-entry-main">
            <span class="dot ${meta.dot}"></span>
            <span class="truncate">${escapeHtml(title)}</span>
          </span>
          <span class="sidebar-entry-actions">
            ${r.pinned ? `<span class="subtle" style="font-size:11px;color:var(--primary);">置顶</span>` : ''}
            <button
              class="sidebar-mini-btn"
              title="更多操作"
              onclick="event.stopPropagation();window.appUI.openRunContextMenu(event, ${jsArg(r.id)})"
            >⋯</button>
          </span>
        </div>
      `;
    };

    const projEl = document.getElementById('sidebarProjects');
    if (projEl) {
      const visibleProjects = allVisibleProjects
        .filter((p) => {
          if (!q) return true;
          if (projMatchesQuery(p)) return true;
          const pRuns = runsByProjectId.get(p.id) || [];
          return pRuns.some(runMatchesQuery);
        })
        .slice(0, 12);
      if (visibleProjects.length === 0) {
        projEl.innerHTML = `<div class="subtle" style="font-size:12px;padding:4px 8px;">${q ? '无匹配项目' : '暂无最近项目'}</div>`;
      } else {
        const activeNorm = normalizePathForMatch(state.draft.workspacePath);
        projEl.innerHTML = visibleProjects
          .map((p) => {
            const pNorm = normalizePathForMatch(p.path);
            const isSel = Boolean(activeNorm && pNorm && activeNorm === pNorm);
            const pRuns = runsByProjectId.get(p.id) || [];
            const pSelfMatch = projMatchesQuery(p);
            const matchingRuns = q && !pSelfMatch ? pRuns.filter(runMatchesQuery) : pRuns;
            const autoExpandForSearch = Boolean(q && !pSelfMatch && matchingRuns.length > 0);
            const isExpanded = autoExpandForSearch || state.expandedProjects.has(p.id);
            const showAll = state.expandedProjectAllRuns.has(p.id) || autoExpandForSearch;
            const maxVisible = showAll ? matchingRuns.length : 8;
            const shownRuns = matchingRuns.slice(0, maxVisible);
            const hiddenCount = matchingRuns.length - shownRuns.length;

            const childrenHtml = isExpanded
              ? `
                <div class="sidebar-project-children" data-project-children="${escapeHtml(p.id)}">
                  ${
                    shownRuns.length === 0
                      ? `<div class="sidebar-tree-empty">暂无对话 · <button type="button" class="link-btn" style="font-size:11.5px;" onclick="window.appUI.startNewTaskInProject(${jsArg(p.id)})">新建</button></div>`
                      : shownRuns.map((r) => renderSidebarRunRow(r, true)).join('')
                  }
                  ${
                    hiddenCount > 0
                      ? `<button type="button" class="sidebar-tree-more" onclick="window.appUI.toggleSidebarProjectShowAll(${jsArg(p.id)})">展开其余 ${hiddenCount} 条对话</button>`
                      : showAll && matchingRuns.length > 8 && !autoExpandForSearch
                        ? `<button type="button" class="sidebar-tree-more" onclick="window.appUI.toggleSidebarProjectShowAll(${jsArg(p.id)})">收起部分对话</button>`
                        : ''
                  }
                </div>
              `
              : '';

            return `
              <div class="sidebar-project-group" data-project-id="${escapeHtml(p.id)}">
                <div
                  class="sidebar-entry sidebar-project-row ${isSel ? 'active' : ''}"
                  style="cursor:pointer;"
                  onclick="window.appUI.handleSidebarProjectClick(${jsArg(p.id)})"
                  oncontextmenu="event.preventDefault();event.stopPropagation();window.appUI.openProjectContextMenu(event, ${jsArg(p.id)})"
                  title="${escapeHtml(p.path)}"
                >
                  <span class="sidebar-entry-main">
                    <button
                      type="button"
                      class="sidebar-tree-chevron ${isExpanded ? 'expanded' : ''}"
                      title="${isExpanded ? '折叠子对话' : '展开子对话'}"
                      aria-label="${isExpanded ? '折叠子对话' : '展开子对话'}"
                      onclick="event.stopPropagation();window.appUI.toggleSidebarProjectExpand(${jsArg(p.id)})"
                    >${icon('chevronRight', 'svg-icon-xs')}</button>
                    ${icon(isExpanded ? 'folderOpen' : 'folder', 'svg-icon-sm')}
                    <span class="truncate">${escapeHtml(p.name)}</span>
                  </span>
                  <span class="sidebar-entry-actions">
                    ${pRuns.length > 0 ? `<span class="sidebar-count-badge" title="${pRuns.length} 条对话">${pRuns.length}</span>` : ''}
                    ${p.pinned ? `<span class="subtle" style="font-size:11px;color:var(--primary);">置顶</span>` : ''}
                    <button
                      type="button"
                      class="sidebar-mini-btn sidebar-add-btn"
                      title="在此项目下新建对话"
                      aria-label="在此项目下新建对话"
                      onclick="event.stopPropagation();window.appUI.startNewTaskInProject(${jsArg(p.id)})"
                    >${icon('plus', 'svg-icon-xs')}</button>
                    <button
                      type="button"
                      class="sidebar-mini-btn"
                      title="项目更多操作"
                      onclick="event.stopPropagation();window.appUI.openProjectContextMenu(event, ${jsArg(p.id)})"
                    >⋯</button>
                  </span>
                </div>
                ${childrenHtml}
              </div>
            `;
          })
          .join('');
      }
    }

    const runsHeaderEl = document.getElementById('sidebarRunsHeaderLabel');
    const runsEl = document.getElementById('sidebarRuns');
    if (runsHeaderEl) {
      runsHeaderEl.textContent = allVisibleProjects.length > 0 ? '未归类任务' : '最近任务';
    }
    if (runsEl) {
      const targetRuns = (
        allVisibleProjects.length > 0
          ? allActiveRuns.filter((r) => !assignedRunIds.has(r.id))
          : allActiveRuns
      )
        .filter(runMatchesQuery)
        .slice(0, 8);
      if (targetRuns.length === 0) {
        const emptyText =
          allVisibleProjects.length > 0
            ? (q ? '无匹配的未归类任务' : '全部任务已按项目归类')
            : (q ? '无匹配的历史任务' : '暂无历史任务');
        runsEl.innerHTML = `<div class="subtle" style="font-size:12px;padding:4px 8px;">${emptyText}</div>`;
      } else {
        runsEl.innerHTML = targetRuns.map((r) => renderSidebarRunRow(r, false)).join('');
      }
    }
  }

  function renderTopBar() {
    const backBtn = document.getElementById('backHomeBtn');
    if (backBtn) {
      backBtn.classList.toggle('hidden', state.route.page === 'home');
      backBtn.innerHTML = `${icon('chevronLeft', 'svg-icon-sm')}<span>返回工作台</span>`;
    }

    const projPill = document.getElementById('topProjectPill');
    if (projPill) {
      const label = state.draft.workspaceMode === 'auto'
        ? '自动独立工作区'
        : (state.draft.projectName || '选择项目');
      projPill.innerHTML = `${icon('folder', 'svg-icon-sm')}<span class="truncate">${escapeHtml(label)}</span>`;
    }

    const titleEl = document.getElementById('topPageTitle');
    if (titleEl) {
      const titles = {
        home: '工作台',
        chat: 'AI 群聊',
        projects: '项目管理',
        team: 'AI 团队',
        workflows: '工作流',
        history: '任务中心',
        delivery: '文件与成果',
        settings: '系统设置',
      };
      if ((state.route.page === 'run' || state.route.page === 'delivery') && state.route.id) {
        const run = getRunById(state.route.id);
        titleEl.textContent = run
          ? `${run.title || run.pipelineName}${state.route.page === 'delivery' ? ' · 成果交付' : ''}`
          : '任务详情';
      } else {
        titleEl.textContent = titles[state.route.page] || '工作台';
      }
    }

    const btnSimple = document.getElementById('btnModeSimple');
    const btnPro = document.getElementById('btnModePro');
    if (btnSimple && btnPro) {
      btnSimple.classList.toggle('active', state.uiMode === 'simple');
      btnPro.classList.toggle('active', state.uiMode === 'pro');
    }

    // Honest AI Status Pill (Never claims connected just from detected binary/credentials!)
    const aiPill = document.getElementById('topAiStatusPill');
    if (aiPill) {
      const verified = state.statuses.filter((s) => s.state === 'verified' || s.state === 'running').length;
      const authDetected = state.statuses.filter((s) => s.state === 'auth_detected' || s.state === 'installed').length;
      const errored = state.statuses.filter((s) => s.state === 'offline_or_error').length;
      const dotCls = verified > 0 ? 'dot-success' : errored > 0 ? 'dot-error' : 'dot-warning';
      const summary =
        verified > 0
          ? `AI：${verified} 已验证${authDetected > 0 ? ` · ${authDetected} 待测` : ''}`
          : authDetected > 0
            ? `AI：${authDetected} 待验证`
            : `AI：${state.agents.length} 成员`;
      aiPill.innerHTML = `<span class="dot ${dotCls}"></span><span>${escapeHtml(summary)}</span>`;
    }

    const hubPill = document.getElementById('topHubStatusPill');
    if (hubPill) {
      hubPill.innerHTML = state.connected
        ? `<span class="dot dot-success"></span><span>Hub 在线</span>`
        : `<span class="dot dot-warning"></span><span>连接中</span>`;
    }

    const inspBtn = document.getElementById('inspectorToggleBtn');
    if (inspBtn) {
      const showInspBtn = (state.route.page === 'run' || state.route.page === 'delivery') && Boolean(state.route.id);
      inspBtn.classList.toggle('hidden', !showInspBtn);
      inspBtn.innerHTML = `${icon('panelRight', 'svg-icon-sm')}<span>${state.inspectorOpen ? '收起详情栏' : '展开详情栏'}</span>`;
    }

    const themeBtn = document.getElementById('themeQuickBtn');
    if (themeBtn) {
      const ic = state.themePref === 'light' ? 'sun' : state.themePref === 'dark' ? 'moon' : 'monitor';
      const tip = state.themePref === 'light' ? '当前：浅色模式（点击切换）' : state.themePref === 'dark' ? '当前：深色模式（点击切换）' : '当前：跟随系统（点击切换）';
      themeBtn.innerHTML = icon(ic);
      themeBtn.title = tip;
    }
  }

  // ------------------------------------------------------------------------
  // 7. Page Router Renderer
  // ------------------------------------------------------------------------
  function renderCurrentPage() {
    const main = document.getElementById('mainContent');
    if (!main) return;
    switch (state.route.page) {
      case 'home':
        main.innerHTML = renderHomeView();
        break;
      case 'chat':
        main.innerHTML = window.groupChatUI
          ? window.groupChatUI.renderView(state.route.id)
          : '<div class="page-container muted">群聊模块加载中...</div>';
        break;
      case 'run':
        main.innerHTML = renderRunView(state.route.id);
        break;
      case 'delivery':
        main.innerHTML = renderDeliveryView(state.route.id);
        break;
      case 'observability':
        if (window.observabilityUI) {
          void window.observabilityUI.renderView(main);
        } else {
          main.innerHTML = '<div class="page-container muted">用量统计模块加载中...</div>';
        }
        break;
      case 'projects':
        main.innerHTML = renderProjectsView();
        break;
      case 'team':
        main.innerHTML = renderTeamView();
        break;
      case 'workflows':
        main.innerHTML = renderWorkflowsView();
        break;
      case 'history':
        main.innerHTML = renderHistoryView();
        break;
      case 'settings':
        main.innerHTML = renderSettingsView();
        break;
      default:
        main.innerHTML = renderHomeView();
    }
  }

  // ------------------------------------------------------------------------
  // 8. Page 1: 工作台首页 (Minimal ChatGPT-Style Composer)
  // ------------------------------------------------------------------------
  function renderAgentOptions(selectedId) {
    return state.agents
      .map(
        (a) =>
          `<option value="${escapeHtml(a.id)}" ${a.id === selectedId ? 'selected' : ''}>${escapeHtml(a.name)}</option>`
      )
      .join('');
  }

  function getAgentReadOnlyInfo(agentId) {
    const st = getAgentStatus(agentId);
    if (st && st.readOnlyCapability) {
      return {
        capability: st.readOnlyCapability,
        label: st.readOnlyLabel || '',
        canEnforce: st.readOnlyCapability !== 'unsupported',
      };
    }
    const ag = getAgent(agentId);
    if (!ag) return { capability: 'unsupported', label: '未识别成员', canEnforce: false };
    if (ag.adapter === 'cli' && ag.config?.cliPreset === 'codex') {
      return { capability: 'sandbox', label: '强制只读沙箱保护', canEnforce: true };
    }
    if (ag.adapter === 'api' || ag.adapter === 'web_bridge' || ag.adapter === 'clipboard_relay') {
      return { capability: 'no_fs_access', label: '纯文本通道（无本地文件写入权限）', canEnforce: true };
    }
    return { capability: 'unsupported', label: '无强制只读沙箱（具备本地写入风险）', canEnforce: false };
  }

  const PURPOSE_LABELS = {
    code_dev: '代码开发与审计',
    roundtable: 'AI 群聊',
    code_review: '严格只读审查',
    single_ai: '单 AI 执行',
    custom: '自定义编排',
  };

  function getEffectiveHomeGroupChatMembers() {
    const validSet = new Set(state.agents.map((a) => a.id));
    if (state.draft.groupChatMembersCustomized) {
      return (state.draft.groupChatMemberIds || []).filter((id) => validSet.has(id));
    }
    return state.agents.slice(0, Math.min(4, state.agents.length)).map((a) => a.id);
  }

  function getPipelineCaps(pl) {
    if (pl && pl.capabilities) return pl.capabilities;
    const id = pl?.id || '';
    const purpose =
      pl?.purpose ||
      (id === 'dev-audit-loop'
        ? 'code_dev'
        : id === 'two-ai-dialogue'
          ? 'roundtable'
          : id === 'code-review-only'
            ? 'code_review'
            : id === 'direct-relay'
              ? 'single_ai'
              : 'custom');
    const readOnly = purpose === 'code_review' || pl?.readOnly === true;
    const hasLoop =
      !readOnly &&
      Array.isArray(pl?.steps) &&
      pl.steps.some((s) => (s.stepType === 'audit' || s.stepType === 'human_gate') && Boolean(s.loopTargetStepId));
    return {
      purpose,
      supportsReworkLoop: hasLoop,
      supportsAutoFinalFix:
        hasLoop &&
        (purpose === 'code_dev' ||
          (purpose === 'custom' &&
            pl?.defaultAutoFinalFix === true &&
            pl?.requiresDeliverableFiles !== false)),
      supportsRoundControl: hasLoop,
      readOnly,
      requiresDeliverableFiles:
        readOnly || purpose === 'roundtable' || purpose === 'single_ai'
          ? false
          : purpose === 'code_dev'
            ? pl?.requiresDeliverableFiles !== false
            : pl?.requiresDeliverableFiles === true,
      allowsTestCommand: !readOnly && purpose !== 'roundtable',
    };
  }

  function getRunCapsClient(run) {
    if (run?.pipelineSnapshot?.capabilities) return run.pipelineSnapshot.capabilities;
    if (run?.collabMode === 'code_review' || run?.pipelineId === 'code-review-only') {
      return {
        purpose: 'code_review',
        supportsReworkLoop: false,
        supportsAutoFinalFix: false,
        supportsRoundControl: false,
        readOnly: true,
        requiresDeliverableFiles: false,
        allowsTestCommand: false,
      };
    }
    if (run?.collabMode === 'roundtable' || run?.pipelineId === 'two-ai-dialogue') {
      return {
        purpose: 'roundtable',
        supportsReworkLoop: true,
        supportsAutoFinalFix: false,
        supportsRoundControl: true,
        readOnly: false,
        requiresDeliverableFiles: false,
        allowsTestCommand: false,
      };
    }
    if (
      run?.collabMode === 'single_ai' ||
      run?.pipelineId === 'direct-relay' ||
      run?.pipelineId === 'direct-message'
    ) {
      return {
        purpose: 'single_ai',
        supportsReworkLoop: false,
        supportsAutoFinalFix: false,
        supportsRoundControl: false,
        readOnly: false,
        requiresDeliverableFiles: false,
        allowsTestCommand: true,
      };
    }
    return {
      purpose: 'code_dev',
      supportsReworkLoop: true,
      supportsAutoFinalFix: true,
      supportsRoundControl: true,
      readOnly: false,
      requiresDeliverableFiles: true,
      allowsTestCommand: true,
    };
  }

  function renderHomeView() {
    const d = state.draft;
    const isPro = state.uiMode === 'pro';
    const isCustom = d.collabMode === 'custom_workflow';
    const isGroupChatMode = d.collabMode === 'roundtable';
    const selectedChatMembers = isGroupChatMode ? getEffectiveHomeGroupChatMembers() : [];
    const selectedChatMemberSet = new Set(selectedChatMembers);
    const customPipelines = state.pipelines.filter((p) => !p.isBuiltin);
    const selectedCustomPipeline = isCustom
      ? state.pipelines.find((p) => p.id === d.selectedPipelineId) || null
      : null;
    const customCaps = selectedCustomPipeline ? getPipelineCaps(selectedCustomPipeline) : null;
    const isReview =
      d.collabMode === 'code_review' || Boolean(isCustom && customCaps?.readOnly);
    const saveLocationText =
      d.workspaceMode === 'auto'
        ? isPro && state.serverInfo?.dataDir
          ? `${state.serverInfo.dataDir}\\workspaces\\task-...（自动创建）`
          : '自动创建独立工作目录'
        : d.workspacePath || '尚未选择目录';

    const modes = [
      { id: 'auto_dev_audit', name: '自动开发与审计', desc: '自动编写代码、执行测试、只读审计并在达到上限时自动接管收尾。' },
      { id: 'code_review', name: '只读代码审查', cls: 'mode-review', desc: '仅检查已有代码并输出分级问题报告，不修改任何项目文件。' },
      { id: 'roundtable', name: 'AI 群聊', desc: '自由添加多位 AI 成员加入群聊，旁观她们聊天或随时插话互动，无轮次限制。' },
      { id: 'single_ai', name: '单 AI 执行', desc: '指定一位成员独立完成当前任务。' },
      { id: 'custom_workflow', name: '自定义工作流', desc: '按你定制的工作流模板、成员分工、节点模型与轮次规则真实执行。' },
    ];
    const matchedProject =
      d.workspaceMode === 'selected' && d.workspacePath
        ? state.projects.find((p) => p.path.toLowerCase() === d.workspacePath.toLowerCase())
        : null;
    const matchedProjHasContext = Boolean(
      matchedProject &&
        (matchedProject.requirements ||
          matchedProject.techStack ||
          matchedProject.conventions ||
          matchedProject.decisions ||
          matchedProject.knownIssues ||
          matchedProject.preferences)
    );

    const activeModeObj = modes.find((m) => m.id === d.collabMode) || modes[0];
    const effReviewerId =
      d.roles.reviewer ||
      resolveRolePreviewClient('reviewer', 'code-review-only', matchedProject).agentId;
    const reviewerRo = d.collabMode === 'code_review' && effReviewerId ? getAgentReadOnlyInfo(effReviewerId) : null;
    const customStepBindings =
      isCustom && selectedCustomPipeline
        ? (selectedCustomPipeline.steps || []).map((st) =>
            resolveStepBindingClient(
              selectedCustomPipeline,
              st,
              matchedProject,
              d.roles,
              d.customOverrides?.stepOverrides
            )
          )
        : [];
    const customRoViolations = customStepBindings.filter(
      (b, idx) =>
        selectedCustomPipeline?.steps?.[idx]?.stepType !== 'human_gate' &&
        b.strictReadOnly &&
        (!b.agentId || b.missing || !getAgentReadOnlyInfo(b.agentId).canEnforce)
    );
    const customMissingBindings = customStepBindings.filter(
      (b, idx) =>
        selectedCustomPipeline?.steps?.[idx]?.stepType !== 'human_gate' &&
        (!b.agentId || b.missing)
    );
    const reviewBlocked =
      (d.collabMode === 'code_review' && (!effReviewerId || Boolean(reviewerRo && !reviewerRo.canEnforce))) ||
      customRoViolations.length > 0 ||
      customMissingBindings.length > 0;

    let roleBarHtml = '';
    if (d.collabMode === 'auto_dev_audit') {
      roleBarHtml = `
        <div class="role-assign-bar">
          <label class="role-assign-item"><span class="muted">开发：</span>
            <select class="role-select" onchange="window.appUI.setRole('developer', this.value, true)">${renderFollowDefaultOptions('developer', d.roles.developer || '', { pipelineId: 'dev-audit-loop', project: matchedProject })}</select>
          </label>
          <button type="button" class="btn btn-ghost btn-xs" title="互换开发与审计成员" onclick="window.appUI.swapDraftRoles('developer', 'auditor', 'dev-audit-loop')">⇄</button>
          <label class="role-assign-item"><span class="muted">审计：</span>
            <select class="role-select" onchange="window.appUI.setRole('auditor', this.value, true)">${renderFollowDefaultOptions('auditor', d.roles.auditor || '', { pipelineId: 'dev-audit-loop', project: matchedProject })}</select>
          </label>
        </div>
      `;
    } else if (d.collabMode === 'code_review') {
      roleBarHtml = `
        <div class="role-assign-bar">
          <label class="role-assign-item"><span class="muted">审查成员：</span>
            <select class="role-select" onchange="window.appUI.setRole('reviewer', this.value, true)">
              ${renderFollowDefaultOptions('reviewer', d.roles.reviewer || '', { pipelineId: 'code-review-only', project: matchedProject, showReadOnly: true })}
            </select>
          </label>
        </div>
      `;
    } else if (d.collabMode === 'roundtable') {
      roleBarHtml = '';
    } else if (d.collabMode === 'single_ai') {
      roleBarHtml = `
        <div class="role-assign-bar">
          <label class="role-assign-item"><span class="muted">执行成员：</span>
            <select class="role-select" onchange="window.appUI.setRole('single', this.value, true)">${renderFollowDefaultOptions('single', d.roles.single || '', { pipelineId: 'direct-relay', project: matchedProject })}</select>
          </label>
        </div>
      `;
    }

    const favDirs = Array.isArray(state.settings.favoriteWorkspaceDirs) ? state.settings.favoriteWorkspaceDirs : [];
    const recentDirs = Array.isArray(state.settings.recentWorkspaceDirs) ? state.settings.recentWorkspaceDirs : [];
    const activeProjectsList = state.projects.filter((p) => !p.archived);
    const projectPathSet = new Set(activeProjectsList.map((p) => p.path.toLowerCase()));
    const extraFavDirs = favDirs.filter((p) => !projectPathSet.has(String(p).toLowerCase()));
    const extraRecentDirs = recentDirs.filter(
      (p) => !projectPathSet.has(String(p).toLowerCase()) && !extraFavDirs.some((f) => f.toLowerCase() === String(p).toLowerCase())
    );

    const currentSelectVal =
      d.workspaceMode === 'auto'
        ? 'auto'
        : state.projects.some((p) => p.path.toLowerCase() === (d.workspacePath || '').toLowerCase())
          ? `proj:${state.projects.find((p) => p.path.toLowerCase() === (d.workspacePath || '').toLowerCase()).id}`
          : d.workspacePath
            ? `dir:${d.workspacePath}`
            : 'auto';

    const isFavCurrent = Boolean(
      d.workspacePath && favDirs.some((f) => String(f).toLowerCase() === d.workspacePath.toLowerCase())
    );
    const readOnlyCapAgents = state.agents.filter((a) => getAgentReadOnlyInfo(a.id).canEnforce);

    const safeDevRounds = Math.min(10, Math.max(1, Number(d.maxRounds) || 3));
    const safeFinalRounds = d.finalFixByAuditor ? Math.min(5, Math.max(1, Number(d.finalFixMaxRounds) || 2)) : 0;
    const roundChipsHtml =
      d.collabMode === 'auto_dev_audit'
        ? `
          <div class="round-control-chip-wrap" onclick="event.stopPropagation()">
            <button type="button" class="round-control-chip" onclick="window.appUI.toggleRoundPopover('dev')">
              <span>开发 ${safeDevRounds} 轮</span>
              <span class="subtle">▾</span>
            </button>
            ${
              state.roundPopoverOpen === 'dev'
                ? `
              <div class="round-popover">
                <div class="round-stepper-row">
                  <strong style="font-size:13px;">最大开发轮次（1–10）</strong>
                  <div class="round-stepper-btns">
                    <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.stepDevRounds(-1)">-</button>
                    <input type="number" class="input input-sm" style="width:54px;text-align:center;" min="1" max="10" value="${safeDevRounds}" onchange="window.appUI.setDevRounds(this.value, true)" />
                    <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.stepDevRounds(1)">+</button>
                  </div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  ${[1, 3, 5, 10]
                    .map(
                      (n) =>
                        `<button type="button" class="btn ${safeDevRounds === n ? 'btn-primary' : 'btn-secondary'} btn-xs" onclick="window.appUI.setDevRounds(${n}, true)">${n} 轮</button>`
                    )
                    .join('')}
                </div>
                <div class="subtle" style="font-size:11.5px;">含首次开发；提前通过审计则立即结束。</div>
                ${
                  matchedProject
                    ? `<button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.saveProjectDefaultRounds(${jsArg(matchedProject.id)})">设为「${escapeHtml(matchedProject.name)}」默认轮次</button>`
                    : ''
                }
              </div>
            `
                : ''
            }
          </div>

          <div class="round-control-chip-wrap" onclick="event.stopPropagation()">
            <button type="button" class="round-control-chip" onclick="window.appUI.toggleRoundPopover('final')">
              <span>${d.finalFixByAuditor ? `收尾 ${safeFinalRounds} 轮` : '不自动收尾'}</span>
              <span class="subtle">▾</span>
            </button>
            ${
              state.roundPopoverOpen === 'final'
                ? `
              <div class="round-popover">
                <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;">
                  <input type="checkbox" ${d.finalFixByAuditor ? 'checked' : ''} onchange="window.appUI.setFinalFixByAuditor(this.checked)" />
                  <span><strong>开启审计官自动接管收尾</strong></span>
                </label>
                ${
                  d.finalFixByAuditor
                    ? `
                  <div class="round-stepper-row">
                    <span style="font-size:12.5px;">额外收尾轮次（1–5）</span>
                    <div class="round-stepper-btns">
                      <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.stepFinalFixRounds(-1)">-</button>
                      <input type="number" class="input input-sm" style="width:54px;text-align:center;" min="1" max="5" value="${safeFinalRounds}" onchange="window.appUI.setFinalFixMaxRounds(this.value, true)" />
                      <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.stepFinalFixRounds(1)">+</button>
                    </div>
                  </div>
                `
                    : ''
                }
                <div class="subtle" style="font-size:11.5px;">开发达上限仍未通过时，由审计官临时写权限修复并独立复审。</div>
              </div>
            `
                : ''
            }
          </div>
        `
        : '';

    const roundSummaryLine =
      d.collabMode === 'auto_dev_audit'
        ? d.finalFixByAuditor
          ? `最多开发 ${safeDevRounds} 轮（首次开发计入总轮次），审计未通过时由审计官额外修复 ${safeFinalRounds} 轮，最多进行 ${safeDevRounds + safeFinalRounds} 轮修改，提前通过则立即结束。`
          : `最多开发 ${safeDevRounds} 轮（首次开发计入总轮次），已关闭自动接管收尾，达上限未通过将转入人工处理。`
        : '';

    const customAuditStep = selectedCustomPipeline?.steps?.find(
      (s) => (s.stepType === 'audit' || s.stepType === 'human_gate') && typeof s.maxRounds === 'number' && s.maxRounds > 0
    );
    const customEffectiveRounds = customCaps?.readOnly
      ? 1
      : d.customOverrides?.maxRounds ||
        customAuditStep?.maxRounds ||
        selectedCustomPipeline?.defaultMaxRounds ||
        3;
    const customEffectiveFinalFix = Boolean(
      customCaps?.supportsAutoFinalFix &&
        (typeof d.customOverrides?.finalFixByAuditor === 'boolean'
          ? d.customOverrides.finalFixByAuditor
          : selectedCustomPipeline?.defaultAutoFinalFix)
    );
    const customEffectiveFinalRounds = customEffectiveFinalFix
      ? Math.min(
          5,
          Math.max(
            1,
            Number(
              d.customOverrides?.finalFixMaxRounds ||
                selectedCustomPipeline?.defaultMaxFinalFixRounds ||
                2
            ) || 2
          )
        )
      : 0;
    const customOverridesObj = d.customOverrides || {};
    const hasCustomOverrides = Boolean(
      customOverridesObj.maxRounds !== undefined ||
        customOverridesObj.finalFixByAuditor !== undefined ||
        customOverridesObj.finalFixMaxRounds !== undefined ||
        (customOverridesObj.testCommand && customOverridesObj.testCommand.trim()) ||
        customOverridesObj.timeoutMin !== undefined ||
        (customOverridesObj.stepOverrides && Object.keys(customOverridesObj.stepOverrides).length > 0)
    );
    const customPanelHtml = isCustom
      ? `
        <div class="custom-wf-panel" id="customWorkflowSummaryCard">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex:1;min-width:220px;">
              <strong style="font-size:13.5px;">选择工作流模板：</strong>
              <select id="customWorkflowSelect" class="select select-sm" style="max-width:280px;" onchange="window.appUI.selectCustomPipeline(this.value)">
                ${
                  customPipelines.length === 0
                    ? `<option value="">尚未创建自定义工作流</option>`
                    : customPipelines
                        .map(
                          (pl) =>
                            `<option value="${escapeHtml(pl.id)}" ${d.selectedPipelineId === pl.id ? 'selected' : ''}>${escapeHtml(pl.name)} (v${pl.version || 1})</option>`
                        )
                        .join('')
                }
                ${
                  d.selectedPipelineId && !selectedCustomPipeline
                    ? `<option value="${escapeHtml(d.selectedPipelineId)}" selected>⚠ 已删除或未找到 (${escapeHtml(d.selectedPipelineId)})</option>`
                    : ''
                }
              </select>
              ${
                selectedCustomPipeline
                  ? `<span class="badge badge-primary">v${selectedCustomPipeline.version || 1}</span>
                     <span class="badge badge-muted">${escapeHtml(PURPOSE_LABELS[customCaps?.purpose || 'custom'] || '自定义')}</span>`
                  : ''
              }
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${
                selectedCustomPipeline
                  ? `<button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.openPipelineEditorModal(${jsArg(selectedCustomPipeline.id)})">编辑此模板</button>`
                  : ''
              }
              <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.navigate('workflows')">管理 / 复制工作流</button>
            </div>
          </div>

          ${
            !selectedCustomPipeline
              ? `<div class="muted" style="font-size:12.5px;">
                  ${
                    d.selectedPipelineId
                      ? `⚠ 原选定模板「${escapeHtml(d.selectedPipelineId)}」已不存在或已被删除（系统严禁自动回退默认流程）。请改选其他工作流或前往「工作流」新建。`
                      : '暂无可用的自定义工作流。可点击右上角「管理 / 复制工作流」，基于内置模板一键复制并定制成员与提示词。'
                  }
                </div>`
              : `
                <div style="font-size:12px;color:var(--text-muted);display:flex;flex-wrap:wrap;gap:12px;">
                  <span><strong>最大轮次：</strong>${customCaps?.supportsReworkLoop ? `${customEffectiveRounds} 轮` : '单轮（无循环）'}</span>
                  <span><strong>自动接管收尾：</strong>${customCaps?.supportsAutoFinalFix ? (customEffectiveFinalFix ? `开启（最多 ${customEffectiveFinalRounds} 轮）` : '已关闭') : '不适用'}</span>
                  <span><strong>只读/测试：</strong>${customCaps?.readOnly ? '严格只读（禁用修改与测试命令）' : customCaps?.allowsTestCommand ? (customOverridesObj.testCommand || selectedCustomPipeline.defaultTestCommand ? `测试命令：${customOverridesObj.testCommand || selectedCustomPipeline.defaultTestCommand}` : '未配置自动测试') : '圆桌讨论（不执行测试命令）'}</span>
                  <span><strong>保存位置：</strong>${escapeHtml(saveLocationText)}</span>
                </div>

                ${(() => {
                  const usedSlots = Array.from(
                    new Set(
                      (selectedCustomPipeline.steps || [])
                        .filter((st) => st.bindingMode === 'role')
                        .map((st) => (st.roleSlot || st.id || '').trim())
                        .filter(Boolean)
                    )
                  );
                  if (usedSlots.length === 0) return '';
                  return `
                    <div class="role-assign-bar" style="flex-wrap:wrap;padding:6px 8px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-md);">
                      ${usedSlots
                        .map((slot) => {
                          const sLabel = STANDARD_ROLES.find((r) => r.id === slot)?.label || slot;
                          return `
                            <label class="role-assign-item"><span class="muted">${escapeHtml(sLabel)}：</span>
                              <select class="role-select" onchange="window.appUI.setRole(${jsArg(slot)}, this.value, true)">
                                ${renderFollowDefaultOptions(slot, d.roles[slot] || '', { pipelineId: selectedCustomPipeline.id, project: matchedProject })}
                              </select>
                            </label>
                          `;
                        })
                        .join('')}
                      ${
                        usedSlots.includes('coordinator') && usedSlots.includes('architect')
                          ? `<button type="button" class="btn btn-ghost btn-xs" onclick="window.appUI.swapDraftRoles('coordinator', 'architect', ${jsArg(selectedCustomPipeline.id)})">⇄ 互换统筹与架构</button>`
                          : ''
                      }
                    </div>
                  `;
                })()}

                <div class="custom-wf-summary-grid">
                  ${(selectedCustomPipeline.steps || [])
                    .map((st, idx) => {
                      const stepOvr = (customOverridesObj.stepOverrides || {})[st.id] || {};
                      if (st.stepType === 'human_gate') {
                        return `
                          <div class="custom-wf-step-chip">
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                              <strong>${idx + 1}. ${escapeHtml(st.name)}</strong>
                              <span class="badge badge-warning" style="font-size:10.5px;">人工确认门禁</span>
                            </div>
                            <div class="muted">无 AI 成员 · 进入后释放工作区锁等待人工审批${st.loopTargetStepId ? ` · 退回目标：${escapeHtml(st.loopTargetStepId)}（≤${st.maxRounds || selectedCustomPipeline?.defaultMaxRounds || 3} 轮）` : ''}</div>
                          </div>
                        `;
                      }
                      const rb = customStepBindings[idx] || resolveStepBindingClient(selectedCustomPipeline, st, matchedProject, d.roles, customOverridesObj.stepOverrides);
                      const ag = rb.agent;
                      const roInfo = rb.agentId && !rb.missing ? getAgentReadOnlyInfo(rb.agentId) : null;
                      const roLabel = rb.strictReadOnly
                        ? (roInfo?.canEnforce ? (roInfo.capability === 'sandbox' ? '强制只读沙箱' : '纯文本只读') : '⚠ 通道不支持只读')
                        : '未强制只读';
                      const modeText = rb.bindingMode === 'role' ? `角色:${STANDARD_ROLES.find((r) => r.id === rb.roleSlot)?.label || rb.roleSlot}` : rb.bindingMode === 'fixed' ? '固定成员' : '旧版步骤';
                      const effModel = stepOvr.modelOverride || st.modelOverride || ag?.config?.model || ag?.config?.cliModel || '默认模型';
                      const effEffort = stepOvr.reasoningEffortOverride || st.reasoningEffortOverride || ag?.config?.reasoningEffort || ag?.config?.codexReasoningEffort || ag?.config?.dshReasoningEffort || '';
                      return `
                        <div class="custom-wf-step-chip">
                          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                            <strong>${idx + 1}. ${escapeHtml(st.name)}</strong>
                            <span class="badge badge-muted" style="font-size:10.5px;">${st.stepType === 'audit' ? '审计' : st.stepType === 'notify' ? '通知' : '执行'} · ${escapeHtml(modeText)}</span>
                          </div>
                          <div class="muted" style="${rb.missing || !rb.agentId ? 'color:var(--error);' : ''}">成员：${escapeHtml(ag?.name || (rb.agentId ? `${rb.agentId}（已失效）` : '未指派'))} <span class="badge badge-muted" style="font-size:10px;">${escapeHtml(rb.sourceLabel)}</span></div>
                          <div class="subtle mono" style="font-size:11.5px;">模型：${escapeHtml(effModel)}${effEffort ? ` · ${escapeHtml(effEffort)}` : ''} · ${escapeHtml(roLabel)}${stepOvr.modelOverride || stepOvr.agentId ? '（本次覆盖）' : ''}</div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>

                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="link-btn" style="font-size:12px;" onclick="window.appUI.toggleCustomOverrides()">
                    ${d.showCustomOverrides ? '▾ 收起本次临时覆盖（仅本次生效，不修改模板）' : '▸ 展开本次临时覆盖（临时改轮次/模型/测试，不改模板默认值）'}
                  </button>
                  ${
                    hasCustomOverrides
                      ? `<button type="button" class="link-btn" style="font-size:12px;" onclick="window.appUI.clearCustomOverrides()">恢复模板全部默认</button>`
                      : ''
                  }
                </div>

                ${
                  d.showCustomOverrides
                    ? `
                  <div class="advanced-grid" style="background:var(--surface);padding:10px;border-radius:var(--radius-md);border:1px solid var(--border);">
                    ${
                      customCaps?.supportsReworkLoop
                        ? `
                      <div class="field-group">
                        <label class="field-label">临时最大轮次（1–10，留空=按模板）</label>
                        <input type="number" class="input input-sm" min="1" max="10" placeholder="${customAuditStep?.maxRounds || selectedCustomPipeline.defaultMaxRounds || 3}" value="${customOverridesObj.maxRounds ?? ''}" onchange="window.appUI.setCustomOverride('maxRounds', this.value ? Math.min(10, Math.max(1, Math.round(Number(this.value)))) : undefined)" />
                      </div>
                    `
                        : ''
                    }
                    ${
                      customCaps?.allowsTestCommand
                        ? `
                      <div class="field-group">
                        <label class="field-label">临时测试命令（留空=按模板）</label>
                        <input type="text" class="input input-sm mono" placeholder="${escapeHtml(selectedCustomPipeline.defaultTestCommand || '例如：node --test')}" value="${escapeHtml(customOverridesObj.testCommand ?? '')}" oninput="window.appUI.setCustomOverride('testCommand', this.value)" />
                      </div>
                    `
                        : ''
                    }
                    <div class="field-group">
                      <label class="field-label">临时单步超时（分钟，留空=按模板）</label>
                      <input type="number" class="input input-sm" min="1" max="60" placeholder="${Math.round((selectedCustomPipeline.defaultTimeoutSec || state.settings.defaultTimeoutSec || 900) / 60)}" value="${customOverridesObj.timeoutMin ?? ''}" oninput="window.appUI.setCustomOverride('timeoutMin', this.value ? Math.max(1, Math.round(Number(this.value))) : undefined)" />
                    </div>
                    ${(selectedCustomPipeline.steps || [])
                      .map(
                        (st) => `
                      <div class="field-group">
                        <label class="field-label">节点「${escapeHtml(st.name)}」临时模型（留空=模板/成员默认）</label>
                        <input type="text" class="input input-sm mono" placeholder="${escapeHtml(st.modelOverride || '沿用默认模型')}" value="${escapeHtml((customOverridesObj.stepOverrides?.[st.id]?.modelOverride) || '')}" oninput="window.appUI.setCustomStepOverride(${jsArg(st.id)}, 'modelOverride', this.value)" />
                      </div>
                    `
                      )
                      .join('')}
                  </div>
                `
                    : ''
                }
              `
          }
        </div>
      `
      : '';

    return `
      <div class="home-wrap">
        <div class="home-hero">
          <h2>今天想让 AI 团队完成什么？</h2>
        </div>

        <div class="composer-card">
          <textarea
            id="homePrompt"
            rows="3"
            class="composer-textarea"
            placeholder="${isReview ? '描述需要重点审查的范围或风险点，例如：检查安全边界、异常处理与并发逻辑。' : isGroupChatMode ? '输入想让她们聊的话题或开场白（可选，留空也可直接进群让她们自由开聊），例如：如果大家一起去海边度假会带什么？' : '用自然语言描述任务需求，例如：制作一个扫雷网页版，支持三档难度、首击安全与单元测试。'}"
            oninput="window.appUI.setDraft('prompt', this.value)"
          >${escapeHtml(d.prompt)}</textarea>

          ${
            d.prompt && d.prompt.trim()
              ? `<div style="display:flex;align-items:center;justify-content:flex-end;gap:10px;font-size:11.5px;margin-top:-6px;" class="subtle">
                  <span>草稿已自动保存</span>
                  <button class="link-btn" style="font-size:11.5px;" onclick="window.appUI.clearHomeDraft()">清空</button>
                </div>`
              : ''
          }

          <!-- File Context Chips -->
          ${
            d.showFilesInput || d.contextFiles.length > 0
              ? `
            <div style="display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${d.contextFiles
                  .map(
                    (f, idx) => `
                  <span class="badge badge-muted">
                    ${icon('fileText', 'svg-icon-sm')}
                    <span class="mono">${escapeHtml(f)}</span>
                    <button onclick="window.appUI.removeContextFile(${idx})" style="margin-left:2px;" title="移除">${icon('x', 'svg-icon-sm')}</button>
                  </span>
                `
                  )
                  .join('')}
              </div>
              <div style="display:flex;gap:8px;">
                <input id="contextFileInput" type="text" class="input input-sm" style="flex:1;" placeholder="输入项目相对路径或绝对路径（如 src/game.js），回车添加" onkeydown="if(event.key==='Enter'){event.preventDefault();window.appUI.addContextFile();}" />
                <button type="button" data-folder-pick-btn class="btn btn-secondary btn-sm" onclick="window.appUI.openContextFilePicker()">选择文档</button>
                <button class="btn btn-secondary btn-sm" onclick="window.appUI.addContextFile()">添加</button>
              </div>
            </div>
          `
              : ''
          }

          <!-- Workspace Directory Selector (Hidden in AI Group Chat mode) -->
          ${isGroupChatMode ? '' : `<div class="workspace-picker-card">
            <div class="workspace-picker-row">
              <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;flex-wrap:wrap;">
                <span style="color:var(--primary);display:flex;">${icon('folderOpen', 'svg-icon-sm')}</span>
                <span class="muted" style="flex-shrink:0;">${isReview ? '审查目录：' : '保存位置：'}</span>
                <select id="workspaceSelect" class="select select-sm" style="max-width:240px;" onchange="window.appUI.handleWorkspaceModeSelect(this.value)" aria-label="选择工作目录">
                  <option value="auto" ${currentSelectVal === 'auto' ? 'selected' : ''}>自动创建独立工作目录</option>
                  ${
                    activeProjectsList.length > 0
                      ? `<optgroup label="已绑定项目">${activeProjectsList
                          .map(
                            (p) =>
                              `<option value="proj:${escapeHtml(p.id)}" ${currentSelectVal === `proj:${p.id}` ? 'selected' : ''}>${escapeHtml(p.name)}</option>`
                          )
                          .join('')}</optgroup>`
                      : ''
                  }
                  ${
                    extraFavDirs.length > 0
                      ? `<optgroup label="收藏目录">${extraFavDirs
                          .map(
                            (dir) =>
                              `<option value="dir:${escapeHtml(dir)}" ${currentSelectVal === `dir:${dir}` ? 'selected' : ''}>★ ${escapeHtml(dir.split(/[\\/]/).pop() || dir)}</option>`
                          )
                          .join('')}</optgroup>`
                      : ''
                  }
                  ${
                    extraRecentDirs.length > 0
                      ? `<optgroup label="最近使用目录">${extraRecentDirs
                          .map(
                            (dir) =>
                              `<option value="dir:${escapeHtml(dir)}" ${currentSelectVal === `dir:${dir}` ? 'selected' : ''}>最近：${escapeHtml(dir.split(/[\\/]/).pop() || dir)}</option>`
                          )
                          .join('')}</optgroup>`
                      : ''
                  }
                  ${
                    currentSelectVal.startsWith('dir:') &&
                    !extraFavDirs.some((f) => `dir:${f}` === currentSelectVal) &&
                    !extraRecentDirs.some((r) => `dir:${r}` === currentSelectVal)
                      ? `<option value="${escapeHtml(currentSelectVal)}" selected>已选目录：${escapeHtml(d.projectName)}</option>`
                      : ''
                  }
                </select>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <button type="button" id="pickDirBtn" data-folder-pick-btn class="btn btn-secondary btn-xs" onclick="window.appUI.openHomeFolderPicker()">选择目录</button>
                <button type="button" id="browseDirBtn" class="btn btn-ghost btn-xs" onclick="window.appUI.openBuiltinFolderPicker('select')" title="使用应用内置目录浏览弹窗">内置浏览</button>
                <button type="button" id="newDirBtn" class="btn btn-secondary btn-xs" onclick="window.appUI.openNewProjectModal()">新建目录</button>
                <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.toggleDirectPathInput()">粘贴路径</button>
                ${
                  d.workspaceMode === 'selected' && d.workspacePath
                    ? `
                  <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.openLocalFolder(${jsArg(d.workspacePath)})">打开目录</button>
                  <button type="button" class="btn ${isFavCurrent ? 'btn-primary' : 'btn-ghost'} btn-xs" onclick="window.appUI.toggleFavoriteDir(${jsArg(d.workspacePath)})" title="${isFavCurrent ? '取消收藏目录' : '收藏常用目录'}">${isFavCurrent ? '★ 已收藏' : '☆ 收藏'}</button>
                `
                    : ''
                }
              </div>
            </div>

            ${
              state.showDirectPathInput
                ? `
              <div style="display:flex;gap:6px;align-items:center;">
                <input id="directWorkspaceInput" type="text" class="input input-sm mono" style="flex:1;" value="${escapeHtml(d.workspacePath || '')}" placeholder="输入或粘贴本机绝对路径，例如 I:\\workspaces\\my-project" onkeydown="if(event.key==='Enter'){event.preventDefault();window.appUI.applyDirectWorkspacePath();}" />
                <button type="button" class="btn btn-primary btn-xs" onclick="window.appUI.applyDirectWorkspacePath()">确定路径</button>
              </div>
            `
                : ''
            }

            <div class="workspace-path-line">
              <div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1;">
                <span style="flex-shrink:0;">实际路径：</span>
                <span class="workspace-path-text" title="${escapeHtml(saveLocationText)}">${escapeHtml(saveLocationText)}</span>
                ${
                  d.workspacePath
                    ? `<button type="button" class="btn btn-ghost btn-xs" onclick="window.appUI.copyText(${jsArg(d.workspacePath)}, '已复制项目路径')" title="复制路径">${icon('copy', 'svg-icon-sm')}</button>`
                    : ''
                }
              </div>
              ${
                d.workspaceMode === 'selected' && d.workspacePath && state.pathStatus
                  ? `<span class="badge ${state.pathStatus.ok ? 'badge-success' : state.pathStatus.writable ? 'badge-warning' : 'badge-error'}" style="font-size:11px;" title="${escapeHtml(state.pathStatus.message)}">${escapeHtml(state.pathStatus.ok ? '路径存在且可写' : state.pathStatus.message)}</span>`
                  : ''
              }
            </div>
          </div>`}

          ${
            !isGroupChatMode && matchedProject
              ? `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px;margin-top:-4px;">
              <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;" class="muted">
                <input type="checkbox" ${state.attachProjectContext ? 'checked' : ''} onchange="window.appUI.toggleAttachProjectContext(this.checked)" />
                <span>${matchedProjHasContext ? `自动附加「${escapeHtml(matchedProject.name)}」项目上下文（已按项目隔离）` : `已绑定项目「${escapeHtml(matchedProject.name)}」（暂未填写项目上下文）`}</span>
              </label>
              <button class="link-btn" style="font-size:12px;" onclick="window.appUI.openProjectContextModal(${jsArg(matchedProject.id)})">编辑项目上下文</button>
            </div>
          `
              : ''
          }

          <!-- Compact Single-Row Collaboration Mode Selector -->
          <div style="display:flex;flex-direction:column;gap:6px;">
            <div class="mode-pills-row">
              ${modes
                .map(
                  (m) => `
                <button class="mode-pill-btn ${m.cls || ''} ${d.collabMode === m.id ? 'active' : ''}" onclick="window.appUI.setCollabMode('${m.id}')">
                  <span class="truncate">${m.name}</span>
                </button>
              `
                )
                .join('')}
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;" class="muted">
              <span>${escapeHtml(activeModeObj.desc)}</span>
              <button class="link-btn" style="flex-shrink:0;" onclick="window.appUI.navigate('workflows')">工作流模板</button>
            </div>
          </div>

          ${customPanelHtml}

          ${
            isGroupChatMode
              ? `
            <div class="home-gc-panel" id="homeGroupChatPanel">
              <div class="home-gc-head">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong style="font-size:13.5px;">添加 AI 成员加入群聊</strong>
                  <span class="badge ${selectedChatMembers.length >= 2 ? 'badge-primary' : 'badge-warning'}" id="homeGroupChatCountBadge">已选 ${selectedChatMembers.length} 位</span>
                  <span class="subtle" style="font-size:12px;">无轮次限制，进群后可随时插话或暂停</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <select id="homeGroupChatVibe" class="select select-sm" style="width:auto;" aria-label="群聊氛围" onchange="window.appUI.setHomeGroupChatVibe(this.value)">
                    <option value="casual" ${(d.groupChatVibe || 'casual') === 'casual' ? 'selected' : ''}>轻松闲聊</option>
                    <option value="roleplay" ${d.groupChatVibe === 'roleplay' ? 'selected' : ''}>性格扮演</option>
                    <option value="debate" ${d.groupChatVibe === 'debate' ? 'selected' : ''}>脑洞辩论</option>
                    <option value="teahouse" ${d.groupChatVibe === 'teahouse' ? 'selected' : ''}>摸鱼茶话会</option>
                  </select>
                  <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.selectAllHomeGroupChatMembers()">全选</button>
                  <button type="button" class="link-btn" style="font-size:12px;" onclick="window.appUI.navigate('chat')">已有群聊</button>
                </div>
              </div>
              ${
                state.agents.length < 2
                  ? `<div class="muted" style="font-size:12.5px;">当前可用 AI 成员不足 2 位，请先前往 <button type="button" class="link-btn" onclick="window.appUI.navigate('team')">AI 团队</button> 添加成员。</div>`
                  : `<div class="home-gc-members-grid">
                      ${state.agents
                        .map((ag) => {
                          const isSel = selectedChatMemberSet.has(ag.id);
                          const av = window.aiAvatars
                            ? window.aiAvatars.renderAvatarHtml(ag, { size: 28, interactive: false })
                            : `<span class="chat-avatar" style="background:${escapeHtml(ag.color || '#3b82f6')};width:28px;height:28px;font-size:11px;">${escapeHtml(agentMonogram(ag))}</span>`;
                          return `
                            <button
                              type="button"
                              class="home-gc-member-chip ${isSel ? 'selected' : ''}"
                              data-gc-member-id="${escapeHtml(ag.id)}"
                              onclick="window.appUI.toggleHomeGroupChatMember(${jsArg(ag.id)})"
                            >
                              ${av}
                              <span class="home-gc-member-meta">
                                <strong class="truncate">${escapeHtml(ag.name)}</strong>
                                <span class="subtle truncate">${escapeHtml(window.aiAvatars?.getGroupChatIdentityLabel?.(ag) || '群成员')}</span>
                              </span>
                              <span class="home-gc-member-flag">${isSel ? '✓ 已加入' : '+ 加入'}</span>
                            </button>
                          `;
                        })
                        .join('')}
                    </div>`
              }
            </div>
          `
              : ''
          }

          <!-- Dynamic Read-Only Code Review Scope & Honest Capability Check -->
          ${
            isReview
              ? `
            <div class="review-scope-box" style="${reviewBlocked ? 'border-color:rgba(239,68,68,0.5);background:var(--error-soft);' : ''}">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                <span style="font-weight:650;color:${reviewBlocked ? 'var(--error)' : 'var(--purple)'};display:inline-flex;align-items:center;gap:6px;">
                  ${icon(reviewBlocked ? 'alertTriangle' : 'shield', 'svg-icon-sm')}
                  ${
                    reviewBlocked
                      ? '当前所选成员不具备强制只读沙箱保护，无法发起纯只读审查，请改选支持只读保护的成员'
                      : reviewerRo?.capability === 'sandbox'
                        ? `已启用强制只读沙箱保护，严禁修改项目文件${isPro ? ' (--sandbox read-only)' : ''}`
                        : '纯文本通道审查（该成员无本地磁盘写入权限，不会修改项目文件）'
                  }
                </span>
              </div>
              <div class="scope-pills">
                <label class="scope-pill ${d.reviewScope === 'project' ? 'active' : ''}">
                  <input type="radio" name="reviewScope" value="project" ${d.reviewScope === 'project' ? 'checked' : ''} onchange="window.appUI.setDraft('reviewScope', 'project', true)" />
                  <span>整个项目</span>
                </label>
                <label class="scope-pill ${d.reviewScope === 'files' ? 'active' : ''}">
                  <input type="radio" name="reviewScope" value="files" ${d.reviewScope === 'files' ? 'checked' : ''} onchange="window.appUI.setDraft('reviewScope', 'files', true)" />
                  <span>指定文件</span>
                </label>
                <label class="scope-pill ${d.reviewScope === 'git' ? 'active' : ''}">
                  <input type="radio" name="reviewScope" value="git" ${d.reviewScope === 'git' ? 'checked' : ''} onchange="window.appUI.setDraft('reviewScope', 'git', true)" />
                  <span>未提交变更</span>
                </label>
              </div>
              ${
                d.workspaceMode === 'auto' && !d.workspacePath
                  ? `<div id="reviewMissingDirHint" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:6px;padding:6px 8px;border-radius:var(--radius-sm);background:var(--surface-2);border:1px solid var(--border);font-size:12px;">
                      <span class="muted">只读代码审查需先选定一个本机已有项目目录</span>
                      <button type="button" id="reviewPickDirBtn" data-folder-pick-btn class="btn btn-secondary btn-xs" onclick="window.appUI.openHomeFolderPicker()">选择目录</button>
                    </div>`
                  : ''
              }
              ${
                d.reviewScope === 'files'
                  ? `<div style="display:flex;gap:8px;align-items:center;">
                      <input type="text" class="input input-sm" style="flex:1;" placeholder="输入文件路径，逗号分隔，例如：src/auth.ts, src/server.ts" value="${escapeHtml(d.reviewFilesText)}" oninput="window.appUI.setDraft('reviewFilesText', this.value)" />
                      <button type="button" id="reviewPickFilesBtn" data-folder-pick-btn class="btn btn-secondary btn-sm" onclick="window.appUI.openReviewFilePicker()">${icon('paperclip', 'svg-icon-sm')}<span>选择文件</span></button>
                    </div>`
                  : ''
              }
            </div>
          `
              : ''
          }

          <!-- Composer Footer (AI Roles + Visual Round Chips + Advanced Settings + Launch CTA) -->
          <div class="composer-footer">
            <div class="composer-controls">
              ${
                isGroupChatMode
                  ? ''
                  : `<button type="button" id="pickContextFilesBtn" data-folder-pick-btn class="btn btn-secondary btn-sm" onclick="window.appUI.openContextFilePicker()">
                      ${icon('paperclip', 'svg-icon-sm')}<span>添加文件</span>
                    </button>`
              }
              ${isCustom || isGroupChatMode ? '' : roleBarHtml}
              ${isCustom || isGroupChatMode ? '' : roundChipsHtml}
              ${
                isCustom || isGroupChatMode
                  ? ''
                  : `<button class="btn btn-secondary btn-sm" onclick="window.appUI.toggleAdvanced()">
                      ${icon('sliders', 'svg-icon-sm')}<span>更多设置</span>
                    </button>`
              }
            </div>

            <button
              id="startTaskBtn"
              class="btn btn-primary"
              ${isGroupChatMode ? (selectedChatMembers.length < 2 ? 'disabled title="请至少选择 2 位 AI 成员加入群聊"' : '') : reviewBlocked || (isCustom && !selectedCustomPipeline) ? 'disabled title="请先确保所选工作流有效且满足权限要求"' : ''}
              onclick="window.appUI.launchTask()"
            >
              ${icon(isGroupChatMode ? 'messageCircle' : 'play', 'svg-icon-sm')}
              <span>${isGroupChatMode ? '开启 AI 群聊' : isReview ? '开始只读审查' : isCustom ? '按工作流开始' : '开始任务'}</span>
            </button>
          </div>

          ${
            !isCustom && roundSummaryLine
              ? `<div class="round-summary-banner" id="roundSummaryBanner">${escapeHtml(roundSummaryLine)}</div>`
              : ''
          }

          <!-- Collapsible Advanced Parameters (Hides Dev Rework Controls on Read-Only / Single-AI!) -->
          ${
            !isCustom && !isGroupChatMode && d.showAdvanced
              ? `
            <div class="advanced-grid">
              <div class="field-group">
                <label class="field-label">自动化测试命令（可选）</label>
                <input type="text" class="input input-sm mono" value="${escapeHtml(d.testCommand)}" placeholder="例如：node --test 或 npm test" oninput="window.appUI.setDraft('testCommand', this.value)" />
              </div>
              <div class="field-group">
                <label class="field-label">单步超时（分钟）</label>
                <input type="number" class="input input-sm" min="1" max="60" value="${d.timeoutMin}" oninput="window.appUI.setDraft('timeoutMin', Number(this.value) || 15)" />
              </div>
              ${
                d.collabMode === 'auto_dev_audit'
                  ? `
                <div class="field-group">
                  <label class="field-label">最大开发轮次（1–10，含首次）</label>
                  <input type="number" class="input input-sm" min="1" max="10" value="${safeDevRounds}" onchange="window.appUI.setDevRounds(this.value, true)" />
                </div>
              `
                  : `<div class="field-group">
                      <label class="field-label">协作模式说明</label>
                      <div class="muted" style="font-size:12px;padding-top:6px;">当前模式为单次执行，无需设置开发返工轮次。</div>
                    </div>`
              }

              ${
                d.collabMode === 'auto_dev_audit'
                  ? `
                <div style="grid-column: 1 / -1; padding-top:8px; border-top:1px solid var(--border); display:flex; flex-direction:column; gap:10px;">
                  <label style="display:inline-flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;">
                    <input type="checkbox" ${d.finalFixByAuditor ? 'checked' : ''} onchange="window.appUI.setFinalFixByAuditor(this.checked)" />
                    <span><strong>自动接管收尾（默认开启）</strong>：开发返工达到轮次上限仍未通过时，自动由审计官临时接管修复并独立复审</span>
                  </label>
                  ${
                    d.finalFixByAuditor
                      ? `
                    <div style="display:grid;grid-template-columns:1fr 2fr;gap:10px;">
                      <div class="field-group">
                        <label class="field-label">额外收尾轮次上限（1–5）</label>
                        <input type="number" class="input input-sm" min="1" max="5" value="${safeFinalRounds}" onchange="window.appUI.setFinalFixMaxRounds(this.value, true)" />
                      </div>
                      <div class="field-group">
                        <label class="field-label">独立最终复审成员（默认使用原审计官的新独立只读会话）</label>
                        <select class="select select-sm" onchange="window.appUI.setFinalReviewer(this.value)">
                          <option value="" ${!d.finalReviewerId ? 'selected' : ''}>默认：原审计官（新建独立只读会话）</option>
                          ${readOnlyCapAgents
                            .map(
                              (a) =>
                                `<option value="${escapeHtml(a.id)}" ${d.finalReviewerId === a.id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`
                            )
                            .join('')}
                        </select>
                      </div>
                    </div>
                  `
                      : ''
                  }
                </div>
              `
                  : ''
              }

              <div style="grid-column: 1 / -1; display:flex; align-items:center; gap:16px; font-size:12.5px;" class="muted">
                <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
                  <input type="checkbox" ${d.includeGitDiff ? 'checked' : ''} onchange="window.appUI.setDraft('includeGitDiff', this.checked)" />
                  <span>每轮审计前自动对比项目文件变更快照</span>
                </label>
              </div>
            </div>
          `
              : ''
          }
        </div>

        <!-- Compact Quick Starter Examples -->
        <div class="quick-prompts">
          <button class="quick-prompt-chip" onclick="window.appUI.fillExample('制作一个扫雷网页版，支持初级/中级/高级难度、首次点击安全、右键插旗和核心逻辑单元测试。', 'auto_dev_audit')">扫雷网页版</button>
          <button class="quick-prompt-chip" onclick="window.appUI.fillExample('对当前项目进行全面只读代码审查，重点排查安全漏洞、边界条件和错误处理缺失。', 'code_review')">项目只读审查</button>
          <button class="quick-prompt-chip" onclick="window.appUI.fillExample('大家来聊聊：如果 AI 们一起去海边度假，各自会带什么奇怪的东西？', 'roundtable')">AI 群聊话题</button>
        </div>
      </div>
    `;
  }

  // ------------------------------------------------------------------------
  // 9. Page 2: 独立任务详情 & AI 群聊协作页
  // ------------------------------------------------------------------------
  function buildDynamicStages(run) {
    const caps = getRunCapsClient(run);
    const mode = run.collabMode || (caps.purpose === 'code_review' ? 'code_review' : caps.purpose === 'roundtable' ? 'roundtable' : caps.purpose === 'single_ai' ? 'single_ai' : 'auto_dev_audit');
    const st = run.status;
    const step = run.currentStepId;
    const hasTests = Boolean(run.testCommand || run.roundSnapshots?.some((s) => s.testCommand));

    if (mode === 'custom_workflow' && Array.isArray(run.pipelineSnapshot?.steps) && run.pipelineSnapshot.steps.length > 0) {
      const snapSteps = run.pipelineSnapshot.steps;
      const curIdx = snapSteps.findIndex((s) => s.id === step);
      const hasFinalization =
        step === 'auditor-fix' ||
        step === 'final-audit' ||
        (run.finalFixRound || 0) > 0 ||
        (run.finalizationHistory && run.finalizationHistory.length > 0);
      const fixRoundLabel = run.finalFixRound
        ? `审计官接管修复（${run.finalFixRound}/${run.finalFixMaxRounds || 2}）`
        : '审计官接管修复';
      const stages = [
        { id: 'init', label: '需求接收', status: 'done' },
        ...snapSteps.map((sp, i) => {
          let sStatus = 'pending';
          if (st === 'completed') {
            sStatus = 'done';
          } else if (hasFinalization) {
            sStatus = 'done';
          } else if (curIdx >= 0) {
            if (i < curIdx) sStatus = 'done';
            else if (i === curIdx) {
              sStatus =
                st === 'failed' || st === 'review_failed' || st === 'aborted'
                  ? 'failed'
                  : st === 'paused'
                    ? 'paused'
                    : 'active';
            }
          } else if (i === 0) {
            sStatus = st === 'failed' ? 'failed' : 'active';
          }
          return { id: sp.id, label: sp.name || sp.id, status: sStatus };
        }),
        ...(hasFinalization
          ? [
              {
                id: 'auditor-fix',
                label: fixRoundLabel,
                status:
                  st === 'completed' || step === 'final-audit'
                    ? 'done'
                    : step === 'auditor-fix'
                      ? st === 'failed' || st === 'aborted'
                        ? 'failed'
                        : st === 'paused'
                          ? 'paused'
                          : 'active'
                      : 'done',
              },
              {
                id: 'final-audit',
                label: '独立最终复审',
                status:
                  st === 'completed'
                    ? 'done'
                    : step === 'final-audit'
                      ? st === 'failed' || st === 'review_failed' || st === 'aborted'
                        ? 'failed'
                        : st === 'paused'
                          ? 'paused'
                          : 'active'
                      : 'pending',
              },
            ]
          : []),
        { id: 'done', label: caps.readOnly ? '输出审查报告' : '成果交付', status: st === 'completed' ? 'done' : 'pending' },
      ];
      return stages;
    }

    if (mode === 'code_review' || caps.readOnly) {
      const stages = [
        { id: 'init', label: '需求接收', status: 'done' },
        { id: 'collect', label: '只读范围采集', status: 'done' },
        { id: 'readonly-review', label: 'AI 只读审查', status: 'pending' },
        { id: 'done', label: '输出审查报告', status: 'pending' },
      ];
      if (st === 'completed') {
        stages[2].status = 'done';
        stages[3].status = 'done';
      } else if (st === 'failed' || st === 'aborted') {
        stages[2].status = 'failed';
      } else if (st === 'paused') {
        stages[2].status = 'paused';
      } else {
        stages[2].status = 'active';
      }
      return stages;
    }

    if (mode === 'single_ai') {
      const stages = [
        { id: 'init', label: '需求接收', status: 'done' },
        { id: 'relay', label: '单 AI 执行', status: 'pending' },
        { id: 'done', label: '成果输出', status: 'pending' },
      ];
      if (st === 'completed') {
        stages[1].status = 'done';
        stages[2].status = 'done';
      } else if (st === 'failed' || st === 'aborted') {
        stages[1].status = 'failed';
      } else if (st === 'paused') {
        stages[1].status = 'paused';
      } else {
        stages[1].status = 'active';
      }
      return stages;
    }

    if (mode === 'roundtable') {
      const stages = [
        { id: 'init', label: '议题提出', status: 'done' },
        { id: 'turn-a', label: 'AI 观点阐述', status: 'pending' },
        { id: 'turn-b', label: 'AI 互评总结', status: 'pending' },
        { id: 'done', label: '形成结论', status: 'pending' },
      ];
      if (st === 'completed') {
        stages[1].status = 'done';
        stages[2].status = 'done';
        stages[3].status = 'done';
      } else if (step === 'turn-a') {
        stages[1].status = st === 'failed' || st === 'aborted' ? 'failed' : st === 'paused' ? 'paused' : 'active';
      } else {
        stages[1].status = 'done';
        stages[2].status = st === 'failed' || st === 'review_failed' || st === 'aborted' ? 'failed' : st === 'paused' ? 'paused' : 'active';
      }
      return stages;
    }

    // Default: auto_dev_audit (需求接收 → AI 开发 → 自动测试 → AI 审计 → [审计官接管修复 → 独立最终复审] → 成果交付)
    const hasFinalization =
      step === 'auditor-fix' ||
      step === 'final-audit' ||
      (run.finalFixRound || 0) > 0 ||
      (run.finalizationHistory && run.finalizationHistory.length > 0);
    const fixRoundLabel = run.finalFixRound
      ? `审计官接管修复（${run.finalFixRound}/${run.finalFixMaxRounds || 2}）`
      : '审计官接管修复';
    const stages = [
      { id: 'init', label: '需求接收', status: 'done' },
      { id: 'implement', label: 'AI 开发', status: 'pending' },
      { id: 'test', label: hasTests ? '自动测试' : '变更对比', status: 'pending' },
      { id: 'audit', label: 'AI 审计', status: 'pending' },
      ...(hasFinalization
        ? [
            { id: 'auditor-fix', label: fixRoundLabel, status: 'pending' },
            { id: 'final-audit', label: '独立最终复审', status: 'pending' },
          ]
        : []),
      { id: 'done', label: '成果交付', status: 'pending' },
    ];

    if (st === 'completed') {
      stages.forEach((s) => (s.status = 'done'));
    } else if (step === 'auditor-fix' && hasFinalization) {
      stages[1].status = 'done';
      stages[2].status = 'done';
      stages[3].status = 'done';
      stages[4].status =
        st === 'failed' || st === 'aborted' ? 'failed' : st === 'paused' ? 'paused' : 'active';
    } else if (step === 'final-audit' && hasFinalization) {
      stages[1].status = 'done';
      stages[2].status = 'done';
      stages[3].status = 'done';
      stages[4].status = 'done';
      stages[5].status =
        st === 'failed' || st === 'review_failed' || st === 'aborted'
          ? 'failed'
          : st === 'paused'
            ? 'paused'
            : 'active';
    } else if (step === 'implement') {
      stages[1].status = st === 'failed' || st === 'aborted' ? 'failed' : st === 'paused' ? 'paused' : 'active';
    } else if (step === 'audit') {
      stages[1].status = 'done';
      stages[2].status = 'done';
      stages[3].status =
        st === 'failed' || st === 'review_failed' || st === 'aborted'
          ? 'failed'
          : st === 'paused'
            ? 'paused'
            : 'active';
    } else {
      stages[1].status = st === 'failed' ? 'failed' : 'active';
    }
    return stages;
  }

  let liveProgressTicker = null;

  const LIVE_PHASE_META = {
    sending: { label: '正在发送请求', badge: 'badge-primary', dot: 'dot-primary' },
    waiting_first_token: { label: '等待首个响应', badge: 'badge-warning', dot: 'dot-warning' },
    streaming: { label: '正在接收', badge: 'badge-primary', dot: 'dot-primary' },
    tool_running: { label: '执行工具', badge: 'badge-purple', dot: 'dot-primary' },
    completed: { label: '已完成', badge: 'badge-success', dot: 'dot-success' },
    failed: { label: '失败', badge: 'badge-danger', dot: 'dot-danger' },
    aborted: { label: '已中止', badge: 'badge-muted', dot: 'dot-muted' },
  };

  function getLiveProgressElapsedText(run, progress) {
    const isTerminal =
      progress && ['completed', 'failed', 'aborted'].includes(progress.phase);
    const startRaw = progress?.startedAt || run?.createdAt || '';
    const startMs = Date.parse(startRaw);
    if (!Number.isFinite(startMs)) return '0 秒';
    const endMs = isTerminal
      ? Date.parse(progress?.updatedAt || run?.updatedAt || '') || Date.now()
      : Date.now();
    return formatDuration(Math.max(0, endMs - startMs));
  }

  function buildLiveProgressInnerHtml(run, progress) {
    const isRunActive =
      run && (run.status === 'running' || run.status === 'paused' || run.status === 'waiting_input');
    if (!progress && !isRunActive) return '';

    const effective = progress || {
      runId: run.id,
      round: run.round || 1,
      agentName: '执行成员',
      phase: run.status === 'paused' ? 'waiting_first_token' : 'sending',
      streaming: false,
      startedAt: run.createdAt,
      updatedAt: run.updatedAt || run.createdAt,
      lastEventText: '任务已启动，正在等待 AI 执行动态...',
    };
    const meta = LIVE_PHASE_META[effective.phase] || LIVE_PHASE_META.sending;
    const elapsedText = getLiveProgressElapsedText(run, progress);
    const isActivePhase =
      !['completed', 'failed', 'aborted'].includes(effective.phase) && isRunActive;
    const streamBadge = progress
      ? progress.streaming
        ? '<span class="badge badge-primary live-chip">流式 SSE</span>'
        : '<span class="badge badge-muted live-chip">非流式响应</span>'
      : '';
    const roundChip = `<span class="badge badge-muted live-chip">第 ${Number(effective.round || run.round || 1)} 轮${
      effective.toolRound ? ` · 工具第 ${Number(effective.toolRound)} 轮` : ''
    }</span>`;
    const memberLabel = effective.agentName || getAgent(effective.agentId)?.name || 'AI 成员';
    const summaryText = effective.reasoningSummary ? String(effective.reasoningSummary).trim() : '';
    const isExpanded = state.runReasoningExpanded.has(run.id);
    const previewText = effective.answerPreview ? String(effective.answerPreview) : '';

    return `
      <div class="live-progress-card ${isActivePhase ? 'is-active' : ''}">
        <div class="live-progress-header">
          <div class="live-progress-title-row">
            <span class="badge ${meta.badge} live-phase-badge"><span class="dot ${meta.dot}"></span>${escapeHtml(meta.label)}</span>
            <strong class="live-progress-member">${escapeHtml(memberLabel)}</strong>
            ${roundChip}
            ${streamBadge}
          </div>
          <span class="live-progress-elapsed" id="runLiveElapsed">${icon('clock', 'svg-icon-sm')}<span>${isActivePhase ? '已等待 / 耗时 ' : '耗时 '}${escapeHtml(elapsedText)}</span></span>
        </div>
        <div class="live-progress-event">${escapeHtml(effective.lastEventText || '等待上游返回...')}</div>
        ${
          effective.toolActivity
            ? `<div class="live-progress-tool">${icon('wrench', 'svg-icon-sm')}<span>${escapeHtml(effective.toolActivity)}</span></div>`
            : ''
        }
        ${
          summaryText
            ? `<details id="runReasoningSummaryDetails" class="live-reasoning-details" ${isExpanded ? 'open' : ''} ontoggle="window.appUI.toggleReasoningSummary(${jsArg(run.id)}, this.open)">
                <summary>可公开思考摘要（由上游服务显式提供）</summary>
                <div class="live-reasoning-body">${escapeHtml(summaryText)}</div>
              </details>`
            : isActivePhase && progress
              ? `<div class="live-reasoning-hint">上游未提供可公开的思考摘要，当前仅展示真实执行事件与耗时。</div>`
              : ''
        }
        ${
          previewText && isActivePhase
            ? `<div class="live-answer-preview">
                <div class="live-answer-preview-label">实时输出预览</div>
                <pre class="live-answer-preview-body">${escapeHtml(previewText)}</pre>
              </div>`
            : ''
        }
      </div>
    `;
  }

  function buildActivityListInnerHtml(run) {
    const activities = extractFriendlyActivities(run.logs, state.runRoundFilter);
    const isActive =
      run.status === 'running' || run.status === 'paused' || run.status === 'waiting_input';
    if (activities.length > 0) {
      return activities
        .slice(-8)
        .map((a) => {
          const ag = getAgent(a.agentId);
          return `
            <div class="activity-item">
              <span class="activity-item-left">
                <span class="dot dot-primary"></span>
                <span class="truncate"><strong>${escapeHtml(ag?.name || (a.agentId === 'hub' ? '系统' : a.agentId))}</strong>：${escapeHtml(a.text)}</span>
              </span>
              <span class="subtle" style="font-size:11.5px;flex-shrink:0;">${escapeHtml(formatRelativeTime(a.timestamp))}</span>
            </div>
          `;
        })
        .join('');
    }
    return `<div class="subtle" style="font-size:12.5px;">${
      isActive
        ? '任务已启动，正在等待 AI 执行动态...'
        : '该任务记录未包含细粒度执行事件（已完整保留协作消息与状态）。'
    }</div>`;
  }

  function refreshReplayPanel(runId) {
    const panel = document.getElementById('runReplayPanel');
    if (!panel || !window.runReplayUI) return;
    const run = state.runs.find((r) => r.id === runId);
    if (!run) return;
    panel.innerHTML = window.runReplayUI.renderPanel(run, state.liveNodeStatusByRun.get(runId));
  }

  function patchRunLiveProgressPanel(runId) {
    if (state.route.page !== 'run' || state.route.id !== runId) return;
    const panel = document.getElementById('runLiveProgressPanel');
    if (!panel) return;
    const run = getRunById(runId);
    if (!run) return;
    const progress = state.liveProgressByRun.get(runId) || null;
    const nextHtml = buildLiveProgressInnerHtml(run, progress);
    panel.innerHTML = nextHtml;
  }

  function patchRunActivityListOnly(run) {
    if (!run || state.route.page !== 'run' || state.route.id !== run.id) return;
    const listEl = document.getElementById('runActivityList');
    if (!listEl) {
      renderCurrentPage();
      return;
    }
    listEl.innerHTML = buildActivityListInnerHtml(run);
  }

  function stopLiveProgressTicker() {
    if (liveProgressTicker) {
      clearInterval(liveProgressTicker);
      liveProgressTicker = null;
    }
  }

  function ensureLiveProgressTicker() {
    if (state.route.page !== 'run' || !state.route.id) {
      stopLiveProgressTicker();
      return;
    }
    const run = getRunById(state.route.id);
    const progress = state.liveProgressByRun.get(state.route.id);
    const isRunActive =
      run && (run.status === 'running' || run.status === 'paused' || run.status === 'waiting_input');
    const isProgressActive =
      progress && !['completed', 'failed', 'aborted'].includes(progress.phase);
    if (!isRunActive && !isProgressActive) {
      stopLiveProgressTicker();
      return;
    }
    if (liveProgressTicker) return;
    liveProgressTicker = setInterval(() => {
      if (state.route.page !== 'run' || !state.route.id) {
        stopLiveProgressTicker();
        return;
      }
      const activeRun = getRunById(state.route.id);
      const activeProg = state.liveProgressByRun.get(state.route.id) || null;
      const stillActive =
        activeRun &&
        (activeRun.status === 'running' ||
          activeRun.status === 'paused' ||
          activeRun.status === 'waiting_input');
      if (!stillActive && (!activeProg || ['completed', 'failed', 'aborted'].includes(activeProg.phase))) {
        stopLiveProgressTicker();
        return;
      }
      const elapsedEl = document.getElementById('runLiveElapsed');
      if (elapsedEl && activeRun) {
        const span = elapsedEl.querySelector('span');
        const text = `已等待 / 耗时 ${getLiveProgressElapsedText(activeRun, activeProg)}`;
        if (span) span.textContent = text;
        else elapsedEl.textContent = text;
      }
    }, 1000);
  }

  async function hydrateRunLiveProgress(runId) {
    if (!runId) return;
    try {
      const data = await api(`/api/runs/${encodeURIComponent(runId)}`);
      if (data?.run) {
        const idx = state.runs.findIndex((r) => r.id === data.run.id);
        if (idx >= 0) state.runs[idx] = data.run;
        else state.runs.unshift(data.run);
      }
      if (data?.liveProgress && data.liveProgress.runId) {
        state.liveProgressByRun.set(data.liveProgress.runId, data.liveProgress);
      }
      if (state.route.page === 'run' && state.route.id === runId) {
        patchRunLiveProgressPanel(runId);
        const run = getRunById(runId);
        if (run) patchRunActivityListOnly(run);
        ensureLiveProgressTicker();
      }
    } catch {
      // ignore transient error
    }
  }

  function extractFriendlyActivities(logs, roundFilter) {
    const isPro = state.uiMode === 'pro';
    const out = [];
    for (const log of logs || []) {
      if (roundFilter !== 'all' && Number(log.round) !== Number(roundFilter)) continue;
      const raw = (log.text || '').trim();
      if (!raw) continue;
      let text = null;
      if (/^\[dsh\]\s*启动:/.test(raw)) text = isPro ? '已启动 DeepSeek 原生 CLI 执行任务' : 'DeepSeek 已开始开发实现';
      else if (/^\[dsh\]\s*调用工具:\s*(.+)$/.test(raw)) {
        const tool = raw.replace(/^\[dsh\]\s*调用工具:\s*/, '').trim().toLowerCase();
        if (/write|edit|patch|create/.test(tool)) text = '正在编写或修改项目文件';
        else if (/read|glob|grep|find|ls|list/.test(tool)) text = '正在读取并分析项目文件';
        else if (/pwsh|bash|shell|exec|terminal|run/.test(tool)) text = '正在工作区运行检查命令';
        else if (/todo/.test(tool)) text = '正在更新执行清单';
        else text = isPro ? `正在调用工具：${tool}` : '正在处理项目文件';
      } else if (/^\[codex\]\s*启动:/.test(raw)) {
        text = raw.includes('read-only') ? 'Codex 已在只读保护环境下开始检查代码' : 'Codex 已开始修复代码';
      } else if (/^\[codex\]\s*命令检查:\s*(.+)$/.test(raw)) {
        text = isPro
          ? `正在只读检查：${raw.replace(/^\[codex\]\s*命令检查:\s*/, '').slice(0, 72)}`
          : '正在检查项目代码与测试情况';
      } else if (/^\[API\]\s*/.test(raw)) {
        text = raw.replace(/^\[API\]\s*/, '');
      } else if (/^\[API 文件工具/.test(raw)) {
        text = raw.replace(/^\[API 文件工具(?:\s*·\s*([^\]]+))?\]\s*/, (_, r) =>
          r ? `${r} · ` : '文件工具：'
        );
      } else if (/^\[证据采集\]/.test(raw)) {
        text = raw.replace(/^\[证据采集\]\s*/, '');
      } else if (/^\[测试结果\]/.test(raw)) {
        const m = raw.match(/exit=(\d+)/);
        const code = m ? Number(m[1]) : 0;
        text = code === 0 ? '自动化测试执行通过' : isPro ? `自动化测试未通过 (exit=${code})` : '自动化测试未通过';
      } else if (/^\[格式重试\]/.test(raw)) {
        text = raw.replace(/^\[格式重试\]\s*/, '');
      } else if (/^\[审计官收尾\]/.test(raw)) {
        text = raw.replace(/^\[审计官收尾\]\s*/, '');
      } else if (/^\[收尾复审\]/.test(raw)) {
        text = raw.replace(/^\[收尾复审\]\s*/, '');
      } else if (/^\[门禁拦截\]/.test(raw)) {
        text = raw.replace(/^\[门禁拦截\]\s*/, '');
      }
      if (text) {
        out.push({
          id: log.id,
          agentId: log.agentId,
          round: log.round,
          text,
          timestamp: log.timestamp,
        });
      }
    }
    return out;
  }

  function renderRunView(runId) {
    const run = getRunById(runId);
    if (!run) {
      return `
        <div class="page-container">
          <div class="card" style="text-align:center;padding:40px 20px;">
            <p class="muted">未找到任务记录（${escapeHtml(runId || '空')}）。</p>
            <button class="btn btn-primary" onclick="window.appUI.navigate('home')">返回工作台新建任务</button>
          </div>
        </div>
      `;
    }

    const meta = runStatusMeta(run);
    const createdMs = Date.parse(run.createdAt || '');
    const endMs =
      run.status === 'running' || run.status === 'paused' || run.status === 'waiting_input'
        ? Date.now()
        : Date.parse(run.updatedAt || run.createdAt || '');
    const elapsedText = formatDuration(Math.max(0, endMs - createdMs));

    const currentStepId = run.currentStepId;
    const stepPhase = run.continuationState?.stepPhase;
    const snap = run.pipelineSnapshot;
    const findFrozenForStep = () => {
      if (!snap) return null;
      const findAuditBinding = () =>
        (snap.agentBindings || []).find((b) =>
          (snap.steps || []).some((s) => s.id === b.stepId && s.stepType === 'audit')
        );
      if (currentStepId === 'final-audit') return snap.finalReviewerBinding || findAuditBinding();
      if (currentStepId === 'auditor-fix') return findAuditBinding();
      return (snap.agentBindings || []).find((b) => b.stepId === currentStepId) || null;
    };
    const sameStepExec = [...(run.nodeExecutions || [])]
      .reverse()
      .find((e) => e.stepId === currentStepId && e.round === run.round && e.agentId);
    const sameStepDispatch = [...(run.messages || [])]
      .reverse()
      .find(
        (m) =>
          m.role === 'system' &&
          m.metadata?.kind === 'dispatch' &&
          m.toAgentId &&
          m.stepId === currentStepId &&
          m.round === run.round
      );
    const frozenStepBinding = findFrozenForStep();
    const currentStepMeta = (snap?.steps || []).find((s) => s.id === currentStepId);
    const isCurrentHumanGate = currentStepMeta?.stepType === 'human_gate';
    const currentAgentId = isCurrentHumanGate
      ? ''
      : (run.errorInfo?.failedAgentId) ||
        (run.lastFailure?.stepId === currentStepId && run.lastFailure?.round === run.round
          ? run.lastFailure?.agentId
          : '') ||
        (stepPhase === 'preparing'
          ? frozenStepBinding?.agentId || currentStepMeta?.agentId || ''
          : sameStepExec?.agentId ||
            sameStepDispatch?.toAgentId ||
            frozenStepBinding?.agentId ||
            currentStepMeta?.agentId ||
            '');
    const currentAgent = currentAgentId ? getAgent(currentAgentId) : null;
    const currentActorLabel = isCurrentHumanGate ? '人工确认' : currentAgent?.name || currentAgentId;

    const stages = buildDynamicStages(run);
    const stageStateLabel = {
      done: '已完成',
      active: '执行中',
      failed: run.status === 'review_failed' ? '审计未通过' : run.status === 'aborted' ? '已中止' : '失败',
      paused: '已暂停',
      pending: '等待中',
    };

    const roundNums = Array.from(
      new Set([
        ...(run.messages || []).map((m) => m.round).filter((n) => n > 0),
        run.round || 1,
      ])
    ).sort((a, b) => a - b);

    const errInfo = run.errorInfo;
    const isFailedState = run.status === 'failed' || run.status === 'review_failed' || run.status === 'aborted';

    // Pending manual tasks for this run (preserves clipboard_relay / folder_bridge / web_bridge / mcp!)
    const pendingForRun = state.pendingTasks.filter((t) => t.runId === run.id);

    // Filter messages by round
    const visibleMessages = (run.messages || []).filter((m) => {
      if (state.runRoundFilter !== 'all' && Number(m.round) !== Number(state.runRoundFilter)) {
        return false;
      }
      return true;
    });

    const activities = extractFriendlyActivities(run.logs, state.runRoundFilter);
    const isActive = run.status === 'running' || run.status === 'paused' || run.status === 'waiting_input';

    return `
      <div class="run-page">
        <!-- TOP TASK METADATA + VISUAL STEPPER -->
        <div class="card run-meta-card">
          <div class="run-meta-top">
            <div style="min-width:0;flex:1;">
              <div class="run-title-row">
                <h2 class="run-title">${escapeHtml(run.title || run.pipelineName)}</h2>
                <span class="badge ${meta.badge}"><span class="dot ${meta.dot}"></span>${escapeHtml(meta.label)}</span>
                ${
                  run.pipelineSnapshot
                    ? `<span class="badge badge-muted" title="任务启动时已冻结工作流配置快照，后续修改或删除模板不影响此任务">模板：${escapeHtml(run.pipelineName)} v${run.pipelineVersion || run.pipelineSnapshot.pipelineVersion || 1}</span>`
                    : `<span class="badge badge-muted" title="此任务创建于 P2.0 快照冻结机制之前">历史兼容模式</span>`
                }
                ${getRunCapsClient(run).readOnly ? `<span class="badge badge-purple">${icon('shield', 'svg-icon-sm')}只读模式</span>` : ''}
                ${run.round > 1 ? `<span class="badge badge-muted">已返工 ${run.round - 1} 次</span>` : ''}
                <button class="icon-btn" title="重命名任务" onclick="window.appUI.openRenameRunModal(${jsArg(run.id)})">${icon('edit', 'svg-icon-sm')}</button>
              </div>
              <div class="meta-strip" style="margin-top:8px;">
                <span class="meta-item">${icon('folder', 'svg-icon-sm')}<span>${escapeHtml(run.workspaceDir || '未指定独立项目目录')}</span></span>
                <span class="meta-item">${icon('users', 'svg-icon-sm')}<span>当前成员：${escapeHtml(currentActorLabel || '未指定')}</span></span>
                <span class="meta-item">${icon('refresh', 'svg-icon-sm')}<span>第 ${run.round || 1} / ${run.maxRounds || 1} 轮</span></span>
                <span class="meta-item">${icon('clock', 'svg-icon-sm')}<span>累计耗时：${escapeHtml(elapsedText)}</span></span>
                <span class="meta-item"><span>最后活动：${escapeHtml(formatRelativeTime(run.updatedAt))}</span></span>
              </div>
            </div>

            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              ${
                run.status === 'completed'
                  ? `<button class="btn btn-primary btn-sm" onclick="window.appUI.navigate('delivery', ${jsArg(run.id)})">${icon('package', 'svg-icon-sm')}<span>查看成果交付</span></button>`
                  : ''
              }
              <a class="btn btn-secondary btn-sm" href="/api/runs/${encodeURIComponent(run.id)}/export" download="${escapeHtml(run.id)}.md">${icon('download', 'svg-icon-sm')}<span>导出报告</span></a>
            </div>
          </div>

          <!-- Dynamic Visual Progress Stepper (Zero Fake Percentages) -->
          <div class="stage-stepper" aria-label="任务执行阶段">
            ${stages
              .map((s, idx) => {
                const icName =
                  s.status === 'done'
                    ? 'checkCircle'
                    : s.status === 'failed'
                      ? 'alertCircle'
                      : s.status === 'paused'
                        ? 'pause'
                        : s.status === 'active'
                          ? 'zap'
                          : 'clock';
                return `
                  <span class="stage-node ${s.status}">
                    ${icon(icName, 'svg-icon-sm')}
                    <span>${escapeHtml(s.label)}</span>
                    <span style="opacity:0.8;font-size:11.5px;">· ${stageStateLabel[s.status]}</span>
                  </span>
                  ${idx < stages.length - 1 ? `<span class="stage-arrow">${icon('chevronRight', 'svg-icon-sm')}</span>` : ''}
                `;
              })
              .join('')}
          </div>

          ${
            Array.isArray(run.loopAlerts) && run.loopAlerts.length > 0
              ? `
            <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px;">
              ${run.loopAlerts
                .map(
                  (al) => `
                <div class="loop-alert-banner ${al.severity === 'error' ? 'error' : ''}" role="alert">
                  ${icon('alertTriangle', 'svg-icon-sm')}
                  <div style="flex:1;min-width:0;">
                    <strong>防死循环提醒（第 ${al.round || run.round || 1} 轮）：</strong>
                    <span>${escapeHtml(al.message)}</span>
                  </div>
                  ${
                    isActive
                      ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                          <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.roundControlAction(${jsArg(run.id)}, 'stop_after_round')">本轮后停止</button>
                          <button type="button" class="btn btn-primary btn-xs" onclick="window.appUI.roundControlAction(${jsArg(run.id)}, 'skip_to_manual')">进入人工验收</button>
                        </div>`
                      : ''
                  }
                </div>
              `
                )
                .join('')}
            </div>
          `
              : ''
          }

          ${
            (() => {
              const runCaps = getRunCapsClient(run);
              if (!runCaps.supportsRoundControl) return '';
              const isFinalPhase =
                run.currentStepId === 'auditor-fix' || run.currentStepId === 'final-audit';
              const finalRoundsDone = Array.isArray(run.finalizationHistory) ? run.finalizationHistory.length : 0;
              const finalMax = run.finalFixMaxRounds || 0;
              const batchCount = run.finalFixBatchCount || (finalRoundsDone > 0 ? 1 : 0);
              const batchExecuted = run.finalFixBatchExecuted ?? (batchCount === 1 ? finalRoundsDone : 0);
              const activeFixDisplay = isFinalPhase
                ? Math.max(run.finalFixRound || 1, run.status === 'running' ? batchExecuted + 1 : batchExecuted)
                : finalRoundsDone;
              const endStatusLabel =
                run.status === 'completed'
                  ? '已完成'
                  : run.status === 'aborted'
                    ? '已中止'
                    : '等待人工处理';
              const finalStatusText =
                run.status === 'running' && isFinalPhase
                  ? batchCount > 1
                    ? `本次接管 ${activeFixDisplay}/${finalMax} 轮（累计 ${finalRoundsDone} 轮，进行中）`
                    : `第 ${activeFixDisplay} / ${finalMax} 轮（进行中）`
                  : run.status === 'paused' && isFinalPhase
                    ? `已暂停（本次收尾 ${activeFixDisplay}/${finalMax} 轮）`
                    : !isActive && finalRoundsDone > 0
                      ? batchCount > 1
                        ? `本次接管 ${batchExecuted}/${finalMax} 轮，累计修复 ${finalRoundsDone} 轮，${endStatusLabel}`
                        : run.finalFixBatchCount === 1
                          ? `自动收尾 ${batchExecuted}/${finalMax} 轮，${endStatusLabel}`
                          : `累计修复 ${finalRoundsDone} 轮，${endStatusLabel}`
                      : !run.finalFixByAuditor || finalMax <= 0
                        ? '未开启'
                        : finalRoundsDone > 0
                          ? `累计已修复 ${finalRoundsDone} 轮`
                          : `尚未开始，最多 ${finalMax} 轮`;
              const nextStageText =
                run.status === 'completed'
                  ? '已完成交付'
                  : run.status === 'aborted'
                    ? '已中止'
                    : run.status === 'review_failed'
                      ? '等待人工处理或接管'
                      : run.status === 'paused'
                        ? '等待人工点击继续后恢复'
                        : run.skipToManualReview
                          ? '本轮完成后跳过后续自动循环，进入人工验收'
                          : run.stopAfterCurrentRound
                            ? isFinalPhase
                              ? '本轮收尾复审完成后停止自动收尾'
                              : '本轮审计完成后停止自动循环'
                            : run.triggerAuditorFixRequested
                              ? '本轮审计未通过后转由审计官接管收尾'
                              : isFinalPhase
                                ? run.currentStepId === 'auditor-fix'
                                  ? '独立只读最终复审'
                                  : '根据复审结果交付或下一轮收尾'
                                : run.currentStepId === 'implement' || run.currentStepId === 'turn-a'
                                  ? '下一环节检查/互评'
                                  : run.currentStepId === 'audit' || run.currentStepId === 'turn-b'
                                    ? '根据结论交付或下一轮返工'
                                    : '继续执行';
              const activeStage = stages.find((s) => s.status === 'active') || stages.find((s) => s.status === 'paused');
              const currentStatusHint =
                run.status === 'review_failed'
                  ? '等待人工处理'
                  : stageStateLabel[activeStage?.status] || meta.label;
              return `
                <div class="run-round-control-bar">
                  <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;font-size:12.5px;">
                    <span><strong>${runCaps.purpose === 'roundtable' ? '圆桌轮次' : '常规开发'}：</strong>第 ${run.round || 1} / ${run.maxRounds || 1} 轮</span>
                    ${runCaps.supportsAutoFinalFix ? `<span><strong>自动收尾：</strong>${escapeHtml(finalStatusText)}</span>` : ''}
                    <span><strong>当前执行：</strong>${escapeHtml(currentActorLabel || '未指定')}（${escapeHtml(currentStatusHint)}）</span>
                    <span><strong>下一阶段：</strong>${escapeHtml(nextStageText)}</span>
                    ${run.stopAfterCurrentRound ? `<span class="badge badge-warning">已设定本轮后停止</span>` : ''}
                    ${run.skipToManualReview ? `<span class="badge badge-warning">待进入人工验收</span>` : ''}
                    ${run.triggerAuditorFixRequested ? `<span class="badge badge-primary">已设定本轮后审计官接管</span>` : ''}
                  </div>
                  ${
                    isActive || run.status === 'review_failed'
                      ? `
                    <div style="display:flex;flex-wrap:wrap;gap:6px;">
                      <button type="button" class="btn btn-secondary btn-xs" ${isFinalPhase || (run.maxRounds || 1) >= 10 ? 'disabled' : ''} title="${isFinalPhase ? '当前已进入审计官收尾阶段，请使用“调整轮次”修改收尾上限' : '追加 1 轮返工上限'}" onclick="window.appUI.roundControlAction(${jsArg(run.id)}, 'add_round')">+ 追加一轮</button>
                      <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.openSetRoundsModal(${jsArg(run.id)})">调整轮次</button>
                      ${
                        isActive
                          ? `
                        <button type="button" class="btn btn-secondary btn-xs" ${run.stopAfterCurrentRound ? 'disabled' : ''} onclick="window.appUI.roundControlAction(${jsArg(run.id)}, 'stop_after_round')">${run.stopAfterCurrentRound ? '✓ 已设定本轮后停止' : '本轮后停止'}</button>
                        <button type="button" class="btn btn-secondary btn-xs" ${run.skipToManualReview ? 'disabled' : ''} onclick="window.appUI.roundControlAction(${jsArg(run.id)}, 'skip_to_manual')">${run.skipToManualReview ? '✓ 已设定进入人工验收' : '跳过返工进入人工验收'}</button>
                        ${
                          runCaps.supportsAutoFinalFix
                            ? `<button type="button" class="btn btn-primary btn-xs" ${isFinalPhase || run.triggerAuditorFixRequested ? 'disabled' : ''} title="${isFinalPhase ? '当前已处于审计官收尾阶段' : '当前步骤与本轮审计未通过后自动转入审计官接管收尾'}" onclick="window.appUI.roundControlAction(${jsArg(run.id)}, 'trigger_auditor_fix')">${run.triggerAuditorFixRequested ? '✓ 已设定本轮后接管' : '本轮后审计官接管'}</button>`
                            : ''
                        }
                      `
                          : runCaps.supportsAutoFinalFix
                            ? `<button type="button" class="btn btn-primary btn-xs" onclick="window.appUI.roundControlAction(${jsArg(run.id)}, 'trigger_auditor_fix')">审计官接管修复</button>`
                            : ''
                      }
                    </div>
                  `
                      : ''
                  }
                </div>
              `;
            })()
          }

          ${
            roundNums.length > 1
              ? `
            <div class="round-tabs">
              <span class="muted" style="font-size:12px;">轮次筛选：</span>
              <button class="round-tab ${state.runRoundFilter === 'all' ? 'active' : ''}" onclick="window.appUI.setRunRoundFilter('all')">全部轮次</button>
              ${roundNums
                .map(
                  (rn) => `
                <button class="round-tab ${String(state.runRoundFilter) === String(rn) ? 'active' : ''}" onclick="window.appUI.setRunRoundFilter(${rn})">第 ${rn} 轮${rn > 1 ? '（返工）' : ''}</button>
              `
                )
                .join('')}
            </div>
          `
              : ''
          }
        </div>

        <!-- DEDICATED FINALIZATION PHASE RECORDS -->
        ${
          Array.isArray(run.finalizationHistory) && run.finalizationHistory.length > 0
            ? `
          <div class="finalization-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:14px;display:inline-flex;align-items:center;gap:6px;">
                ${icon('wrench', 'svg-icon-sm')}
                ${
                  (run.finalFixBatchCount || 0) > 1
                    ? `自动收尾接管记录（本次接管 ${run.finalFixBatchExecuted ?? 0}/${run.finalFixMaxRounds || 1} 轮 · 累计修复 ${run.finalizationHistory.length} 轮）`
                    : run.finalFixBatchCount === 1
                      ? `自动收尾接管记录（已完成 ${run.finalFixBatchExecuted ?? run.finalizationHistory.length}/${run.finalFixMaxRounds || 2} 轮收尾）`
                      : `自动收尾接管记录（累计已修复 ${run.finalizationHistory.length} 轮）`
                }
              </strong>
              <span class="badge ${run.status === 'completed' && !run.forceApproved ? 'badge-success' : 'badge-warning'}">
                ${run.status === 'completed' && !run.forceApproved ? '独立复审通过' : isActive ? '收尾进行中' : '等待人工处理'}
              </span>
            </div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${run.finalizationHistory
                .map(
                  (fh) => `
                <div class="card-subtle" style="display:flex;flex-direction:column;gap:4px;font-size:13px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                    <strong>${fh.batchIndex && fh.batchIndex > 1 ? `第 ${fh.batchIndex} 次接管 · ` : ''}收尾第 ${fh.fixRound}/${fh.maxFixRounds} 轮：${escapeHtml(fh.fixerAgentName)} 修复 → ${escapeHtml(fh.reviewerAgentName)} 独立只读复审</strong>
                    <div style="display:flex;gap:6px;align-items:center;">
                      <span class="badge ${fh.testCommand ? (fh.testExitCode === 0 ? 'badge-success' : 'badge-error') : 'badge-muted'}">
                        ${fh.testCommand ? (fh.testExitCode === 0 ? '测试通过' : '测试未通过') : '未执行自动化测试'}
                      </span>
                      <span class="badge ${fh.gatePassed ? 'badge-success' : 'badge-warning'}">
                        ${fh.gatePassed ? '复审与门禁通过' : '未通过'}
                      </span>
                    </div>
                  </div>
                  ${fh.gateReason ? `<div class="muted" style="font-size:12.5px;">未通过原因：${escapeHtml(fh.gateReason)}</div>` : ''}
                  <div class="subtle" style="font-size:12px;">本次收尾涉及变更文件：${fh.changedFiles?.length || 0} 个 · ${escapeHtml(formatRelativeTime(fh.timestamp))}</div>
                </div>
              `
                )
                .join('')}
            </div>
          </div>
        `
            : ''
        }

        <!-- ERROR DIAGNOSIS & RECOVERY PANEL (2 Primary Actions + More Operations Menu) -->
        ${
          isFailedState && errInfo
            ? (() => {
                const isPro = state.uiMode === 'pro';
                const wsInfo = state.workspaceCache.get(run.id);
                let primaryActionHtml = '';
                if (run.status === 'review_failed') {
                  const snapAudit = (run.pipelineSnapshot?.agentBindings || []).find((b) =>
                    (run.pipelineSnapshot?.steps || []).some((s) => s.id === b.stepId && s.stepType === 'audit')
                  );
                  const lastAuditAgentId =
                    snapAudit?.agentId ||
                    [...(run.messages || [])].reverse().find((m) => m.role === 'audit')?.fromAgentId ||
                    run.roleAssignments?.auditor ||
                    state.settings?.defaultRoles?.auditor ||
                    '';
                  const auditorAgentObj = lastAuditAgentId ? getAgent(lastAuditAgentId) : null;
                  const auditorName = auditorAgentObj?.name || snapAudit?.agentName || '审计官';
                  const remainingRounds = Math.max(0, (run.maxRounds || 1) - (run.round || 1));
                  const atMaxCap = (run.maxRounds || 1) >= 10 && remainingRounds === 0;
                  const continueBtnLabel =
                    remainingRounds > 0
                      ? `按原上限继续（剩余 ${remainingRounds} 轮）`
                      : atMaxCap
                        ? '已达 10 轮上限'
                        : '追加 1 轮并继续';
                  const isBusy = state.takeoverBusyRunId === run.id;
                  const canAutoFinalFix = getRunCapsClient(run).supportsAutoFinalFix;
                  const needsApiWriteGrant = Boolean(
                    canAutoFinalFix &&
                      run.workspaceDir &&
                      auditorAgentObj &&
                      auditorAgentObj.adapter === 'api' &&
                      !auditorAgentObj.config?.allowWorkspaceWrite
                  );
                  primaryActionHtml = `
                    <div class="recovery-actions" style="align-items:center;">
                      ${
                        canAutoFinalFix
                          ? `<button class="btn btn-primary btn-sm" ${isBusy ? 'disabled' : ''} onclick="window.appUI.takeoverAuditorFix(${jsArg(run.id)})">${icon('wrench', 'svg-icon-sm')}<span>审计官接管修复（${escapeHtml(auditorName)}）</span></button>`
                          : ''
                      }
                      ${
                        atMaxCap
                          ? `<button class="btn ${canAutoFinalFix ? 'btn-secondary' : 'btn-primary'} btn-sm" onclick="window.appUI.continueFromRun(${jsArg(run.id)}, 'modify')">${icon('plus', 'svg-icon-sm')}<span>基于当前成果发起新任务</span></button>`
                          : `<button class="btn ${canAutoFinalFix ? 'btn-secondary' : 'btn-primary'} btn-sm" ${isBusy ? 'disabled' : ''} onclick="window.appUI.takeoverExtraRound(${jsArg(run.id)})">${icon('refresh', 'svg-icon-sm')}<span>${continueBtnLabel}</span></button>`
                      }
                      <details class="more-dropdown">
                        <summary class="btn btn-secondary btn-sm">更多操作 ▾</summary>
                        <div class="more-menu-panel">
                          ${wsInfo?.previewUrl ? `<a class="more-menu-item" href="${escapeHtml(wsInfo.previewUrl)}" target="_blank" rel="noopener">${icon('eye', 'svg-icon-sm')}<span>预览当前网页成果</span></a>` : ''}
                          ${run.workspaceDir ? `<button class="more-menu-item" onclick="window.appUI.openLocalFolder(${jsArg(run.workspaceDir)})">${icon('folderOpen', 'svg-icon-sm')}<span>打开项目文件夹</span></button>` : ''}
                          <button class="more-menu-item" onclick="window.appUI.handleRecoveryAction(${jsArg(run.id)}, 'edit_requirement')">${icon('edit', 'svg-icon-sm')}<span>编辑原始需求</span></button>
                          <button class="more-menu-item" onclick="window.appUI.handleRecoveryAction(${jsArg(run.id)}, 'switch_agent')">${icon('users', 'svg-icon-sm')}<span>更换执行成员</span></button>
                          <button class="more-menu-item" onclick="window.appUI.handleRecoveryAction(${jsArg(run.id)}, 'view_logs')">${icon('terminal', 'svg-icon-sm')}<span>查看执行日志</span></button>
                          <button class="more-menu-item danger" onclick="window.appUI.openForceApproveModal(${jsArg(run.id)})">${icon('alertTriangle', 'svg-icon-sm')}<span>人工强制放行并交付</span></button>
                        </div>
                      </details>
                    </div>
                    ${
                      needsApiWriteGrant
                        ? `<div class="muted" style="font-size:12px;margin-top:6px;">成员「${escapeHtml(auditorName)}」为 API 通道且默认关闭本地写入权限；点击「审计官接管修复」可弹窗手动授权，或前往「AI 团队 → 编辑配置」开启。</div>`
                        : ''
                    }
                  `;
                } else {
                  const topTwo = errInfo.recoveryActions.slice(0, 2);
                  const restActions = errInfo.recoveryActions.slice(2);
                  primaryActionHtml = `
                    <div class="recovery-actions" style="align-items:center;">
                      ${topTwo
                        .map(
                          (act, i) => `
                        <button
                          class="btn ${i === 0 ? 'btn-primary' : 'btn-secondary'} btn-sm"
                          onclick="window.appUI.handleRecoveryAction(${jsArg(run.id)}, ${jsArg(act.id)})"
                        >${escapeHtml(act.label)}</button>
                      `
                        )
                        .join('')}
                      ${
                        restActions.length > 0
                          ? `
                        <details class="more-dropdown">
                          <summary class="btn btn-secondary btn-sm">更多操作 ▾</summary>
                          <div class="more-menu-panel">
                            ${restActions
                              .map(
                                (act) => `
                              <button class="more-menu-item" onclick="window.appUI.handleRecoveryAction(${jsArg(run.id)}, ${jsArg(act.id)})">${escapeHtml(act.label)}</button>
                            `
                              )
                              .join('')}
                          </div>
                        </details>
                      `
                          : ''
                      }
                    </div>
                  `;
                }

                return `
          <div class="error-card">
            <div class="error-card-banner">
              <div class="error-card-icon">${icon('alertTriangle')}</div>
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
                  <span class="badge badge-error">${escapeHtml(errInfo.categoryLabel)}</span>
                  ${isPro ? `<span class="muted mono" style="font-size:11.5px;">${escapeHtml(run.id)}</span>` : ''}
                </div>
                <h3 class="error-card-title">${escapeHtml(errInfo.title)}</h3>
                <p class="error-card-summary">${escapeHtml(errInfo.summary)}</p>
              </div>
            </div>

            <div class="error-card-body">
              <div class="error-facts">
                <div class="fact-box">
                  <div class="fact-label">停止阶段</div>
                  <div class="fact-val">${escapeHtml(errInfo.failedStageLabel)}</div>
                </div>
                <div class="fact-box">
                  <div class="fact-label">已用时间</div>
                  <div class="fact-val">${escapeHtml(errInfo.elapsedText)}</div>
                </div>
                <div class="fact-box">
                  <div class="fact-label">执行成员</div>
                  <div class="fact-val">${escapeHtml(errInfo.failedAgentName || '未记录')}</div>
                </div>
              </div>

              <div class="muted" style="font-size:13.5px;">${escapeHtml(errInfo.detail)}</div>

              ${primaryActionHtml}

              ${
                errInfo.rawError
                  ? isPro
                    ? `
                      <details class="collapsible-tech" open>
                        <summary>原始技术报错信息</summary>
                        <pre class="code-block">${escapeHtml(errInfo.rawError)}</pre>
                      </details>
                    `
                    : `<div style="font-size:12px;" class="subtle"><button class="link-btn" onclick="window.appUI.setUiMode('pro')">切换到专业模式查看底层报错详情</button></div>`
                  : ''
              }
            </div>
          </div>
        `;
              })()
            : ''
        }

        <!-- P2.1-C: UNIFIED EDGE HANDOFF STRIP (shared-file protocol) -->
        ${
          Array.isArray(run.handoffs) && run.handoffs.length > 0
            ? (() => {
                const statusBadge = {
                  waiting_client: 'badge-warning',
                  ready: 'badge-warning',
                  working: 'badge-primary',
                  submitted: 'badge-primary',
                  passed: 'badge-success',
                  returned: 'badge-warning',
                  blocked: 'badge-error',
                  quota_exhausted: 'badge-error',
                  failed: 'badge-error',
                };
                const statusText = {
                  waiting_client: '待接单',
                  ready: '已就绪',
                  working: '处理中',
                  submitted: '已回传',
                  passed: '已通过',
                  returned: '已退回',
                  blocked: '已阻塞',
                  quota_exhausted: '额度耗尽',
                  failed: '失败',
                };
                const selHo = state.selectedHandoffId
                  ? run.handoffs.find((h) => h.handoffId === state.selectedHandoffId)
                  : null;
                return `
                  <div class="card handoff-strip-card" data-handoff-strip="true">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                      <strong style="font-size:12.5px;">连线交接记录（共享文件接力协议 · 共 ${run.handoffs.length} 次）</strong>
                      ${
                        run.relayBoardPath
                          ? `<button type="button" class="btn btn-ghost btn-xs" onclick="window.appUI.copyText(${jsArg(run.relayBoardPath)}, '已复制协作板路径')">${icon('copy', 'svg-icon-sm')}<span>复制 协作.md 路径</span></button>`
                          : ''
                      }
                    </div>
                    <div class="handoff-strip-row">
                      ${run.handoffs
                        .slice(-12)
                        .map((ho) => {
                          const fromLabel = ho.fromStepId === '__start__' ? '开始' : ho.fromStepId || '上游';
                          const toLabel = ho.toStepId === '__end__' ? '结束' : ho.toStepId || ho.toAgentId || '下游';
                          const isReject = ho.edgeKind === 'reject' || ho.status === 'returned';
                          const isSel = selHo && selHo.handoffId === ho.handoffId;
                          return `
                            <button type="button" class="handoff-chip ${isReject ? 'reject' : ''}" style="${isSel ? 'border-color:var(--primary);' : ''}" onclick="window.appUI.toggleHandoffDetail(${jsArg(ho.handoffId)})">
                              <span>${escapeHtml(fromLabel)} → ${escapeHtml(toLabel)}</span>
                              <span class="subtle">r${ho.rev ?? 1}</span>
                              <span class="badge ${statusBadge[ho.status] || 'badge-muted'}" style="font-size:10.5px;">${escapeHtml(statusText[ho.status] || ho.status)}</span>
                            </button>
                          `;
                        })
                        .join('')}
                    </div>
                    ${
                      selHo
                        ? `
                      <div class="card-subtle" style="font-size:12px;display:flex;flex-direction:column;gap:4px;">
                        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
                          <span class="mono"><strong>${escapeHtml(selHo.handoffId)}</strong> · rev ${selHo.rev ?? 1} · 第 ${selHo.round || run.round || 1} 轮</span>
                          <span>目标成员：<strong>${escapeHtml(getAgent(selHo.toAgentId)?.name || selHo.toAgentId || '未指定')}</strong></span>
                          <span>最近联系：${escapeHtml(selHo.lastContactAt ? formatRelativeTime(selHo.lastContactAt) : '尚未联系')}</span>
                        </div>
                        ${selHo.deliverableDigest ? `<div class="mono subtle">摘要：${escapeHtml(selHo.deliverableDigest)}</div>` : ''}
                        ${Array.isArray(selHo.deliverablePaths) && selHo.deliverablePaths.length > 0 ? `<div class="muted">交付物：${escapeHtml(selHo.deliverablePaths.join('、'))}</div>` : ''}
                        ${selHo.reviewFeedback ? `<div class="muted">交接/复验意见：${escapeHtml(selHo.reviewFeedback.slice(0, 300))}</div>` : ''}
                        ${selHo.boardFilePath || run.relayBoardPath ? `<div class="mono subtle truncate" title="${escapeHtml(selHo.boardFilePath || run.relayBoardPath)}">协作板：${escapeHtml(selHo.boardFilePath || run.relayBoardPath)}</div>` : ''}
                      </div>
                    `
                        : ''
                    }
                  </div>
                `;
              })()
            : ''
        }

        <!-- HUMAN GATE APPROVAL CARD (P2.1-B2: strictly waitingSource === 'human_gate') -->
        ${
          run.status === 'waiting_input' && run.waitingSource === 'human_gate' && run.humanGate
            ? (() => {
                const hg = run.humanGate;
                const basis = hg.artifactBasis || {};
                const changed = Array.isArray(basis.changedFiles) ? basis.changedFiles : [];
                const isVerifying = hg.status === 'decision_recorded';
                const isBusy = Boolean(state.humanGateBusyId === hg.gateId);
                const disableActions = isBusy || isVerifying;
                const remainingBudget = Math.max(0, (run.maxRounds || 1) - (run.round || 1));
                const testSummary = basis.lastTestCommand
                  ? `${basis.lastTestCommand}（退出码 ${basis.lastTestExitCode ?? '未知'}）`
                  : '未记录自动测试';
                const auditSummary = basis.lastAuditVerdict
                  ? `${basis.lastAuditVerdict}${basis.lastAuditExecutionId ? ` · ${basis.lastAuditExecutionId}` : ''}`
                  : '未记录 AI 审计结论';
                return `
                  <div class="card human-gate-card" data-human-gate-card="true" data-gate-id="${escapeHtml(hg.gateId)}">
                    <div class="human-gate-head">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <span class="badge badge-warning">${isVerifying ? '核验中' : '待人工确认'}</span>
                        <strong>${escapeHtml(hg.stepName || hg.stepId)}</strong>
                        <span class="muted" style="font-size:12px;">第 ${hg.round || run.round || 1} / ${run.maxRounds || 1} 轮（剩余可返工 ${remainingBudget} 轮）</span>
                      </div>
                      <span class="subtle mono" style="font-size:11.5px;">${escapeHtml(hg.gateId)}</span>
                    </div>
                    ${
                      isVerifying
                        ? `<div class="human-gate-banner info">已记录决定（${escapeHtml(hg.decision?.action || '')}），正在重新加锁并核验工作区成果摘要，请稍候...</div>`
                        : `<div class="human-gate-banner">已释放工作区目录锁等待人工确认；批准提交前将重新校验全部文件 SHA-256 摘要，如期间成果发生改动将自动作废旧批准。</div>`
                    }
                    <div class="human-gate-facts">
                      <div class="fact-box">
                        <div class="fact-label">变更文件</div>
                        <div class="fact-val">${changed.length} 个（快照共 ${basis.fileCount ?? 0} 项）</div>
                      </div>
                      <div class="fact-box">
                        <div class="fact-label">最近测试结果</div>
                        <div class="fact-val" style="font-size:12.5px;">${escapeHtml(testSummary)}</div>
                      </div>
                      <div class="fact-box">
                        <div class="fact-label">最近 AI 审计</div>
                        <div class="fact-val" style="font-size:12.5px;">${escapeHtml(auditSummary)}</div>
                      </div>
                    </div>
                    ${
                      changed.length > 0
                        ? `<details class="collapsible-tech"><summary>查看变更文件列表（${changed.length}）</summary><pre class="code-block">${escapeHtml(changed.slice(0, 60).join('\n'))}${changed.length > 60 ? `\n... 其余 ${changed.length - 60} 个文件` : ''}</pre></details>`
                        : ''
                    }
                    <div class="field-group" style="margin-top:4px;">
                      <label class="field-label" for="humanGateNote_${escapeHtml(hg.gateId)}">人工批注（可选）</label>
                      <textarea id="humanGateNote_${escapeHtml(hg.gateId)}" class="textarea" rows="3" placeholder="填写审核意见、批准说明或退回修改要求..." ${disableActions ? 'disabled' : ''}>${escapeHtml(hg.decision?.note || '')}</textarea>
                    </div>
                    <div class="human-gate-actions">
                      <button type="button" class="btn btn-primary btn-sm" data-gate-action="approve" ${disableActions ? 'disabled' : ''} onclick="window.appUI.submitHumanGateDecision(${jsArg(run.id)}, ${jsArg(hg.gateId)}, 'approve')">批准并继续</button>
                      ${
                        hg.hasRejectEdge
                          ? `<button type="button" class="btn btn-secondary btn-sm" data-gate-action="reject" ${disableActions ? 'disabled' : ''} onclick="window.appUI.submitHumanGateDecision(${jsArg(run.id)}, ${jsArg(hg.gateId)}, 'reject')">退回修改</button>`
                          : ''
                      }
                      <button type="button" class="btn btn-secondary btn-sm human-gate-abort-btn" data-gate-action="abort" ${isBusy ? 'disabled' : ''} onclick="window.appUI.submitHumanGateDecision(${jsArg(run.id)}, ${jsArg(hg.gateId)}, 'abort')">中止任务</button>
                    </div>
                  </div>
                `;
              })()
            : run.status === 'review_failed' &&
                run.humanGate &&
                (run.humanGate.status === 'invalidated' || run.humanGate.postCommitVerificationFailed)
              ? (() => {
                  const hg = run.humanGate;
                  const reason =
                    hg.postCommitVerificationFailed?.reason ||
                    hg.invalidatedReason ||
                    '工作区成果已发生变化或基线缺失，原批准依据已失效，禁止继续放行。';
                  const changed = hg.postCommitVerificationFailed?.changedFiles || [];
                  return `
                    <div class="card human-gate-card invalidated" data-human-gate-invalidated="true">
                      <div class="human-gate-head">
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                          <span class="badge badge-error">${hg.postCommitVerificationFailed ? '提交后复核阻断' : '门禁批准已作废'}</span>
                          <strong>${escapeHtml(hg.stepName || hg.stepId)}</strong>
                        </div>
                        <span class="subtle mono" style="font-size:11.5px;">${escapeHtml(hg.gateId)}</span>
                      </div>
                      <div class="human-gate-banner error">${escapeHtml(reason)}</div>
                      ${
                        changed.length > 0
                          ? `<details class="collapsible-tech"><summary>发生变化的路径（${changed.length}）</summary><pre class="code-block">${escapeHtml(changed.slice(0, 40).join('\n'))}</pre></details>`
                          : ''
                      }
                    </div>
                  `;
                })()
              : ''
        }

        <!-- P2.1-C: FILE RELAY WAITING CARD (strictly waitingSource === 'file_relay') -->
        ${
          run.status === 'waiting_input' && run.waitingSource === 'file_relay'
            ? (() => {
                const activeHo = [...(run.handoffs || [])]
                  .reverse()
                  .find((h) => ['waiting_client', 'ready', 'working', 'returned'].includes(h.status));
                const targetId = activeHo?.toAgentId || currentAgentId;
                const targetAgent = targetId ? getAgent(targetId) : null;
                const boardPath = activeHo?.boardFilePath || run.relayBoardPath || '';
                const hoStatusLabel =
                  activeHo?.status === 'working'
                    ? '处理中'
                    : activeHo?.status === 'returned'
                      ? '已退回待重做'
                      : '等待外部 AI 接单';
                return `
                  <div class="card file-relay-card" data-file-relay-card="true" data-handoff-id="${escapeHtml(activeHo?.handoffId || '')}">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <span class="badge badge-primary">${escapeHtml(hoStatusLabel)}</span>
                        <strong>共享文件接力：${escapeHtml(targetAgent?.name || targetId || '外部 AI 成员')}</strong>
                        ${activeHo ? `<span class="mono subtle" style="font-size:11.5px;">${escapeHtml(activeHo.handoffId)} · rev ${activeHo.rev ?? 1}</span>` : ''}
                      </div>
                      <span class="muted" style="font-size:12px;">最近联系：${escapeHtml(activeHo?.lastContactAt ? formatRelativeTime(activeHo.lastContactAt) : '尚未联系')}</span>
                    </div>
                    <div class="muted" style="font-size:12.5px;">外部客户端可通过 <code>--relay-cli</code>、REST API 或原子写入 <code>receipts/receipt-${escapeHtml(activeHo?.handoffId || '<id>')}.json</code> 接单并回传；离线不代表额度耗尽。</div>
                    ${boardPath ? `<div class="mono subtle truncate" style="font-size:11.5px;" title="${escapeHtml(boardPath)}">协作板路径：${escapeHtml(boardPath)}</div>` : ''}
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                      ${targetId ? `<button type="button" class="btn btn-primary btn-xs" onclick="window.appUI.copyRelayGuide(${jsArg(targetId)})">${icon('copy', 'svg-icon-sm')}<span>复制接入引导</span></button>` : ''}
                      ${boardPath ? `<button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.copyText(${jsArg(boardPath)}, '已复制协作板路径')">复制 协作.md 路径</button>` : ''}
                      <button type="button" class="btn btn-secondary btn-xs" style="color:var(--error);" onclick="window.appUI.runControl(${jsArg(run.id)}, 'abort')">中止任务</button>
                    </div>
                  </div>
                `;
              })()
            : ''
        }

        <!-- PENDING MANUAL / BRIDGE / CLIPBOARD TASK CARD (Preserves all 6+1 adapters) -->
        ${pendingForRun
          .filter((t) => !(t.adapter === 'file_relay' && run.waitingSource === 'file_relay'))
          .map((t) => {
            const target = getAgent(t.agentId);
            return `
              <div class="card" style="border-color:var(--warning);">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
                  <div>
                    <span class="badge badge-warning">等待人工/桥接回传</span>
                    <strong style="margin-left:8px;">目标成员：${escapeHtml(target?.name || t.agentId)}</strong>
                    <span class="muted" style="font-size:12px;margin-left:6px;">通道：${escapeHtml(t.adapter)}</span>
                  </div>
                  <button class="btn btn-secondary btn-xs" onclick="window.appUI.recopyPendingTask(${jsArg(t.id)})">${icon('copy', 'svg-icon-sm')}<span>复制提示词</span></button>
                </div>
                <textarea id="reply_${escapeHtml(t.id)}" class="textarea" rows="4" style="width:100%;" placeholder="将外部 AI 的回复粘贴到这里提交..."></textarea>
                <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px;flex-wrap:wrap;">
                  <button class="btn btn-secondary btn-sm" onclick="window.appUI.submitManualTask(${jsArg(t.id)}, 'REJECT')">标记 REJECT 提交</button>
                  <button class="btn btn-secondary btn-sm" onclick="window.appUI.submitManualTask(${jsArg(t.id)}, 'APPROVE')">标记 APPROVE 提交</button>
                  <button class="btn btn-primary btn-sm" onclick="window.appUI.submitManualTask(${jsArg(t.id)})">提交回复</button>
                </div>
              </div>
            `;
          })
          .join('')}

        <!-- REAL VERIFIABLE EXECUTION ACTIVITIES -->
        <div class="activity-feed">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span style="font-size:12.5px;font-weight:600;display:inline-flex;align-items:center;gap:6px;">
              ${icon('terminal', 'svg-icon-sm')}
              ${state.uiMode === 'pro' ? '实时可验证执行事件（来自真实 API / CLI 工具调用与系统事件）' : '实时执行进度与动态'}
            </span>
            <button class="link-btn" onclick="window.appUI.openInspectorTab(${state.uiMode === 'pro' ? "'terminal'" : "'progress'"})">${state.uiMode === 'pro' ? '查看完整日志' : '展开详情栏'}</button>
          </div>
          <div id="runLiveProgressPanel">${buildLiveProgressInnerHtml(run, state.liveProgressByRun.get(run.id) || null)}</div>
          <div id="runReplayPanel">${window.runReplayUI ? window.runReplayUI.renderPanel(run, state.liveNodeStatusByRun.get(run.id)) : ''}</div>
          <div id="runActivityList" class="activity-list">${buildActivityListInnerHtml(run)}</div>
        </div>

        <!-- AI GROUP CHAT STREAM -->
        <div class="chat-stream">
          ${visibleMessages
            .map((msg) => {
              if (msg.role === 'system' && msg.metadata?.kind === 'dispatch') {
                if (state.uiMode !== 'pro') return '';
                const target = getAgent(msg.toAgentId);
                return `
                  <details class="collapsible-tech">
                    <summary>已向 ${escapeHtml(target?.name || msg.toAgentId)} 下发第 ${msg.round} 轮任务（${escapeHtml(msg.metadata?.stepName || msg.stepId)}） · 点击展开完整提示词</summary>
                    <pre class="code-block">${escapeHtml(msg.content)}</pre>
                  </details>
                `;
              }

              const isUser = msg.role === 'user';
              const sender = isUser ? null : getAgent(msg.fromAgentId);
              const senderName = isUser ? '你' : msg.fromAgentId === 'hub' ? '质量门禁' : sender?.name || msg.fromAgentId;
              const senderRole = isUser ? '任务发起者' : msg.fromAgentId === 'hub' ? '自动验收校验' : sender?.role || (msg.role === 'audit' ? '代码审计员' : 'AI 成员');
              const avatarBg = isUser ? 'var(--primary)' : msg.fromAgentId === 'hub' ? 'var(--warning)' : sender?.color || '#3b82f6';
              const avatarText = isUser ? '我' : msg.fromAgentId === 'hub' ? '门' : agentMonogram(sender);
              const chatKind = msg.metadata?.chatKind || '';
              const isPrivate = chatKind === 'private';
              const isForward = chatKind === 'forward';
              const isSummary = chatKind === 'summary';
              const phaseTag =
                msg.stepId === 'auditor-fix'
                  ? `<span class="badge badge-primary" style="font-size:11px;">收尾修复 #${msg.metadata?.finalFixRound || 1}</span>`
                  : msg.stepId === 'final-audit'
                    ? `<span class="badge badge-purple" style="font-size:11px;">独立最终复审 #${msg.metadata?.finalFixRound || 1}</span>`
                    : isPrivate
                      ? `<span class="badge badge-purple" style="font-size:11px;">单独私聊</span>`
                      : isForward
                        ? `<span class="badge badge-primary" style="font-size:11px;">消息转交</span>`
                        : isSummary
                          ? `<span class="badge badge-success" style="font-size:11px;">协作结论汇总</span>`
                          : msg.round > 0
                            ? `<span class="badge badge-muted" style="font-size:11px;">第 ${msg.round} 轮</span>`
                            : '';
              const verdictBadge =
                msg.verdict === 'APPROVE'
                  ? `<span class="badge badge-success">审计通过</span>`
                  : msg.verdict === 'REJECT'
                    ? `<span class="badge badge-warning">退回返工</span>`
                    : '';
              const quoteBlockHtml = msg.metadata?.quotePreview
                ? `<div class="chat-bubble-quote"><strong>引用 ${escapeHtml(msg.metadata.quoteAuthor || '成员')}：</strong>${escapeHtml(msg.metadata.quotePreview)}</div>`
                : '';

              return `
                <div class="chat-msg">
                  ${
                    !isUser && msg.fromAgentId !== 'hub' && window.aiAvatars
                      ? window.aiAvatars.renderAvatarHtml(sender || { id: msg.fromAgentId, name: senderName }, { size: 36, interactive: true })
                      : `<div class="chat-avatar" style="background:${escapeHtml(avatarBg)};">${escapeHtml(avatarText)}</div>`
                  }
                  <div class="chat-bubble ${isUser ? 'user-bubble' : ''} ${isPrivate ? 'private-bubble' : ''} ${isSummary ? 'summary-bubble' : ''}">
                    <div class="chat-bubble-head">
                      <div class="chat-sender">
                        <span class="chat-sender-name">${escapeHtml(senderName)}</span>
                        <span class="chat-sender-role">${escapeHtml(senderRole)}</span>
                        ${phaseTag}
                        ${verdictBadge}
                      </div>
                      <span class="subtle" style="font-size:12px;">
                        ${escapeHtml(formatRelativeTime(msg.timestamp))}${msg.durationMs ? ` · 耗时 ${escapeHtml(formatDuration(msg.durationMs))}` : ''}
                      </span>
                    </div>
                    ${quoteBlockHtml}
                    <div class="chat-content">${escapeHtml(msg.content)}</div>
                    <div class="chat-bubble-actions">
                      <button class="btn btn-ghost btn-xs" onclick="window.appUI.setChatQuote(${jsArg(run.id)}, ${jsArg(msg.id)})">引用回复</button>
                      <button class="btn btn-ghost btn-xs" onclick="window.appUI.openForwardMessageModal(${jsArg(run.id)}, ${jsArg(msg.id)})">转交给成员</button>
                      <button class="btn btn-ghost btn-xs" onclick="window.appUI.copyMessageText(${jsArg(run.id)}, ${jsArg(msg.id)})">复制内容</button>
                    </div>
                    ${
                      state.uiMode === 'pro' && msg.metadata
                        ? `
                      <details class="collapsible-tech" style="margin-top:10px;">
                        <summary>专业模式：查看原始执行元数据 (JSON)</summary>
                        <pre class="code-block">${escapeHtml(JSON.stringify(msg.metadata, null, 2))}</pre>
                      </details>
                    `
                        : ''
                    }
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>

        <!-- FIXED BOTTOM MULTI-AI GROUP CHAT COMPOSER / LIVE CONTROLS -->
        <div class="chat-composer">
          <div class="chat-composer-tools">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <div class="segmented" style="padding:1px;">
                <button class="seg-btn ${state.chatMode === 'group' ? 'active' : ''}" style="padding:2px 8px;font-size:11.5px;" onclick="window.appUI.setChatMode('group')">群聊 / @成员</button>
                <button class="seg-btn ${state.chatMode === 'private' ? 'active' : ''}" style="padding:2px 8px;font-size:11.5px;" onclick="window.appUI.setChatMode('private')">单独私聊</button>
              </div>
              ${
                state.chatMode === 'private'
                  ? `<select class="select select-sm" style="padding:2px 8px;font-size:12px;" onchange="window.appUI.setChatPrivateAgent(this.value)">${renderAgentOptions(state.chatPrivateAgentId || state.agents[0]?.id || '')}</select>`
                  : `<button class="mention-chip" onclick="window.appUI.insertMention('所有成员')">@所有成员</button>
                     ${state.agents
                       .map(
                         (a) =>
                           `<button class="mention-chip" onclick="window.appUI.insertMention(${jsArg(a.id)})">@${escapeHtml(a.name.split(/\s+/)[0])}</button>`
                       )
                       .join('')}`
              }
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <button class="btn btn-ghost btn-xs" onclick="window.appUI.summarizeRun(${jsArg(run.id)})">${icon('fileText', 'svg-icon-sm')}<span>汇总协作结论</span></button>
              ${
                run.workspaceDir
                  ? `<button class="btn btn-ghost btn-xs" onclick="window.appUI.openInspectorTab('checkpoints')">${icon('history', 'svg-icon-sm')}<span>检查点 (${(run.checkpoints || []).length})</span></button>`
                  : ''
              }
            </div>
          </div>
          ${
            state.chatQuote
              ? `
            <div class="chat-quote-strip">
              <span class="truncate"><strong>引用 ${escapeHtml(state.chatQuote.author)}：</strong>${escapeHtml(state.chatQuote.preview)}</span>
              <button class="icon-btn" title="取消引用" onclick="window.appUI.clearChatQuote()">${icon('x', 'svg-icon-sm')}</button>
            </div>
          `
              : ''
          }
          <div class="chat-composer-row">
            <input
              id="runChatInput"
              type="text"
              class="chat-composer-input"
              value="${escapeHtml(state.draft.chatInput)}"
              placeholder="${
                state.chatMode === 'private'
                  ? `向 ${escapeHtml(getAgent(state.chatPrivateAgentId || state.agents[0]?.id)?.name || '成员')} 发送单独私聊消息...`
                  : isActive
                    ? '输入补充要求，或用 @成员 立即点名对话...'
                    : run.status === 'review_failed'
                      ? '输入 @成员 发起群聊讨论，或输入接管修复说明在原工作区继续...'
                      : '输入 @成员 在群聊中讨论，或直接输入补充要求基于当前成果继续修改...'
              }"
              oninput="window.appUI.setDraft('chatInput', this.value)"
              onkeydown="if(event.key==='Enter'){event.preventDefault();window.appUI.sendRunMessage(${jsArg(run.id)});}"
            />
            <button class="btn btn-primary btn-sm" onclick="window.appUI.sendRunMessage(${jsArg(run.id)})">
              ${icon('send', 'svg-icon-sm')}<span>${
                state.chatMode === 'private'
                  ? '发送私聊'
                  : /@(all|所有成员|全体成员|所有人|\S+)/i.test(state.draft.chatInput || '')
                    ? '发送群聊'
                    : isActive
                      ? '发送补充要求'
                      : run.status === 'review_failed'
                        ? '接管继续处理'
                        : '继续修改'
              }</span>
            </button>
            ${
              run.status === 'running'
                ? `<button class="btn btn-secondary btn-sm" onclick="window.appUI.runControl(${jsArg(run.id)}, 'pause')">${icon('pause', 'svg-icon-sm')}<span>暂停</span></button>`
                : ''
            }
            ${
              run.status === 'paused'
                ? `<button class="btn btn-secondary btn-sm" onclick="window.appUI.runControl(${jsArg(run.id)}, 'resume')">${icon('play', 'svg-icon-sm')}<span>继续</span></button>`
                : ''
            }
            ${
              isActive
                ? `<button class="btn btn-danger btn-sm" onclick="window.appUI.runControl(${jsArg(run.id)}, 'abort')">${icon('square', 'svg-icon-sm')}<span>中止</span></button>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
  }

  // ------------------------------------------------------------------------
  // 10. Right Detail Inspector (Folded by Default, Drag-Resizable, 9 Tabs)
  // ------------------------------------------------------------------------
  function renderRightInspector() {
    const panel = document.getElementById('rightInspector');
    const resizer = document.getElementById('inspectorResizer');
    if (!panel || !resizer) return;

    const applicable = (state.route.page === 'run' || state.route.page === 'delivery') && Boolean(state.route.id);
    if (!applicable || !state.inspectorOpen) {
      panel.classList.add('hidden');
      resizer.classList.add('hidden');
      return;
    }

    panel.classList.remove('hidden');
    resizer.classList.remove('hidden');
    panel.style.width = `${state.inspectorWidth}px`;

    const run = getRunById(state.route.id);
    if (!run) {
      panel.innerHTML = `<div class="inspector-body"><p class="muted">暂无任务数据</p></div>`;
      return;
    }

    const wsInfo = state.workspaceCache.get(run.id);
    const isPro = state.uiMode === 'pro';
    const allTabs = [
      { id: 'progress', label: '执行进度', core: true },
      { id: 'files', label: '文件树', core: false },
      { id: 'changes', label: '文件变更', core: true },
      { id: 'checkpoints', label: '检查点', core: true },
      { id: 'diff', label: isPro ? 'Git Diff' : '代码对比', core: false },
      { id: 'tests', label: '测试结果', core: true },
      { id: 'audit', label: '审计意见', core: true },
      { id: 'terminal', label: isPro ? '实时终端' : '执行日志', core: false },
      { id: 'preview', label: '成果预览', core: true },
      { id: 'usage', label: '模型与用量', core: false },
    ];
    const tabs = isPro ? allTabs : allTabs.filter((t) => t.core || t.id === state.inspectorTab);

    let bodyHtml = '';
    if (state.inspectorTab === 'progress') {
      const stages = buildDynamicStages(run);
      const activities = extractFriendlyActivities(run.logs, 'all');
      bodyHtml = `
        <div class="card-subtle">
          <div style="font-weight:600;margin-bottom:8px;">当前阶段</div>
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${stages
              .map(
                (s) => `
              <div style="display:flex;align-items:center;justify-content:space-between;">
                <span>${escapeHtml(s.label)}</span>
                <span class="badge ${s.status === 'done' ? 'badge-success' : s.status === 'failed' ? 'badge-error' : s.status === 'active' ? 'badge-primary' : 'badge-muted'}">${s.status === 'done' ? '已完成' : s.status === 'failed' ? '异常/未通过' : s.status === 'active' ? '执行中' : '等待中'}</span>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
        <div class="card-subtle">
          <div style="font-weight:600;margin-bottom:6px;">已采集事件（${activities.length}）</div>
          ${
            activities.length > 0
              ? activities
                  .slice(-10)
                  .map((a) => `<div class="muted" style="font-size:12px;margin-top:4px;">· ${escapeHtml(a.text)}</div>`)
                  .join('')
              : `<div class="subtle" style="font-size:12px;">暂无细粒度事件日志</div>`
          }
        </div>
      `;
    } else if (state.inspectorTab === 'files') {
      if (!wsInfo) {
        bodyHtml = `<div class="muted">正在读取工作区文件树...</div>`;
        void fetchRunWorkspace(run.id, true);
      } else if (!wsInfo.exists) {
        bodyHtml = `<div class="muted">该任务未绑定本地目录或目录不存在。</div>`;
      } else {
        bodyHtml = `
          <div class="mono subtle" style="font-size:11.5px;word-break:break-all;">${escapeHtml(wsInfo.workspaceDir)}</div>
          <div style="display:flex;flex-direction:column;gap:4px;">
            ${
              wsInfo.files.length > 0
                ? wsInfo.files
                    .map(
                      (f) => `
                  <div style="display:flex;justify-content:space-between;gap:8px;font-size:12.5px;padding:3px 6px;border-radius:6px;background:var(--surface);">
                    <span class="mono truncate">${f.isDir ? '[目录] ' : ''}${escapeHtml(f.path)}</span>
                    ${!f.isDir ? `<span class="subtle" style="flex-shrink:0;">${(f.size / 1024).toFixed(1)} KB</span>` : ''}
                  </div>
                `
                    )
                    .join('')
                : `<div class="subtle">目录中暂无文件</div>`
            }
          </div>
        `;
      }
    } else if (state.inspectorTab === 'changes') {
      const fc = wsInfo?.fileChanges || run.delivery?.fileChanges || run.fileChanges;
      const files = wsInfo?.changedFiles?.length ? wsInfo.changedFiles : run.delivery?.changedFiles || [];
      if (fc && (fc.added?.length || fc.modified?.length || fc.deleted?.length || fc.preExisting?.length)) {
        const renderGroup = (title, list, badgeCls, prefix) =>
          list?.length
            ? `<div style="display:flex;flex-direction:column;gap:4px;">
                <div style="font-size:12px;font-weight:600;" class="muted">${title}（${list.length}）</div>
                ${list.map((f) => `<div class="card-subtle mono" style="padding:6px 9px;font-size:12px;"><span class="badge ${badgeCls}" style="margin-right:6px;padding:0 5px;">${prefix}</span>${escapeHtml(f)}</div>`).join('')}
              </div>`
            : '';
        bodyHtml = `
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>本次变更（${(fc.added?.length || 0) + (fc.modified?.length || 0) + (fc.deleted?.length || 0)}）</strong>
            ${run.workspaceDir ? `<button class="link-btn" onclick="window.appUI.openLocalFolder(${jsArg(run.workspaceDir)})">打开文件夹</button>` : ''}
          </div>
          ${renderGroup('新增文件', fc.added, 'badge-success', '+')}
          ${renderGroup('修改文件', fc.modified, 'badge-primary', 'M')}
          ${renderGroup('删除文件', fc.deleted, 'badge-error', '-')}
          ${renderGroup('任务开始前已有变更', fc.preExisting, 'badge-muted', '已有')}
        `;
      } else {
        bodyHtml = `
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>变更文件（${files.length}）</strong>
            ${run.workspaceDir ? `<button class="link-btn" onclick="window.appUI.openLocalFolder(${jsArg(run.workspaceDir)})">打开文件夹</button>` : ''}
          </div>
          ${
            files.length > 0
              ? files.map((f) => `<div class="card-subtle mono" style="padding:7px 10px;font-size:12px;">${escapeHtml(f)}</div>`).join('')
              : `<div class="muted">暂未检测到文件变更记录。</div>`
          }
        `;
      }
    } else if (state.inspectorTab === 'checkpoints') {
      const cps = Array.isArray(run.checkpoints) ? [...run.checkpoints].reverse() : [];
      bodyHtml = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <strong>代码检查点（${cps.length}）</strong>
          ${
            run.workspaceDir
              ? `<button class="btn btn-secondary btn-xs" onclick="window.appUI.createManualCheckpoint(${jsArg(run.id)})">${icon('plus', 'svg-icon-sm')}<span>创建快照</span></button>`
              : ''
          }
        </div>
        <div class="muted" style="font-size:12px;">每轮 AI 修改代码前均会自动保存可恢复检查点；回退前会预览影响范围并自动创建防误操作备份。</div>
        ${
          cps.length > 0
            ? cps
                .map(
                  (cp) => `
              <div class="checkpoint-item">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                  <strong style="font-size:13px;">${escapeHtml(cp.label)}</strong>
                  <span class="badge badge-muted">${cp.fileCount} 文件</span>
                </div>
                <div class="subtle" style="font-size:11.5px;">${escapeHtml(formatRelativeTime(cp.createdAt))} · ${(cp.totalBytes / 1024).toFixed(1)} KB${cp.summary ? ` · ${escapeHtml(cp.summary)}` : ''}</div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;">
                  <button class="btn btn-secondary btn-xs" onclick="window.appUI.openCheckpointDiffModal(${jsArg(run.id)}, ${jsArg(cp.id)})">对比当前 Diff</button>
                  <button class="btn btn-primary btn-xs" onclick="window.appUI.openCheckpointRestoreModal(${jsArg(run.id)}, ${jsArg(cp.id)})">预览并回退</button>
                </div>
              </div>
            `
                )
                .join('')
            : `<div class="muted">该任务暂未保存代码检查点。${run.workspaceDir ? '可点击上方“创建快照”手动保存当前目录状态。' : ''}</div>`
        }
      `;
    } else if (state.inspectorTab === 'diff') {
      const diffText =
        wsInfo?.gitDiff ||
        [...(run.roundSnapshots || [])].reverse().find((s) => s.gitDiff)?.gitDiff ||
        '';
      if (!diffText) {
        bodyHtml = `<div class="muted">暂无可展示的 Git Diff 快照。</div>`;
      } else {
        const colored = diffText
          .split('\n')
          .slice(0, 400)
          .map((line) => {
            const safe = escapeHtml(line);
            if (line.startsWith('+') && !line.startsWith('+++')) return `<span class="diff-line-add">${safe}</span>`;
            if (line.startsWith('-') && !line.startsWith('---')) return `<span class="diff-line-del">${safe}</span>`;
            if (line.startsWith('@@')) return `<span class="diff-line-hunk">${safe}</span>`;
            return safe;
          })
          .join('\n');
        bodyHtml = `<pre class="code-block">${colored}</pre>`;
      }
    } else if (state.inspectorTab === 'tests') {
      const tr = run.delivery?.latestTestResult || [...(run.roundSnapshots || [])].reverse().find((s) => s.testCommand);
      if (!tr) {
        bodyHtml = `<div class="card-subtle"><span class="badge badge-muted">未执行自动化测试</span><p class="muted" style="margin:8px 0 0;font-size:12.5px;">本任务未配置自动化测试命令，因此未运行测试（未伪造通过结果）。</p></div>`;
      } else {
        const code = tr.exitCode ?? tr.testExitCode ?? 0;
        const cmd = tr.command ?? tr.testCommand ?? '';
        const out = tr.output ?? tr.testOutput ?? '';
        bodyHtml = `
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <span class="mono" style="font-size:12px;">${escapeHtml(cmd)}</span>
            <span class="badge ${code === 0 ? 'badge-success' : 'badge-error'}">${code === 0 ? (isPro ? '通过 (exit=0)' : '测试通过') : (isPro ? `失败 (exit=${code})` : '测试失败')}</span>
          </div>
          <pre class="code-block">${escapeHtml(out)}</pre>
        `;
      }
    } else if (state.inspectorTab === 'audit') {
      const audits = (run.messages || []).filter((m) => m.role === 'audit' || m.stepId === 'readonly-review');
      bodyHtml =
        audits.length > 0
          ? audits
              .map(
                (a) => `
              <div class="card-subtle">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                  <strong>第 ${a.round} 轮</strong>
                  ${a.verdict ? `<span class="badge ${a.verdict === 'APPROVE' ? 'badge-success' : 'badge-warning'}">${a.verdict === 'APPROVE' ? '通过' : '退回返工'}</span>` : ''}
                </div>
                <div style="white-space:pre-wrap;font-size:12.5px;">${escapeHtml(a.content.slice(0, 1200))}</div>
              </div>
            `
              )
              .join('')
          : `<div class="muted">尚未产生审计或代码审查意见。</div>`;
    } else if (state.inspectorTab === 'terminal') {
      const logs = run.logs || [];
      bodyHtml = `
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>真实执行日志（${logs.length} 条）</strong>
        </div>
        ${
          logs.length > 0
            ? `<pre class="code-block">${logs
                .map((l) => `[${new Date(l.timestamp).toLocaleTimeString('zh-CN')}] [${l.agentId}/${l.stream}] ${escapeHtml(l.text)}`)
                .join('\n')}</pre>`
            : `<div class="muted">该任务无原始终端日志输出。${run.error ? `\n原始错误：${escapeHtml(run.error)}` : ''}</div>`
        }
      `;
    } else if (state.inspectorTab === 'preview') {
      const vpWidthMap = { desktop: '100%', tablet: '768px', mobile: '390px' };
      if (wsInfo?.previewUrl) {
        bodyHtml = `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
            <div class="segmented" style="padding:1px;">
              <button class="seg-btn ${state.previewViewport === 'desktop' ? 'active' : ''}" style="padding:2px 6px;font-size:11px;" onclick="window.appUI.setPreviewViewport('desktop')">桌面</button>
              <button class="seg-btn ${state.previewViewport === 'tablet' ? 'active' : ''}" style="padding:2px 6px;font-size:11px;" onclick="window.appUI.setPreviewViewport('tablet')">平板</button>
              <button class="seg-btn ${state.previewViewport === 'mobile' ? 'active' : ''}" style="padding:2px 6px;font-size:11px;" onclick="window.appUI.setPreviewViewport('mobile')">手机</button>
            </div>
            <a class="link-btn" href="${escapeHtml(wsInfo.previewUrl)}" target="_blank" rel="noopener">新窗口打开</a>
          </div>
          <div style="overflow-x:auto;border:1px solid var(--border);border-radius:10px;background:#fff;display:flex;justify-content:center;">
            <iframe src="${escapeHtml(wsInfo.previewUrl)}" style="width:${vpWidthMap[state.previewViewport] || '100%'};max-width:100%;height:380px;border:none;background:#fff;" title="本地网页成果预览"></iframe>
          </div>
        `;
      } else {
        bodyHtml = `<div class="muted">当前任务目录中未检测到 <code>index.html</code> 网页入口。</div>`;
      }
    } else if (state.inspectorTab === 'usage') {
      const prov = run.delivery?.provenance || [];
      bodyHtml =
        prov.length > 0
          ? prov
              .map(
                (p) => `
              <div class="card-subtle">
                <div style="font-weight:600;">${escapeHtml(p.agentName)}</div>
                <div class="muted" style="font-size:12px;margin-top:4px;">
                  模型：<code>${escapeHtml(p.model || '未返回')}</code><br/>
                  授权：${escapeHtml(p.authSource || '—')}<br/>
                  费用来源：${escapeHtml(p.billingSource || '—')}<br/>
                  Token 用量：${
                    p.usage && (p.usage.totalTokens || p.usage.inputTokens || p.usage.outputTokens)
                      ? `输入 ${p.usage.inputTokens ?? '-'} / 输出 ${p.usage.outputTokens ?? '-'} / 总计 ${p.usage.totalTokens ?? '-'}`
                      : 'CLI 未返回 Token 明细'
                  }
                </div>
              </div>
            `
              )
              .join('')
          : `<div class="muted">尚未采集到真实模型与用量记录。</div>`;
    }

    panel.innerHTML = `
      <div class="inspector-header">
        <strong style="font-size:13.5px;">实时任务详情</strong>
        <button class="icon-btn" title="收起详情栏" onclick="window.appUI.toggleInspector()">${icon('x', 'svg-icon-sm')}</button>
      </div>
      <div class="inspector-tabs">
        ${tabs
          .map(
            (t) =>
              `<button class="inspector-tab ${state.inspectorTab === t.id ? 'active' : ''}" onclick="window.appUI.setInspectorTab('${t.id}')">${t.label}</button>`
          )
          .join('')}
      </div>
      <div class="inspector-body">${bodyHtml}</div>
    `;
  }

  // ------------------------------------------------------------------------
  // 11. Page 3: 成果交付与只读代码审查报告 & 安全本地网页预览
  // ------------------------------------------------------------------------
  function renderDeliveryView(runId) {
    let run = runId ? getRunById(runId) : state.runs.find((r) => r.status === 'completed') || state.runs[0];
    if (!run) {
      return `
        <div class="page-container">
          <div class="card" style="text-align:center;padding:42px 20px;">
            <p class="muted">暂无可查看的交付成果，先发起一个协作任务吧。</p>
            <button class="btn btn-primary" onclick="window.appUI.navigate('home')">前往工作台</button>
          </div>
        </div>
      `;
    }

    if (!state.workspaceCache.has(run.id)) {
      void fetchRunWorkspace(run.id, false);
    }
    const wsInfo = state.workspaceCache.get(run.id);
    const deliveryCaps = getRunCapsClient(run);
    const isCodeReview = deliveryCaps.purpose === 'code_review' || run.collabMode === 'code_review';
    const createdMs = Date.parse(run.createdAt || '');
    const updatedMs = Date.parse(run.updatedAt || run.createdAt || '');
    const totalDuration = formatDuration(Math.max(0, updatedMs - createdMs));
    const reworkCount = Math.max(0, (run.round || 1) - 1);
    const changedFiles = wsInfo?.changedFiles?.length ? wsInfo.changedFiles : run.delivery?.changedFiles || [];

    if (isCodeReview) {
      const issues = run.delivery?.reviewIssues || [];
      const highCnt = issues.filter((i) => i.severity === 'high').length;
      const medCnt = issues.filter((i) => i.severity === 'medium').length;
      const lowCnt = issues.filter((i) => i.severity === 'low').length;
      const scopeLabels = { project: '整个项目', files: '指定文件', git: 'Git 未提交变更' };

      return `
        <div class="delivery-page">
          <div class="card" style="border-color:rgba(168,85,247,0.4);">
            <div class="section-header" style="margin-bottom:12px;">
              <div>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <span class="badge badge-purple">${icon('shield', 'svg-icon-sm')}只读代码审查完成 · 未修改任何项目文件</span>
                  <span class="badge badge-muted">范围：${escapeHtml(scopeLabels[run.reviewScope] || '整个项目')}</span>
                </div>
                <h2 class="page-h2" style="margin-top:8px;">${escapeHtml(run.title || '只读代码审查报告')}</h2>
                <p class="page-desc mono" style="font-size:12.5px;">${escapeHtml(run.workspaceDir || '未指定目录')}</p>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <a class="btn btn-secondary btn-sm" href="/api/runs/${encodeURIComponent(run.id)}/export" download="${escapeHtml(run.id)}-review.md">${icon('download', 'svg-icon-sm')}<span>导出 Markdown 审查报告</span></a>
                <button class="btn btn-primary btn-sm" onclick="window.appUI.openHandoffFixModal(${jsArg(run.id)})">${icon('wrench', 'svg-icon-sm')}<span>一键转交开发 AI 修复</span></button>
              </div>
            </div>

            <div class="kpi-grid">
              <div class="kpi-card"><div class="kpi-label">高危问题</div><div class="kpi-val" style="color:var(--error);">${highCnt}</div></div>
              <div class="kpi-card"><div class="kpi-label">中危问题</div><div class="kpi-val" style="color:var(--warning);">${medCnt}</div></div>
              <div class="kpi-card"><div class="kpi-label">优化建议</div><div class="kpi-val" style="color:var(--primary);">${lowCnt}</div></div>
              <div class="kpi-card"><div class="kpi-label">审查耗时</div><div class="kpi-val">${escapeHtml(totalDuration)}</div></div>
            </div>
          </div>

          ${
            issues.length > 0
              ? `
            <div style="display:flex;flex-direction:column;gap:10px;">
              <h3 style="margin:0;font-size:16px;">分级问题清单（${issues.length} 项）</h3>
              ${issues
                .map(
                  (iss) => `
                <div class="issue-card sev-${iss.severity}">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                    <div style="display:flex;align-items:center;gap:8px;">
                      <span class="badge ${iss.severity === 'high' ? 'badge-error' : iss.severity === 'medium' ? 'badge-warning' : 'badge-primary'}">${escapeHtml(iss.severityLabel)}</span>
                      <strong>${escapeHtml(iss.title)}</strong>
                    </div>
                    ${iss.filePath ? `<span class="mono badge badge-muted">${escapeHtml(iss.filePath)}${iss.line ? `:${iss.line}` : ''}</span>` : ''}
                  </div>
                  <div class="muted" style="font-size:13.5px;white-space:pre-wrap;">${escapeHtml(iss.description)}</div>
                  ${iss.suggestion ? `<div style="font-size:13px;color:var(--success);"><strong>修改建议：</strong>${escapeHtml(iss.suggestion)}</div>` : ''}
                </div>
              `
                )
                .join('')}
            </div>
          `
              : ''
          }

          <div class="card">
            <h3 style="margin:0 0 10px;font-size:16px;">完整审查结论原文</h3>
            <div class="chat-content">${escapeHtml(run.finalOutput || run.delivery?.finalImplementation || '（暂无输出）')}</div>
          </div>
        </div>
      `;
    }

    // Standard Development / Collaboration Delivery Page
    const previewWidths = { desktop: '100%', tablet: '768px', mobile: '390px' };
    const meta = runStatusMeta(run);

    return `
      <div class="delivery-page">
        <div class="card">
          <div class="section-header" style="margin-bottom:14px;">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="badge ${meta.badge}"><span class="dot ${meta.dot}"></span>${escapeHtml(meta.label)}</span>
                ${!run.forceApproved && run.delivery?.finalVerdict === 'APPROVE' ? `<span class="badge badge-success">最终审计通过</span>` : ''}
                ${run.forceApproved ? `<span class="badge badge-warning">人工强制放行</span>` : ''}
              </div>
              <h2 class="page-h2" style="margin-top:8px;">${escapeHtml(run.title || run.pipelineName)}</h2>
              <p class="page-desc">保存位置：<span class="mono">${escapeHtml(run.workspaceDir || '未指定本地目录')}</span></p>
            </div>
            <button class="btn btn-secondary btn-sm" onclick="window.appUI.navigate('run', ${jsArg(run.id)})">查看协作对话记录</button>
          </div>

          ${
            run.forceApproved
              ? `
            <div class="takeover-box" style="margin-bottom:14px;">
              <div>
                <strong>人工强制放行标记：</strong>此任务未通过自动审计，已由用户在交付前手动确认放行（${escapeHtml(run.forceApproveNote || '无备注')}）。导出报告中亦已同步标注。
              </div>
            </div>
          `
              : ''
          }

          <div class="kpi-grid" style="margin-bottom:16px;">
            <div class="kpi-card"><div class="kpi-label">总耗时</div><div class="kpi-val">${escapeHtml(totalDuration)}</div></div>
            <div class="kpi-card"><div class="kpi-label">返工次数</div><div class="kpi-val">${reworkCount} 次</div></div>
            <div class="kpi-card"><div class="kpi-label">变更文件</div><div class="kpi-val">${changedFiles.length} 个</div></div>
            <div class="kpi-card">
              <div class="kpi-label">测试结果</div>
              <div class="kpi-val" style="font-size:15px;color:${run.delivery?.latestTestResult ? (run.delivery.latestTestResult.exitCode === 0 ? 'var(--success)' : 'var(--error)') : 'var(--text-muted)'};">
                ${run.delivery?.latestTestResult ? (run.delivery.latestTestResult.exitCode === 0 ? '全部通过' : '测试失败') : '未执行自动化测试'}
              </div>
            </div>
          </div>

          <!-- 7 Quick Delivery Actions -->
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            <button class="btn btn-secondary btn-sm" ${run.workspaceDir ? '' : 'disabled'} onclick="window.appUI.openLocalFolder(${jsArg(run.workspaceDir || '')})">${icon('folderOpen', 'svg-icon-sm')}<span>打开项目文件夹</span></button>
            <button class="btn btn-secondary btn-sm" ${run.workspaceDir ? '' : 'disabled'} onclick="window.appUI.openLocalEditor(${jsArg(run.workspaceDir || '')})">${icon('fileCode', 'svg-icon-sm')}<span>使用编辑器打开</span></button>
            ${
              wsInfo?.previewUrl
                ? `<a class="btn btn-primary btn-sm" href="${escapeHtml(wsInfo.previewUrl)}" target="_blank" rel="noopener">${icon('eye', 'svg-icon-sm')}<span>预览网页成果</span></a>`
                : `<button class="btn btn-secondary btn-sm" disabled title="目录中未检测到 index.html">${icon('eye', 'svg-icon-sm')}<span>暂无网页预览</span></button>`
            }
            <button class="btn btn-secondary btn-sm" onclick="window.appUI.openInspectorTab('diff')">${icon('gitCompare', 'svg-icon-sm')}<span>查看代码变更</span></button>
            <button class="btn btn-secondary btn-sm" onclick="window.appUI.openInspectorTab('checkpoints')">${icon('history', 'svg-icon-sm')}<span>检查点与回退 (${(run.checkpoints || []).length})</span></button>
            <a class="btn btn-secondary btn-sm" href="/api/runs/${encodeURIComponent(run.id)}/export" download="${escapeHtml(run.id)}.md">${icon('download', 'svg-icon-sm')}<span>导出完整报告</span></a>
            <button class="btn btn-secondary btn-sm" onclick="window.appUI.continueFromRun(${jsArg(run.id)}, 'modify')">${icon('edit', 'svg-icon-sm')}<span>继续修改</span></button>
            <button class="btn btn-secondary btn-sm" onclick="window.appUI.continueFromRun(${jsArg(run.id)}, 'new')">${icon('plus', 'svg-icon-sm')}<span>基于当前成果发起新任务</span></button>
          </div>
        </div>

        <!-- SAFE LOCAL LIVE WEB PREVIEW -->
        ${
          wsInfo?.previewUrl
            ? `
          <div class="preview-shell">
            <div class="preview-toolbar">
              <div style="display:flex;align-items:center;gap:8px;">
                <strong>安全本地网页预览</strong>
                <span class="mono muted" style="font-size:12px;">${escapeHtml(wsInfo.previewUrl)}</span>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <div class="segmented">
                  <button class="seg-btn ${state.previewViewport === 'desktop' ? 'active' : ''}" onclick="window.appUI.setPreviewViewport('desktop')">${icon('monitor', 'svg-icon-sm')} 桌面</button>
                  <button class="seg-btn ${state.previewViewport === 'tablet' ? 'active' : ''}" onclick="window.appUI.setPreviewViewport('tablet')">${icon('tablet', 'svg-icon-sm')} 平板</button>
                  <button class="seg-btn ${state.previewViewport === 'mobile' ? 'active' : ''}" onclick="window.appUI.setPreviewViewport('mobile')">${icon('smartphone', 'svg-icon-sm')} 手机</button>
                </div>
                <button class="btn btn-secondary btn-xs" onclick="window.appUI.reloadPreviewFrame()">${icon('refresh', 'svg-icon-sm')}刷新</button>
                <a class="btn btn-secondary btn-xs" href="${escapeHtml(wsInfo.previewUrl)}" target="_blank" rel="noopener">${icon('externalLink', 'svg-icon-sm')}新窗口</a>
              </div>
            </div>
            <div class="preview-stage">
              <iframe id="deliveryPreviewFrame" class="preview-iframe" style="width:${previewWidths[state.previewViewport] || '100%'};" src="${escapeHtml(wsInfo.previewUrl)}" title="网页成果安全预览"></iframe>
            </div>
          </div>
        `
            : ''
        }

        <!-- Final Output & Provenance -->
        <div class="card">
          <h3 style="margin:0 0 10px;font-size:16px;">最终实现与审计结论</h3>
          <div class="chat-content">${escapeHtml(run.finalOutput || run.delivery?.finalAudit || run.delivery?.finalImplementation || '（暂无文本总结）')}</div>
        </div>

        ${
          run.delivery?.provenance?.length
            ? `
          <div class="card">
            <h3 style="margin:0 0 10px;font-size:16px;">真实执行模型与授权来源</h3>
            <div class="list-table">
              ${run.delivery.provenance
                .map(
                  (p) => `
                <div class="list-row">
                  <div>
                    <strong>${escapeHtml(p.agentName)}</strong>
                    <span class="muted" style="font-size:12.5px;margin-left:8px;">模型：<code>${escapeHtml(p.model || '—')}</code></span>
                  </div>
                  <div class="muted" style="font-size:12.5px;">
                    ${escapeHtml(p.authSource || '—')} · ${escapeHtml(p.billingSource || '—')}
                  </div>
                </div>
              `
                )
                .join('')}
            </div>
          </div>
        `
            : ''
        }
      </div>
    `;
  }

  // ------------------------------------------------------------------------
  // 12. Page 4: AI 团队管理 (Strict 6-State Status, Never Fake Connected!)
  // ------------------------------------------------------------------------
  function agentStateBadge(st) {
    const map = {
      not_installed: { cls: 'badge-muted', dot: 'dot-muted', label: '未安装' },
      installed: { cls: 'badge-muted', dot: 'dot-muted', label: '已安装' },
      auth_detected: { cls: 'badge-warning', dot: 'dot-warning', label: '已检测到登录信息' },
      verified: { cls: 'badge-success', dot: 'dot-success', label: '连接验证通过' },
      running: { cls: 'badge-primary', dot: 'dot-primary', label: '正在执行' },
      offline_or_error: { cls: 'badge-error', dot: 'dot-error', label: '离线或异常' },
    };
    return map[st?.state] || { cls: 'badge-muted', dot: 'dot-muted', label: st?.stateLabel || '待检测' };
  }

  function adapterChannelLabel(adapter, preset) {
    if (adapter === 'cli') {
      if (preset === 'dsh') return '原生 CLI (DeepSeek Harness)';
      if (preset === 'codex') return '原生 CLI (Codex)';
      if (preset === 'claude') return 'Claude Code 终端';
      return '自定义 CLI';
    }
    const map = {
      mcp: 'MCP 协议（Antigravity / Claude Code / 外部客户端）',
      api: 'HTTP API',
      file_relay: '共享文件接力 (协作.md)',
      web_bridge: '浏览器桥接',
      clipboard_relay: '剪贴板中继',
      folder_bridge: '文件夹桥接',
      desktop_ui: '桌面 UI（预留未启用）',
    };
    return map[adapter] || adapter;
  }

  function modelSourceBadge(source, label) {
    const map = {
      account_catalog: 'badge-success',
      provider_live: 'badge-primary',
      local_config: 'badge-purple',
      bundled_preset: 'badge-warning',
      cached: 'badge-muted',
      manual: 'badge-muted',
    };
    return `<span class="badge ${map[source] || 'badge-muted'}" style="font-size:11px;">${escapeHtml(label || source || '未知来源')}</span>`;
  }

  function renderTeamView() {
    const presetRoles = ['统筹师', '架构师', '开发工程师', '代码审计员', '测试工程师', '产品经理'];
    if (!state.modelsLoaded) {
      void fetchModelsOverview(false);
    }

    const totalModels = (state.modelsOverview.groups || []).reduce(
      (sum, g) => sum + (g.models?.length || 0),
      0
    );
    const totalProviders = (state.modelsOverview.providers || []).length;

    const subtabs = [
      { id: 'members', label: `AI 成员 (${state.agents.length})`, ic: 'users' },
      { id: 'models', label: `模型管理${totalModels ? ` (${totalModels})` : ''}`, ic: 'sliders' },
      { id: 'providers', label: `服务商管理${totalProviders ? ` (${totalProviders})` : ''}`, ic: 'zap' },
      { id: 'clients', label: `客户端与授权 (${state.detectedClients.length})`, ic: 'shield' },
    ];

    let tabBody = '';
    if (state.teamTab === 'members') {
      tabBody = `
        <div class="team-grid">
          ${state.agents
            .map((agent) => {
              const st = getAgentStatus(agent.id) || {};
              const badge = agentStateBadge(st);
              const isTesting = state.testingAgents.has(agent.id);
              const clientMap = {
                'deepseek-fish': 'deepseek-harness',
                'gpt-astra': 'codex',
                'gemini-hydrogen': 'antigravity',
              };
              const mappedClientId = clientMap[agent.id];

              return `
                <div class="card agent-card">
                  <div class="agent-card-head">
                    <div style="display:flex;align-items:center;gap:11px;min-width:0;">
                      ${window.aiAvatars ? window.aiAvatars.renderAvatarHtml(agent, { size: 44, interactive: true }) : `<div class="chat-avatar" style="background:${escapeHtml(agent.color || '#3b82f6')};width:40px;height:40px;font-size:13px;">${escapeHtml(agentMonogram(agent))}</div>`}
                      <div style="min-width:0;">
                        <div style="font-weight:650;font-size:15.5px;" class="truncate">${escapeHtml(agent.name)}</div>
                        <div style="display:flex;align-items:center;gap:6px;margin-top:2px;">
                          ${(() => {
                            const ownOpt = window.aiAvatars?.getOwnIdentityOption?.(agent) || null;
                            const cardRoleOptions = ownOpt ? [ownOpt.label, ...presetRoles] : [...presetRoles];
                            return `
                              <select class="select select-sm" style="padding:2px 6px;font-size:12px;" data-agent-role-select="${escapeHtml(agent.id)}" onchange="window.appUI.quickUpdateAgentRole(${jsArg(agent.id)}, this.value)" aria-label="成员角色">
                                ${
                                  cardRoleOptions.includes(agent.role)
                                    ? ''
                                    : `<option value="${escapeHtml(agent.role)}" selected>${escapeHtml(agent.role || '自定义角色')}</option>`
                                }
                                ${cardRoleOptions
                                  .map(
                                    (r) =>
                                      `<option value="${escapeHtml(r)}" ${agent.role === r ? 'selected' : ''}>${escapeHtml(r)}</option>`
                                  )
                                  .join('')}
                              </select>
                            `;
                          })()}
                        </div>
                      </div>
                    </div>
                    <span class="badge ${badge.cls}"><span class="dot ${badge.dot}"></span>${escapeHtml(badge.label)}</span>
                  </div>

                  <div class="agent-meta-grid">
                    <div class="agent-meta-cell">
                      <div class="agent-meta-k">实际模型</div>
                      <div class="agent-meta-v mono" title="${escapeHtml(st.actualModel || '—')}">${escapeHtml(agent.config?.modelDisplayName || st.actualModel || '—')}</div>
                    </div>
                    <div class="agent-meta-cell">
                      <div class="agent-meta-k">推理等级</div>
                      <div class="agent-meta-v">${escapeHtml(st.reasoningEffort || '默认')}</div>
                    </div>
                    <div class="agent-meta-cell">
                      <div class="agent-meta-k">连接通道</div>
                      <div class="agent-meta-v">${escapeHtml(adapterChannelLabel(agent.adapter, agent.config?.cliPreset))}</div>
                    </div>
                    <div class="agent-meta-cell">
                      <div class="agent-meta-k">工作权限</div>
                      <div class="agent-meta-v">${escapeHtml(st.permissionLabel || '—')}</div>
                    </div>
                    <div class="agent-meta-cell">
                      <div class="agent-meta-k">认证状态</div>
                      <div class="agent-meta-v" title="${escapeHtml(st.authSummary || '—')}">${escapeHtml(st.authSummary || '—')}</div>
                    </div>
                    <div class="agent-meta-cell">
                      <div class="agent-meta-k">版本 / 路径</div>
                      <div class="agent-meta-v mono" title="${escapeHtml(st.installPath || '—')}">${escapeHtml(st.version || st.installPath || '—')}</div>
                    </div>
                    <div class="agent-meta-cell">
                      <div class="agent-meta-k">当前任务</div>
                      <div class="agent-meta-v">${escapeHtml(st.activeTaskTitle || '空闲')}</div>
                    </div>
                    <div class="agent-meta-cell">
                      <div class="agent-meta-k">AI 娘人设</div>
                      <div class="agent-meta-v">${escapeHtml(
                        (() => {
                          if (!window.aiAvatars?.resolvePersonaPreview) return '—';
                          const rp = window.aiAvatars.resolvePersonaPreview(agent);
                          if (rp.mode === 'off') return '已关闭';
                          if (rp.profile) return `${rp.profile.displayName}（${rp.mode === 'manual' ? '手动' : '自动'}）`;
                          if (rp.matchedBy === 'none') return '未强配（未知）';
                          return rp.manifest?.enabled ? '未匹配' : '无图集构建';
                        })()
                      )}</div>
                    </div>
                    <div class="agent-meta-cell">
                      <div class="agent-meta-k">最后活动 / 验证</div>
                      <div class="agent-meta-v">${escapeHtml(formatRelativeTime(st.lastSeen || st.verifiedAt))}</div>
                    </div>
                  </div>

                  <div class="muted" style="font-size:12.5px;min-height:20px;">${escapeHtml(st.detail || '')}</div>

                  <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--border);">
                    <button class="btn btn-primary btn-sm" ${isTesting ? 'disabled' : ''} onclick="window.appUI.testAgentConnection(${jsArg(agent.id)})">
                      ${icon('zap', 'svg-icon-sm')}<span>${isTesting ? '正在验证连接...' : '测试连接'}</span>
                    </button>
                    <button class="btn btn-secondary btn-sm" onclick="window.appUI.openAgentModal(${jsArg(agent.id)})">${icon('edit', 'svg-icon-sm')}<span>编辑配置</span></button>
                    <label class="btn btn-secondary btn-sm" style="cursor:pointer;margin:0;" title="上传本地 PNG/JPEG/WebP 自定义头像（≤512KB）">
                      <span>换头像</span>
                      <input type="file" accept="image/png,image/jpeg,image/webp" style="display:none;" onchange="window.appUI.uploadAgentAvatar(${jsArg(agent.id)}, this)" />
                    </label>
                    ${
                      agent.avatarFile
                        ? `<button class="btn btn-ghost btn-sm" onclick="window.appUI.resetAgentAvatar(${jsArg(agent.id)})">恢复默认头像</button>`
                        : ''
                    }
                    <button class="btn btn-secondary btn-sm" onclick="window.appUI.cloneAgentAsNewRole(${jsArg(agent.id)})">${icon('plus', 'svg-icon-sm')}<span>同客户端新增角色</span></button>
                    ${
                      mappedClientId
                        ? `<button class="btn btn-ghost btn-sm" onclick="window.appUI.oneClickClientApply('${mappedClientId}')">一键接入</button>`
                        : ''
                    }
                    ${
                      !['deepseek-fish', 'gpt-astra', 'gemini-hydrogen'].includes(agent.id)
                        ? `<button class="btn btn-ghost btn-sm" title="删除成员" onclick="window.appUI.deleteAgent(${jsArg(agent.id)})">${icon('trash', 'svg-icon-sm')}</button>`
                        : ''
                    }
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    } else if (state.teamTab === 'models') {
      const mf = state.modelFilter;
      tabBody = `
        <div style="display:flex;flex-direction:column;gap:14px;">
          <div class="card" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex:1;">
              <input id="teamModelSearchInput" type="text" class="input input-sm" style="max-width:260px;" placeholder="搜索模型名称、ID 或能力..." value="${escapeHtml(state.modelSearch)}" oninput="window.appUI.filterTeamModels(this.value)" />
              <div class="segmented">
                <button class="seg-btn ${mf === 'all' ? 'active' : ''}" onclick="window.appUI.setModelFilter('all')">全部</button>
                <button class="seg-btn ${mf === 'favorite' ? 'active' : ''}" onclick="window.appUI.setModelFilter('favorite')">仅收藏</button>
                <button class="seg-btn ${mf === 'chat' ? 'active' : ''}" onclick="window.appUI.setModelFilter('chat')">仅对话模型</button>
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn btn-secondary btn-sm" onclick="window.appUI.openManualModelModal()">${icon('plus', 'svg-icon-sm')}<span>手动添加模型</span></button>
              <button class="btn btn-primary btn-sm" ${state.refreshingModels ? 'disabled' : ''} onclick="window.appUI.refreshAllModels()">${icon('refresh', 'svg-icon-sm')}<span>${state.refreshingModels ? '正在刷新模型目录...' : '刷新全部模型'}</span></button>
            </div>
          </div>

          <div id="teamModelGroupsContainer" style="display:flex;flex-direction:column;gap:14px;">
            ${renderTeamModelGroupsHtml()}
          </div>
        </div>
      `;
    } else if (state.teamTab === 'providers') {
      const providers = state.modelsOverview.providers || [];
      tabBody = `
        <div style="display:flex;flex-direction:column;gap:12px;">
          <div class="card-subtle" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div class="muted" style="font-size:13px;">集中管理 REST API 服务商（OpenAI、DeepSeek、Gemini、Ollama、兼容中转站）。API Key 仅保存在后端，前端仅脱敏展示，多成员可安全复用授权。</div>
            <button class="btn btn-primary btn-sm" onclick="window.appUI.openProviderModal(null)">${icon('plus', 'svg-icon-sm')}<span>添加服务商</span></button>
          </div>
          ${
            providers.length === 0
              ? `<div class="card" style="text-align:center;padding:34px;"><p class="muted">还没有保存自定义 API 服务商。可在添加 REST API 成员时填写，或点击右上角“添加服务商”集中管理。</p></div>`
              : `<div class="list-table">
                  ${providers
                    .map(
                      (p) => `
                    <div class="list-row">
                      <div style="min-width:0;flex:1;">
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                          <strong>${escapeHtml(p.name)}</strong>
                          <span class="badge badge-primary">${escapeHtml(p.apiFormat)}</span>
                          <span class="badge ${p.hasApiKey ? 'badge-success' : 'badge-muted'}">${p.hasApiKey ? `密钥已保存 (${escapeHtml(p.apiKeyMasked)})` : '未配置密钥'}</span>
                        </div>
                        <div class="mono muted" style="font-size:12px;margin-top:4px;word-break:break-all;">${escapeHtml(p.apiBaseUrl)}</div>
                      </div>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        <button class="btn btn-primary btn-xs" onclick="window.appUI.refreshSavedProviderModels(${jsArg(p.id)})">获取可用模型</button>
                        <button class="btn btn-secondary btn-xs" onclick="window.appUI.openProviderModal(${jsArg(p.id)})">编辑</button>
                        <button class="btn btn-ghost btn-xs" onclick="window.appUI.deleteProvider(${jsArg(p.id)})">${icon('trash', 'svg-icon-sm')}</button>
                      </div>
                    </div>
                  `
                    )
                    .join('')}
                </div>`
          }
        </div>
      `;
    } else {
      tabBody = `
        <div class="list-table">
          ${state.detectedClients
            .map(
              (c) => `
            <div class="list-row">
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong>${escapeHtml(c.name)}</strong>
                  <span class="badge ${c.installed ? (c.authStatus === 'authenticated' ? 'badge-success' : 'badge-warning') : 'badge-error'}">
                    ${c.installed ? (c.authStatus === 'authenticated' ? '已安装 · 已检测到登录信息' : '已安装 · 待登录') : '未安装'}
                  </span>
                  ${c.version ? `<span class="mono muted" style="font-size:12px;">${escapeHtml(c.version)}</span>` : ''}
                </div>
                <div class="mono muted" style="font-size:12px;margin-top:4px;word-break:break-all;">
                  路径：${escapeHtml(c.entryPath || c.executablePath || '未检测到')} · 默认模型：${escapeHtml(c.defaultModel || '—')}
                </div>
                <div class="muted" style="font-size:12.5px;margin-top:2px;">${escapeHtml(c.authMethod || c.detail || '')}</div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${
                  c.id === 'codex' || c.id === 'deepseek-harness'
                    ? `<button class="btn btn-primary btn-xs" onclick="window.appUI.refreshSingleProvider('cli', ${jsArg(c.id === 'codex' ? 'codex' : 'dsh')}, ${jsArg(c.id === 'codex' ? 'codex' : 'deepseek-account')})">获取可用模型</button>`
                    : ''
                }
                <button class="btn btn-secondary btn-xs" onclick="window.appUI.oneClickClientApply(${jsArg(c.id)})">一键接入配置</button>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      `;
    }

    return `
      <div class="page-container">
        <div class="section-header">
          <div>
            <h2 class="page-h2">AI 团队与模型管理</h2>
            <p class="page-desc">统一管理 AI 成员、自动发现本机 CLI 与 API 可用模型、配置推理等级，并支持同一客户端创建多个不同角色的 AI 成员。</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="teamAvatarNoticesBtn" class="btn btn-ghost btn-sm" onclick="window.aiAvatars && window.aiAvatars.openNoticesModal()" title="查看本地 AI 拟人立绘署名与第三方许可">立绘署名</button>
            <button
              id="teamTestAllBtn"
              class="btn btn-secondary btn-sm"
              ${state.testingAllAgents ? 'disabled' : ''}
              onclick="window.appUI.testAllAgentConnections()"
              title="一键测试全部已启用 AI 成员的连接状态"
            >${icon('zap', 'svg-icon-sm')}<span>${state.testingAllAgents ? `测试中 (${state.testingAllAgents.done}/${state.testingAllAgents.total})...` : '一键测试连接'}</span></button>
            <button class="btn btn-secondary btn-sm" onclick="window.appUI.redetectClients()">${icon('refresh', 'svg-icon-sm')}<span>重新检测客户端</span></button>
            <button class="btn btn-primary btn-sm" onclick="window.appUI.openAgentModal(null)">${icon('plus', 'svg-icon-sm')}<span>添加 AI 成员</span></button>
          </div>
        </div>

        <div class="team-subtabs" role="tablist">
          ${subtabs
            .map(
              (t) => `
            <button class="team-subtab ${state.teamTab === t.id ? 'active' : ''}" onclick="window.appUI.setTeamTab('${t.id}')">
              ${icon(t.ic, 'svg-icon-sm')}<span>${escapeHtml(t.label)}</span>
            </button>
          `
            )
            .join('')}
        </div>

        ${tabBody}
      </div>
    `;
  }

  // ------------------------------------------------------------------------
  // 13. Pages 5–8: Projects, Workflows, History, Settings
  // ------------------------------------------------------------------------
  function renderTeamModelGroupsHtml() {
    const q = (state.modelSearch || '').trim().toLowerCase();
    const mf = state.modelFilter;
    const groups = state.modelsOverview.groups || [];
    if (groups.length === 0) {
      return `
        <div class="card" style="text-align:center;padding:38px 20px;">
          <p class="muted" style="margin:0 0 12px;">暂未加载模型目录。点击下方按钮自动发现本机 Codex、DeepSeek Harness 与已保存服务商的可用模型（不会触发推理扣费）。</p>
          <button class="btn btn-primary" ${state.refreshingModels ? 'disabled' : ''} onclick="window.appUI.refreshAllModels()">${icon('refresh', 'svg-icon-sm')}<span>立即获取全部可用模型</span></button>
        </div>
      `;
    }
    return groups
      .map((g) => {
        const filteredModels = (g.models || []).filter((m) => {
          if (mf === 'favorite' && !m.favorite) return false;
          if (mf === 'chat' && m.modelType && m.modelType !== 'chat') return false;
          if (!q) return true;
          return (
            m.id.toLowerCase().includes(q) ||
            (m.displayName || '').toLowerCase().includes(q) ||
            (m.customDisplayName || '').toLowerCase().includes(q) ||
            (m.description || '').toLowerCase().includes(q)
          );
        });
        return `
          <div class="card model-group-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong style="font-size:15px;">${escapeHtml(g.providerLabel || g.provider)}</strong>
                ${modelSourceBadge(g.source, g.sourceLabel)}
                <span class="subtle" style="font-size:12px;">共 ${filteredModels.length} 个模型 · 更新于 ${escapeHtml(formatRelativeTime(g.fetchedAt))}</span>
              </div>
              <button class="btn btn-secondary btn-xs" onclick="window.appUI.refreshSingleProvider(${jsArg(g.adapter)}, ${jsArg(g.cliPreset || '')}, ${jsArg(g.provider)})">${icon('refresh', 'svg-icon-sm')}<span>刷新此目录</span></button>
            </div>
            ${g.warning ? `<div class="muted" style="font-size:12px;">${escapeHtml(g.warning)}</div>` : ''}
            ${
              filteredModels.length === 0
                ? `<div class="subtle" style="font-size:12.5px;">当前筛选条件下无匹配模型。</div>`
                : `<div style="display:flex;flex-direction:column;gap:6px;">
                    ${filteredModels
                      .map((m) => {
                        const shownName = m.customDisplayName || m.displayName || m.id;
                        const ctxLabel = m.contextWindow
                          ? `${Math.round(m.contextWindow / 1000)}K 上下文`
                          : '';
                        const effortsCount = m.supportedReasoningEfforts?.length || 0;
                        return `
                          <div class="model-row">
                            <div style="min-width:0;flex:1;">
                              <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                                <button class="model-star-btn ${m.favorite ? 'starred' : ''}" title="${m.favorite ? '取消收藏' : '收藏模型'}" onclick="window.appUI.toggleModelFavorite(${jsArg(m.provider)}, ${jsArg(m.id)}, ${!m.favorite})">${m.favorite ? '★' : '☆'}</button>
                                <strong>${escapeHtml(shownName)}</strong>
                                <code class="mono muted" style="font-size:12px;">${escapeHtml(m.id)}</code>
                                ${m.isDefault ? `<span class="badge badge-primary" style="font-size:11px;">默认</span>` : ''}
                                ${modelSourceBadge(m.source, m.sourceLabel)}
                                ${m.verified ? `<span class="badge badge-success" style="font-size:11px;">调用已验证</span>` : ''}
                                ${m.unavailable ? `<span class="badge badge-error" style="font-size:11px;" title="${escapeHtml(m.unavailableReason || '')}">暂不可用</span>` : ''}
                              </div>
                              ${m.description ? `<div class="muted" style="font-size:12px;margin-top:3px;">${escapeHtml(m.description)}</div>` : ''}
                              <div class="model-cap-pills">
                                ${ctxLabel ? `<span class="badge badge-muted" style="font-size:11px;">${escapeHtml(ctxLabel)}</span>` : ''}
                                ${m.supportsImageInput ? `<span class="badge badge-muted" style="font-size:11px;">支持图像输入</span>` : ''}
                                ${effortsCount > 0 ? `<span class="badge badge-muted" style="font-size:11px;">推理等级：${effortsCount} 档（默认 ${escapeHtml(m.defaultReasoningEffort || '—')}）</span>` : ''}
                                ${(m.usedByAgents || []).map((u) => `<span class="badge badge-purple" style="font-size:11px;">使用成员：${escapeHtml(u.name)}</span>`).join('')}
                              </div>
                            </div>
                            <div style="display:flex;gap:6px;flex-wrap:wrap;">
                              <button class="btn btn-primary btn-xs" onclick="window.appUI.createAgentFromModel(${jsArg(g.adapter)}, ${jsArg(g.cliPreset || '')}, ${jsArg(m.provider)}, ${jsArg(m.id)}, ${jsArg(shownName)}, ${jsArg(m.defaultReasoningEffort || '')})">用此模型创建成员</button>
                              ${
                                g.adapter === 'cli' || g.adapter === 'api'
                                  ? `<button class="btn btn-secondary btn-xs" onclick="window.appUI.testSpecificModel(${jsArg(g.adapter)}, ${jsArg(g.cliPreset || '')}, ${jsArg(m.provider)}, ${jsArg(m.id)}, ${jsArg(m.defaultReasoningEffort || '')})">测试模型</button>`
                                  : ''
                              }
                              <button class="btn btn-secondary btn-xs" onclick="window.appUI.openRenameModelModal(${jsArg(m.provider)}, ${jsArg(m.id)}, ${jsArg(shownName)})">改显示名</button>
                              <button class="btn btn-ghost btn-xs" onclick="window.appUI.setModelDefault(${jsArg(m.provider)}, ${jsArg(m.id)})">设为默认</button>
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>`
            }
          </div>
        `;
      })
      .join('');
  }

  function renderProjectsView() {
    const activeProjects = state.projects.filter((p) => !p.archived);
    return `
      <div class="page-container">
        <div class="section-header">
          <div>
            <h2 class="page-h2">项目管理</h2>
            <p class="page-desc">集中管理本机开发项目目录，一键切换当前工作区并在历史任务间保持清晰边界。</p>
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" id="projPickDirBtn" data-folder-pick-btn class="btn btn-secondary btn-sm" onclick="window.appUI.openProjectFolderPicker()">${icon('folderOpen', 'svg-icon-sm')}<span>选择已有目录</span></button>
            <button type="button" id="projBuiltinBrowseBtn" class="btn btn-ghost btn-sm" onclick="window.appUI.openBuiltinFolderPicker('bind')" title="使用应用内置目录浏览弹窗">内置浏览</button>
            <button type="button" class="btn btn-primary btn-sm" onclick="window.appUI.openNewProjectModal()">${icon('plus', 'svg-icon-sm')}<span>新建项目</span></button>
          </div>
        </div>

        ${
          activeProjects.length === 0
            ? `
          <div class="card" style="text-align:center;padding:38px 20px;">
            <p class="muted">还没有保存的项目。你可以选择本机已有代码目录，或直接新建独立项目文件夹。</p>
            <div style="display:flex;justify-content:center;gap:8px;">
              <button type="button" id="projEmptyPickDirBtn" data-folder-pick-btn class="btn btn-secondary" onclick="window.appUI.openProjectFolderPicker()">浏览并绑定已有目录</button>
              <button type="button" class="btn btn-primary" onclick="window.appUI.openNewProjectModal()">新建项目目录</button>
            </div>
          </div>
        `
            : `
          <div class="list-table">
            ${activeProjects
              .map((p) => {
                  const runCount = state.runs.filter((r) => !r.deletedAt && ((r.projectId && r.projectId === p.id) || (r.workspaceDir && r.workspaceDir.toLowerCase() === p.path.toLowerCase()))).length;
                  const isSelected = state.draft.workspacePath === p.path;
                  const ctxTags = [
                    p.techStack ? `技术栈：${p.techStack.slice(0, 24)}` : '',
                    p.requirements ? '已配置项目需求' : '',
                    p.conventions ? '已配置开发规范' : '',
                    p.decisions ? '含历史决策' : '',
                    p.knownIssues ? '含已知问题' : '',
                    p.preferences ? '含用户偏好' : '',
                  ].filter(Boolean);
                  return `
                    <div class="list-row" oncontextmenu="event.preventDefault();event.stopPropagation();window.appUI.openProjectContextMenu(event, ${jsArg(p.id)})">
                      <div style="min-width:0;flex:1;">
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                          <strong>${escapeHtml(p.name)}</strong>
                          ${p.pinned ? `<span class="badge badge-primary">已置顶</span>` : ''}
                          ${isSelected ? `<span class="badge badge-success">当前工作区</span>` : ''}
                          <span class="badge badge-muted">${runCount} 次任务</span>
                        </div>
                        <div class="mono muted" style="font-size:12.5px;margin-top:4px;word-break:break-all;">${escapeHtml(p.path)}</div>
                        ${p.description ? `<div class="muted" style="font-size:13px;margin-top:4px;">${escapeHtml(p.description)}</div>` : ''}
                        ${
                          ctxTags.length > 0
                            ? `<div class="project-ctx-tags">${ctxTags.map((t) => `<span class="badge badge-muted" style="font-size:11px;">${escapeHtml(t)}</span>`).join('')}</div>`
                            : `<div class="subtle" style="font-size:12px;margin-top:4px;">尚未配置项目级上下文（点击右侧“项目上下文”可沉淀技术栈与开发规范）</div>`
                        }
                      </div>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                        <button class="btn btn-primary btn-xs" onclick="window.appUI.selectProject(${jsArg(p.id)}, true)">在此发起任务</button>
                        <button class="btn btn-secondary btn-xs" onclick="window.appUI.openProjectContextModal(${jsArg(p.id)})">项目上下文</button>
                        <button class="btn btn-secondary btn-xs" onclick="window.appUI.openLocalFolder(${jsArg(p.path)})">打开目录</button>
                        <button class="btn btn-secondary btn-xs" onclick="window.appUI.openLocalEditor(${jsArg(p.path)})">编辑器打开</button>
                        <button class="btn btn-secondary btn-xs" onclick="window.appUI.togglePinProject(${jsArg(p.id)})">${p.pinned ? '取消置顶' : '置顶'}</button>
                        <button class="btn btn-ghost btn-xs" title="更多操作" onclick="event.stopPropagation();window.appUI.openProjectContextMenu(event, ${jsArg(p.id)})">⋯</button>
                      </div>
                    </div>
                  `;
              })
              .join('')}
          </div>
        `
        }
      </div>
    `;
  }

  function renderPipelineCard(pl, isCustomCard) {
    const isPro = state.uiMode === 'pro';
    const caps = getPipelineCaps(pl);
    const purposeLabel = PURPOSE_LABELS[caps.purpose] || '自定义编排';
    return `
      <div class="card">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div style="min-width:0;flex:1;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:15.5px;">${escapeHtml(pl.name)}</strong>
              <span class="badge badge-primary">v${pl.version || 1}</span>
              <span class="badge badge-muted">${escapeHtml(purposeLabel)}</span>
              ${pl.isBuiltin ? `<span class="badge badge-muted">内置受保护</span>` : `<span class="badge badge-success">自定义</span>`}
              ${caps.supportsReworkLoop ? `<span class="badge badge-muted">循环上限 ${pl.defaultMaxRounds || 3} 轮</span>` : `<span class="badge badge-muted">单轮直出</span>`}
              ${caps.supportsAutoFinalFix && pl.defaultAutoFinalFix ? `<span class="badge badge-muted">支持自动收尾</span>` : ''}
              ${caps.readOnly ? `<span class="badge badge-purple">严格只读</span>` : ''}
              ${isPro ? `<span class="mono badge badge-muted">${escapeHtml(pl.id)}</span>` : ''}
            </div>
            <p class="muted" style="margin:6px 0 0;font-size:13.5px;">${escapeHtml(pl.description || '暂无说明')}</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-primary btn-xs" onclick="window.appUI.usePipelineInHome(${jsArg(pl.id)})">在工作台使用</button>
            <button class="btn btn-secondary btn-xs" onclick="window.appUI.clonePipeline(${jsArg(pl.id)})">${pl.isBuiltin ? '复制并定制' : '复制副本'}</button>
            ${
              isCustomCard && !pl.isBuiltin
                ? `
              <button class="btn btn-secondary btn-xs" onclick="window.appUI.openCanvasEditor(${jsArg(pl.id)})">画布编辑</button>
              <button class="btn btn-secondary btn-xs" onclick="window.appUI.openPipelineEditorModal(${jsArg(pl.id)})">编辑</button>
              <button class="btn btn-ghost btn-xs" style="color:var(--error);" onclick="window.appUI.deleteCustomPipeline(${jsArg(pl.id)})">删除</button>
            `
                : ''
            }
          </div>
        </div>
        <div class="stage-stepper" style="margin-top:12px;">
          ${(pl.steps || [])
            .map((s, i) => {
              const ag = getAgent(s.agentId);
              const modelTag = s.modelOverride ? ` · ${s.modelOverride}` : '';
              return `
                <span class="stage-node">
                  <span>${i + 1}. ${escapeHtml(s.name)}</span>
                  <span class="subtle">(${escapeHtml(ag?.name || s.agentId)}${escapeHtml(modelTag)})</span>
                </span>
                ${i < pl.steps.length - 1 ? `<span class="stage-arrow">${icon('chevronRight', 'svg-icon-sm')}</span>` : ''}
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  function renderWorkflowsView() {
    const customList = state.pipelines.filter((p) => !p.isBuiltin);
    const builtinList = state.pipelines.filter((p) => p.isBuiltin);
    return `
      <div class="page-container">
        <div class="section-header">
          <div>
            <h2 class="page-h2">工作流管理</h2>
            <p class="page-desc">挑一个常用场景直接开用，或点「新建画布工作流」像搭积木一样拼出自己的协作流程，不用懂代码语法。</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="createCanvasWorkflowBtn" class="btn btn-primary btn-sm" onclick="window.appUI.openCanvasEditor(null, 'dev_audit')">
              ${icon('workflow', 'svg-icon-sm')}<span>新建画布工作流</span>
            </button>
            <button id="createWorkflowBtn" class="btn btn-secondary btn-sm" onclick="window.appUI.openPipelineEditorModal()">
              ${icon('plus', 'svg-icon-sm')}<span>高级表单新建</span>
            </button>
          </div>
        </div>

        <div class="wf-quickstart-grid" aria-label="常用工作流场景">
          <button type="button" class="wf-quickstart-card" onclick="window.appUI.openCanvasEditor(null, 'dev_audit')">
            <strong>写代码 + 自动找茬</strong>
            <span>一个 AI 写，另一个 AI 检查，有问题自动打回重改，直到通过。</span>
          </button>
          <button type="button" class="wf-quickstart-card" onclick="window.appUI.openCanvasEditor(null, 'dev_audit_gate')">
            <strong>做完让我点头再交</strong>
            <span>AI 做完查完先暂停，等你亲自批准后再完成交付。</span>
          </button>
          <button type="button" class="wf-quickstart-card" onclick="window.appUI.openCanvasEditor(null, 'file_relay_pair')">
            <strong>跨客户端文件接力</strong>
            <span>像 Gemini 和 GPT 一样通过 协作.md 轮流接单协作。</span>
          </button>
          <button type="button" class="wf-quickstart-card" onclick="window.appUI.openCanvasEditor(null, 'blank')">
            <strong>空白画布自己拼</strong>
            <span>点左侧 AI 成员自动串成一条线，再按需要拖拽调整。</span>
          </button>
        </div>

        <div class="wf-section-title">
          <span>自定义工作流（${customList.length}）</span>
        </div>

        ${
          customList.length === 0
            ? `
          <div class="card" style="text-align:center;padding:28px 20px;">
            <p class="muted" style="margin:0 0 12px;">还没有自定义工作流。建议直接复制内置「开发 → 审计自动返工闭环」，然后更换 AI 成员、模型或提示词。</p>
            <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
              <button class="btn btn-primary btn-sm" onclick="window.appUI.clonePipeline('dev-audit-loop')">复制“开发 → 审计闭环”</button>
              <button class="btn btn-secondary btn-sm" onclick="window.appUI.openPipelineEditorModal()">从空白新建</button>
            </div>
          </div>
        `
            : `<div class="list-table">${customList.map((pl) => renderPipelineCard(pl, true)).join('')}</div>`
        }

        <div class="wf-section-title" style="margin-top:8px;">
          <span>内置受保护模板（${builtinList.length}）</span>
        </div>
        <div class="list-table">
          ${builtinList.map((pl) => renderPipelineCard(pl, false)).join('')}
        </div>
      </div>
    `;
  }

  function renderHistoryView() {
    const q = (state.historyQuery || '').trim().toLowerCase();
    const f = state.historyFilter;
    const isTrash = f === 'trash';
    const sourceList = isTrash ? (state.trashedRuns || []) : state.runs.filter((r) => !r.deletedAt);
    const filtered = sourceList.filter((r) => {
      if (isTrash) return true;
      if (f === 'archived') return Boolean(r.archived);
      if (r.archived) return false;
      if (f === 'running') return r.status === 'running' || r.status === 'paused' || r.status === 'waiting_input';
      if (f === 'attention') return r.status === 'review_failed' || r.status === 'waiting_input';
      if (f === 'failed') return r.status === 'failed' || r.status === 'review_failed' || r.status === 'aborted';
      if (f === 'completed') return r.status === 'completed';
      return true;
    }).filter((r) => {
      if (!q) return true;
      return (
        (r.title || '').toLowerCase().includes(q) ||
        (r.input || '').toLowerCase().includes(q) ||
        (r.workspaceDir || '').toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q)
      );
    });

    const trashedCount = (state.trashedRuns || []).length;
    const filters = [
      { id: 'all', label: '全部' },
      { id: 'running', label: '运行中与队列' },
      { id: 'attention', label: '等待人工处理' },
      { id: 'failed', label: '失败与中止' },
      { id: 'completed', label: '已完成' },
      { id: 'archived', label: '已归档' },
      { id: 'trash', label: `回收站 (${trashedCount})` },
    ];

    const locks = Array.isArray(state.workspaceLocks) ? state.workspaceLocks : [];
    const selectedIds = Array.from(state.selectedRunIds || []).filter((id) => filtered.some((r) => r.id === id));
    const allChecked = filtered.length > 0 && filtered.every((r) => state.selectedRunIds?.has(r.id));

    return `
      <div class="page-container">
        <div class="section-header">
          <div>
            <h2 class="page-h2">任务中心</h2>
            <p class="page-desc">统一管理并行任务、工作区写入队列、待人工处理项与回收站；删除任务记录绝不会删除磁盘源代码。</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <input type="text" class="input input-sm" placeholder="搜索任务标题、需求或目录..." value="${escapeHtml(state.historyQuery)}" oninput="window.appUI.setHistoryQuery(this.value)" />
            <div class="segmented">
              ${filters
                .map(
                  (ft) =>
                    `<button class="seg-btn ${state.historyFilter === ft.id ? 'active' : ''}" onclick="window.appUI.setHistoryFilter('${ft.id}')">${ft.label}</button>`
                )
                .join('')}
            </div>
          </div>
        </div>

        ${
          selectedIds.length > 0
            ? `
          <div class="batch-toolbar">
            <span>已选择 <strong>${selectedIds.length}</strong> 个任务（删除任务记录不会删除磁盘项目源码）</span>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${
                isTrash
                  ? `
                <button type="button" class="btn btn-primary btn-xs" onclick="window.appUI.batchRunAction('restore')">批量恢复</button>
                <button type="button" class="btn btn-danger btn-xs" onclick="window.appUI.batchRunAction('permanent_delete')">批量永久删除</button>
              `
                  : `
                <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.batchRunAction('archive')">批量归档</button>
                <button type="button" class="btn btn-danger btn-xs" onclick="window.appUI.batchRunAction('delete')">批量移入回收站</button>
              `
              }
              <button type="button" class="btn btn-ghost btn-xs" onclick="window.appUI.clearRunSelection()">取消选择</button>
            </div>
          </div>
        `
            : ''
        }

        ${
          locks.length > 0 && !isTrash
            ? `
          <div class="lock-banner">
            <strong>当前活跃工作区写入锁（同目录自动排队防覆盖）</strong>
            ${locks
              .map((lk) => {
                const activeRun = getRunById(lk.activeRunId);
                return `
                  <div style="font-size:12.5px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                    <span><code class="mono">${escapeHtml(lk.workspaceDir)}</code> · 正在执行：<strong>${escapeHtml(activeRun?.title || lk.activeRunId)}</strong></span>
                    <span class="badge badge-warning">${lk.queuedRunIds.length > 0 ? `排队等待：${lk.queuedRunIds.length} 个任务` : '独占写入中'}</span>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
            : ''
        }

        ${
          filtered.length > 0
            ? `
          <div style="display:flex;align-items:center;justify-content:space-between;padding:0 4px;">
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer;" class="muted">
              <input type="checkbox" ${allChecked ? 'checked' : ''} onchange="window.appUI.toggleSelectAllRuns(this.checked)" />
              <span>全选当前列表（共 ${filtered.length} 条）</span>
            </label>
          </div>
        `
            : ''
        }

        <div class="list-table">
          ${
            filtered.length === 0
              ? `<div class="card" style="text-align:center;padding:34px;"><span class="muted">${isTrash ? '回收站为空。' : '没有符合条件的任务记录。'}</span></div>`
              : filtered
                  .map((r) => {
                    const meta = runStatusMeta(r);
                    const dur = formatDuration(Math.max(0, Date.parse(r.updatedAt || r.createdAt) - Date.parse(r.createdAt)));
                    const isQueued = locks.some((lk) => lk.queuedRunIds.includes(r.id));
                    const isSel = state.selectedRunIds?.has(r.id);
                    return `
                      <div class="list-row" oncontextmenu="${isTrash ? '' : `event.preventDefault();event.stopPropagation();window.appUI.openRunContextMenu(event, ${jsArg(r.id)})`}">
                        <input type="checkbox" ${isSel ? 'checked' : ''} onclick="event.stopPropagation();" onchange="window.appUI.toggleRunSelection(${jsArg(r.id)}, this.checked)" />
                        <div style="min-width:0;flex:1;cursor:pointer;" onclick="${isTrash ? '' : `window.appUI.navigate('run', ${jsArg(r.id)})`}">
                          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                            <span class="badge ${meta.badge}"><span class="dot ${meta.dot}"></span>${escapeHtml(isQueued ? '排队等待工作区' : meta.label)}</span>
                            <strong>${escapeHtml(r.title || r.pipelineName)}</strong>
                            ${r.pinned ? `<span class="badge badge-primary">置顶</span>` : ''}
                            ${r.deletedAt ? `<span class="badge badge-error">回收站</span>` : ''}
                            ${r.checkpoints?.length ? `<span class="badge badge-muted">${r.checkpoints.length} 个检查点</span>` : ''}
                          </div>
                          <div class="muted" style="font-size:12.5px;margin-top:5px;">
                            ${escapeHtml(r.errorInfo?.title || `${r.pipelineName} · 第 ${r.round}/${r.maxRounds} 轮`)} · 耗时 ${escapeHtml(dur)} · ${escapeHtml(formatRelativeTime(r.deletedAt || r.updatedAt))}
                          </div>
                        </div>
                        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                          ${
                            isTrash
                              ? `
                            <button class="btn btn-primary btn-xs" onclick="window.appUI.restoreRun(${jsArg(r.id)})">恢复任务</button>
                            <button class="btn btn-danger btn-xs" onclick="window.appUI.openPermanentDeleteModal([${jsArg(r.id)}])">永久删除</button>
                          `
                              : `
                            <button class="btn btn-primary btn-xs" onclick="window.appUI.navigate('run', ${jsArg(r.id)})">${r.status === 'failed' || r.status === 'review_failed' ? '诊断与恢复' : '查看详情'}</button>
                            ${r.status === 'completed' ? `<button class="btn btn-secondary btn-xs" onclick="window.appUI.navigate('delivery', ${jsArg(r.id)})">成果交付</button>` : ''}
                            <button class="btn btn-secondary btn-xs" onclick="window.appUI.duplicateRun(${jsArg(r.id)})">复制任务</button>
                            <button class="btn btn-ghost btn-xs" onclick="window.appUI.softDeleteRun(${jsArg(r.id)})" title="移入回收站">${icon('trash', 'svg-icon-sm')}</button>
                            <button class="btn btn-ghost btn-xs" title="更多操作" onclick="event.stopPropagation();window.appUI.openRunContextMenu(event, ${jsArg(r.id)})">⋯</button>
                          `
                          }
                        </div>
                      </div>
                    `;
                  })
                  .join('')
          }
        </div>
      </div>
    `;
  }

  function renderSettingsView() {
    const s = state.settings;
    const srv = state.serverInfo || {};
    const mcpSnippet = JSON.stringify(
      {
        mcpServers: {
          'ai-combazation': {
            command: srv.mcpStdioCommand || 'ai-combazation.exe',
            args: srv.mcpStdioArgs || ['--mcp-stdio'],
          },
        },
      },
      null,
      2
    );

    return `
      <div class="page-container">
        <div class="section-header">
          <div>
            <h2 class="page-h2">系统设置</h2>
            <p class="page-desc">外观主题、界面模式、Antigravity MCP 集成、剪贴板监听与浏览器桥接均集中在此管理。</p>
          </div>
        </div>

        <!-- Appearance & UI Mode -->
        <div class="card" style="display:flex;flex-direction:column;gap:16px;">
          <h3 style="margin:0;font-size:16px;">外观与工作台体验</h3>
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
            <div>
              <strong>界面主题</strong>
              <div class="muted" style="font-size:13px;">默认跟随操作系统浅色/深色外观，切换后自动持久保存。</div>
            </div>
            <div class="segmented">
              <button class="seg-btn ${state.themePref === 'system' ? 'active' : ''}" onclick="window.appUI.applyTheme('system')">跟随系统</button>
              <button class="seg-btn ${state.themePref === 'dark' ? 'active' : ''}" onclick="window.appUI.applyTheme('dark')">深色</button>
              <button class="seg-btn ${state.themePref === 'light' ? 'active' : ''}" onclick="window.appUI.applyTheme('light')">浅色</button>
            </div>
          </div>

          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding-top:12px;border-top:1px solid var(--border);">
            <div>
              <strong>默认界面模式</strong>
              <div class="muted" style="font-size:13px;">简洁模式聚焦任务与协作结果；专业模式额外呈现原始提示词、CLI 日志与 JSON 元数据。</div>
            </div>
            <div class="segmented">
              <button class="seg-btn ${state.uiMode === 'simple' ? 'active' : ''}" onclick="window.appUI.setUiMode('simple')">简洁模式（默认）</button>
              <button class="seg-btn ${state.uiMode === 'pro' ? 'active' : ''}" onclick="window.appUI.setUiMode('pro')">专业模式</button>
            </div>
          </div>
        </div>

        <!-- Global Default Team Roles (Vendor-Agnostic 4-Layer Base) -->
        <div class="card" style="display:flex;flex-direction:column;gap:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <div>
              <h3 style="margin:0;font-size:16px;">全局默认团队角色（各工作流角色未在任务/模板/项目层面指定时生效）</h3>
              <div class="muted" style="font-size:13px;">统筹师与架构师可独立指派、自由互换，也允许由同一位 AI 成员兼任多个角色。</div>
            </div>
            <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.swapSettingDefaultRoles('coordinator', 'architect')">⇄ 互换统筹与架构</button>
          </div>
          <div class="advanced-grid" style="border-top:none;padding-top:0;">
            ${STANDARD_ROLES.map((r) => {
              const curVal = s.defaultRoles?.[r.id] || '';
              return `
                <div class="field-group">
                  <label class="field-label">${escapeHtml(r.label)}（<code>${escapeHtml(r.id)}</code>）</label>
                  <select id="setDefaultRole_${escapeHtml(r.id)}" class="select select-sm">
                    <option value="" ${!curVal ? 'selected' : ''}>未指派（留空）</option>
                    ${renderAgentOptions(curVal)}
                  </select>
                </div>
              `;
            }).join('')}
          </div>
          <div>
            <button class="btn btn-primary btn-sm" onclick="window.appUI.saveGeneralSettings()">保存全局角色与系统设置</button>
          </div>
        </div>

        <!-- Default Execution Settings -->
        <div class="card" style="display:flex;flex-direction:column;gap:14px;">
          <h3 style="margin:0;font-size:16px;">默认执行与剪贴板设置</h3>
          <div class="advanced-grid" style="border-top:none;padding-top:0;">
            <div class="field-group" style="grid-column: span 2;">
              <label class="field-label">默认工作目录（留空则每次按项目选择或自动创建独立目录）</label>
              <input id="setDefaultWs" type="text" class="input input-sm mono" value="${escapeHtml(s.defaultWorkspaceDir || '')}" placeholder="留空表示按项目决定" />
            </div>
            <div class="field-group">
              <label class="field-label">默认单步超时（秒）</label>
              <input id="setDefaultTimeout" type="number" class="input input-sm" min="30" max="3600" value="${Number(s.defaultTimeoutSec) || 900}" />
            </div>
          </div>
          <label style="display:inline-flex;align-items:center;gap:8px;font-size:13.5px;cursor:pointer;">
            <input id="setClipboardEnabled" type="checkbox" ${s.clipboardWatcherEnabled ? 'checked' : ''} />
            <span>启用后台剪贴板中继监听（仅在使用剪贴板中继通道时需要）</span>
          </label>
          <div>
            <button class="btn btn-primary btn-sm" onclick="window.appUI.saveGeneralSettings()">保存设置</button>
          </div>
        </div>

        <!-- Antigravity MCP & Browser Bridge -->
        <div class="card" style="display:flex;flex-direction:column;gap:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <div>
              <h3 style="margin:0;font-size:16px;">Antigravity MCP 与浏览器桥接配置</h3>
              <div class="muted" style="font-size:13px;">将复杂技术集成移出工作台首页，仅在首次接入或排查时使用。</div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn btn-primary btn-sm" onclick="window.appUI.writeAntigravityMcp()">一键写入 Antigravity MCP 配置</button>
              <button class="btn btn-secondary btn-sm" onclick="window.appUI.writeClaudeDesktopMcp('desktop_global', 'claude-code-local')">一键写入 Claude 桌面版 MCP 配置</button>
              <button class="btn btn-secondary btn-sm" onclick="window.appUI.exportBrowserExtension()">导出浏览器桥接扩展</button>
              <a class="btn btn-secondary btn-sm" href="/bridge/combazation-bridge.user.js" download="combazation-bridge.user.js">下载油猴脚本</a>
            </div>
          </div>

          <details class="collapsible-tech" ${state.uiMode === 'pro' ? 'open' : ''}>
            <summary>查看 MCP 配置 JSON 及本地服务诊断信息</summary>
            <div class="muted mono" style="font-size:12px;margin-top:8px;">
              Hub 地址：${escapeHtml(srv.url || location.origin)}<br/>
              MCP HTTP：${escapeHtml(srv.mcpHttpUrl || '')}<br/>
              Bridge WS：${escapeHtml(srv.wsBridgeUrl || '')}<br/>
              数据目录：${escapeHtml(srv.dataDir || '')}<br/>
              可执行文件：${escapeHtml(srv.executablePath || '')}
            </div>
            <pre class="code-block">${escapeHtml(mcpSnippet)}</pre>
          </details>
        </div>

        <!-- Detected Local Clients Diagnostic Table -->
        <div class="card" style="display:flex;flex-direction:column;gap:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <h3 style="margin:0;font-size:16px;">本机客户端检测详情</h3>
            <button class="btn btn-secondary btn-xs" onclick="window.appUI.redetectClients()">${icon('refresh', 'svg-icon-sm')}重新扫描</button>
          </div>
          <div class="list-table">
            ${state.detectedClients
              .map(
                (c) => `
              <div class="list-row">
                <div style="min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <strong>${escapeHtml(c.name)}</strong>
                    <span class="badge ${c.installed ? (c.authStatus === 'authenticated' ? 'badge-warning' : 'badge-muted') : 'badge-error'}">
                      ${c.installed ? (c.authStatus === 'authenticated' ? '已安装 · 检测到登录凭证' : '已安装 · 未检测到登录') : '未安装'}
                    </span>
                    ${c.version ? `<span class="mono muted" style="font-size:12px;">${escapeHtml(c.version)}</span>` : ''}
                  </div>
                  <div class="mono muted" style="font-size:12px;margin-top:4px;word-break:break-all;">
                    入口：${escapeHtml(c.entryPath || c.executablePath || '未检测到')} · 默认模型：${escapeHtml(c.defaultModel || '—')}
                  </div>
                  <div class="muted" style="font-size:12.5px;margin-top:2px;">${escapeHtml(c.authMethod || c.detail || '')}</div>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  // ------------------------------------------------------------------------
  // 14. Modal Helper & Dialogs (Folder Browser, Project, Agent Config, Confirm)
  // ------------------------------------------------------------------------
  function openModal(title, bodyHtml, footerHtml = '') {
    const root = document.getElementById('modalRoot');
    if (!root) return;
    root.classList.remove('hidden');
    root.innerHTML = `
      <div class="modal-dialog" onclick="event.stopPropagation()">
        <div class="modal-head">
          <h3 class="modal-title">${escapeHtml(title)}</h3>
          <button class="icon-btn" onclick="window.appUI.closeModal()" aria-label="关闭">${icon('x')}</button>
        </div>
        <div>${bodyHtml}</div>
        ${footerHtml ? `<div class="modal-actions">${footerHtml}</div>` : ''}
      </div>
    `;
    root.onclick = () => closeModal();
  }

  function closeModal() {
    state.agentForm = null;
    state.pipelineEditor = null;
    state.newProjectDraft = null;
    if (newProjectCheckTimer) {
      clearTimeout(newProjectCheckTimer);
      newProjectCheckTimer = null;
    }
    const root = document.getElementById('modalRoot');
    if (root) {
      root.classList.add('hidden');
      root.innerHTML = '';
    }
  }

  let folderPickerBusy = false;

  function setFolderPickerButtonsBusy(busy) {
    document.querySelectorAll('[data-folder-pick-btn]').forEach((btn) => {
      btn.disabled = Boolean(busy);
      if (busy) btn.setAttribute('aria-busy', 'true');
      else btn.removeAttribute('aria-busy');
    });
  }

  async function pickFolderUnified(purpose = 'select', startPath = '') {
    if (folderPickerBusy) {
      showToast('目录选择窗口已打开，请先完成或关闭当前窗口', 'info');
      return { status: 'busy' };
    }
    folderPickerBusy = true;
    setFolderPickerButtonsBusy(true);
    try {
      const res = await fetch('/api/system/pick-folder', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ai-combazation-ui',
        },
        body: JSON.stringify({
          initialDir: String(startPath || '').trim(),
          purpose: purpose === 'bind' ? 'bind' : 'select',
        }),
      });
      const text = await res.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }

      if (res.status === 409 || data?.status === 'busy') {
        showToast(data?.error || '目录选择窗口已打开，请先完成或关闭当前窗口', 'info');
        return { status: 'busy' };
      }

      if (!res.ok) {
        showToast(`${data?.error || '原生目录窗口当前不可用，已切换到内置目录浏览'}${data?.code ? `（${data.code}）` : ''}`, 'warning');
        await openFolderPickerModal(purpose, startPath);
        return { status: 'fallback' };
      }

      if (data?.status === 'selected' && typeof data.path === 'string' && data.path.trim()) {
        await window.appUI.confirmFolderPick(purpose, data.path.trim());
        return { status: 'selected', path: data.path.trim() };
      }

      if (data?.status === 'cancelled') {
        // User cancelled or closed native dialog: keep original path, mode & draft untouched, NEVER open a second modal!
        return { status: 'cancelled' };
      }

      showToast(`${data?.reason || '本机原生目录窗口暂不可用，已切换到内置目录浏览'}${data?.code ? `（${data.code}）` : ''}`, 'info');
      await openFolderPickerModal(purpose, startPath);
      return { status: 'fallback' };
    } catch {
      showToast('本机原生目录窗口暂不可用，已切换到内置目录浏览', 'warning');
      await openFolderPickerModal(purpose, startPath);
      return { status: 'fallback' };
    } finally {
      folderPickerBusy = false;
      setFolderPickerButtonsBusy(false);
    }
  }

  function normalizePickedFilePath(absPath) {
    const raw = String(absPath || '').trim();
    if (!raw) return '';
    if (state.draft.workspaceMode === 'selected' && state.draft.workspacePath) {
      const rootClean = String(state.draft.workspacePath).replace(/[\\/]+$/, '');
      const rootCmp = rootClean.toLowerCase();
      const rawCmp = raw.toLowerCase();
      if (rawCmp.startsWith(rootCmp + '\\') || rawCmp.startsWith(rootCmp + '/')) {
        return raw.slice(rootClean.length + 1).replace(/\\/g, '/');
      }
    }
    return raw;
  }

  async function pickFilesUnified(purpose = 'context', startPath = '') {
    if (folderPickerBusy) {
      showToast('文件或目录选择窗口已打开，请先完成或关闭当前窗口', 'info');
      return { status: 'busy' };
    }
    folderPickerBusy = true;
    setFolderPickerButtonsBusy(true);
    try {
      const res = await fetch('/api/system/pick-files', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ai-combazation-ui',
        },
        body: JSON.stringify({
          initialDir: String(startPath || '').trim(),
          purpose: purpose === 'review' ? 'review' : 'context',
          multiple: true,
        }),
      });
      const text = await res.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }

      if (res.status === 409 || data?.status === 'busy') {
        showToast(data?.error || '文件或目录选择窗口已打开，请先完成或关闭当前窗口', 'info');
        return { status: 'busy' };
      }

      if (!res.ok) {
        showToast(`${data?.error || '原生文件窗口当前不可用，请手动输入文件路径'}${data?.code ? `（${data.code}）` : ''}`, 'warning');
        if (purpose !== 'review') state.draft.showFilesInput = true;
        renderCurrentPage();
        return { status: 'fallback' };
      }

      if (data?.status === 'selected' && Array.isArray(data.paths) && data.paths.length > 0) {
        const normalized = data.paths.map(normalizePickedFilePath).filter(Boolean);
        let added = 0;
        if (purpose === 'review') {
          const existing = (state.draft.reviewFilesText || '')
            .split(/[,，\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
          const seen = new Set(existing.map((s) => s.toLowerCase()));
          for (const p of normalized) {
            if (!seen.has(p.toLowerCase())) {
              seen.add(p.toLowerCase());
              existing.push(p);
              added++;
            }
          }
          state.draft.reviewFilesText = existing.join(', ');
          writeStorage(LS.draftReviewFiles, state.draft.reviewFilesText);
          renderCurrentPage();
          showToast(added > 0 ? `已添加 ${added} 个审查文件` : '所选文件已在列表中', 'success');
        } else {
          const seen = new Set(state.draft.contextFiles.map((s) => s.toLowerCase()));
          for (const p of normalized) {
            if (!seen.has(p.toLowerCase())) {
              seen.add(p.toLowerCase());
              state.draft.contextFiles.push(p);
              added++;
            }
          }
          state.draft.showFilesInput = true;
          renderCurrentPage();
          showToast(added > 0 ? `已添加 ${added} 个文档` : '所选文档已在列表中', 'success');
        }
        return { status: 'selected', paths: normalized };
      }

      if (data?.status === 'cancelled') {
        return { status: 'cancelled' };
      }

      showToast(`${data?.reason || '本机原生文件窗口暂不可用，请手动输入文件路径'}${data?.code ? `（${data.code}）` : ''}`, 'info');
      if (purpose !== 'review') state.draft.showFilesInput = true;
      renderCurrentPage();
      return { status: 'fallback' };
    } catch {
      showToast('本机原生文件窗口暂不可用，请手动输入文件路径', 'warning');
      if (purpose !== 'review') state.draft.showFilesInput = true;
      renderCurrentPage();
      return { status: 'fallback' };
    } finally {
      folderPickerBusy = false;
      setFolderPickerButtonsBusy(false);
    }
  }

  async function openFolderPickerModal(purpose = 'select', startPath = '') {
    try {
      const qs = startPath ? `?path=${encodeURIComponent(startPath)}` : '';
      let info;
      try {
        info = await api(`/api/system/browse-dirs${qs}`);
      } catch (firstErr) {
        if (startPath) {
          info = await api('/api/system/browse-dirs');
        } else {
          throw firstErr;
        }
      }
      const listHtml = `
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div style="display:flex;gap:8px;">
            <input id="pickerDirectPath" type="text" class="input input-sm mono" style="flex:1;" value="${escapeHtml(info.path)}" />
            <button class="btn btn-secondary btn-sm" onclick="window.appUI.openFolderPickerModal('${purpose}', document.getElementById('pickerDirectPath').value)">跳转</button>
          </div>
          ${info.parent ? `<button class="list-row" style="padding:8px 12px;" onclick="window.appUI.openFolderPickerModal('${purpose}', ${jsArg(info.parent)})"><span>.. 返回上一级 (${escapeHtml(info.parent)})</span></button>` : ''}
          <div style="max-height:280px;overflow-y:auto;display:flex;flex-direction:column;gap:4px;">
            ${
              info.directories.length > 0
                ? info.directories
                    .map(
                      (dir) => `
                  <button class="sidebar-entry" style="padding:7px 10px;" onclick="window.appUI.openFolderPickerModal('${purpose}', ${jsArg(dir.path)})">
                    <span class="sidebar-entry-main">${icon('folder', 'svg-icon-sm')}<span class="truncate">${escapeHtml(dir.name)}</span></span>
                    ${icon('chevronRight', 'svg-icon-sm')}
                  </button>
                `
                    )
                    .join('')
                : `<div class="muted" style="padding:12px;">当前目录下没有子文件夹</div>`
            }
          </div>
        </div>
      `;
      const isParentPick = purpose === 'new-project-parent';
      openModal(
        isParentPick ? '选择项目保存位置（父目录）' : '选择本机项目目录',
        listHtml,
        isParentPick
          ? `
            <button class="btn btn-secondary btn-sm" onclick="window.appUI.returnToNewProjectModal()">返回</button>
            <button class="btn btn-primary btn-sm" onclick="window.appUI.confirmNewProjectParentPick(document.getElementById('pickerDirectPath').value)">选择此位置</button>
          `
          : `
            <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
            <button class="btn btn-primary btn-sm" onclick="window.appUI.confirmFolderPick('${purpose}', document.getElementById('pickerDirectPath').value)">选择此目录</button>
          `
      );
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  let newProjectCheckTimer = null;
  let newProjectCheckSeq = 0;

  function getParentDirPath(dirPath) {
    const raw = String(dirPath || '').trim();
    if (!raw) return '';
    if (/^[a-zA-Z]:[\\/]*$/.test(raw)) return `${raw.slice(0, 2)}\\`;
    if (/^\/+$/.test(raw)) return '/';
    const stripped = raw.replace(/[\\/]+$/, '');
    const idx = Math.max(stripped.lastIndexOf('\\'), stripped.lastIndexOf('/'));
    if (idx < 0) return stripped;
    if (idx === 0) return '/';
    const parent = stripped.slice(0, idx);
    if (/^[a-zA-Z]:$/.test(parent)) return `${parent}\\`;
    return parent;
  }

  function joinPathSmart(parentDir, childName) {
    const parent = String(parentDir || '').trim();
    const child = String(childName || '').trim();
    if (!parent) return child;
    if (!child) return parent;
    const isWin = parent.includes('\\') || /^[a-zA-Z]:/.test(parent);
    const sep = isWin ? '\\' : '/';
    if (/^[a-zA-Z]:[\\/]*$/.test(parent)) return `${parent.slice(0, 2)}\\${child}`;
    if (/^\/+$/.test(parent)) return `/${child}`;
    return `${parent.replace(/[\\/]+$/, '')}${sep}${child}`;
  }

  function sanitizeFolderName(rawName) {
    let s = String(rawName || '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
      .replace(/\s+/g, ' ')
      .replace(/-+/g, '-')
      .trim()
      .replace(/\.+$/, '')
      .trim();
    if (!s) return '';
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) s = `${s}-dir`;
    return s.slice(0, 64).trim();
  }

  function getDefaultWorkspacesRoot() {
    const configured = String(state.settings?.defaultWorkspaceDir || '').trim();
    if (configured) return configured;
    return state.serverInfo?.dataDir ? `${state.serverInfo.dataDir}\\workspaces` : '';
  }

  function getRankedProjectParentDirs() {
    const counts = new Map();
    for (const p of state.projects || []) {
      if (!p || p.archived || !p.path) continue;
      const parent = getParentDirPath(p.path);
      const norm = normalizePathForMatch(parent);
      if (!parent || !norm) continue;
      const ts = Date.parse(p.lastUsedAt || p.createdAt || '') || 0;
      const existing = counts.get(norm);
      if (existing) {
        existing.count += 1;
        if (ts > existing.lastUsed) existing.lastUsed = ts;
      } else {
        counts.set(norm, { path: parent, count: 1, lastUsed: ts });
      }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || b.lastUsed - a.lastUsed);
  }

  function getDefaultNewProjectParentDir() {
    const lastUsed = readStorage(LS.lastNewProjectParentDir, '').trim();
    if (lastUsed) return lastUsed;
    if (state.draft.workspaceMode === 'selected' && state.draft.workspacePath) {
      const curParent = getParentDirPath(state.draft.workspacePath);
      if (curParent) return curParent;
    }
    const ranked = getRankedProjectParentDirs();
    if (ranked.length > 0) return ranked[0].path;
    return getDefaultWorkspacesRoot();
  }

  function getFrequentParentDirs() {
    const items = [];
    const seen = new Set();
    const defaultRoot = getDefaultWorkspacesRoot();
    const defaultNorm = normalizePathForMatch(defaultRoot);
    const pushItem = (dirPath, customLabel = '') => {
      const p = String(dirPath || '').trim();
      const norm = normalizePathForMatch(p);
      if (!p || !norm || seen.has(norm)) return;
      seen.add(norm);
      const label = customLabel || (defaultNorm && norm === defaultNorm ? '默认工作区' : p);
      items.push({ path: p, label });
    };

    const lastUsed = readStorage(LS.lastNewProjectParentDir, '').trim();
    if (lastUsed) pushItem(lastUsed);
    if (state.draft.workspaceMode === 'selected' && state.draft.workspacePath) {
      pushItem(getParentDirPath(state.draft.workspacePath));
    }
    for (const r of getRankedProjectParentDirs()) {
      pushItem(r.path);
    }
    if (defaultRoot) pushItem(defaultRoot, '默认工作区');
    return items.slice(0, 3);
  }

  function computeNewProjectTargetPath(draft) {
    if (!draft) return '';
    const parentDir = String(draft.parentDir || '').trim();
    const effectiveFolder = draft.folderCustomized
      ? sanitizeFolderName(draft.folderName)
      : sanitizeFolderName(draft.name);
    if (!parentDir || !effectiveFolder) return '';
    return joinPathSmart(parentDir, effectiveFolder);
  }

  function renderNewProjectPathHint(draft, targetPath) {
    const hintEl = document.getElementById('newProjPathHint');
    if (!hintEl) return;
    if (!String(draft?.parentDir || '').trim()) {
      hintEl.innerHTML = `<span class="dot dot-warning"></span><span>请选择或填写保存位置（父目录）</span>`;
      return;
    }
    if (!targetPath) {
      hintEl.innerHTML = `<span class="subtle">输入项目名称后将自动生成子目录路径</span>`;
      return;
    }
    if (draft.pathCheckPath !== targetPath || !draft.pathCheck) {
      hintEl.innerHTML = `<span class="subtle">正在检查目标目录...</span>`;
      return;
    }
    const res = draft.pathCheck;
    if (!res.exists && res.writable) {
      hintEl.innerHTML = `<span class="dot dot-success"></span><span style="color:var(--success);">将自动创建新目录</span>`;
    } else if (!res.exists && !res.writable) {
      hintEl.innerHTML = `<span class="dot dot-error"></span><span style="color:var(--error);">上级路径不可写，请更换保存位置</span>`;
    } else if (res.exists && res.isDir) {
      hintEl.innerHTML = `<span class="dot dot-warning"></span><span style="color:var(--warning);">该目录已存在，确认后将直接绑定此目录（不会清空现有文件）</span>`;
    } else if (res.exists && !res.isDir) {
      hintEl.innerHTML = `<span class="dot dot-error"></span><span style="color:var(--error);">目标路径已被同名文件占用，请更换文件夹名</span>`;
    } else {
      hintEl.innerHTML = `<span class="subtle">${escapeHtml(res.message || '')}</span>`;
    }
  }

  function updateNewProjectPreview(immediateCheck = false) {
    const draft = state.newProjectDraft;
    if (!draft) return;
    const effectiveFolder = draft.folderCustomized
      ? sanitizeFolderName(draft.folderName)
      : sanitizeFolderName(draft.name);
    const targetPath = computeNewProjectTargetPath(draft);

    const finalEl = document.getElementById('newProjFinalPath');
    if (finalEl) {
      if (targetPath) {
        finalEl.textContent = targetPath;
        finalEl.classList.remove('subtle');
      } else if (draft.parentDir.trim()) {
        finalEl.textContent = joinPathSmart(draft.parentDir.trim(), '<项目名称>');
        finalEl.classList.add('subtle');
      } else {
        finalEl.textContent = '请先选择保存位置并输入项目名称';
        finalEl.classList.add('subtle');
      }
    }

    const hiddenPathEl = document.getElementById('newProjPath');
    if (hiddenPathEl) hiddenPathEl.value = targetPath;

    const folderInput = document.getElementById('newProjFolderName');
    if (folderInput && !draft.folderCustomized && document.activeElement !== folderInput) {
      folderInput.value = effectiveFolder;
    }

    const resetBtn = document.getElementById('newProjResetFolderBtn');
    if (resetBtn) resetBtn.classList.toggle('hidden', !draft.folderCustomized);

    const parentNorm = normalizePathForMatch(draft.parentDir);
    document.querySelectorAll('.new-proj-preset-chip').forEach((btn) => {
      const chipNorm = normalizePathForMatch(btn.getAttribute('data-preset-path') || '');
      btn.classList.toggle('active', Boolean(parentNorm && chipNorm && parentNorm === chipNorm));
    });

    if (newProjectCheckTimer) {
      clearTimeout(newProjectCheckTimer);
      newProjectCheckTimer = null;
    }

    if (!targetPath || !draft.parentDir.trim()) {
      draft.pathCheck = null;
      draft.pathCheckPath = '';
      renderNewProjectPathHint(draft, targetPath);
      return;
    }

    if (draft.pathCheckPath === targetPath && draft.pathCheck) {
      renderNewProjectPathHint(draft, targetPath);
      return;
    }

    renderNewProjectPathHint(draft, targetPath);
    const seq = ++newProjectCheckSeq;
    const runCheck = async () => {
      try {
        const res = await api('/api/system/check-path', {
          method: 'POST',
          body: JSON.stringify({ path: targetPath }),
        });
        if (seq !== newProjectCheckSeq || !state.newProjectDraft) return;
        state.newProjectDraft.pathCheck = res;
        state.newProjectDraft.pathCheckPath = targetPath;
        renderNewProjectPathHint(state.newProjectDraft, computeNewProjectTargetPath(state.newProjectDraft));
      } catch (err) {
        if (seq !== newProjectCheckSeq || !state.newProjectDraft) return;
        state.newProjectDraft.pathCheck = { ok: false, exists: false, isDir: false, writable: false, message: err.message };
        state.newProjectDraft.pathCheckPath = targetPath;
        renderNewProjectPathHint(state.newProjectDraft, computeNewProjectTargetPath(state.newProjectDraft));
      }
    };

    if (immediateCheck) {
      void runCheck();
    } else {
      newProjectCheckTimer = setTimeout(() => {
        newProjectCheckTimer = null;
        void runCheck();
      }, 220);
    }
  }

  function openNewProjectModal(initialDraft = null) {
    const defaultParent = getDefaultNewProjectParentDir();
    const draft = initialDraft
      ? { ...initialDraft }
      : {
          name: '',
          parentDir: defaultParent,
          folderName: '',
          folderCustomized: false,
          customFolderOpen: false,
          description: '',
          pathCheck: null,
          pathCheckPath: '',
        };
    state.newProjectDraft = draft;
    const presets = getFrequentParentDirs();
    const parentNorm = normalizePathForMatch(draft.parentDir);

    openModal(
      '新建项目目录',
      `
        <div style="display:flex;flex-direction:column;gap:12px;">
          <div class="field-group">
            <label class="field-label">项目名称 <span style="color:var(--error);">*</span></label>
            <input
              id="newProjName"
              type="text"
              class="input"
              value="${escapeHtml(draft.name)}"
              placeholder="例如：扫雷网页版"
              oninput="window.appUI.onNewProjectNameInput(this.value)"
              onkeydown="window.appUI.onNewProjectKeydown(event)"
            />
          </div>

          <div class="field-group">
            <label class="field-label">保存位置（父目录）</label>
            <div class="new-proj-parent-row">
              <input
                id="newProjParentDir"
                type="text"
                class="input mono"
                style="flex:1;min-width:0;"
                value="${escapeHtml(draft.parentDir)}"
                placeholder="例如：I:\\workspaces"
                oninput="window.appUI.onNewProjectParentInput(this.value)"
                onkeydown="window.appUI.onNewProjectKeydown(event)"
              />
              <button type="button" id="newProjPickParentBtn" data-folder-pick-btn class="btn btn-secondary btn-sm" onclick="window.appUI.pickNewProjectParentFolder()">选择位置...</button>
              <button type="button" id="newProjBrowseParentBtn" class="btn btn-ghost btn-sm" title="使用应用内置目录浏览弹窗" onclick="window.appUI.browseNewProjectParentFolder()">内置浏览</button>
            </div>
            ${
              presets.length > 0
                ? `<div id="newProjParentPresets" class="new-proj-presets">
                    <span class="subtle" style="font-size:11.5px;">常用位置：</span>
                    ${presets
                      .map((item) => {
                        const isAct = Boolean(parentNorm && normalizePathForMatch(item.path) === parentNorm);
                        return `<button type="button" class="new-proj-preset-chip ${isAct ? 'active' : ''}" data-preset-path="${escapeHtml(item.path)}" title="${escapeHtml(item.path)}" onclick="window.appUI.selectNewProjectParentPreset(${jsArg(item.path)})">${escapeHtml(item.label)}</button>`;
                      })
                      .join('')}
                  </div>`
                : ''
            }
          </div>

          <div class="new-proj-preview-box">
            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
              <div style="display:flex;align-items:baseline;gap:6px;min-width:0;flex:1;">
                <span class="subtle" style="font-size:12px;flex-shrink:0;">最终目录：</span>
                <code id="newProjFinalPath" class="mono new-proj-final-path"></code>
              </div>
              <button type="button" id="newProjToggleFolderBtn" class="link-btn" style="font-size:12px;flex-shrink:0;" onclick="window.appUI.toggleNewProjectCustomFolder()">${draft.customFolderOpen ? '收起文件夹名' : '自定义文件夹名'}</button>
            </div>
            <input id="newProjPath" type="hidden" value="" />
            <div id="newProjCustomFolderRow" class="${draft.customFolderOpen ? '' : 'hidden'}" style="display:flex;align-items:center;gap:8px;">
              <input
                id="newProjFolderName"
                type="text"
                class="input input-sm mono"
                style="flex:1;min-width:0;"
                value="${escapeHtml(draft.folderCustomized ? draft.folderName : sanitizeFolderName(draft.name))}"
                placeholder="例如：minesweeper"
                oninput="window.appUI.onNewProjectFolderInput(this.value)"
                onkeydown="window.appUI.onNewProjectKeydown(event)"
              />
              <button type="button" id="newProjResetFolderBtn" class="link-btn ${draft.folderCustomized ? '' : 'hidden'}" style="font-size:11.5px;flex-shrink:0;" onclick="window.appUI.resetNewProjectFolderName()">恢复跟随项目名</button>
            </div>
            <div id="newProjPathHint" class="new-proj-path-hint"></div>
          </div>

          <div class="field-group">
            <label class="field-label">项目简述（可选）</label>
            <input
              id="newProjDesc"
              type="text"
              class="input"
              value="${escapeHtml(draft.description)}"
              placeholder="例如：纯前端 HTML/JS 扫雷小游戏"
              oninput="window.appUI.onNewProjectDescInput(this.value)"
              onkeydown="window.appUI.onNewProjectKeydown(event)"
            />
          </div>
        </div>
      `,
      `
        <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
        <button id="newProjSubmitBtn" class="btn btn-primary btn-sm" onclick="window.appUI.submitNewProject()">创建并使用</button>
      `
    );

    updateNewProjectPreview(true);
    requestAnimationFrame(() => document.getElementById('newProjName')?.focus());
  }

  const API_PROVIDER_PRESETS = [
    { id: 'preset:anthropic', name: 'Anthropic Claude API (BYOK)', apiFormat: 'anthropic', apiBaseUrl: 'https://api.anthropic.com' },
    { id: 'preset:openai', name: 'OpenAI 官方', apiFormat: 'openai', apiBaseUrl: 'https://api.openai.com/v1' },
    { id: 'preset:deepseek', name: 'DeepSeek 官方 API', apiFormat: 'openai', apiBaseUrl: 'https://api.deepseek.com/v1' },
    { id: 'preset:gemini', name: 'Google Gemini API', apiFormat: 'gemini', apiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
    { id: 'preset:ollama', name: 'Ollama 本地模型', apiFormat: 'ollama', apiBaseUrl: 'http://127.0.0.1:11434' },
    { id: 'preset:custom', name: '自定义 OpenAI 兼容服务商 / 中转站', apiFormat: 'openai', apiBaseUrl: '' },
  ];

  function slugifyAgentId(name, prefix = 'agent') {
    const base = String(name || '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24);
    const seed = base || prefix;
    if (!state.agents.some((a) => a.id === seed)) return seed;
    let i = 2;
    while (state.agents.some((a) => a.id === `${seed}-${i}`)) i += 1;
    return `${seed}-${i}`;
  }

  function safeOriginHost(urlStr) {
    try {
      return new URL(urlStr).host;
    } catch {
      return urlStr || '';
    }
  }

  function findCachedModelsForForm(f) {
    const groups = state.modelsOverview.groups || [];
    if (f.adapter === 'cli' && f.cliPreset === 'codex') {
      const g = groups.find((x) => x.provider === 'codex');
      return g || null;
    }
    if (f.adapter === 'cli' && f.cliPreset === 'claude') {
      const g = groups.find((x) => x.provider === 'claude');
      return g || null;
    }
    if (f.adapter === 'cli' && f.cliPreset === 'dsh') {
      const prov = (f.dshProvider || 'deepseek-account').toLowerCase();
      const g = groups.find((x) => x.provider.toLowerCase() === prov);
      return g || null;
    }
    if (f.adapter === 'api') {
      if (f.apiProviderId) {
        const g = groups.find((x) => x.provider === f.apiProviderId);
        if (g) return g;
      }
      if (f.apiFormat === 'gemini') {
        const g = groups.find((x) => x.provider === 'gemini-api');
        if (g) return g;
      }
      if (f.apiFormat === 'anthropic') {
        const g = groups.find((x) => x.provider === 'anthropic');
        if (g) return g;
      }
      const host = safeOriginHost(f.apiBaseUrl).toLowerCase();
      if (host) {
        const g = groups.find((x) => x.adapter === 'api' && x.provider.toLowerCase().includes(host));
        if (g) return g;
      }
    }
    return null;
  }

  function resolveRunAuditorAgentClient(run) {
    if (!run) return null;
    const snapAudit = (run.pipelineSnapshot?.agentBindings || []).find((b) =>
      (run.pipelineSnapshot?.steps || []).some((s) => s.id === b.stepId && s.stepType === 'audit')
    );
    const lastAuditAgentId =
      snapAudit?.agentId ||
      [...(run.messages || [])].reverse().find((m) => m.role === 'audit')?.fromAgentId ||
      run.roleAssignments?.auditor ||
      state.settings?.defaultRoles?.auditor ||
      '';
    return lastAuditAgentId ? getAgent(lastAuditAgentId) : null;
  }

  function openGrantApiWorkspaceWriteModal(runId, auditorAgent) {
    if (!auditorAgent) return;
    const run = runId ? getRunById(runId) : null;
    const wsLabel = run?.workspaceDir || '当前任务项目工作目录';
    openModal(
      `手动授予「${escapeHtml(auditorAgent.name)}」本地工作区写入权限？`,
      `
        <div class="field-group" style="font-size:13px;line-height:1.6;">
          <p style="margin:0 0 8px;">
            成员 <strong>${escapeHtml(auditorAgent.name)}</strong> 当前使用 <code>API</code> 通道，默认关闭本地文件写入权限。
          </p>
          <p class="muted" style="margin:0 0 8px;">
            手动开启后，Hub 将在<strong>开发</strong>与<strong>审计官接管修复</strong>阶段为她提供内置安全文件工具（<code>list_files</code> / <code>read_file</code> / <code>patch_file</code> / <code>write_file</code> / <code>delete_file</code>）：
          </p>
          <ul class="muted" style="margin:0 0 8px;padding-left:18px;">
            <li>严格限制在授权工作目录内：<code>${escapeHtml(wsLabel)}</code></li>
            <li>禁止路径越界（<code>..</code> / 符号链接逃逸）、禁止修改 <code>.git</code>、不执行任意终端命令</li>
            <li>只读审查（<code>code_review</code>）与独立最终复审阶段仍自动禁止写入</li>
            <li>可随时在「AI 团队 → 编辑配置」中取消勾选收回权限</li>
          </ul>
        </div>
      `,
      `
        <button class="btn btn-ghost btn-sm" onclick="window.appUI.closeModal()">取消</button>
        <button class="btn btn-secondary btn-sm" onclick="window.appUI.grantApiWorkspaceWrite(${jsArg(auditorAgent.id)}, ${jsArg(runId || '')}, false)">仅授予权限</button>
        <button class="btn btn-primary btn-sm" onclick="window.appUI.grantApiWorkspaceWrite(${jsArg(auditorAgent.id)}, ${jsArg(runId || '')}, true)">确认授予权限并立即接管修复</button>
      `
    );
  }

  function openAgentModal(agentId, seedPreset = null) {
    const existing = agentId ? getAgent(agentId) : null;
    const cfg = existing?.config || {};
    const seed = seedPreset || {};
    const adapter = existing ? existing.adapter : seed.adapter || 'cli';
    const cliPreset = existing
      ? cfg.cliPreset || 'generic'
      : seed.cliPreset || (adapter === 'cli' ? 'codex' : 'generic');
    const codexClient = state.detectedClients.find((c) => c.id === 'codex');
    const dshClient = state.detectedClients.find((c) => c.id === 'deepseek-harness');
    const claudeClient = state.detectedClients.find((c) => c.id === 'claude_cli');

    const initialModel = existing
      ? cfg.cliModel || cfg.model || ''
      : seed.model || '';
    const initialEffort = existing
      ? cfg.codexReasoningEffort || cfg.dshReasoningEffort || cfg.reasoningEffort || ''
      : seed.reasoningEffort || '';
    const initialBaseUrl = existing
      ? cfg.apiBaseUrl || ''
      : seed.apiBaseUrl || '';

    state.agentForm = {
      isEdit: Boolean(existing),
      id: existing ? existing.id : seed.id || '',
      name: existing ? existing.name : seed.name || '',
      role: existing ? existing.role || '开发工程师' : seed.role || (cliPreset === 'codex' ? '代码审计员' : '开发工程师'),
      color: existing ? existing.color || '#3b82f6' : seed.color || (cliPreset === 'codex' ? '#10b981' : '#3b82f6'),
      adapter,
      cliPreset,
      selectedProviderPreset: existing ? (cfg.apiProviderId ? `saved:${cfg.apiProviderId}` : '') : (seed.selectedProviderPreset || ''),
      dshProvider: existing ? cfg.dshProvider || 'deepseek-account' : seed.dshProvider || 'deepseek-account',
      cliPath: existing
        ? (cliPreset === 'dsh' ? cfg.dshBinPath || '' : cfg.cliCommand || '')
        : cliPreset === 'codex'
          ? codexClient?.executablePath || ''
          : cliPreset === 'dsh'
            ? dshClient?.entryPath || ''
            : cliPreset === 'claude'
              ? claudeClient?.executablePath || ''
              : '',
      codexSandbox: existing ? cfg.codexSandbox || 'read-only' : seed.codexSandbox || 'read-only',
      claudePermissionMode: existing ? cfg.claudePermissionMode || 'default' : seed.claudePermissionMode || 'default',
      relayDir: existing ? cfg.relayDir || '' : seed.relayDir || '',
      activeQuickPreset: seed.quickPreset || '',
      apiFormat: existing ? cfg.apiFormat || 'openai' : seed.apiFormat || 'openai',
      apiProviderId: existing ? cfg.apiProviderId || '' : seed.apiProviderId || '',
      apiBaseUrl: initialBaseUrl,
      originalApiBaseUrl: existing ? cfg.apiBaseUrl || '' : '',
      apiKey: '',
      hasSavedApiKey: Boolean(existing && cfg.hasApiKey),
      apiKeyMasked: existing ? cfg.apiKeyMasked || '' : '',
      allowWorkspaceWrite: Boolean(existing ? cfg.allowWorkspaceWrite : seed.allowWorkspaceWrite),
      model: initialModel,
      modelDisplayName: existing ? cfg.modelDisplayName || '' : seed.modelDisplayName || '',
      modelSource: existing ? cfg.modelSource || '' : '',
      reasoningEffort: initialEffort,
      effortNotice: '',
      timeoutSec: Number(cfg.cliTimeoutSec || cfg.apiTimeoutSec || 900),
      cliReuseSession: Boolean(cfg.cliReuseSession),
      customDiscoveryCommand: cfg.customDiscoveryCommand || '',
      systemPrompt: existing ? existing.systemPrompt || '' : seed.systemPrompt || '',
      personaMode: existing?.personaMode || seed.personaMode || 'auto',
      personaId: existing?.personaId || seed.personaId || '',
      showAdvanced: false,
      manualModelMode: false,
      modelSearch: '',
      onlyFavorites: false,
      discovering: false,
      testingModel: false,
      testingConn: false,
      discoveryResult: null,
      models: [],
    };

    // Pre-populate immediately from cache if available (zero waiting on reopen!)
    const cached = findCachedModelsForForm(state.agentForm);
    if (cached) {
      state.agentForm.models = cached.models || [];
      state.agentForm.discoveryResult = {
        ok: true,
        source: cached.source,
        sourceLabel: cached.sourceLabel,
        controlMode: cached.controlMode,
        fetchedAt: cached.fetchedAt,
        fromCache: true,
        warning: cached.warning,
        provider: cached.provider,
        providerLabel: cached.providerLabel,
      };
    }

    renderAgentModal();
  }

  function renderAgentModalListHtml(f) {
    const q = (f.modelSearch || '').trim().toLowerCase();
    const visibleModels = (f.models || []).filter((m) => {
      if (f.onlyFavorites && !m.favorite) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        (m.displayName || '').toLowerCase().includes(q) ||
        (m.customDisplayName || '').toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q)
      );
    });
    if (visibleModels.length === 0) {
      return `<div class="muted" style="padding:10px;font-size:12.5px;">没有匹配“${escapeHtml(f.modelSearch)}”的模型，可点击右上角“手动输入 ID”。</div>`;
    }
    return visibleModels
      .map((m) => {
        const isSel = m.id === f.model;
        const label = m.customDisplayName || m.displayName || m.id;
        const effCnt = m.supportedReasoningEfforts?.length || 0;
        return `
          <button type="button" class="model-option-item ${isSel ? 'selected' : ''}" onclick="window.appUI.selectModelInAgentModal(${jsArg(m.id)})">
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <strong style="font-size:13px;">${escapeHtml(label)}</strong>
                <code class="mono subtle" style="font-size:11.5px;">${escapeHtml(m.id)}</code>
                ${m.isDefault ? `<span class="badge badge-primary" style="font-size:10.5px;">默认</span>` : ''}
                ${m.favorite ? `<span style="color:#f59e0b;font-size:12px;">★</span>` : ''}
                ${m.verified ? `<span class="badge badge-success" style="font-size:10.5px;">已验证</span>` : ''}
              </div>
              ${m.description ? `<div class="subtle truncate" style="font-size:11.5px;margin-top:2px;">${escapeHtml(m.description)}</div>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
              ${effCnt > 0 ? `<span class="badge badge-muted" style="font-size:10.5px;">${effCnt} 档推理</span>` : ''}
              ${m.contextWindow ? `<span class="badge badge-muted" style="font-size:10.5px;">${Math.round(m.contextWindow / 1000)}K</span>` : ''}
            </div>
          </button>
        `;
      })
      .join('');
  }

  function renderAgentModal() {
    const f = state.agentForm;
    if (!f) return;

    const presetRoles = ['统筹师', '架构师', '开发工程师', '代码审计员', '测试工程师', '产品经理'];
    const codexClient = state.detectedClients.find((c) => c.id === 'codex');
    const dshClient = state.detectedClients.find((c) => c.id === 'deepseek-harness');
    const claudeClient = state.detectedClients.find((c) => c.id === 'claude_cli');
    const claudeDesktop = state.detectedClients.find((c) => c.id === 'claude_desktop');
    const agClient = state.detectedClients.find((c) => c.id === 'antigravity');
    const dshProviders =
      state.modelsOverview.dshProviders?.length > 0
        ? state.modelsOverview.dshProviders
        : [
            { id: 'deepseek-account', label: 'DeepSeek Account（账号登录）' },
            { id: 'deepseek-official', label: 'DeepSeek Official（官方 API）' },
          ];
    const savedProviders = state.modelsOverview.providers || [];

    const selectedModelObj = (f.models || []).find((m) => m.id === f.model) || null;
    const supportedEfforts = selectedModelObj?.supportedReasoningEfforts || [];
    const showEffortRow =
      supportedEfforts.length > 0 ||
      (f.adapter === 'cli' && (f.cliPreset === 'codex' || f.cliPreset === 'dsh') && Boolean(f.reasoningEffort));
    const effectiveEfforts =
      supportedEfforts.length > 0
        ? supportedEfforts
        : f.adapter === 'cli' && f.cliPreset === 'dsh'
          ? [
              { value: 'off', label: 'Off（关闭推理）' },
              { value: 'low', label: 'Low' },
              { value: 'high', label: 'High' },
              { value: 'max', label: 'Max' },
            ]
          : f.reasoningEffort
            ? [{ value: f.reasoningEffort, label: f.reasoningEffort }]
            : [];

    const dr = f.discoveryResult;
    const isExternalControlled = dr?.controlMode === 'external_controlled' || f.adapter === 'mcp';
    const baseUrlChanged =
      f.isEdit &&
      f.hasSavedApiKey &&
      f.originalApiBaseUrl &&
      safeOriginHost(f.apiBaseUrl).toLowerCase() !== safeOriginHost(f.originalApiBaseUrl).toLowerCase();

    const q = (f.modelSearch || '').trim().toLowerCase();
    const visibleModels = (f.models || []).filter((m) => {
      if (f.onlyFavorites && !m.favorite) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        (m.displayName || '').toLowerCase().includes(q) ||
        (m.customDisplayName || '').toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q)
      );
    });

    // Channel-specific config section (hides all irrelevant fields!)
    let channelSectionHtml = '';
    if (f.adapter === 'cli') {
      const activeClient =
        f.cliPreset === 'codex'
          ? codexClient
          : f.cliPreset === 'dsh'
            ? dshClient
            : f.cliPreset === 'claude'
              ? claudeClient
              : null;
      const detectedPath =
        f.cliPreset === 'codex'
          ? codexClient?.executablePath || ''
          : f.cliPreset === 'dsh'
            ? dshClient?.entryPath || ''
            : f.cliPreset === 'claude'
              ? claudeClient?.executablePath || ''
              : '';
      const authDotCls = activeClient?.installed
        ? activeClient.authStatus === 'authenticated'
          ? 'dot-success'
          : 'dot-warning'
        : 'dot-error';
      const authText = activeClient
        ? activeClient.installed
          ? activeClient.authStatus === 'authenticated'
            ? `已检测到本机客户端（${activeClient.authMethod || '官方客户端授权'}）`
            : f.cliPreset === 'claude'
              ? '已安装 Claude Code CLI（不读取登录凭据，由客户端自行管理授权）'
              : '已安装客户端，尚未检测到登录态'
          : f.cliPreset === 'claude'
            ? '未检测到 claude CLI（可先安装 @anthropic-ai/claude-code 或改用 Claude API / MCP）'
            : '未检测到本机安装，请先安装对应客户端'
        : '本地自定义命令行通道';

      channelSectionHtml = `
        <div class="form-row-2">
          <div class="field-group">
            <label class="field-label">客户端类型</label>
            <select class="select select-sm" onchange="window.appUI.updateAgentForm('cliPreset', this.value, true)">
              <option value="codex" ${f.cliPreset === 'codex' ? 'selected' : ''}>OpenAI Codex (codex)</option>
              <option value="dsh" ${f.cliPreset === 'dsh' ? 'selected' : ''}>DeepSeek Harness (dsh)</option>
              <option value="claude" ${f.cliPreset === 'claude' ? 'selected' : ''}>Claude Code 终端 (claude)</option>
              <option value="generic" ${f.cliPreset === 'generic' ? 'selected' : ''}>自定义命令行 CLI</option>
            </select>
          </div>
          ${
            f.cliPreset === 'dsh'
              ? `
            <div class="field-group">
              <label class="field-label">DeepSeek Provider</label>
              <select class="select select-sm" onchange="window.appUI.updateAgentForm('dshProvider', this.value, true)">
                ${dshProviders
                  .map(
                    (p) =>
                      `<option value="${escapeHtml(p.id)}" ${f.dshProvider === p.id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`
                  )
                  .join('')}
              </select>
            </div>
          `
              : f.cliPreset === 'codex'
                ? `
            <div class="field-group">
              <label class="field-label">工作权限</label>
              <select class="select select-sm" onchange="window.appUI.updateAgentForm('codexSandbox', this.value, false)">
                <option value="read-only" ${f.codexSandbox === 'read-only' ? 'selected' : ''}>只读审查 (read-only)</option>
                <option value="workspace-write" ${f.codexSandbox === 'workspace-write' ? 'selected' : ''}>工作区读写 (workspace-write)</option>
                <option value="danger-full-access" ${f.codexSandbox === 'danger-full-access' ? 'selected' : ''}>完全访问 (danger-full-access)</option>
              </select>
            </div>
          `
                : f.cliPreset === 'claude'
                  ? `
            <div class="field-group">
              <label class="field-label">Claude Code 权限模式</label>
              <select class="select select-sm" onchange="window.appUI.updateAgentForm('claudePermissionMode', this.value, false)">
                <option value="plan" ${f.claudePermissionMode === 'plan' ? 'selected' : ''}>只读计划审查 (plan)</option>
                <option value="default" ${f.claudePermissionMode === 'default' ? 'selected' : ''}>默认受控模式 (default)</option>
                <option value="acceptEdits" ${f.claudePermissionMode === 'acceptEdits' ? 'selected' : ''}>自动接受编辑 (acceptEdits)</option>
              </select>
            </div>
          `
                  : `
            <div class="field-group">
              <label class="field-label">可执行命令</label>
              <input class="input input-sm mono" value="${escapeHtml(f.cliPath)}" placeholder="例如：claude / gemini / node" oninput="window.appUI.updateAgentForm('cliPath', this.value, false)" />
            </div>
          `
          }
        </div>

        ${
          f.cliPreset === 'codex' || f.cliPreset === 'dsh' || f.cliPreset === 'claude'
            ? `
          <div class="detect-status-bar">
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:7px;">
                <span class="dot ${authDotCls}"></span>
                <strong>${escapeHtml(authText)}</strong>
                ${activeClient?.version ? `<span class="mono subtle">${escapeHtml(activeClient.version)}</span>` : ''}
              </div>
              <div class="mono muted truncate" style="font-size:11.5px;margin-top:3px;" title="${escapeHtml(f.cliPath || detectedPath || '自动检测')}">
                可执行路径：${escapeHtml(f.cliPath || detectedPath || '未检测到（可在高级设置手动填写路径）')}
              </div>
              ${
                f.cliPreset === 'claude' && !activeClient?.installed && claudeDesktop?.installed
                  ? `<div class="muted" style="font-size:11.5px;margin-top:3px;">检测到已安装 Claude 桌面版，但未检测到独立 <code>claude</code> 终端 CLI；也可切换到「Claude 桌面版 (MCP)」或「Claude API」接入。</div>`
                  : ''
              }
            </div>
            <button class="btn btn-secondary btn-xs" onclick="window.appUI.redetectInAgentModal()">${icon('refresh', 'svg-icon-sm')}<span>重新检测</span></button>
          </div>
        `
            : ''
        }
      `;
    } else if (f.adapter === 'api') {
      const targetHostLabel = safeOriginHost(f.apiBaseUrl) || '尚未填写服务地址';
      channelSectionHtml = `
        <div class="form-row-2">
          <div class="field-group">
            <label class="field-label">服务提供商</label>
            <select class="select select-sm" onchange="window.appUI.selectApiProviderPreset(this.value)">
              <option value="">— 选择服务商预设或已保存配置 —</option>
              ${savedProviders.length > 0 ? `<optgroup label="已保存的服务商">${savedProviders.map((p) => `<option value="saved:${escapeHtml(p.id)}" ${f.apiProviderId === p.id ? 'selected' : ''}>${escapeHtml(p.name)} (${escapeHtml(p.apiFormat)})</option>`).join('')}</optgroup>` : ''}
              <optgroup label="常用服务商预设">
                ${API_PROVIDER_PRESETS.map((p) => `<option value="${escapeHtml(p.id)}" ${f.selectedProviderPreset === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
              </optgroup>
            </select>
          </div>
          <div class="field-group">
            <label class="field-label">API 协议</label>
            <select class="select select-sm" onchange="window.appUI.updateAgentForm('apiFormat', this.value, true)">
              <option value="openai" ${f.apiFormat === 'openai' ? 'selected' : ''}>OpenAI Compatible</option>
              <option value="anthropic" ${f.apiFormat === 'anthropic' ? 'selected' : ''}>Anthropic Claude API</option>
              <option value="gemini" ${f.apiFormat === 'gemini' ? 'selected' : ''}>Google Gemini API</option>
              <option value="ollama" ${f.apiFormat === 'ollama' ? 'selected' : ''}>Ollama 本地 API</option>
            </select>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label">Base URL（自动规范化，不会重复拼接 /v1 或 /models）</label>
          <input class="input input-sm mono" value="${escapeHtml(f.apiBaseUrl)}" placeholder="${f.apiFormat === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1'}" oninput="window.appUI.updateAgentForm('apiBaseUrl', this.value, false)" />
        </div>

        ${
          f.apiFormat !== 'ollama'
            ? `
          <div class="field-group">
            <label class="field-label">API Key（BYOK 自备密钥，后端安全保存，前端脱敏展示）</label>
            <input type="password" class="input input-sm mono" value="${escapeHtml(f.apiKey)}" placeholder="${
              baseUrlChanged
                ? 'Base URL 已变更，请重新填写新服务商 API Key'
                : f.hasSavedApiKey
                  ? `已保存密钥 (${f.apiKeyMasked})，留空则继续复用`
                  : '请输入 API Key（本地网关可留空）'
            }" oninput="window.appUI.updateAgentForm('apiKey', this.value, false)" />
            <div id="agentBaseUrlWarning">
            ${
              baseUrlChanged
                ? `<div class="effort-hint-box" style="margin-top:4px;">安全提示：您修改了 Base URL，系统不会将原有密钥发送至新地址 <code>${escapeHtml(targetHostLabel)}</code>，请重新填写对应密钥。</div>`
                : ''
            }
            </div>
          </div>
        `
            : ''
        }

        <div class="detect-status-bar" style="flex-direction:column;align-items:stretch;gap:6px;margin-top:4px;">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-weight:600;font-size:13px;">
            <input id="agentAllowWorkspaceWrite" type="checkbox" ${f.allowWorkspaceWrite ? 'checked' : ''} onchange="window.appUI.updateAgentForm('allowWorkspaceWrite', this.checked, false)" />
            <span>允许本地工作区写入权限（手动授权，默认关闭）</span>
          </label>
          <div class="muted" style="font-size:12px;line-height:1.5;">
            开启后，该 API 成员可在开发与审计官接管修复阶段使用 Hub 内置安全文件工具读写项目工作目录（严格限制在工作目录内，禁止路径越界与 <code>.git</code> 修改，不执行任意终端命令）；只读审查与独立最终复审阶段仍自动禁止写入。
          </div>
        </div>
      `;
    } else if (f.adapter === 'mcp') {
      const isAntigravityMember = /antigravity|gemini/i.test(`${f.id || ''} ${f.name || ''} ${f.systemPrompt || ''}`);
      const mcpTargetId = (f.id || (isAntigravityMember ? 'gemini-hydrogen' : 'claude-code-local')).trim() || 'gemini-hydrogen';
      channelSectionHtml = `
        <div class="detect-status-bar" style="flex-direction:column;align-items:stretch;gap:8px;">
          <div>
            <div style="display:flex;align-items:center;gap:7px;">
              <span class="dot ${agClient?.installed || claudeDesktop?.installed ? 'dot-success' : 'dot-warning'}"></span>
              <strong>通用 MCP 通道（支持 Antigravity / Claude 桌面版 / 外部客户端）</strong>
            </div>
            <div class="muted" style="font-size:12px;margin-top:3px;">实际授权与登录状态由外部客户端自己管理，Hub 只合并 <code>mcpServers.ai-combazation</code>（自动备份原文件，绝不读取登录凭据）。</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn ${isAntigravityMember ? 'btn-primary' : 'btn-secondary'} btn-xs" onclick="window.appUI.writeAntigravityMcp(${jsArg(mcpTargetId)})">一键写入 Antigravity 全局配置</button>
            <button type="button" class="btn ${isAntigravityMember ? 'btn-secondary' : 'btn-primary'} btn-xs" onclick="window.appUI.writeClaudeDesktopMcp('desktop_global', ${jsArg(mcpTargetId)})">一键写入 Claude 桌面版全局配置</button>
            <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.writeClaudeDesktopMcp('project_mcp', ${jsArg(mcpTargetId)})">写入当前项目 .mcp.json</button>
            <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.copyClaudeMcpJson(${jsArg(mcpTargetId)})">${icon('copy', 'svg-icon-sm')}<span>复制 MCP JSON</span></button>
          </div>
        </div>
      `;
    } else if (f.adapter === 'file_relay') {
      channelSectionHtml = `
        <div class="detect-status-bar" style="flex-direction:column;align-items:stretch;gap:8px;">
          <div>
            <div style="display:flex;align-items:center;gap:7px;justify-content:space-between;flex-wrap:wrap;">
              <strong>共享文件接力通道（协作.md 协议）</strong>
              ${f.isEdit && f.id ? `<button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.copyRelayGuide(${jsArg(f.id)})">${icon('copy', 'svg-icon-sm')}<span>复制 --relay-cli 接入引导</span></button>` : ''}
            </div>
            <div class="muted" style="font-size:12px;margin-top:3px;">每次任务自动生成独立目录（<code>协作.md</code> / <code>state.json</code> / <code>receipts/</code>），支持任何外部 AI 通过 <code>--relay-cli</code>、REST API 或原子写入回执文件接单、认领、退回与提交。离线不等于额度耗尽。</div>
          </div>
          <div class="field-group">
            <label class="field-label">自定义接力目录（可选，留空使用默认 dataDir/relays）</label>
            <input class="input input-sm mono" value="${escapeHtml(f.relayDir || '')}" placeholder="留空自动使用独立任务目录" oninput="window.appUI.updateAgentForm('relayDir', this.value, false)" />
          </div>
        </div>
      `;
    } else {
      channelSectionHtml = `
        <div class="detect-status-bar">
          <div class="muted" style="font-size:12.5px;">当前为「${escapeHtml(adapterChannelLabel(f.adapter))}」通道，不支持自动拉取远程模型目录，可在下方手动填写备注模型名称。</div>
        </div>
      `;
    }

    const fetchTargetHint =
      f.adapter === 'cli' && f.cliPreset === 'codex'
        ? 'Codex CLI (app-server)'
        : f.adapter === 'cli' && f.cliPreset === 'dsh'
          ? `DeepSeek Harness (${f.dshProvider})`
          : f.adapter === 'cli' && f.cliPreset === 'claude'
            ? 'Claude Code 预设目录'
            : f.adapter === 'api'
              ? safeOriginHost(f.apiBaseUrl) || '目标服务商'
              : adapterChannelLabel(f.adapter);

    const quickPresetCardsHtml = !f.isEdit
      ? `
        <div>
          <div class="field-label" style="margin-bottom:6px;">快速选择接入方式</div>
          <div class="client-quick-grid">
            ${[
              { id: 'codex_cli', title: 'Codex 终端', sub: codexClient?.installed ? '已检测 · 本机授权' : 'CLI 通道' },
              { id: 'dsh_cli', title: 'DeepSeek 终端', sub: dshClient?.installed ? '已检测 · Harness' : 'CLI 通道' },
              { id: 'claude_cli', title: 'Claude Code 终端', sub: claudeClient?.installed ? '已检测 CLI' : '未装 CLI 可选右侧' },
              { id: 'claude_mcp', title: 'Claude 桌面版 (MCP)', sub: claudeDesktop?.installed ? '已检测 · 外部控制' : '通用 MCP 接入' },
              { id: 'claude_api', title: 'Claude API', sub: 'BYOK 自备 Key' },
              { id: 'openai_api', title: 'OpenAI / DeepSeek API', sub: '兼容协议 · BYOK' },
              { id: 'file_relay', title: '共享文件接力', sub: '协作.md 通用协议' },
              { id: 'custom_cli', title: '自定义 CLI / 桥接', sub: '任意本地命令' },
            ]
              .map(
                (card) => `
                <button type="button" class="client-quick-card ${f.activeQuickPreset === card.id ? 'active' : ''}" onclick="window.appUI.applyAgentQuickPreset(${jsArg(card.id)})">
                  <strong>${escapeHtml(card.title)}</strong>
                  <small>${escapeHtml(card.sub)}</small>
                </button>`
              )
              .join('')}
          </div>
        </div>
      `
      : '';

    const bodyHtml = `
      <div style="display:flex;flex-direction:column;gap:12px;">
        ${quickPresetCardsHtml}
        <div class="form-row-2">
          <div class="field-group">
            <label class="field-label">成员名称</label>
            <input class="input input-sm" value="${escapeHtml(f.name)}" placeholder="例如：Claude 架构师 / GPT 代码审计官" oninput="window.appUI.updateAgentForm('name', this.value, false)" />
          </div>
          <div class="field-group">
            <label class="field-label">接入方式</label>
            <select class="select select-sm" onchange="window.appUI.updateAgentForm('adapter', this.value, true)">
              <option value="cli" ${f.adapter === 'cli' ? 'selected' : ''}>原生 CLI（Codex / DeepSeek / Claude Code）</option>
              <option value="api" ${f.adapter === 'api' ? 'selected' : ''}>REST API（Claude / OpenAI / DeepSeek / Gemini / Ollama）</option>
              <option value="mcp" ${f.adapter === 'mcp' ? 'selected' : ''}>MCP 协议（Antigravity / Claude Code / 外部客户端）</option>
              <option value="file_relay" ${f.adapter === 'file_relay' ? 'selected' : ''}>共享文件接力（协作.md）</option>
              <option value="web_bridge" ${f.adapter === 'web_bridge' ? 'selected' : ''}>浏览器桥接</option>
              <option value="folder_bridge" ${f.adapter === 'folder_bridge' ? 'selected' : ''}>文件夹桥接</option>
              <option value="clipboard_relay" ${f.adapter === 'clipboard_relay' ? 'selected' : ''}>剪贴板中继</option>
            </select>
          </div>
        </div>

        ${channelSectionHtml}

        <!-- MODEL SELECTION & AUTO DISCOVERY -->
        <div class="model-picker-box">
          <div class="model-picker-head">
            <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
              <strong style="font-size:13px;">模型选择</strong>
              ${dr?.source ? modelSourceBadge(dr.source, dr.sourceLabel) : ''}
              ${dr?.fetchedAt ? `<span class="subtle" style="font-size:11.5px;">更新于 ${escapeHtml(formatRelativeTime(dr.fetchedAt))}</span>` : ''}
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${
                !isExternalControlled
                  ? `<button class="btn btn-primary btn-xs" ${f.discovering ? 'disabled' : ''} onclick="window.appUI.discoverModelsInAgentModal()" title="向 ${escapeHtml(fetchTargetHint)} 查询模型目录（不触发推理）">
                      ${icon('refresh', 'svg-icon-sm')}<span>${f.discovering ? '正在获取模型...' : '获取可用模型'}</span>
                    </button>`
                  : ''
              }
              ${
                !isExternalControlled
                  ? `<button class="btn btn-secondary btn-xs" onclick="window.appUI.toggleAgentManualModel()">${f.manualModelMode ? '返回列表选择' : '手动输入 ID'}</button>`
                  : ''
              }
              ${!isExternalControlled && f.models.some((m) => m.isDefault) ? `<button class="btn btn-ghost btn-xs" onclick="window.appUI.restoreDefaultModelInForm()">恢复默认</button>` : ''}
            </div>
          </div>

          ${
            dr && !dr.ok && dr.error
              ? `<div class="effort-hint-box" style="background:var(--error-soft);border-color:rgba(239,68,68,0.4);">
                  <strong>获取失败：</strong>${escapeHtml(dr.error)}
                  ${dr.suggestion ? `<div style="margin-top:3px;">建议：${escapeHtml(dr.suggestion)}</div>` : ''}
                </div>`
              : ''
          }
          ${dr?.warning ? `<div class="muted" style="font-size:12px;">${escapeHtml(dr.warning)}</div>` : ''}

          ${
            isExternalControlled
              ? `
            <div class="muted" style="font-size:12.5px;line-height:1.55;padding:4px 2px;">
              无需在此选择模型：模型由外部客户端（<strong>Claude 桌面版 / Antigravity</strong>）自行控制，请直接在客户端界面内切换模型。如需填写备注名称，可在下方「高级设置」中修改。
            </div>
          `
              : f.manualModelMode || f.models.length === 0
              ? `
            <div class="form-row-2">
              <div class="field-group">
                <label class="field-label">模型 ID${isExternalControlled ? '（仅展示备注，外部控制）' : ''}</label>
                <input class="input input-sm mono" value="${escapeHtml(f.model)}" placeholder="${f.cliPreset === 'codex' ? 'gpt-6.3-astra' : f.cliPreset === 'dsh' ? 'deepseek-flash' : '输入模型 ID'}" oninput="window.appUI.updateAgentForm('model', this.value, false)" />
              </div>
              <div class="field-group">
                <label class="field-label">自定义显示名称（可选）</label>
                <input class="input input-sm" value="${escapeHtml(f.modelDisplayName)}" placeholder="留空则使用默认名称" oninput="window.appUI.updateAgentForm('modelDisplayName', this.value, false)" />
              </div>
            </div>
          `
              : `
            <div style="display:flex;gap:6px;align-items:center;">
              <input id="agentModelSearchInput" class="input input-sm" style="flex:1;" value="${escapeHtml(f.modelSearch)}" placeholder="搜索模型名称或 ID（共 ${f.models.length} 个）..." oninput="window.appUI.filterAgentModalModels(this.value)" />
              <button class="btn ${f.onlyFavorites ? 'btn-primary' : 'btn-secondary'} btn-xs" onclick="window.appUI.toggleAgentFavFilter()">★ 收藏</button>
            </div>
            <div id="agentModalModelList" class="model-list-scroll" role="listbox" aria-label="可用模型列表">
              ${renderAgentModalListHtml(f)}
            </div>
            ${
              f.model
                ? `<div class="subtle" style="font-size:12px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                    <span>当前已选：<strong>${escapeHtml(f.modelDisplayName || selectedModelObj?.displayName || f.model)}</strong>（<code>${escapeHtml(f.model)}</code>）</span>
                    ${selectedModelObj?.inputModalities?.length ? `<span>输入能力：${escapeHtml(selectedModelObj.inputModalities.join(' / '))}</span>` : ''}
                  </div>`
                : ''
            }
          `
          }
        </div>

        <!-- DYNAMIC REASONING EFFORT (Linked to Selected Model!) + ROLE -->
        <div class="form-row-2">
          ${
            showEffortRow
              ? `
            <div class="field-group">
              <label class="field-label">推理等级（按当前模型动态联动）</label>
              <select id="agReasoningEffort" class="select select-sm" onchange="window.appUI.updateAgentForm('reasoningEffort', this.value, false)">
                ${effectiveEfforts
                  .map(
                    (e) =>
                      `<option value="${escapeHtml(e.value)}" ${f.reasoningEffort === e.value ? 'selected' : ''}>${escapeHtml(e.label)}${e.value === selectedModelObj?.defaultReasoningEffort ? '（推荐）' : ''}</option>`
                  )
                  .join('')}
              </select>
            </div>
          `
              : ''
          }
          <div class="field-group" ${showEffortRow ? '' : 'style="grid-column:span 2;"'}>
            <label class="field-label">成员角色</label>
            ${(() => {
              const modalPreviewAgent = {
                id: f.id || '',
                name: f.name || '',
                config: {
                  cliPreset: f.adapter === 'cli' ? f.cliPreset : undefined,
                  apiFormat: f.adapter === 'api' ? f.apiFormat : undefined,
                  model: f.model || undefined,
                  cliModel: f.model || undefined,
                  modelDisplayName: f.modelDisplayName || undefined,
                },
              };
              const modalOwnOpt = window.aiAvatars?.getOwnIdentityOption?.(modalPreviewAgent) || null;
              const modalRoleOptions = modalOwnOpt ? [modalOwnOpt.label, ...presetRoles] : [...presetRoles];
              return `
                <select id="agentModalRoleSelect" class="select select-sm" onchange="window.appUI.onAgentModalRoleChange(this.value)">
                  ${modalRoleOptions.includes(f.role) ? '' : `<option value="${escapeHtml(f.role)}" selected>${escapeHtml(f.role || '自定义角色')}</option>`}
                  ${modalRoleOptions.map((r) => `<option value="${escapeHtml(r)}" ${f.role === r ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}
                </select>
              `;
            })()}
          </div>
        </div>

        ${f.effortNotice ? `<div class="effort-hint-box">${escapeHtml(f.effortNotice)}</div>` : ''}

        ${(() => {
          const pManifest = window.aiAvatars?.getPersonasManifest?.() || { enabled: false, items: [], attribution: 'HABAI182 / AI Girls Atlas', license: 'CC BY 4.0' };
          const previewAgent = {
            id: f.id || '',
            name: f.name || '',
            personaMode: f.personaMode || 'auto',
            personaId: f.personaId || '',
            config: {
              cliPreset: f.adapter === 'cli' ? f.cliPreset : undefined,
              apiFormat: f.adapter === 'api' ? f.apiFormat : undefined,
              model: f.model || undefined,
              cliModel: f.model || undefined,
              modelDisplayName: f.modelDisplayName || undefined,
            },
          };
          const resolvedP = window.aiAvatars?.resolvePersonaPreview?.(previewAgent) || { mode: f.personaMode || 'auto', profile: null, matchedBy: 'none' };
          const pProfile = resolvedP.profile;
          const pItems = Array.isArray(pManifest.items) ? pManifest.items : [];
          return `
            <div class="detect-status-bar" id="agentPersonaBox" style="flex-direction:column;align-items:stretch;gap:8px;">
              <div class="form-row-2" style="align-items:end;">
                <div class="field-group">
                  <label class="field-label">AI 娘人设风格（仅影响口吻，不覆盖职责与提示词）</label>
                  <select id="agentPersonaMode" class="select select-sm" onchange="window.appUI.updateAgentForm('personaMode', this.value, true)">
                    <option value="auto" ${(f.personaMode || 'auto') === 'auto' ? 'selected' : ''}>自动匹配（按名称/模型）</option>
                    <option value="manual" ${f.personaMode === 'manual' ? 'selected' : ''}>手动指定人设</option>
                    <option value="off" ${f.personaMode === 'off' ? 'selected' : ''}>关闭人设注入</option>
                  </select>
                </div>
                ${
                  f.personaMode === 'manual'
                    ? `
                  <div class="field-group">
                    <label class="field-label">选择人设角色</label>
                    <select id="agentPersonaId" class="select select-sm" onchange="window.appUI.updateAgentForm('personaId', this.value, true)">
                      ${pItems.length > 0
                        ? pItems
                            .map(
                              (it) =>
                                `<option value="${escapeHtml(it.key)}" ${f.personaId === it.key ? 'selected' : ''}>${escapeHtml(it.displayName)}（${escapeHtml(it.key)}）</option>`
                            )
                            .join('')
                        : `<option value="">当前构建未内嵌人设资料</option>`}
                    </select>
                  </div>
                `
                    : `<div class="muted" style="font-size:12px;padding-bottom:6px;">
                        ${f.personaMode === 'off'
                          ? '已关闭：群聊与工作流均不附加 AI 娘人设提示。'
                          : pProfile
                            ? `当前自动匹配：<strong>${escapeHtml(pProfile.displayName)}</strong>`
                            : pManifest.enabled
                              ? '未识别到对应厂商，不强配人设。'
                              : '无图集构建（未内嵌人设资料）。'}
                      </div>`
                }
              </div>
              <div id="agentPersonaSummary" class="muted" style="font-size:12px;line-height:1.55;">
                ${
                  pProfile
                    ? `<div><strong>${escapeHtml(pProfile.name)}</strong> · 定位：${escapeHtml(pProfile.original.role)}</div>
                       <div>口吻：${escapeHtml(pProfile.original.speech)}</div>
                       <div>反差：${escapeHtml(pProfile.original.tension)}</div>
                       <div>工作/纠错：${escapeHtml(pProfile.original.workflow)} / ${escapeHtml(pProfile.original.correction)}</div>`
                    : f.personaMode === 'off'
                      ? '仅使用你在下方填写的系统提示词、角色职责与成员记忆。'
                      : pManifest.enabled
                        ? '可选择「手动指定人设」选用 11 位 AI 娘之一，或保持自动匹配不对未知成员强配。'
                        : '当前为普通构建，未内嵌 AI Girls Atlas 人设资料；不影响正常对话与工作流。'
                }
                <div class="subtle" style="font-size:11px;margin-top:4px;">
                  来源：${escapeHtml(pManifest.attribution || 'HABAI182 / AI Girls Atlas')} · ${escapeHtml(pManifest.license || 'CC BY 4.0')}（原创设定草案，非真实模型能力评测；切换人设不会覆盖自定义头像、职责、提示词与记忆）
                </div>
              </div>
            </div>
          `;
        })()}

        <div class="field-group">
          <label class="field-label">系统提示词（决定该成员的专业职责与风格）</label>
          <textarea class="textarea" rows="3" placeholder="例如：你是严谨的高级代码审计员，重点检查边界条件、安全隐患与测试覆盖..." oninput="window.appUI.updateAgentForm('systemPrompt', this.value, false)">${escapeHtml(f.systemPrompt)}</textarea>
        </div>

        <details class="collapsible-tech" ${f.showAdvanced ? 'open' : ''} ontoggle="window.appUI.updateAgentForm('showAdvanced', this.open, false)">
          <summary>高级设置（成员 ID、超时、会话复用、自定义路径）</summary>
          <div class="form-row-2" style="margin-top:10px;">
            <div class="field-group">
              <label class="field-label">成员 ID（留空自动生成唯一 ID）</label>
              <input class="input input-sm mono" value="${escapeHtml(f.id)}" ${f.isEdit ? 'disabled' : ''} placeholder="自动生成（如 gpt-architect）" oninput="window.appUI.updateAgentForm('id', this.value, false)" />
            </div>
            <div class="field-group">
              <label class="field-label">单步超时（秒）</label>
              <input type="number" class="input input-sm" value="${Number(f.timeoutSec) || 900}" oninput="window.appUI.updateAgentForm('timeoutSec', Number(this.value) || 900, false)" />
            </div>
            ${
              f.adapter === 'cli'
                ? `
              <div class="field-group">
                <label class="field-label">可执行程序 / 入口路径覆盖（可选）</label>
                <input class="input input-sm mono" value="${escapeHtml(f.cliPath)}" placeholder="留空自动检测" oninput="window.appUI.updateAgentForm('cliPath', this.value, false)" />
              </div>
              <div class="field-group">
                <label class="field-label">自定义模型查询命令（仅自定义 CLI）</label>
                <input class="input input-sm mono" value="${escapeHtml(f.customDiscoveryCommand)}" placeholder="例如：my-cli models --json" oninput="window.appUI.updateAgentForm('customDiscoveryCommand', this.value, false)" />
              </div>
            `
                : ''
            }
          </div>
          ${
            f.adapter === 'cli'
              ? `<label style="display:inline-flex;align-items:center;gap:7px;font-size:12.5px;margin-top:8px;cursor:pointer;">
                  <input type="checkbox" ${f.cliReuseSession ? 'checked' : ''} onchange="window.appUI.updateAgentForm('cliReuseSession', this.checked, false)" />
                  <span>允许在同一任务多轮返工中复用 CLI 会话上下文</span>
                </label>`
              : ''
          }
        </details>
      </div>
    `;

    const footerHtml = `
      <div style="display:flex;gap:6px;margin-right:auto;flex-wrap:wrap;">
        ${
          f.adapter === 'cli' || f.adapter === 'api'
            ? `<button class="btn btn-secondary btn-sm" ${f.testingModel ? 'disabled' : ''} onclick="window.appUI.testModelInAgentModal()" title="将发送一条最小化测试请求验证当前模型可用性（可能产生少量额度消耗）">
                ${icon('zap', 'svg-icon-sm')}<span>${f.testingModel ? '测试中...' : '测试当前模型'}</span>
              </button>`
            : ''
        }
      </div>
      <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
      <button class="btn btn-primary btn-sm" onclick="window.appUI.saveAgentModal()">保存成员</button>
    `;

    openModal(f.isEdit ? `编辑 AI 成员：${f.name}` : '添加 AI 成员', bodyHtml, footerHtml);
  }

  // ------------------------------------------------------------------------
  // 15. Interactive Handlers (Exposed cleanly on window.appUI)
  // ------------------------------------------------------------------------
  window.appUI = {
    refreshReplayPanel,
    navigate,
    applyTheme,
    setUiMode,
    closeModal,
    openFolderPickerModal,
    openNewProjectModal,
    openAgentModal,

    closeMobileSidebar() {
      state.mobileSidebarOpen = false;
      renderChrome();
    },

    dismissResumeBanner() {
      state.resumeBannerDismissed = true;
      renderResumeBanner();
    },

    toggleReasoningSummary(runId, isOpen) {
      if (!runId) return;
      if (isOpen) state.runReasoningExpanded.add(runId);
      else state.runReasoningExpanded.delete(runId);
    },

    setDraft(key, val, rerender = false) {
      state.draft[key] = val;
      if (key === 'prompt') writeStorage(LS.draftPrompt, val);
      else if (key === 'testCommand') writeStorage(LS.draftTestCmd, val);
      else if (key === 'reviewScope') writeStorage(LS.draftReviewScope, val);
      else if (key === 'reviewFilesText') writeStorage(LS.draftReviewFiles, val);
      if (rerender) renderCurrentPage();
    },

    clearHomeDraft() {
      state.draft.prompt = '';
      writeStorage(LS.draftPrompt, '');
      renderCurrentPage();
    },

    setCollabMode(mode) {
      state.draft.collabMode = mode;
      writeStorage(LS.lastCollabMode, mode);
      if (mode !== 'custom_workflow') {
        state.draft.selectedPipelineId = '';
        state.draft.selectedPipelineVersion = null;
        state.draft.customOverrides = {};
        state.draft.showCustomOverrides = false;
        writeStorage(LS.selectedPipelineId, '');
        writeStorage(LS.selectedPipelineVersion, '');
      } else if (!state.draft.selectedPipelineId) {
        const firstCustom = state.pipelines.find((p) => !p.isBuiltin);
        if (firstCustom) {
          state.draft.selectedPipelineId = firstCustom.id;
          state.draft.selectedPipelineVersion = firstCustom.version || 1;
          writeStorage(LS.selectedPipelineId, firstCustom.id);
          writeStorage(LS.selectedPipelineVersion, firstCustom.version || 1);
        }
      }
      renderCurrentPage();
    },

    selectCustomPipeline(pipelineId) {
      const pl = state.pipelines.find((p) => p.id === pipelineId);
      state.draft.selectedPipelineId = pipelineId || '';
      state.draft.selectedPipelineVersion = pl ? (pl.version || 1) : null;
      state.draft.customOverrides = {};
      writeStorage(LS.selectedPipelineId, state.draft.selectedPipelineId);
      writeStorage(LS.selectedPipelineVersion, state.draft.selectedPipelineVersion || '');
      renderCurrentPage();
    },

    toggleCustomOverrides() {
      state.draft.showCustomOverrides = !state.draft.showCustomOverrides;
      renderCurrentPage();
    },

    setCustomOverride(key, val) {
      if (!state.draft.customOverrides) state.draft.customOverrides = {};
      if (val === undefined || val === null || val === '') {
        delete state.draft.customOverrides[key];
      } else {
        state.draft.customOverrides[key] = val;
      }
      if (key === 'maxRounds' || key === 'finalFixByAuditor' || key === 'finalFixMaxRounds') {
        renderCurrentPage();
      }
    },

    setCustomStepOverride(stepId, key, val) {
      if (!state.draft.customOverrides) state.draft.customOverrides = {};
      if (!state.draft.customOverrides.stepOverrides) state.draft.customOverrides.stepOverrides = {};
      if (!state.draft.customOverrides.stepOverrides[stepId]) {
        state.draft.customOverrides.stepOverrides[stepId] = {};
      }
      const trimmed = typeof val === 'string' ? val.trim() : val;
      if (!trimmed) {
        delete state.draft.customOverrides.stepOverrides[stepId][key];
        if (Object.keys(state.draft.customOverrides.stepOverrides[stepId]).length === 0) {
          delete state.draft.customOverrides.stepOverrides[stepId];
        }
      } else {
        state.draft.customOverrides.stepOverrides[stepId][key] = trimmed;
      }
    },

    clearCustomOverrides() {
      state.draft.customOverrides = {};
      renderCurrentPage();
    },

    setFinalFixByAuditor(enabled) {
      state.draft.finalFixByAuditor = Boolean(enabled);
      writeStorage(LS.finalFixByAuditor, state.draft.finalFixByAuditor);
      void api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ autoFinalFixByAuditor: state.draft.finalFixByAuditor }),
      }).catch(() => {});
      renderCurrentPage();
    },

    setFinalFixMaxRounds(val, rerender = true) {
      const n = Math.min(5, Math.max(1, Math.round(Number(val) || 2)));
      state.draft.finalFixMaxRounds = n;
      writeStorage(LS.finalFixMaxRounds, n);
      void api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ defaultMaxFinalFixRounds: n }),
      }).catch(() => {});
      if (rerender) renderCurrentPage();
    },

    stepFinalFixRounds(delta) {
      const cur = Number(state.draft.finalFixMaxRounds) || 2;
      this.setFinalFixMaxRounds(cur + delta, true);
    },

    setDevRounds(val) {
      const n = Math.min(10, Math.max(1, Math.round(Number(val) || 3)));
      state.draft.maxRounds = n;
      writeStorage(LS.maxRounds, n);
      void api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ defaultMaxRounds: n }),
      }).catch(() => {});
      renderCurrentPage();
    },

    stepDevRounds(delta) {
      const cur = Number(state.draft.maxRounds) || 3;
      this.setDevRounds(cur + delta);
    },

    toggleRoundPopover(which, event) {
      if (event) event.stopPropagation();
      state.roundPopoverOpen = state.roundPopoverOpen === which ? null : which;
      renderCurrentPage();
    },

    async saveProjectDefaultRounds() {
      const d = state.draft;
      if (d.workspaceMode !== 'selected' || !d.workspacePath) {
        showToast('请先选择一个项目目录，再保存项目默认轮次', 'info');
        return;
      }
      try {
        let proj = state.projects.find((p) => p.path.toLowerCase() === d.workspacePath.toLowerCase());
        if (!proj) {
          const created = await api('/api/projects', {
            method: 'POST',
            body: JSON.stringify({ path: d.workspacePath, name: d.projectName, createDir: false }),
          });
          proj = created.project;
        }
        await api(`/api/projects/${encodeURIComponent(proj.id)}`, {
          method: 'PUT',
          body: JSON.stringify({
            defaultMaxRounds: Math.min(10, Math.max(1, Math.round(Number(d.maxRounds) || 3))),
            defaultAutoFinalFix: Boolean(d.finalFixByAuditor),
            defaultMaxFinalFixRounds: Math.min(5, Math.max(1, Math.round(Number(d.finalFixMaxRounds) || 2))),
          }),
        });
        state.roundPopoverOpen = null;
        await refreshStateSilent();
        showToast(`已将当前轮次配置保存为项目「${proj.name}」默认值`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    setFinalReviewer(agentId) {
      state.draft.finalReviewerId = agentId || '';
      writeStorage(LS.finalReviewerId, state.draft.finalReviewerId);
    },

    setRole(roleKey, agentId, rerender = false) {
      const cleaned = typeof agentId === 'string' ? agentId.trim() : '';
      if (cleaned) {
        state.draft.roles[roleKey] = cleaned;
      } else {
        delete state.draft.roles[roleKey];
      }
      writeStorage(LS.lastRoles, JSON.stringify(state.draft.roles));
      if (rerender) renderCurrentPage();
    },

    swapDraftRoles(keyA, keyB, pipelineId = null) {
      const matchedProj =
        state.draft.workspaceMode === 'selected' && state.draft.workspacePath
          ? state.projects.find((p) => p.path.toLowerCase() === state.draft.workspacePath.toLowerCase())
          : null;
      const effA =
        state.draft.roles[keyA] ||
        resolveRolePreviewClient(keyA, pipelineId, matchedProj).agentId ||
        '';
      const effB =
        state.draft.roles[keyB] ||
        resolveRolePreviewClient(keyB, pipelineId, matchedProj).agentId ||
        '';
      if (effB) state.draft.roles[keyA] = effB;
      else delete state.draft.roles[keyA];
      if (effA) state.draft.roles[keyB] = effA;
      else delete state.draft.roles[keyB];
      writeStorage(LS.lastRoles, JSON.stringify(state.draft.roles));
      renderCurrentPage();
      showToast('已互换两个角色的执行成员', 'info');
    },

    swapSettingDefaultRoles(keyA, keyB) {
      const elA = document.getElementById(`setDefaultRole_${keyA}`);
      const elB = document.getElementById(`setDefaultRole_${keyB}`);
      if (!elA || !elB) return;
      const valA = elA.value;
      elA.value = elB.value;
      elB.value = valA;
    },

    swapProjectDefaultRoles(keyA, keyB) {
      const elA = document.getElementById(`projDefaultRole_${keyA}`);
      const elB = document.getElementById(`projDefaultRole_${keyB}`);
      if (!elA || !elB) return;
      const valA = elA.value;
      elA.value = elB.value;
      elB.value = valA;
    },

    toggleFilesInput() {
      state.draft.showFilesInput = !state.draft.showFilesInput;
      renderCurrentPage();
    },

    addContextFile() {
      const inp = document.getElementById('contextFileInput');
      if (!inp) return;
      const val = inp.value.trim();
      if (!val) return;
      if (!state.draft.contextFiles.includes(val)) {
        state.draft.contextFiles.push(val);
      }
      inp.value = '';
      renderCurrentPage();
    },

    removeContextFile(idx) {
      state.draft.contextFiles.splice(idx, 1);
      renderCurrentPage();
    },

    toggleAdvanced() {
      state.draft.showAdvanced = !state.draft.showAdvanced;
      renderCurrentPage();
    },

    fillExample(promptText, mode) {
      state.draft.prompt = promptText;
      state.draft.collabMode = mode;
      writeStorage(LS.lastCollabMode, mode);
      renderCurrentPage();
    },

    openHomeFolderPicker() {
      const hp = document.getElementById('homePrompt');
      if (hp) state.draft.prompt = hp.value;
      state.roundPopoverOpen = null;
      closeContextMenu();
      return pickFolderUnified('select', state.draft.workspacePath || '');
    },

    openProjectFolderPicker() {
      state.roundPopoverOpen = null;
      closeContextMenu();
      return pickFolderUnified('bind', state.draft.workspacePath || '');
    },

    openBuiltinFolderPicker(purpose = 'select') {
      state.roundPopoverOpen = null;
      closeContextMenu();
      return openFolderPickerModal(purpose === 'bind' ? 'bind' : 'select', state.draft.workspacePath || '');
    },

    openContextFilePicker() {
      const hp = document.getElementById('homePrompt');
      if (hp) state.draft.prompt = hp.value;
      state.roundPopoverOpen = null;
      closeContextMenu();
      return pickFilesUnified('context', state.draft.workspacePath || '');
    },

    openReviewFilePicker() {
      const hp = document.getElementById('homePrompt');
      if (hp) state.draft.prompt = hp.value;
      state.roundPopoverOpen = null;
      closeContextMenu();
      return pickFilesUnified('review', state.draft.workspacePath || '');
    },

    toggleDirectPathInput() {
      state.showDirectPathInput = !state.showDirectPathInput;
      renderCurrentPage();
      if (state.showDirectPathInput) {
        setTimeout(() => document.getElementById('directWorkspaceInput')?.focus(), 20);
      }
    },

    async applyDirectWorkspacePath() {
      const dir = (document.getElementById('directWorkspaceInput')?.value || '').trim();
      if (!dir) {
        showToast('请输入本机项目绝对路径', 'error');
        return;
      }
      state.draft.workspaceMode = 'selected';
      state.draft.workspacePath = dir;
      state.draft.projectName = dir.split(/[\\/]/).pop() || dir;
      state.showDirectPathInput = false;
      writeStorage(LS.activeProjectPath, dir);
      writeStorage(LS.activeProjectName, state.draft.projectName);
      const status = await this.checkWorkspacePath(dir);
      if (status?.ok) {
        try {
          await api('/api/projects', {
            method: 'POST',
            body: JSON.stringify({ path: dir, createDir: false }),
          });
          await refreshStateSilent();
        } catch {
          // ignore if bind fails
        }
        showToast('已切换工作目录，路径存在且可写', 'success');
      } else {
        showToast(status?.message || '路径校验未通过，请确认目录是否存在且可写', 'warning');
      }
      renderChrome();
      renderCurrentPage();
    },

    async checkWorkspacePath(dirPath) {
      if (!dirPath) {
        state.pathStatus = null;
        return null;
      }
      try {
        const res = await api('/api/system/check-path', {
          method: 'POST',
          body: JSON.stringify({ path: dirPath }),
        });
        state.pathStatus = res;
        if (
          state.route.page === 'home' &&
          document.activeElement?.id !== 'homePrompt' &&
          document.activeElement?.id !== 'directWorkspaceInput'
        ) {
          renderCurrentPage();
        }
        return res;
      } catch (err) {
        state.pathStatus = { ok: false, exists: false, writable: false, message: err.message };
        return state.pathStatus;
      }
    },

    async toggleFavoriteDir(dirPath) {
      const dir = (dirPath || '').trim();
      if (!dir) return;
      const favs = [...(state.settings.favoriteWorkspaceDirs || [])];
      const idx = favs.findIndex((x) => x.toLowerCase() === dir.toLowerCase());
      if (idx >= 0) favs.splice(idx, 1);
      else favs.unshift(dir);
      try {
        await api('/api/settings', {
          method: 'PUT',
          body: JSON.stringify({ favoriteWorkspaceDirs: favs.slice(0, 20) }),
        });
        await refreshStateSilent();
        showToast(idx >= 0 ? '已取消收藏常用目录' : '已收藏为常用目录', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    copyText(text, msg = '已复制到剪贴板') {
      if (!text) return;
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(text).then(() => showToast(msg, 'success'));
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        showToast(msg, 'success');
      }
    },

    handleWorkspaceModeSelect(val) {
      if (val === 'auto') {
        state.draft.workspaceMode = 'auto';
        state.draft.workspacePath = '';
        state.draft.projectName = '自动独立工作区';
        state.pathStatus = null;
        writeStorage(LS.activeProjectPath, '');
        writeStorage(LS.activeProjectName, '自动独立工作区');
        renderChrome();
        renderCurrentPage();
        return;
      }
      if (val.startsWith('proj:')) {
        this.selectProject(val.slice(5), false);
        return;
      }
      if (val.startsWith('dir:')) {
        const dir = val.slice(4);
        state.draft.workspaceMode = 'selected';
        state.draft.workspacePath = dir;
        state.draft.projectName = dir.split(/[\\/]/).pop() || dir;
        writeStorage(LS.activeProjectPath, dir);
        writeStorage(LS.activeProjectName, state.draft.projectName);
        void this.checkWorkspacePath(dir);
        renderChrome();
        renderCurrentPage();
      }
    },

    selectProject(projectId, goHome = false) {
      const p = state.projects.find((x) => x.id === projectId);
      if (!p) return;
      state.draft.workspaceMode = 'selected';
      state.draft.workspacePath = p.path;
      state.draft.projectName = p.name;
      writeStorage(LS.activeProjectPath, p.path);
      writeStorage(LS.activeProjectName, p.name);
      if (typeof p.defaultMaxRounds === 'number' && p.defaultMaxRounds >= 1 && p.defaultMaxRounds <= 10) {
        state.draft.maxRounds = p.defaultMaxRounds;
        writeStorage(LS.maxRounds, p.defaultMaxRounds);
      }
      if (typeof p.defaultAutoFinalFix === 'boolean') {
        state.draft.finalFixByAuditor = p.defaultAutoFinalFix;
        writeStorage(LS.finalFixByAuditor, p.defaultAutoFinalFix);
      }
      if (typeof p.defaultMaxFinalFixRounds === 'number' && p.defaultMaxFinalFixRounds >= 1 && p.defaultMaxFinalFixRounds <= 5) {
        state.draft.finalFixMaxRounds = p.defaultMaxFinalFixRounds;
        writeStorage(LS.finalFixMaxRounds, p.defaultMaxFinalFixRounds);
      }
      void this.checkWorkspacePath(p.path);
      renderChrome();
      if (goHome) navigate('home');
      else if (state.route.page === 'home' || state.route.page === 'projects') renderCurrentPage();
    },

    toggleSidebarProjectExpand(projectId) {
      if (!projectId) return;
      if (state.expandedProjects.has(projectId)) state.expandedProjects.delete(projectId);
      else state.expandedProjects.add(projectId);
      saveExpandedProjects();
      renderSidebarLists();
    },

    handleSidebarProjectClick(projectId) {
      const p = state.projects.find((x) => x.id === projectId);
      if (!p) return;
      const isAlreadySelected =
        Boolean(state.draft.workspacePath) &&
        normalizePathForMatch(state.draft.workspacePath) === normalizePathForMatch(p.path);
      if (isAlreadySelected) {
        if (state.expandedProjects.has(projectId)) state.expandedProjects.delete(projectId);
        else state.expandedProjects.add(projectId);
        saveExpandedProjects();
        renderSidebarLists();
      } else {
        state.expandedProjects.add(projectId);
        saveExpandedProjects();
        this.selectProject(projectId, false);
      }
    },

    toggleSidebarProjectShowAll(projectId) {
      if (!projectId) return;
      if (state.expandedProjectAllRuns.has(projectId)) state.expandedProjectAllRuns.delete(projectId);
      else state.expandedProjectAllRuns.add(projectId);
      renderSidebarLists();
    },

    startNewTaskInProject(projectId) {
      const p = state.projects.find((x) => x.id === projectId);
      if (!p) return;
      state.expandedProjects.add(projectId);
      saveExpandedProjects();
      this.selectProject(projectId, false);
      navigate('home');
      requestAnimationFrame(() => document.getElementById('homePrompt')?.focus());
    },

    onNewProjectNameInput(val) {
      if (!state.newProjectDraft) return;
      state.newProjectDraft.name = val;
      updateNewProjectPreview(false);
    },

    onNewProjectParentInput(val) {
      if (!state.newProjectDraft) return;
      state.newProjectDraft.parentDir = val;
      updateNewProjectPreview(false);
    },

    onNewProjectFolderInput(val) {
      if (!state.newProjectDraft) return;
      state.newProjectDraft.folderName = val;
      state.newProjectDraft.folderCustomized = true;
      updateNewProjectPreview(false);
    },

    onNewProjectDescInput(val) {
      if (!state.newProjectDraft) return;
      state.newProjectDraft.description = val;
    },

    onNewProjectKeydown(e) {
      if (e && e.key === 'Enter') {
        e.preventDefault();
        void this.submitNewProject();
      }
    },

    toggleNewProjectCustomFolder() {
      const draft = state.newProjectDraft;
      if (!draft) return;
      draft.customFolderOpen = !draft.customFolderOpen;
      const row = document.getElementById('newProjCustomFolderRow');
      const btn = document.getElementById('newProjToggleFolderBtn');
      if (row) row.classList.toggle('hidden', !draft.customFolderOpen);
      if (btn) btn.textContent = draft.customFolderOpen ? '收起文件夹名' : '自定义文件夹名';
      if (draft.customFolderOpen) {
        const input = document.getElementById('newProjFolderName');
        if (input) {
          if (!draft.folderCustomized) input.value = sanitizeFolderName(draft.name);
          requestAnimationFrame(() => input.focus());
        }
      }
    },

    resetNewProjectFolderName() {
      const draft = state.newProjectDraft;
      if (!draft) return;
      draft.folderCustomized = false;
      draft.folderName = sanitizeFolderName(draft.name);
      const input = document.getElementById('newProjFolderName');
      if (input) input.value = draft.folderName;
      updateNewProjectPreview(true);
    },

    selectNewProjectParentPreset(dirPath) {
      const draft = state.newProjectDraft;
      if (!draft) return;
      draft.parentDir = String(dirPath || '').trim();
      const input = document.getElementById('newProjParentDir');
      if (input) input.value = draft.parentDir;
      updateNewProjectPreview(true);
    },

    async pickNewProjectParentFolder() {
      const draft = state.newProjectDraft;
      if (!draft) return;
      const parentEl = document.getElementById('newProjParentDir');
      if (parentEl) draft.parentDir = parentEl.value.trim();
      if (folderPickerBusy) {
        showToast('目录选择窗口已打开，请先完成或关闭当前窗口', 'info');
        return;
      }
      folderPickerBusy = true;
      setFolderPickerButtonsBusy(true);
      try {
        const res = await fetch('/api/system/pick-folder', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'ai-combazation-ui',
          },
          body: JSON.stringify({
            initialDir: draft.parentDir || '',
            purpose: 'select',
          }),
        });
        const text = await res.text();
        let data = null;
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
        if (res.status === 409 || data?.status === 'busy') {
          showToast(data?.error || '目录选择窗口已打开，请先完成或关闭当前窗口', 'info');
          return;
        }
        if (data?.status === 'selected' && typeof data.path === 'string' && data.path.trim()) {
          if (state.newProjectDraft) {
            state.newProjectDraft.parentDir = data.path.trim();
            const inp = document.getElementById('newProjParentDir');
            if (inp) inp.value = state.newProjectDraft.parentDir;
            updateNewProjectPreview(true);
          }
          return;
        }
        if (data?.status === 'cancelled') {
          return;
        }
        showToast(`${data?.reason || data?.error || '本机原生目录窗口暂不可用，已切换到内置目录浏览'}${data?.code ? `（${data.code}）` : ''}`, 'info');
        await openFolderPickerModal('new-project-parent', draft.parentDir);
      } catch {
        showToast('本机原生目录窗口暂不可用，已切换到内置目录浏览', 'warning');
        await openFolderPickerModal('new-project-parent', draft.parentDir);
      } finally {
        folderPickerBusy = false;
        setFolderPickerButtonsBusy(false);
      }
    },

    browseNewProjectParentFolder() {
      const draft = state.newProjectDraft;
      if (!draft) return;
      const nameEl = document.getElementById('newProjName');
      const parentEl = document.getElementById('newProjParentDir');
      const folderEl = document.getElementById('newProjFolderName');
      const descEl = document.getElementById('newProjDesc');
      if (nameEl) draft.name = nameEl.value;
      if (parentEl) draft.parentDir = parentEl.value.trim();
      if (folderEl && draft.folderCustomized) draft.folderName = folderEl.value;
      if (descEl) draft.description = descEl.value;
      void openFolderPickerModal('new-project-parent', draft.parentDir);
    },

    returnToNewProjectModal() {
      if (state.newProjectDraft) {
        openNewProjectModal(state.newProjectDraft);
      } else {
        closeModal();
      }
    },

    confirmNewProjectParentPick(pickedPath) {
      const dir = String(pickedPath || '').trim();
      if (state.newProjectDraft) {
        if (dir) {
          state.newProjectDraft.parentDir = dir;
          state.newProjectDraft.pathCheck = null;
          state.newProjectDraft.pathCheckPath = '';
        }
        openNewProjectModal(state.newProjectDraft);
      } else {
        closeModal();
      }
    },

    async confirmFolderPick(purpose, pickedPath) {
      const dir = (pickedPath || '').trim();
      if (!dir) return;
      try {
        const res = await api('/api/projects', {
          method: 'POST',
          body: JSON.stringify({ path: dir, createDir: false }),
        });
        closeModal();
        await refreshStateSilent();
        this.selectProject(res.project.id, purpose === 'select' && state.route.page === 'home');
        showToast(`已绑定项目目录：${res.project.name}`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async submitNewProject() {
      const draft = state.newProjectDraft;
      const name = (document.getElementById('newProjName')?.value ?? draft?.name ?? '').trim();
      const parentDir = (document.getElementById('newProjParentDir')?.value ?? draft?.parentDir ?? '').trim();
      const folderInputVal = (document.getElementById('newProjFolderName')?.value ?? draft?.folderName ?? '').trim();
      const description = (document.getElementById('newProjDesc')?.value ?? draft?.description ?? '').trim();
      if (!parentDir) {
        showToast('请选择或填写保存位置（父目录）', 'error');
        document.getElementById('newProjParentDir')?.focus();
        return;
      }
      const effectiveFolder = draft?.folderCustomized
        ? sanitizeFolderName(folderInputVal)
        : sanitizeFolderName(name);
      if (!effectiveFolder) {
        showToast('请填写项目名称或自定义文件夹名', 'error');
        document.getElementById(draft?.customFolderOpen ? 'newProjFolderName' : 'newProjName')?.focus();
        return;
      }
      const dirPath = joinPathSmart(parentDir, effectiveFolder);
      if (draft && draft.pathCheckPath === dirPath && draft.pathCheck) {
        if (!draft.pathCheck.exists && !draft.pathCheck.writable) {
          showToast('上级路径不可写，请更换保存位置', 'error');
          return;
        }
        if (draft.pathCheck.exists && !draft.pathCheck.isDir) {
          showToast('目标路径已被同名文件占用，请更换文件夹名', 'error');
          return;
        }
      }
      try {
        const res = await api('/api/projects', {
          method: 'POST',
          body: JSON.stringify({
            name: name || effectiveFolder,
            path: dirPath,
            description,
            createDir: true,
          }),
        });
        writeStorage(LS.lastNewProjectParentDir, parentDir);
        closeModal();
        await refreshStateSilent();
        state.expandedProjects.add(res.project.id);
        saveExpandedProjects();
        this.selectProject(res.project.id, false);
        showToast(`已新建项目目录：${res.project.name}`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async togglePinProject(id) {
      const p = state.projects.find((x) => x.id === id);
      if (!p) return;
      await api(`/api/projects/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({ pinned: !p.pinned }),
      });
      await refreshStateSilent();
    },

    async deleteProject(id) {
      await api(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await refreshStateSilent();
      showToast('已从项目列表移除（本地文件未被删除）', 'info');
    },

    toggleHomeGroupChatMember(agentId) {
      const current = new Set(getEffectiveHomeGroupChatMembers());
      if (current.has(agentId)) {
        current.delete(agentId);
      } else {
        current.add(agentId);
      }
      state.draft.groupChatMemberIds = Array.from(current);
      state.draft.groupChatMembersCustomized = true;
      writeStorage('combazation.draft.groupChatMembers', JSON.stringify(state.draft.groupChatMemberIds));
      writeStorage('combazation.draft.groupChatMembersCustomized', 'true');
      renderCurrentPage();
    },

    selectAllHomeGroupChatMembers() {
      state.draft.groupChatMemberIds = state.agents.map((a) => a.id);
      state.draft.groupChatMembersCustomized = true;
      writeStorage('combazation.draft.groupChatMembers', JSON.stringify(state.draft.groupChatMemberIds));
      writeStorage('combazation.draft.groupChatMembersCustomized', 'true');
      renderCurrentPage();
    },

    setHomeGroupChatVibe(vibe) {
      state.draft.groupChatVibe = vibe || 'casual';
      writeStorage('combazation.draft.groupChatVibe', state.draft.groupChatVibe);
      renderCurrentPage();
    },

    async launchTask() {
      const d = state.draft;
      const prompt = (document.getElementById('homePrompt')?.value ?? d.prompt ?? '').trim();

      if (d.collabMode === 'roundtable') {
        const memberIds = getEffectiveHomeGroupChatMembers();
        if (memberIds.length < 2) {
          showToast('请至少选择 2 位 AI 成员加入群聊', 'error');
          return;
        }
        const memberNames = memberIds.map((id) => getAgent(id)?.name || id);
        const roomName = prompt
          ? prompt.slice(0, 18) + (prompt.length > 18 ? '…' : '')
          : `${memberNames.slice(0, 2).join('、')}等 ${memberIds.length} 人群聊`;
        const btn = document.getElementById('startTaskBtn');
        if (btn) btn.disabled = true;
        try {
          const createRes = await api('/api/chat/rooms', {
            method: 'POST',
            body: JSON.stringify({
              name: roomName,
              topic: prompt || '自由闲聊',
              vibe: d.groupChatVibe || 'casual',
              memberIds,
              burstLimit: 6,
            }),
          });
          const room = createRes.room;
          if (!room?.id) throw new Error('创建群聊房间失败');
          if (prompt) {
            await api(`/api/chat/rooms/${encodeURIComponent(room.id)}/messages`, {
              method: 'POST',
              body: JSON.stringify({
                content: prompt,
                autoContinue: true,
                replyCount: 6,
              }),
            });
          } else {
            await api(`/api/chat/rooms/${encodeURIComponent(room.id)}/start`, {
              method: 'POST',
              body: JSON.stringify({ count: 6 }),
            });
          }
          d.prompt = '';
          writeStorage('combazation.draft.prompt', '');
          await refreshStateSilent();
          showToast(`已创建 AI 群聊「${room.name}」`, 'success');
          navigate('chat', room.id);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          if (btn) btn.disabled = false;
        }
        return;
      }

      if (!prompt) {
        showToast('请先输入你想让 AI 团队完成的任务需求', 'error');
        document.getElementById('homePrompt')?.focus();
        return;
      }

      const isCustom = d.collabMode === 'custom_workflow';
      const modeToPipeline = {
        auto_dev_audit: 'dev-audit-loop',
        code_review: 'code-review-only',
        roundtable: 'two-ai-dialogue',
        single_ai: 'direct-relay',
      };

      let pipelineId = '';
      let expectedPipelineVersion;
      let isReadOnlyRun = d.collabMode === 'code_review';

      if (isCustom) {
        const selectedPl = state.pipelines.find((p) => p.id === d.selectedPipelineId);
        if (!selectedPl) {
          showToast(
            d.selectedPipelineId
              ? `所选工作流「${d.selectedPipelineId}」不存在或已被删除，系统不会回退默认工作流`
              : '请先在工作台选择一个自定义工作流，或前往「工作流」页复制创建',
            'error'
          );
          return;
        }
        pipelineId = selectedPl.id;
        expectedPipelineVersion = selectedPl.version || 1;
        isReadOnlyRun = Boolean(getPipelineCaps(selectedPl).readOnly);
      } else {
        pipelineId = modeToPipeline[d.collabMode] || 'dev-audit-loop';
      }

      if (isReadOnlyRun && d.workspaceMode === 'auto' && !d.workspacePath) {
        showToast('只读代码审查需要先选择一个已有项目目录', 'error');
        void pickFolderUnified('select', '');
        return;
      }

      const reviewFiles = (d.reviewFilesText || '')
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const matchedProj =
        d.workspaceMode === 'selected' && d.workspacePath
          ? state.projects.find((p) => p.path.toLowerCase() === d.workspacePath.toLowerCase())
          : null;
      const activeBuiltinRoleKeys = {
        auto_dev_audit: new Set(['developer', 'auditor']),
        code_review: new Set(['reviewer']),
        roundtable: new Set(['participant_a', 'participant_b', 'coordinator']),
        single_ai: new Set(['single']),
      };
      const allowedBuiltinKeys = isCustom ? null : activeBuiltinRoleKeys[d.collabMode] || null;
      const explicitRoleAssignments = {};
      for (const [k, v] of Object.entries(d.roles || {})) {
        if (allowedBuiltinKeys && !allowedBuiltinKeys.has(k)) continue;
        if (typeof v === 'string' && v.trim()) {
          explicitRoleAssignments[k] = v.trim();
        }
      }
      const roleAssignmentsPayload =
        Object.keys(explicitRoleAssignments).length > 0 ? explicitRoleAssignments : undefined;
      const btn = document.getElementById('startTaskBtn');
      if (btn) btn.disabled = true;
      try {
        let payload;
        if (isCustom) {
          const ovr = d.customOverrides || {};
          payload = {
            pipelineId,
            expectedPipelineVersion,
            collabMode: 'custom_workflow',
            input: prompt,
            projectId: matchedProj?.id || undefined,
            attachProjectContext: Boolean(state.attachProjectContext),
            workspaceDir: d.workspaceMode === 'auto' ? undefined : d.workspacePath || undefined,
            autoCreateWorkspace: d.workspaceMode === 'auto',
            workspaceFiles: d.contextFiles.length > 0 ? d.contextFiles : undefined,
            reviewScope: isReadOnlyRun ? d.reviewScope : undefined,
            reviewTargetFiles: isReadOnlyRun && d.reviewScope === 'files' ? reviewFiles : undefined,
            includeGitDiff: d.includeGitDiff,
            testCommand:
              typeof ovr.testCommand === 'string' && ovr.testCommand.trim()
                ? ovr.testCommand.trim()
                : undefined,
            maxRoundsOverride:
              typeof ovr.maxRounds === 'number' && ovr.maxRounds > 0 ? ovr.maxRounds : undefined,
            timeoutSec:
              typeof ovr.timeoutMin === 'number' && ovr.timeoutMin > 0
                ? Math.max(60, ovr.timeoutMin * 60)
                : undefined,
            roleAssignments: roleAssignmentsPayload,
            stepOverrides:
              ovr.stepOverrides && Object.keys(ovr.stepOverrides).length > 0
                ? ovr.stepOverrides
                : undefined,
            finalFixByAuditor:
              typeof ovr.finalFixByAuditor === 'boolean' ? ovr.finalFixByAuditor : undefined,
            maxFinalFixRoundsOverride:
              typeof ovr.finalFixMaxRounds === 'number' && ovr.finalFixMaxRounds > 0
                ? ovr.finalFixMaxRounds
                : undefined,
          };
        } else {
          payload = {
            pipelineId,
            collabMode: d.collabMode,
            input: prompt,
            projectId: matchedProj?.id || undefined,
            attachProjectContext: Boolean(state.attachProjectContext),
            workspaceDir: d.workspaceMode === 'auto' ? undefined : d.workspacePath || undefined,
            autoCreateWorkspace: d.workspaceMode === 'auto',
            workspaceFiles: d.contextFiles.length > 0 ? d.contextFiles : undefined,
            reviewScope: d.collabMode === 'code_review' ? d.reviewScope : undefined,
            reviewTargetFiles:
              d.collabMode === 'code_review' && d.reviewScope === 'files' ? reviewFiles : undefined,
            includeGitDiff: d.includeGitDiff,
            testCommand: d.testCommand.trim() || undefined,
            maxRoundsOverride: d.collabMode === 'code_review' ? 1 : d.maxRounds,
            timeoutSec: Math.max(60, (Number(d.timeoutMin) || 15) * 60),
            roleAssignments: roleAssignmentsPayload,
            targetAgentOverride:
              d.collabMode === 'single_ai' && explicitRoleAssignments.single
                ? explicitRoleAssignments.single
                : undefined,
            finalFixByAuditor: d.collabMode === 'auto_dev_audit' ? Boolean(d.finalFixByAuditor) : undefined,
            maxFinalFixRoundsOverride:
              d.collabMode === 'auto_dev_audit' && d.finalFixByAuditor
                ? Number(d.finalFixMaxRounds) || 2
                : undefined,
            finalReviewerAgentId:
              d.collabMode === 'auto_dev_audit' && d.finalFixByAuditor && d.finalReviewerId
                ? d.finalReviewerId
                : undefined,
          };
        }

        const res = await api('/api/runs', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        // Save user's last preferences cleanly (never leak custom template settings into built-in globals)
        const recentDirs = [...(state.settings.recentWorkspaceDirs || [])];
        if (d.workspaceMode === 'selected' && d.workspacePath) {
          const cleanIdx = recentDirs.findIndex((x) => x.toLowerCase() === d.workspacePath.toLowerCase());
          if (cleanIdx >= 0) recentDirs.splice(cleanIdx, 1);
          recentDirs.unshift(d.workspacePath);
        }
        const settingsPatch = isCustom
          ? {
              lastCollabMode: d.collabMode,
              recentWorkspaceDirs: recentDirs.slice(0, 12),
            }
          : {
              lastCollabMode: d.collabMode,
              lastRoleAssignments: d.roles,
              defaultMaxRounds: Number(d.maxRounds) || 3,
              autoFinalFixByAuditor: Boolean(d.finalFixByAuditor),
              defaultMaxFinalFixRounds: Number(d.finalFixMaxRounds) || 2,
              defaultFinalReviewerId: d.finalReviewerId || '',
              recentWorkspaceDirs: recentDirs.slice(0, 12),
            };
        void api('/api/settings', {
          method: 'PUT',
          body: JSON.stringify(settingsPatch),
        }).catch(() => {});

        state.draft.prompt = '';
        state.draft.customOverrides = {};
        state.draft.showCustomOverrides = false;
        writeStorage(LS.draftPrompt, '');
        await refreshStateSilent();
        showToast('任务已启动，正在进入实时协作视图', 'success');
        navigate('run', res.run.id);
      } catch (err) {
        showToast(err.message, 'error');
        if (btn) btn.disabled = false;
      }
    },

    toggleInspector() {
      state.inspectorOpen = !state.inspectorOpen;
      if (state.inspectorOpen && window.innerWidth <= 1360 && !state.sidebarCollapsed) {
        state.sidebarCollapsed = true;
        renderChrome();
      } else {
        renderTopBar();
      }
      renderRightInspector();
    },

    openInspectorTab(tab) {
      state.inspectorOpen = true;
      state.inspectorTab = tab;
      if (window.innerWidth <= 1360 && !state.sidebarCollapsed) {
        state.sidebarCollapsed = true;
        renderChrome();
      } else {
        renderTopBar();
      }
      renderRightInspector();
    },

    setInspectorTab(tab) {
      state.inspectorTab = tab;
      renderRightInspector();
    },

    setRunRoundFilter(val) {
      state.runRoundFilter = val;
      renderCurrentPage();
    },

    async runControl(runId, action) {
      try {
        await api(`/api/runs/${encodeURIComponent(runId)}/${action}`, { method: 'POST', body: '{}' });
        await refreshStateSilent();
        const map = { pause: '任务已暂停', resume: '任务已继续执行', abort: '任务已中止' };
        showToast(map[action] || '操作成功', 'info');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    setChatMode(mode) {
      state.chatMode = mode === 'private' ? 'private' : 'group';
      if (state.chatMode === 'private' && !state.chatPrivateAgentId && state.agents[0]) {
        state.chatPrivateAgentId = state.agents[0].id;
      }
      renderCurrentPage();
    },

    setChatPrivateAgent(agentId) {
      state.chatPrivateAgentId = agentId;
      renderCurrentPage();
    },

    insertMention(target) {
      state.chatMode = 'group';
      const cur = state.draft.chatInput || '';
      const token = `@${target} `;
      state.draft.chatInput = cur ? `${cur.trimEnd()} ${token}` : token;
      renderCurrentPage();
      const inp = document.getElementById('runChatInput');
      if (inp) {
        inp.focus();
        inp.selectionStart = inp.selectionEnd = inp.value.length;
      }
    },

    setChatQuote(runId, messageId) {
      const run = getRunById(runId);
      const msg = run?.messages?.find((m) => m.id === messageId);
      if (!msg) return;
      const author = msg.fromAgentId === 'human' ? '你' : getAgent(msg.fromAgentId)?.name || msg.fromAgentId;
      state.chatQuote = {
        id: msg.id,
        author,
        preview: (msg.content || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      };
      renderCurrentPage();
      document.getElementById('runChatInput')?.focus();
    },

    clearChatQuote() {
      state.chatQuote = null;
      renderCurrentPage();
    },

    copyMessageText(runId, messageId) {
      const run = getRunById(runId);
      const msg = run?.messages?.find((m) => m.id === messageId);
      if (!msg) return;
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(msg.content || '').then(() => showToast('已复制消息内容', 'success'));
      } else {
        showToast('当前环境不支持一键复制', 'info');
      }
    },

    openForwardMessageModal(runId, messageId) {
      const run = getRunById(runId);
      const msg = run?.messages?.find((m) => m.id === messageId);
      if (!msg) return;
      const author = msg.fromAgentId === 'human' ? '你' : getAgent(msg.fromAgentId)?.name || msg.fromAgentId;
      const defaultTarget = state.agents.find((a) => a.id !== msg.fromAgentId)?.id || state.agents[0]?.id || '';
      openModal(
        '转交消息给其他 AI 成员',
        `
          <div style="display:flex;flex-direction:column;gap:12px;">
            <div class="card-subtle" style="font-size:12.5px;">
              <strong>原发言（${escapeHtml(author)}）：</strong>
              <div class="muted" style="margin-top:4px;max-height:110px;overflow:auto;white-space:pre-wrap;">${escapeHtml((msg.content || '').slice(0, 420))}</div>
            </div>
            <div class="field-group">
              <label class="field-label">接收成员</label>
              <select id="forwardTargetSelect" class="select">${renderAgentOptions(defaultTarget)}</select>
            </div>
            <div class="field-group">
              <label class="field-label">转交附言（可选）</label>
              <input id="forwardNoteInput" type="text" class="input" placeholder="例如：请核验这段方案并给出修改建议" />
            </div>
          </div>
        `,
        `
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-primary btn-sm" onclick="window.appUI.confirmForwardMessage(${jsArg(runId)}, ${jsArg(messageId)})">确认转交</button>
        `
      );
    },

    async confirmForwardMessage(runId, messageId) {
      const toAgentId = document.getElementById('forwardTargetSelect')?.value;
      const note = document.getElementById('forwardNoteInput')?.value?.trim() || '';
      if (!toAgentId) return;
      try {
        await api(`/api/runs/${encodeURIComponent(runId)}/forward`, {
          method: 'POST',
          body: JSON.stringify({ messageId, toAgentId, note }),
        });
        closeModal();
        showToast(`已将消息转交给 ${getAgent(toAgentId)?.name || toAgentId}，正在等待回复`, 'success');
        await refreshStateSilent();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async summarizeRun(runId) {
      try {
        const res = await api(`/api/runs/${encodeURIComponent(runId)}/summarize`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        showToast(`已委托 ${getAgent(res.summarizerAgentId)?.name || '成员'} 自动汇总协作结论`, 'success');
        await refreshStateSilent();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async createManualCheckpoint(runId) {
      try {
        await api(`/api/runs/${encodeURIComponent(runId)}/checkpoints`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        showToast('已保存当前代码目录的手动检查点', 'success');
        await refreshStateSilent();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async openCheckpointDiffModal(runId, cpId) {
      try {
        const data = await api(`/api/runs/${encodeURIComponent(runId)}/checkpoints/${encodeURIComponent(cpId)}/diff`);
        openModal(
          `对比检查点：${data.checkpoint?.label || cpId}`,
          `
            <div style="display:flex;flex-direction:column;gap:10px;">
              <div class="muted" style="font-size:12.5px;">与当前工作目录相比，共有 <strong>${data.changedFiles?.length || 0}</strong> 个差异文件。</div>
              ${
                data.diffText
                  ? `<pre class="code-block" style="max-height:420px;overflow:auto;">${escapeHtml(data.diffText)}</pre>`
                  : `<div class="card-subtle muted">当前工作目录与该检查点完全一致，无差异。</div>`
              }
            </div>
          `,
          `<button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">关闭</button>`
        );
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async openCheckpointRestoreModal(runId, cpId) {
      try {
        const { preview } = await api(`/api/runs/${encodeURIComponent(runId)}/checkpoints/${encodeURIComponent(cpId)}/preview`);
        openModal(
          `预览回退影响：${preview.checkpoint.label}`,
          `
            <div style="display:flex;flex-direction:column;gap:12px;">
              <div class="card-subtle" style="font-size:13px;">
                即将把工作目录恢复至 <strong>${escapeHtml(preview.checkpoint.label)}</strong>（${escapeHtml(formatRelativeTime(preview.checkpoint.createdAt))}）。<br/>
                系统会先自动创建一份「回退前自动保护快照」，确保本次回退可撤销。
              </div>
              <div class="error-facts" style="grid-template-columns:repeat(3,minmax(0,1fr));">
                <div class="fact-box"><div class="fact-label">将恢复/覆盖</div><div class="fact-val">${preview.willRestore.length} 个文件</div></div>
                <div class="fact-box"><div class="fact-label">检查点后新增</div><div class="fact-val">${preview.willDelete.length} 个文件</div></div>
                <div class="fact-box"><div class="fact-label">未变化文件</div><div class="fact-val">${preview.unchangedCount} 个</div></div>
              </div>
              ${
                preview.warnings.length > 0
                  ? `<div class="takeover-box" style="margin:0;">${preview.warnings.map((w) => `<div style="font-size:12.5px;">· ${escapeHtml(w)}</div>`).join('')}</div>`
                  : ''
              }
              ${
                preview.willRestore.length > 0
                  ? `<div class="field-group"><label class="field-label">将被恢复的文件</label><div class="code-block" style="max-height:110px;overflow:auto;">${escapeHtml(preview.willRestore.join('\n'))}</div></div>`
                  : ''
              }
              ${
                preview.willDelete.length > 0
                  ? `<div class="field-group"><label class="field-label">检查点之后新增的文件</label><div class="code-block" style="max-height:110px;overflow:auto;">${escapeHtml(preview.willDelete.join('\n'))}</div></div>`
                  : ''
              }
              <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;">
                <input id="cpPreserveNew" type="checkbox" checked />
                <span>保留检查点之后新增的文件（不删除任何新文件）</span>
              </label>
              <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;">
                <input id="cpPreservePreExisting" type="checkbox" checked />
                <span>保护任务开始前已有的未提交修改</span>
              </label>
            </div>
          `,
          `
            <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
            <button class="btn btn-danger btn-sm" onclick="window.appUI.confirmCheckpointRestore(${jsArg(runId)}, ${jsArg(cpId)})">确认执行安全回退</button>
          `
        );
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async confirmCheckpointRestore(runId, cpId) {
      const preserveNewFiles = Boolean(document.getElementById('cpPreserveNew')?.checked);
      const preservePreExisting = Boolean(document.getElementById('cpPreservePreExisting')?.checked);
      try {
        const res = await api(`/api/runs/${encodeURIComponent(runId)}/checkpoints/${encodeURIComponent(cpId)}/restore`, {
          method: 'POST',
          body: JSON.stringify({ confirmed: true, preserveNewFiles, preservePreExisting }),
        });
        closeModal();
        await fetchRunWorkspace(runId, true);
        await refreshStateSilent();
        showToast(
          `安全回退完成：已恢复 ${res.restoredFiles?.length || 0} 个文件，删除 ${res.deletedFiles?.length || 0} 个文件（已自动保存回退前备份）`,
          'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    toggleAttachProjectContext(checked) {
      state.attachProjectContext = Boolean(checked);
    },

    openProjectContextModal(projectId) {
      const p = state.projects.find((item) => item.id === projectId);
      if (!p) return;
      openModal(
        `项目级上下文：${p.name}`,
        `
          <div style="display:flex;flex-direction:column;gap:10px;">
            <div class="muted" style="font-size:12.5px;">此处保存的背景信息仅对项目「${escapeHtml(p.name)}」生效，与其他项目严格隔离；在此项目发起新任务时自动复用。</div>
            <div class="field-group">
              <label class="field-label">技术栈</label>
              <input id="projCtxTech" class="input" value="${escapeHtml(p.techStack || '')}" placeholder="例如：TypeScript / React / Node.js / Tailwind" />
            </div>
            <div class="field-group">
              <label class="field-label">项目核心需求</label>
              <textarea id="projCtxReq" class="textarea" rows="3" placeholder="记录项目长期目标与核心功能边界...">${escapeHtml(p.requirements || '')}</textarea>
            </div>
            <div class="field-group">
              <label class="field-label">开发规范</label>
              <textarea id="projCtxConv" class="textarea" rows="2" placeholder="例如：禁止引入未授权依赖、所有函数需附带单元测试...">${escapeHtml(p.conventions || '')}</textarea>
            </div>
            <div class="field-group">
              <label class="field-label">历史架构决策</label>
              <textarea id="projCtxDec" class="textarea" rows="2" placeholder="记录已敲定的重要技术选型与接口约定...">${escapeHtml(p.decisions || '')}</textarea>
            </div>
            <div class="field-group">
              <label class="field-label">已知问题与注意事项</label>
              <textarea id="projCtxIssues" class="textarea" rows="2" placeholder="例如：某旧接口需保持兼容...">${escapeHtml(p.knownIssues || '')}</textarea>
            </div>
            <div class="field-group">
              <label class="field-label">用户偏好</label>
              <input id="projCtxPref" class="input" value="${escapeHtml(p.preferences || '')}" placeholder="例如：界面默认简洁中文、优先原生零依赖方案" />
            </div>
            <div style="border-top:1px solid var(--border);padding-top:10px;margin-top:4px;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap;">
                <strong style="font-size:13px;">项目默认团队角色（留空则继承全局默认）</strong>
                <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.swapProjectDefaultRoles('coordinator', 'architect')">⇄ 互换统筹与架构</button>
              </div>
              <div class="advanced-grid" style="border-top:none;padding-top:0;">
                ${STANDARD_ROLES.map((r) => {
                  const curVal = p.defaultRoles?.[r.id] || '';
                  const gVal = state.settings?.defaultRoles?.[r.id] || '';
                  const gAgent = gVal ? getAgent(gVal) : null;
                  return `
                    <div class="field-group">
                      <label class="field-label">${escapeHtml(r.label)}</label>
                      <select id="projDefaultRole_${escapeHtml(r.id)}" class="select select-sm">
                        <option value="" ${!curVal ? 'selected' : ''}>继承全局（${escapeHtml(gAgent ? gAgent.name : '未配置')}）</option>
                        ${renderAgentOptions(curVal)}
                      </select>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>
          </div>
        `,
        `
          <button class="btn btn-danger btn-sm" style="margin-right:auto;" onclick="window.appUI.clearProjectContext(${jsArg(p.id)})">清空上下文</button>
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-primary btn-sm" onclick="window.appUI.saveProjectContext(${jsArg(p.id)})">保存项目配置</button>
        `
      );
    },

    async saveProjectContext(projectId) {
      const defaultRoles = {};
      for (const r of STANDARD_ROLES) {
        const val = document.getElementById(`projDefaultRole_${r.id}`)?.value?.trim() || '';
        if (val) defaultRoles[r.id] = val;
      }
      try {
        await api(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: 'PUT',
          body: JSON.stringify({
            techStack: document.getElementById('projCtxTech')?.value?.trim() || '',
            requirements: document.getElementById('projCtxReq')?.value?.trim() || '',
            conventions: document.getElementById('projCtxConv')?.value?.trim() || '',
            decisions: document.getElementById('projCtxDec')?.value?.trim() || '',
            knownIssues: document.getElementById('projCtxIssues')?.value?.trim() || '',
            preferences: document.getElementById('projCtxPref')?.value?.trim() || '',
            defaultRoles,
          }),
        });
        closeModal();
        await refreshStateSilent();
        showToast('已保存项目配置与默认角色', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async clearProjectContext(projectId) {
      try {
        await api(`/api/projects/${encodeURIComponent(projectId)}/clear-context`, {
          method: 'POST',
          body: '{}',
        });
        closeModal();
        await refreshStateSilent();
        showToast('已清空该项目的长期上下文', 'info');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async duplicateRun(runId) {
      try {
        const res = await api(`/api/runs/${encodeURIComponent(runId)}/duplicate`, {
          method: 'POST',
          body: '{}',
        });
        await refreshStateSilent();
        showToast('已复制任务并开始执行', 'success');
        navigate('run', res.run.id);
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async sendRunMessage(runId) {
      const run = getRunById(runId);
      const inp = document.getElementById('runChatInput');
      const text = (inp?.value ?? state.draft.chatInput ?? '').trim();
      if (!text || !run) return;
      const isActive = run.status === 'running' || run.status === 'paused' || run.status === 'waiting_input';
      const hasMention = /@(all|所有成员|全体成员|所有人|\S+)/i.test(text);
      const isPrivate = state.chatMode === 'private';
      const quoteMessageId = state.chatQuote?.id || undefined;
      try {
        if (isPrivate || hasMention || quoteMessageId) {
          const res = await api(`/api/runs/${encodeURIComponent(runId)}/chat`, {
            method: 'POST',
            body: JSON.stringify({
              content: text,
              mode: isPrivate ? 'private' : 'group',
              targetAgentId: isPrivate ? (state.chatPrivateAgentId || state.agents[0]?.id) : undefined,
              quoteMessageId,
            }),
          });
          state.draft.chatInput = '';
          state.chatQuote = null;
          if (inp) inp.value = '';
          showToast(
            isPrivate
              ? '已发送单独私聊消息，正在等待成员回复'
              : res.dispatchedTo?.length
                ? `已发送群聊消息并通知 ${res.dispatchedTo.length} 位成员回复`
                : '已将补充消息加入群聊与任务上下文',
            'success'
          );
          await refreshStateSilent();
        } else if (isActive) {
          await api(`/api/runs/${encodeURIComponent(runId)}/inject`, {
            method: 'POST',
            body: JSON.stringify({ content: text }),
          });
          state.draft.chatInput = '';
          if (inp) inp.value = '';
          showToast('已将补充要求注入当前任务上下文', 'success');
          await refreshStateSilent();
        } else if (run.status === 'review_failed') {
          const wantAuditorFix =
            getRunCapsClient(run).supportsAutoFinalFix &&
            /审计.*(改|修|来|处理|收尾)|亲自|由.*(codex|astra|审计)/i.test(text);
          await api(`/api/runs/${encodeURIComponent(runId)}/takeover`, {
            method: 'POST',
            body: JSON.stringify({
              action: wantAuditorFix ? 'auditor_fix' : 'extra_round',
              note: text,
            }),
          });
          state.draft.chatInput = '';
          if (inp) inp.value = '';
          showToast(
            wantAuditorFix
              ? '已交由审计模型在原工作区亲自修改收尾'
              : '已携补充意见在原工作区追加下一轮返工',
            'success'
          );
          await refreshStateSilent();
        } else {
          // Completed/failed: start a follow-up modification run keeping workspace
          const followCaps = getRunCapsClient(run);
          const res = await api('/api/runs', {
            method: 'POST',
            body: JSON.stringify({
              pipelineId: followCaps.readOnly ? 'dev-audit-loop' : run.pipelineId,
              input: `${text}\n\n（延续自历史任务：${run.title || run.id}）`,
              projectId: run.projectId,
              workspaceDir: run.workspaceDir,
              testCommand: run.testCommand,
              roleAssignments: run.roleAssignments,
              sourceRunId: run.id,
              finalFixByAuditor:
                run.collabMode === 'custom_workflow'
                  ? undefined
                  : Boolean(state.draft.finalFixByAuditor),
            }),
          });
          state.draft.chatInput = '';
          await refreshStateSilent();
          showToast('已基于当前成果发起继续修改任务', 'success');
          navigate('run', res.run.id);
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async handleRecoveryAction(runId, actionId) {
      const run = getRunById(runId);
      if (!run) return;

      if (actionId === 'inspect_workspace') {
        this.openInspectorTab('changes');
        if (run.workspaceDir) {
          void this.openLocalFolder(run.workspaceDir);
        } else {
          showToast('该历史任务未记录独立项目目录，已在右侧详情栏打开文件变更视图', 'info');
        }
        return;
      }

      if (actionId === 'view_logs') {
        this.openInspectorTab('terminal');
        return;
      }

      if (actionId === 'edit_requirement') {
        state.draft.prompt = run.input || '';
        if (run.workspaceDir) {
          state.draft.workspaceMode = 'selected';
          state.draft.workspacePath = run.workspaceDir;
          state.draft.projectName = run.workspaceDir.split(/[\\/]/).pop() || run.workspaceDir;
        }
        navigate('home');
        showToast('已回填原始需求，你可以调整后重新发起', 'info');
        return;
      }

      if (actionId === 'switch_agent') {
        const failedId =
          run.errorInfo?.failedAgentId ||
          (run.lastFailure?.stepId === run.currentStepId ? run.lastFailure?.agentId : '') ||
          '';
        const failedName =
          run.errorInfo?.failedAgentName ||
          (failedId ? getAgent(failedId)?.name || failedId : '未指定');
        const snapStep = (run.pipelineSnapshot?.steps || []).find((s) => s.id === run.currentStepId);
        const snapBind = (run.pipelineSnapshot?.agentBindings || []).find((b) => b.stepId === run.currentStepId);
        const strictRoRequired = Boolean(
          run.pipelineSnapshot?.capabilities?.readOnly ||
          snapStep?.readOnly === true ||
          snapStep?.strictReadOnly === true ||
          snapBind?.readOnlyEnforced === true
        );
        const candidates = state.agents.filter(
          (a) => a.id !== failedId && (!strictRoRequired || getAgentReadOnlyInfo(a.id).canEnforce)
        );
        const optionsHtml = [
          `<option value="" disabled selected>-- 请选择新的执行成员 --</option>`,
          ...state.agents.map((a) => {
            const isOrig = a.id === failedId;
            const ro = getAgentReadOnlyInfo(a.id);
            const roBlocked = strictRoRequired && !ro.canEnforce;
            const disabled = isOrig || roBlocked;
            const tag = isOrig
              ? '（原失败成员，请另选他人）'
              : roBlocked
                ? '（不支持强制只读，不可选）'
                : strictRoRequired
                  ? `（${ro.capability === 'sandbox' ? '只读沙箱' : '纯文本只读'}）`
                  : '';
            return `<option value="${escapeHtml(a.id)}" ${disabled ? 'disabled' : ''}>${escapeHtml(a.name)} (${escapeHtml(a.id)})${escapeHtml(tag)}</option>`;
          }),
        ].join('');
        openModal(
          '更换执行成员并重试',
          `
            <div style="display:flex;flex-direction:column;gap:10px;">
              <div class="card-subtle" style="font-size:12.5px;">
                <div><strong>目标失败阶段：</strong>${escapeHtml(run.errorInfo?.failedStageLabel || snapStep?.name || run.currentStepId)}</div>
                <div style="margin-top:4px;"><strong>原绑定成员：</strong>${escapeHtml(failedName)}${failedId ? ` (<span class="mono">${escapeHtml(failedId)}</span>)` : ''}</div>
                ${strictRoRequired ? `<div class="muted" style="margin-top:4px;">该节点要求<strong>强制只读保护</strong>，仅具备只读沙箱或纯文本能力的候选成员可选。</div>` : ''}
              </div>
              <div class="field-group">
                <label class="field-label">选择新的替代执行成员</label>
                <select id="switchAgentSelect" class="select" onchange="window.appUI.onSwitchAgentSelectChange()">${optionsHtml}</select>
              </div>
              ${candidates.length === 0 ? `<div style="color:var(--error);font-size:12.5px;">当前没有其他满足节点能力要求的候选成员，请先在「AI 团队」中新增合格成员后再更换。</div>` : ''}
            </div>
          `,
          `
            <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
            <button id="confirmSwitchAgentBtn" class="btn btn-primary btn-sm" disabled onclick="window.appUI.confirmSwitchAgentRetry(${jsArg(run.id)})">确认更换并重试</button>
          `
        );
        return;
      }

      const modeMap = {
        extend_timeout_retry: { mode: 'extend_timeout', timeoutSec: Math.max((run.errorInfo?.timeoutSec || 300) * 2, 900) },
        keep_changes_retry: { mode: 'keep_changes' },
        continue_from_stage: { mode: 'continue_stage' },
      };
      const payload = modeMap[actionId] || { mode: 'keep_changes' };
      try {
        const res = await api(`/api/runs/${encodeURIComponent(runId)}/retry`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        await refreshStateSilent();
        showToast('已创建恢复重试任务并开始执行', 'success');
        navigate('run', res.run.id);
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    onSwitchAgentSelectChange() {
      const sel = document.getElementById('switchAgentSelect');
      const btn = document.getElementById('confirmSwitchAgentBtn');
      if (btn) btn.disabled = !(sel && sel.value && sel.value.trim());
    },

    async confirmSwitchAgentRetry(runId) {
      const nextAgent = document.getElementById('switchAgentSelect')?.value?.trim();
      if (!nextAgent) {
        showToast('请先选择新的执行成员', 'error');
        return;
      }
      try {
        const res = await api(`/api/runs/${encodeURIComponent(runId)}/retry`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'continue_stage', overrideAgentId: nextAgent }),
        });
        closeModal();
        await refreshStateSilent();
        showToast('已更换执行成员并继续执行', 'success');
        navigate('run', res.run.id);
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async takeoverAuditorFix(runId) {
      if (state.takeoverBusyRunId === runId) return;
      const run = getRunById(runId);
      const auditorAgent = run ? resolveRunAuditorAgentClient(run) : null;
      if (
        run &&
        run.workspaceDir &&
        auditorAgent &&
        auditorAgent.adapter === 'api' &&
        !auditorAgent.config?.allowWorkspaceWrite
      ) {
        openGrantApiWorkspaceWriteModal(runId, auditorAgent);
        return;
      }
      state.takeoverBusyRunId = runId;
      renderCurrentPage();
      try {
        const res = await api(`/api/runs/${encodeURIComponent(runId)}/takeover`, {
          method: 'POST',
          body: JSON.stringify({
            action: 'auditor_fix',
            note: '请由审计模型直接在工作区修复上述审计未通过的问题并完成测试验证。',
          }),
        });
        if (res.run) {
          const idx = state.runs.findIndex((x) => x.id === runId);
          if (idx >= 0) state.runs[idx] = res.run;
        }
        await refreshStateSilent();
        showToast('已立即切换至审计官接管修复收尾', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        state.takeoverBusyRunId = null;
        renderCurrentPage();
      }
    },

    async grantApiWorkspaceWrite(agentId, runId, andTakeover = false) {
      try {
        const res = await api(`/api/agents/${encodeURIComponent(agentId)}`, {
          method: 'PUT',
          body: JSON.stringify({ config: { allowWorkspaceWrite: true } }),
        });
        closeModal();
        await refreshStateSilent();
        const name = res.agent?.name || getAgent(agentId)?.name || agentId;
        if (andTakeover && runId) {
          showToast(`已为「${name}」开启本地工作区写入权限，正在启动接管修复…`, 'success');
          await window.appUI.takeoverAuditorFix(runId);
        } else {
          showToast(`已为「${name}」开启本地工作区写入权限`, 'success');
          renderCurrentPage();
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async takeoverExtraRound(runId) {
      if (state.takeoverBusyRunId === runId) return;
      state.takeoverBusyRunId = runId;
      renderCurrentPage();
      try {
        const res = await api(`/api/runs/${encodeURIComponent(runId)}/takeover`, {
          method: 'POST',
          body: JSON.stringify({ action: 'extra_round', note: '用户确认继续开发返工' }),
        });
        if (res.run) {
          const idx = state.runs.findIndex((x) => x.id === runId);
          if (idx >= 0) state.runs[idx] = res.run;
        }
        await refreshStateSilent();
        const r = res.run;
        showToast(
          r ? `已继续开发返工（当前第 ${r.round} / ${r.maxRounds} 轮）` : '已继续开发返工',
          'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        state.takeoverBusyRunId = null;
        renderCurrentPage();
      }
    },

    openForceApproveModal(runId) {
      openModal(
        '确认人工强制放行？',
        `
          <div style="display:flex;flex-direction:column;gap:12px;">
            <div class="takeover-box" style="margin:0;">
              <div style="font-size:13.5px;">
                <strong>风险提示：</strong>该任务尚未通过自动代码审计。强制放行后将在交付页面与导出的 Markdown 报告中明确标记「人工强制放行」。建议优先选择「继续返工」。
              </div>
            </div>
            <div class="field-group">
              <label class="field-label">放行说明（将记录到交付报告中）</label>
              <input id="forceApproveNote" class="input" placeholder="例如：已人工复核，非阻塞问题留待后续迭代修复" />
            </div>
          </div>
        `,
        `
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-danger btn-sm" onclick="window.appUI.confirmForceApprove(${jsArg(runId)})">确认强制放行</button>
        `
      );
    },

    async confirmForceApprove(runId) {
      const note = document.getElementById('forceApproveNote')?.value?.trim() || '人工复核后确认强制放行';
      try {
        await api(`/api/runs/${encodeURIComponent(runId)}/takeover`, {
          method: 'POST',
          body: JSON.stringify({ action: 'approve', note }),
        });
        closeModal();
        await refreshStateSilent();
        showToast('已人工强制放行，并记录至交付报告', 'info');
        navigate('delivery', runId);
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    openHandoffFixModal(runId) {
      const run = getRunById(runId);
      if (!run) return;
      openModal(
        '转交开发 AI 发起独立修复任务',
        `
          <div style="display:flex;flex-direction:column;gap:12px;">
            <p class="muted" style="margin:0;font-size:13.5px;">
              本次只读代码审查不会修改任何项目文件。确认后将基于审查报告创建一个<strong>全新的独立开发与审计任务</strong>，由开发 AI 按清单修复并由审计官复审。
            </p>
            <div class="field-group">
              <label class="field-label">指派开发 AI</label>
              <select id="handoffDevAgent" class="select">${renderAgentOptions(state.draft.roles.developer || state.settings?.defaultRoles?.developer || state.agents[0]?.id || '')}</select>
            </div>
            <div class="field-group">
              <label class="field-label">指派复审审计 AI</label>
              <select id="handoffAuditAgent" class="select">${renderAgentOptions(state.draft.roles.auditor || state.settings?.defaultRoles?.auditor || state.agents[state.agents.length - 1]?.id || '')}</select>
            </div>
          </div>
        `,
        `
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-primary btn-sm" onclick="window.appUI.confirmHandoffFix(${jsArg(runId)})">发起独立修复任务</button>
        `
      );
    },

    async confirmHandoffFix(runId) {
      const run = getRunById(runId);
      if (!run) return;
      const devId = document.getElementById('handoffDevAgent')?.value;
      const audId = document.getElementById('handoffAuditAgent')?.value;
      const reviewSummary = (run.finalOutput || run.delivery?.finalImplementation || '').slice(0, 6000);
      try {
        const res = await api('/api/runs', {
          method: 'POST',
          body: JSON.stringify({
            pipelineId: 'dev-audit-loop',
            collabMode: 'auto_dev_audit',
            customTitle: `修复：${run.title || '代码审查问题'}`,
            input: `请根据以下只读代码审查报告中的高危/中危问题逐项修复代码并补充验证：\n\n${reviewSummary}`,
            workspaceDir: run.workspaceDir,
            roleAssignments: { developer: devId, auditor: audId },
            sourceRunId: run.id,
          }),
        });
        closeModal();
        await refreshStateSilent();
        showToast('已创建独立修复任务并开始执行', 'success');
        navigate('run', res.run.id);
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async recopyPendingTask(taskId) {
      try {
        await api(`/api/tasks/${encodeURIComponent(taskId)}/recopy`, { method: 'POST', body: '{}' });
        showToast('已复制提示词到系统剪贴板', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async submitHumanGateDecision(runId, gateId, action) {
      if (state.humanGateBusyId === gateId) return;
      const noteEl = document.getElementById(`humanGateNote_${gateId}`);
      const note = noteEl ? noteEl.value : '';
      state.humanGateBusyId = gateId;
      renderCurrentPage();
      try {
        const res = await api(
          `/api/runs/${encodeURIComponent(runId)}/gates/${encodeURIComponent(gateId)}/decide`,
          {
            method: 'POST',
            body: JSON.stringify({ action, note }),
          }
        );
        const label =
          action === 'approve' ? '已提交批准并开始核验成果' : action === 'reject' ? '已提交退回修改决定' : '已中止任务';
        showToast(res?.idempotent ? '该决定已提交（幂等响应）' : label, 'success');
      } catch (err) {
        showToast(err.message || '门禁操作失败', 'error');
      } finally {
        state.humanGateBusyId = null;
        await refreshStateSilent();
      }
    },

    async submitManualTask(taskId, verdict) {
      const content = document.getElementById(`reply_${taskId}`)?.value?.trim();
      if (!content) {
        showToast('请先输入回复内容', 'error');
        return;
      }
      try {
        await api(`/api/tasks/${encodeURIComponent(taskId)}/reply`, {
          method: 'POST',
          body: JSON.stringify({ content, verdict }),
        });
        showToast('已提交回复', 'success');
        await refreshStateSilent();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    openRenameRunModal(runId) {
      const run = getRunById(runId);
      if (!run) return;
      openModal(
        '重命名任务',
        `
          <div class="field-group">
            <label class="field-label">任务标题</label>
            <input id="renameRunInput" class="input" value="${escapeHtml(run.title || run.pipelineName)}" />
          </div>
        `,
        `
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-primary btn-sm" onclick="window.appUI.confirmRenameRun(${jsArg(runId)})">保存</button>
        `
      );
    },

    async confirmRenameRun(runId) {
      const title = document.getElementById('renameRunInput')?.value?.trim();
      if (!title) return;
      await api(`/api/runs/${encodeURIComponent(runId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ title }),
      });
      closeModal();
      await refreshStateSilent();
      showToast('已重命名任务', 'success');
    },

    async togglePinRun(runId) {
      const run = getRunById(runId);
      if (!run) return;
      await api(`/api/runs/${encodeURIComponent(runId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ pinned: !run.pinned }),
      });
      await refreshStateSilent();
    },

    async toggleArchiveRun(runId) {
      const run = getRunById(runId);
      if (!run) return;
      await api(`/api/runs/${encodeURIComponent(runId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ archived: !run.archived }),
      });
      await refreshStateSilent();
      showToast(run.archived ? '已取消归档' : '任务已归档', 'info');
    },

    setPreviewViewport(vp) {
      state.previewViewport = vp;
      renderCurrentPage();
      renderRightInspector();
    },

    reloadPreviewFrame() {
      const fr = document.getElementById('deliveryPreviewFrame');
      if (fr) fr.src = fr.src;
    },

    continueFromRun(runId, kind) {
      const run = getRunById(runId);
      if (!run) return;
      if (run.workspaceDir) {
        state.draft.workspaceMode = 'selected';
        state.draft.workspacePath = run.workspaceDir;
        state.draft.projectName = run.workspaceDir.split(/[\\/]/).pop() || run.workspaceDir;
      }
      state.draft.prompt =
        kind === 'modify'
          ? `基于「${run.title || run.id}」的当前实现继续优化：`
          : '';
      navigate('home');
    },

    async openLocalFolder(dirPath) {
      if (!dirPath) return;
      try {
        await api('/api/system/open-folder', {
          method: 'POST',
          body: JSON.stringify({ path: dirPath }),
        });
        showToast('已在文件管理器中打开目录', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async openLocalEditor(dirPath) {
      if (!dirPath) return;
      try {
        const res = await api('/api/system/open-editor', {
          method: 'POST',
          body: JSON.stringify({ path: dirPath }),
        });
        showToast(res.message || '已打开编辑器', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async redetectClients() {
      try {
        await api('/api/clients/detect', { method: 'POST', body: '{}' });
        await refreshStateSilent();
        showToast('已完成本机客户端重新检测', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async testAgentConnection(agentId) {
      state.testingAgents.add(agentId);
      renderCurrentPage();
      try {
        const res = await api(`/api/agents/${encodeURIComponent(agentId)}/test`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        await refreshStateSilent();
        if (res.ok) {
          showToast(`连接验证通过：${(res.reply || res.message || 'OK').slice(0, 60)}`, 'success');
        } else {
          showToast(res.message || '连接尚未就绪', 'error');
        }
      } catch (err) {
        await refreshStateSilent();
        showToast(`连接验证失败：${err.message}`, 'error');
      } finally {
        state.testingAgents.delete(agentId);
        renderCurrentPage();
      }
    },

    async testAllAgentConnections() {
      if (state.testingAllAgents) return;
      const targets = state.agents.filter((a) => a.enabled !== false);
      if (targets.length === 0) {
        showToast('暂无可测试的 AI 成员', 'info');
        return;
      }
      state.testingAllAgents = { total: targets.length, done: 0, passed: 0, failed: 0 };
      const failedNames = [];
      renderCurrentPage();

      let cursor = 0;
      const concurrency = Math.min(3, targets.length);
      const runOne = async (agent) => {
        state.testingAgents.add(agent.id);
        if (state.route.page === 'team') renderCurrentPage();
        try {
          const res = await api(`/api/agents/${encodeURIComponent(agent.id)}/test`, {
            method: 'POST',
            body: JSON.stringify({}),
          });
          if (res.ok) {
            state.testingAllAgents.passed += 1;
          } else {
            state.testingAllAgents.failed += 1;
            failedNames.push(agent.name);
          }
        } catch {
          state.testingAllAgents.failed += 1;
          failedNames.push(agent.name);
        } finally {
          state.testingAgents.delete(agent.id);
          if (state.testingAllAgents) {
            state.testingAllAgents.done += 1;
          }
          await refreshStateSilent();
          renderTopBar();
          if (state.route.page === 'team') renderCurrentPage();
        }
      };

      try {
        await Promise.all(
          Array.from({ length: concurrency }, async () => {
            while (cursor < targets.length) {
              const next = targets[cursor++];
              await runOne(next);
            }
          })
        );
      } finally {
        const summary = state.testingAllAgents || { total: targets.length, passed: 0, failed: 0 };
        state.testingAllAgents = null;
        await refreshStateSilent();
        renderTopBar();
        renderCurrentPage();
        if (summary.failed === 0) {
          showToast(`一键测试完成：全部 ${summary.passed}/${summary.total} 位成员连接正常`, 'success');
        } else {
          showToast(
            `一键测试完成：${summary.passed}/${summary.total} 通过，${summary.failed} 未通过（${failedNames.slice(0, 3).join('、')}${failedNames.length > 3 ? ' 等' : ''}）`,
            summary.passed > 0 ? 'info' : 'error'
          );
        }
      }
    },

    async oneClickClientApply(clientId) {
      try {
        const res = await api(`/api/clients/${encodeURIComponent(clientId)}/apply`, {
          method: 'POST',
          body: JSON.stringify({ writeAntigravityMcpFile: clientId === 'antigravity' }),
        });
        await refreshStateSilent();
        showToast(res.message || '配置已更新', res.ok ? 'success' : 'error');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async quickUpdateAgentRole(agentId, newRole) {
      const agent = getAgent(agentId);
      const ownOpt = window.aiAvatars?.getOwnIdentityOption?.(agent) || null;
      const isOwnIdentity = Boolean(ownOpt && newRole === ownOpt.label);
      const payload = isOwnIdentity
        ? { role: ownOpt.label, personaMode: 'manual', personaId: ownOpt.key }
        : { role: newRole };
      try {
        await api(`/api/agents/${encodeURIComponent(agentId)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        await refreshStateSilent();
        showToast(
          isOwnIdentity
            ? `已切换为「${ownOpt.label}」身份并同步人设`
            : `已更新成员角色为「${newRole}」`,
          'success'
        );
      } catch (err) {
        renderCurrentPage(); // roll back select value to persisted state
        showToast(err.message || '保存角色失败，已恢复原选项', 'error');
      }
    },

    onAgentModalRoleChange(newRole) {
      if (!state.agentForm) return;
      const f = state.agentForm;
      f.role = newRole;
      const previewAgent = {
        id: f.id || '',
        name: f.name || '',
        config: {
          cliPreset: f.adapter === 'cli' ? f.cliPreset : undefined,
          apiFormat: f.adapter === 'api' ? f.apiFormat : undefined,
          model: f.model || undefined,
          cliModel: f.model || undefined,
          modelDisplayName: f.modelDisplayName || undefined,
        },
      };
      const ownOpt = window.aiAvatars?.getOwnIdentityOption?.(previewAgent) || null;
      if (ownOpt && newRole === ownOpt.label) {
        f.personaMode = 'manual';
        f.personaId = ownOpt.key;
        renderAgentModal();
      }
    },

    setTeamTab(tab) {
      state.teamTab = tab;
      if (tab === 'models' || tab === 'providers') {
        void fetchModelsOverview(true);
      }
      renderCurrentPage();
    },

    setModelSearch(q) {
      state.modelSearch = q || '';
      renderCurrentPage();
    },

    filterTeamModels(q) {
      state.modelSearch = q || '';
      const container = document.getElementById('teamModelGroupsContainer');
      if (container) container.innerHTML = renderTeamModelGroupsHtml();
      else renderCurrentPage();
    },

    filterAgentModalModels(q) {
      if (!state.agentForm) return;
      state.agentForm.modelSearch = q || '';
      const list = document.getElementById('agentModalModelList');
      if (list) list.innerHTML = renderAgentModalListHtml(state.agentForm);
    },

    setModelFilter(f) {
      state.modelFilter = f;
      renderCurrentPage();
    },

    async refreshAllModels() {
      state.refreshingModels = true;
      renderCurrentPage();
      try {
        const res = await api('/api/models/refresh', {
          method: 'POST',
          body: JSON.stringify({ all: true }),
        });
        if (res.overview) {
          state.modelsOverview = res.overview;
          state.modelsLoaded = true;
        }
        const total = (state.modelsOverview.groups || []).reduce((s, g) => s + (g.models?.length || 0), 0);
        showToast(`模型目录已刷新，共发现 ${total} 个可用模型`, 'success');
      } catch (err) {
        showToast(`刷新模型目录失败：${err.message}`, 'error');
      } finally {
        state.refreshingModels = false;
        renderCurrentPage();
      }
    },

    async refreshSingleProvider(adapter, cliPreset, provider) {
      state.refreshingModels = true;
      renderCurrentPage();
      try {
        const res = await api('/api/models/refresh', {
          method: 'POST',
          body: JSON.stringify({
            adapter,
            cliPreset: cliPreset || undefined,
            provider: provider || undefined,
            providerId: adapter === 'api' && provider.startsWith('prov_') ? provider : undefined,
          }),
        });
        if (res.overview) {
          state.modelsOverview = res.overview;
          state.modelsLoaded = true;
        }
        const count = res.result?.models?.length || 0;
        showToast(
          res.result?.ok
            ? `已刷新「${res.result.providerLabel}」：发现 ${count} 个模型`
            : res.result?.error || '刷新失败',
          res.result?.ok ? 'success' : 'error'
        );
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        state.refreshingModels = false;
        renderCurrentPage();
      }
    },

    async toggleModelFavorite(provider, modelId, favorite) {
      try {
        const res = await api('/api/models/prefs', {
          method: 'PUT',
          body: JSON.stringify({ provider, modelId, favorite }),
        });
        if (res.overview) state.modelsOverview = res.overview;
        renderCurrentPage();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async setModelDefault(provider, modelId) {
      try {
        const res = await api('/api/models/prefs', {
          method: 'PUT',
          body: JSON.stringify({ provider, modelId, isUserDefault: true }),
        });
        if (res.overview) state.modelsOverview = res.overview;
        showToast(`已将 ${modelId} 设为该服务商默认模型`, 'success');
        renderCurrentPage();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    openRenameModelModal(provider, modelId, currentName) {
      openModal(
        '自定义模型显示名称',
        `
          <div class="field-group">
            <label class="field-label">模型 ID：<code>${escapeHtml(modelId)}</code>（服务商：${escapeHtml(provider)}）</label>
            <input id="renameModelInput" class="input" value="${escapeHtml(currentName)}" placeholder="输入便于记忆的显示名称" />
          </div>
        `,
        `
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-primary btn-sm" onclick="window.appUI.confirmRenameModel(${jsArg(provider)}, ${jsArg(modelId)})">保存</button>
        `
      );
    },

    async confirmRenameModel(provider, modelId) {
      const customDisplayName = document.getElementById('renameModelInput')?.value?.trim() || '';
      try {
        const res = await api('/api/models/prefs', {
          method: 'PUT',
          body: JSON.stringify({ provider, modelId, customDisplayName }),
        });
        if (res.overview) state.modelsOverview = res.overview;
        closeModal();
        showToast('已更新模型显示名称', 'success');
        renderCurrentPage();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    openManualModelModal() {
      openModal(
        '手动添加模型',
        `
          <div style="display:flex;flex-direction:column;gap:10px;">
            <div class="form-row-2">
              <div class="field-group">
                <label class="field-label">通道类型</label>
                <select id="manModAdapter" class="select select-sm">
                  <option value="cli">原生 CLI</option>
                  <option value="api">REST API</option>
                </select>
              </div>
              <div class="field-group">
                <label class="field-label">所属 Provider</label>
                <input id="manModProvider" class="input input-sm mono" value="codex" placeholder="codex / deepseek-account / custom-api" />
              </div>
            </div>
            <div class="form-row-2">
              <div class="field-group">
                <label class="field-label">模型 ID</label>
                <input id="manModId" class="input input-sm mono" placeholder="例如：gpt-6.3-astra" />
              </div>
              <div class="field-group">
                <label class="field-label">显示名称</label>
                <input id="manModName" class="input input-sm" placeholder="例如：GPT-6.3 Astra" />
              </div>
            </div>
            <div class="field-group">
              <label class="field-label">简介说明（可选）</label>
              <input id="manModDesc" class="input input-sm" placeholder="适用场景说明" />
            </div>
          </div>
        `,
        `
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-primary btn-sm" onclick="window.appUI.submitManualModel()">添加</button>
        `
      );
    },

    async submitManualModel() {
      const adapter = document.getElementById('manModAdapter')?.value || 'api';
      const provider = document.getElementById('manModProvider')?.value?.trim() || 'manual';
      const id = document.getElementById('manModId')?.value?.trim();
      const displayName = document.getElementById('manModName')?.value?.trim() || id;
      const description = document.getElementById('manModDesc')?.value?.trim() || '';
      if (!id) {
        showToast('模型 ID 不能为空', 'error');
        return;
      }
      const cliPreset =
        adapter === 'cli'
          ? provider === 'codex'
            ? 'codex'
            : provider.startsWith('deepseek')
              ? 'dsh'
              : 'generic'
          : undefined;
      try {
        const res = await api('/api/models/manual', {
          method: 'POST',
          body: JSON.stringify({ adapter, cliPreset, provider, id, displayName, description }),
        });
        if (res.overview) state.modelsOverview = res.overview;
        closeModal();
        showToast(`已手动添加模型「${displayName}」`, 'success');
        renderCurrentPage();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async testSpecificModel(adapter, cliPreset, provider, modelId, reasoningEffort) {
      showToast(`正在向 ${modelId} 发送最小化验证请求（可能产生少量额度消耗）...`, 'info');
      try {
        const provObj = (state.modelsOverview.providers || []).find((p) => p.id === provider);
        const res = await api('/api/models/test', {
          method: 'POST',
          body: JSON.stringify({
            adapter,
            cliPreset: cliPreset || undefined,
            provider,
            providerId: provObj ? provObj.id : undefined,
            apiFormat: provObj?.apiFormat,
            apiBaseUrl: provObj?.apiBaseUrl,
            modelId,
            reasoningEffort: reasoningEffort || undefined,
          }),
        });
        await fetchModelsOverview(true);
        showToast(`模型「${modelId}」调用验证通过（耗时 ${res.latencyMs}ms）`, 'success');
      } catch (err) {
        await fetchModelsOverview(true);
        showToast(`模型「${modelId}」测试失败：${err.message}`, 'error');
      }
    },

    createAgentFromModel(adapter, cliPreset, provider, modelId, displayName, defaultEffort) {
      const provObj = (state.modelsOverview.providers || []).find((p) => p.id === provider);
      const fallbackAgent = !provObj
        ? state.agents.find((a) => a.adapter === 'api' && (a.config?.apiProviderId === provider || a.id === provider))
        : null;
      openAgentModal(null, {
        name: `${displayName} 助手`,
        adapter,
        cliPreset: cliPreset || (adapter === 'cli' ? 'generic' : undefined),
        dshProvider: cliPreset === 'dsh' ? provider : undefined,
        apiProviderId: provObj?.id || fallbackAgent?.config?.apiProviderId || '',
        apiFormat: provObj?.apiFormat || fallbackAgent?.config?.apiFormat || 'openai',
        apiBaseUrl: provObj?.apiBaseUrl || fallbackAgent?.config?.apiBaseUrl || '',
        model: modelId,
        modelDisplayName: displayName,
        reasoningEffort: defaultEffort || '',
      });
    },

    cloneAgentAsNewRole(agentId) {
      const src = getAgent(agentId);
      if (!src) return;
      const cfg = src.config || {};
      openAgentModal(null, {
        name: `${src.name}（新角色）`,
        role: src.role === '代码审计员' ? '架构师' : '代码审计员',
        adapter: src.adapter,
        cliPreset: cfg.cliPreset,
        dshProvider: cfg.dshProvider,
        codexSandbox: cfg.codexSandbox,
        apiProviderId: cfg.apiProviderId,
        apiFormat: cfg.apiFormat,
        apiBaseUrl: cfg.apiBaseUrl,
        model: cfg.cliModel || cfg.model || '',
        modelDisplayName: cfg.modelDisplayName || '',
        reasoningEffort: cfg.codexReasoningEffort || cfg.dshReasoningEffort || cfg.reasoningEffort || '',
      });
    },

    async deleteAgent(agentId) {
      try {
        await api(`/api/agents/${encodeURIComponent(agentId)}`, { method: 'DELETE' });
        await refreshStateSilent();
        await fetchModelsOverview(true);
        showToast('已删除 AI 成员', 'info');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    // --- Saved API Provider Management ---
    openProviderModal(providerId) {
      const existing = providerId
        ? (state.modelsOverview.providers || []).find((p) => p.id === providerId)
        : null;
      openModal(
        existing ? `编辑服务商：${existing.name}` : '添加 REST API 服务商',
        `
          <div style="display:flex;flex-direction:column;gap:10px;">
            <div class="form-row-2">
              <div class="field-group">
                <label class="field-label">服务商名称</label>
                <input id="provName" class="input input-sm" value="${escapeHtml(existing?.name || '')}" placeholder="例如：公司中转站 / OpenAI / DeepSeek" />
              </div>
              <div class="field-group">
                <label class="field-label">API 协议</label>
                <select id="provFormat" class="select select-sm">
                  <option value="openai" ${!existing || existing.apiFormat === 'openai' ? 'selected' : ''}>OpenAI Compatible</option>
                  <option value="gemini" ${existing?.apiFormat === 'gemini' ? 'selected' : ''}>Google Gemini API</option>
                  <option value="ollama" ${existing?.apiFormat === 'ollama' ? 'selected' : ''}>Ollama 本地 API</option>
                </select>
              </div>
            </div>
            <div class="field-group">
              <label class="field-label">Base URL</label>
              <input id="provUrl" class="input input-sm mono" value="${escapeHtml(existing?.apiBaseUrl || 'https://api.openai.com/v1')}" placeholder="https://api.openai.com/v1" />
            </div>
            <div class="field-group">
              <label class="field-label">API Key（后端安全管理，前端仅脱敏）</label>
              <input id="provKey" type="password" class="input input-sm mono" placeholder="${existing?.hasApiKey ? `已保存 (${existing.apiKeyMasked})，留空保留（变更 Base URL 需重填）` : '请输入 API Key（Ollama 可留空）'}" />
            </div>
          </div>
        `,
        `
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-primary btn-sm" onclick="window.appUI.submitProviderModal(${jsArg(existing?.id || '')})">保存服务商</button>
        `
      );
    },

    async submitProviderModal(existingId) {
      const name = document.getElementById('provName')?.value?.trim();
      const apiFormat = document.getElementById('provFormat')?.value || 'openai';
      const apiBaseUrl = document.getElementById('provUrl')?.value?.trim();
      const apiKey = document.getElementById('provKey')?.value?.trim() || undefined;
      if (!name || !apiBaseUrl) {
        showToast('服务商名称与 Base URL 不能为空', 'error');
        return;
      }
      try {
        const res = await api('/api/providers', {
          method: 'POST',
          body: JSON.stringify({ id: existingId || undefined, name, apiFormat, apiBaseUrl, apiKey }),
        });
        state.modelsOverview.providers = res.providers || [];
        closeModal();
        showToast(`服务商「${name}」已保存`, 'success');
        renderCurrentPage();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async deleteProvider(provId) {
      try {
        const res = await api(`/api/providers/${encodeURIComponent(provId)}`, { method: 'DELETE' });
        state.modelsOverview.providers = res.providers || [];
        showToast('已删除服务商', 'info');
        renderCurrentPage();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async refreshSavedProviderModels(provId) {
      const p = (state.modelsOverview.providers || []).find((x) => x.id === provId);
      if (!p) return;
      state.teamTab = 'models';
      await this.refreshSingleProvider('api', '', p.id);
    },

    // --- P2.1-C: Visual Canvas, Shared-File Handoff Detail, Quick Presets ---
    toggleHandoffDetail(handoffId) {
      state.selectedHandoffId = state.selectedHandoffId === handoffId ? null : handoffId;
      renderCurrentPage();
    },

    async openCanvasEditor(pipelineId = null, preset = 'dev_audit') {
      if (!window.workflowCanvas && typeof window.createWorkflowCanvasController === 'function') {
        window.workflowCanvas = window.createWorkflowCanvasController({
          api,
          getAgents: () => state.agents,
          getDefaultRoles: () => state.settings?.defaultRoles || {},
          getRoles: () => [
          { id: 'developer', label: '开发工程师' },
          { id: 'auditor', label: '代码审计员' },
          { id: 'architect', label: '架构师' },
          { id: 'coordinator', label: '统筹师' },
          { id: 'reviewer', label: '复审员' },
        ],
          toast: showToast,
          onSaved: async () => {
            await refreshStateSilent();
            renderCurrentPage();
          },
          onAgentsChanged: async () => {
            await refreshStateSilent();
            renderCurrentPage();
          },
          onUseInHome: (savedId) => {
            this.usePipelineInHome(savedId);
          },
        });
      }
      if (!window.workflowCanvas) {
        showToast('画布控制器未加载，请刷新页面后重试', 'error');
        return;
      }
      const pl = pipelineId ? state.pipelines.find((p) => p.id === pipelineId) || null : null;
      await window.workflowCanvas.open(pl, preset);
    },

    async uploadAgentAvatar(agentId, inputEl) {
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
        await api(`/api/agents/${encodeURIComponent(agentId)}/avatar`, {
          method: 'POST',
          body: JSON.stringify({ dataBase64: btoa(bin) }),
        });
        await refreshStateSilent();
        renderCurrentPage();
        showToast('已保存本地自定义头像', 'success');
      } catch (err) {
        showToast(err.message || '头像上传失败', 'error');
      } finally {
        if (inputEl) inputEl.value = '';
      }
    },

    async resetAgentAvatar(agentId) {
      try {
        await api(`/api/agents/${encodeURIComponent(agentId)}/avatar`, { method: 'DELETE' });
        await refreshStateSilent();
        renderCurrentPage();
        showToast('已恢复默认原创拟人头像', 'success');
      } catch (err) {
        showToast(err.message || '恢复默认头像失败', 'error');
      }
    },

    applyAgentQuickPreset(presetId) {
      const f = state.agentForm;
      if (!f || f.isEdit) return;
      const codexC = state.detectedClients.find((c) => c.id === 'codex');
      const dshC = state.detectedClients.find((c) => c.id === 'deepseek-harness');
      const claudeC = state.detectedClients.find((c) => c.id === 'claude_cli');
      f.activeQuickPreset = presetId;
      f.model = '';
      f.modelDisplayName = '';
      f.modelSource = '';
      f.reasoningEffort = '';
      f.effortNotice = '';
      f.discoveryResult = null;
      f.models = [];
      f.apiProviderId = '';
      f.selectedProviderPreset = '';
      if (presetId === 'codex_cli') {
        f.adapter = 'cli'; f.cliPreset = 'codex'; f.cliPath = codexC?.executablePath || '';
        if (!f.name) f.name = 'Codex 成员';
      } else if (presetId === 'dsh_cli') {
        f.adapter = 'cli'; f.cliPreset = 'dsh'; f.cliPath = dshC?.entryPath || '';
        if (!f.name) f.name = 'DeepSeek 成员';
      } else if (presetId === 'claude_cli') {
        f.adapter = 'cli'; f.cliPreset = 'claude'; f.cliPath = claudeC?.executablePath || '';
        f.claudePermissionMode = 'default';
        if (!f.name) f.name = 'Claude Code 终端';
      } else if (presetId === 'claude_mcp') {
        f.adapter = 'mcp'; f.cliPreset = 'generic'; f.id = f.id || 'claude-code-local';
        if (!f.name) f.name = 'Claude 桌面版 (MCP)';
      } else if (presetId === 'claude_api') {
        f.adapter = 'api'; f.apiFormat = 'anthropic'; f.apiBaseUrl = 'https://api.anthropic.com';
        f.selectedProviderPreset = 'preset:anthropic';
        if (!f.name) f.name = 'Claude API 成员';
      } else if (presetId === 'openai_api') {
        f.adapter = 'api'; f.apiFormat = 'openai'; f.apiBaseUrl = 'https://api.openai.com/v1';
        f.selectedProviderPreset = 'preset:openai';
        if (!f.name) f.name = 'OpenAI 兼容 API';
      } else if (presetId === 'file_relay') {
        f.adapter = 'file_relay'; f.cliPreset = 'generic';
        if (!f.name) f.name = '外部接力成员';
      } else if (presetId === 'custom_cli') {
        f.adapter = 'cli'; f.cliPreset = 'generic'; f.cliPath = '';
        if (!f.name) f.name = '自定义 CLI 成员';
      }
      const cached = findCachedModelsForForm(f);
      if (cached) {
        f.models = cached.models || [];
        f.discoveryResult = {
          ok: true,
          source: cached.source,
          sourceLabel: cached.sourceLabel,
          controlMode: cached.controlMode,
          fetchedAt: cached.fetchedAt,
          fromCache: true,
          warning: cached.warning,
          provider: cached.provider,
          providerLabel: cached.providerLabel,
        };
      }
      renderAgentModal();
    },

    async copyRelayGuide(agentId) {
      try {
        const res = await api(`/api/agents/${encodeURIComponent(agentId)}/relay-guide`);
        const text = res.copyText || res.commands?.wait || res.summary || '';
        if (!text) {
          showToast('暂无可复制的接入引导', 'warning');
          return;
        }
        await navigator.clipboard.writeText(text);
        showToast('已复制共享文件接力接入引导（--relay-cli）', 'success');
      } catch (err) {
        showToast(`获取接入引导失败：${err.message}`, 'error');
      }
    },

    async writeAntigravityMcp(explicitAgentId = '') {
      const f = state.agentForm;
      const agentId = (explicitAgentId || f?.id || 'gemini-hydrogen').trim() || 'gemini-hydrogen';
      try {
        const res = await api('/api/clients/antigravity/mcp-config', {
          method: 'POST',
          body: JSON.stringify({ agentId }),
        });
        await refreshStateSilent();
        showToast(res.message || '已写入 Antigravity MCP 配置', 'success');
      } catch (err) {
        showToast(`写入失败：${err.message}`, 'error');
      }
    },

    async writeClaudeDesktopMcp(target = 'desktop_global', explicitAgentId = '') {
      const f = state.agentForm;
      const agentId = (explicitAgentId || f?.id || 'claude-code-local').trim() || 'claude-code-local';
      let projectDir = '';
      if (target === 'project_mcp') {
        const activeProj = state.projects.find((p) => p.id === state.draft?.projectId);
        const fallbackDir = activeProj?.workspaceDir || state.draft?.workspaceDir || state.settings?.defaultWorkspaceDir || '';
        projectDir = (window.prompt('请输入要写入 .mcp.json 的项目根目录绝对路径：', fallbackDir) || '').trim();
        if (!projectDir) return;
      }
      try {
        const res = await api('/api/clients/claude_desktop/mcp-config', {
          method: 'POST',
          body: JSON.stringify({ agentId, target, projectDir: projectDir || undefined }),
        });
        await refreshStateSilent();
        showToast(res.message || '已写入 Claude MCP 配置', 'success');
      } catch (err) {
        showToast(`写入失败：${err.message}`, 'error');
      }
    },

    async copyClaudeMcpJson(explicitAgentId = '') {
      const f = state.agentForm;
      const agentId = (explicitAgentId || f?.id || 'claude-code-local').trim() || 'claude-code-local';
      try {
        const res = await api(`/api/clients/claude_desktop/mcp-config?agentId=${encodeURIComponent(agentId)}`);
        await navigator.clipboard.writeText(res.snippet || '');
        showToast(`已复制 MCP 配置 JSON（成员 ID：${agentId}）`, 'success');
      } catch (err) {
        showToast(`复制失败：${err.message}`, 'error');
      }
    },

    // --- Interactive Add / Edit AI Member Form Handlers ---
    renderAgentModalOnly() {
      renderAgentModal();
    },

    updateAgentForm(key, value, rerender = false) {
      if (!state.agentForm) return;
      const f = state.agentForm;
      if (key === 'personaMode' && value === 'manual' && !f.personaId && window.aiAvatars?.getPersonasManifest) {
        const detected = window.aiAvatars.detectPersona?.({
          id: f.id || '',
          name: f.name || '',
          config: { cliPreset: f.cliPreset, apiFormat: f.apiFormat, model: f.model, cliModel: f.model },
        });
        const items = window.aiAvatars.getPersonasManifest().items || [];
        const pickedKey =
          detected && detected !== 'generic' && items.some((x) => x.key === detected)
            ? detected
            : items[0]?.key || '';
        f.personaId = pickedKey;
      }
      f[key] = value;
      if (key === 'adapter' || key === 'cliPreset' || key === 'dshProvider' || key === 'apiFormat') {
        f.model = '';
        f.modelDisplayName = '';
        f.modelSource = '';
        f.reasoningEffort = '';
        f.effortNotice = '';
        f.discoveryResult = null;
        f.models = [];
        if (key === 'cliPreset') {
          const codexC = state.detectedClients.find((c) => c.id === 'codex');
          const dshC = state.detectedClients.find((c) => c.id === 'deepseek-harness');
          const claudeC = state.detectedClients.find((c) => c.id === 'claude_cli');
          f.cliPath =
            value === 'codex'
              ? codexC?.executablePath || ''
              : value === 'dsh'
                ? dshC?.entryPath || ''
                : value === 'claude'
                  ? claudeC?.executablePath || ''
                  : '';
        }
        const cached = findCachedModelsForForm(f);
        if (cached) {
          f.models = cached.models || [];
          f.discoveryResult = {
            ok: true,
            source: cached.source,
            sourceLabel: cached.sourceLabel,
            controlMode: cached.controlMode,
            fetchedAt: cached.fetchedAt,
            fromCache: true,
            warning: cached.warning,
            provider: cached.provider,
            providerLabel: cached.providerLabel,
          };
        }
      } else if (key === 'apiBaseUrl') {
        const warnEl = document.getElementById('agentBaseUrlWarning');
        if (warnEl) {
          const baseUrlChanged =
            f.isEdit &&
            f.hasSavedApiKey &&
            f.originalApiBaseUrl &&
            safeOriginHost(f.apiBaseUrl).toLowerCase() !== safeOriginHost(f.originalApiBaseUrl).toLowerCase();
          warnEl.innerHTML = baseUrlChanged
            ? `<div class="effort-hint-box" style="margin-top:4px;">安全提示：您修改了 Base URL，系统不会将原有密钥发送至新地址 <code>${escapeHtml(safeOriginHost(f.apiBaseUrl) || f.apiBaseUrl)}</code>，请重新填写对应密钥。</div>`
            : '';
        }
      }
      if (rerender) renderAgentModal();
    },

    selectApiProviderPreset(val) {
      const f = state.agentForm;
      if (!f || !val) return;
      f.selectedProviderPreset = val;
      if (val.startsWith('saved:')) {
        const pid = val.slice(6);
        const prov = (state.modelsOverview.providers || []).find((p) => p.id === pid);
        if (prov) {
          f.apiProviderId = prov.id;
          f.apiFormat = prov.apiFormat;
          f.apiBaseUrl = prov.apiBaseUrl;
          f.hasSavedApiKey = Boolean(prov.hasApiKey);
          f.apiKeyMasked = prov.apiKeyMasked || '';
          f.originalApiBaseUrl = prov.apiBaseUrl;
          f.apiKey = '';
          if (!f.name) f.name = `${prov.name} 成员`;
        }
      } else {
        const preset = API_PROVIDER_PRESETS.find((p) => p.id === val);
        if (preset) {
          f.apiProviderId = '';
          f.apiFormat = preset.apiFormat;
          if (preset.id !== 'preset:custom' && preset.apiBaseUrl) {
            f.apiBaseUrl = preset.apiBaseUrl;
          }
        }
      }
      f.model = '';
      f.modelDisplayName = '';
      f.modelSource = '';
      f.reasoningEffort = '';
      f.effortNotice = '';
      f.models = [];
      f.discoveryResult = null;
      const cached = findCachedModelsForForm(f);
      if (cached) {
        f.models = cached.models || [];
        f.discoveryResult = {
          ok: true,
          source: cached.source,
          sourceLabel: cached.sourceLabel,
          controlMode: cached.controlMode,
          fetchedAt: cached.fetchedAt,
          fromCache: true,
        };
      }
      renderAgentModal();
    },

    async redetectInAgentModal() {
      try {
        await api('/api/clients/detect', { method: 'POST', body: '{}' });
        await refreshStateSilent();
        const f = state.agentForm;
        if (f) {
          const codexC = state.detectedClients.find((c) => c.id === 'codex');
          const dshC = state.detectedClients.find((c) => c.id === 'deepseek-harness');
          const claudeC = state.detectedClients.find((c) => c.id === 'claude_cli');
          if (f.cliPreset === 'codex' && codexC?.executablePath) f.cliPath = codexC.executablePath;
          if (f.cliPreset === 'dsh' && dshC?.entryPath) f.cliPath = dshC.entryPath;
          if (f.cliPreset === 'claude' && claudeC?.executablePath) f.cliPath = claudeC.executablePath;
          renderAgentModal();
        }
        showToast('已重新检测本机客户端路径与登录状态', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    toggleAgentManualModel() {
      if (!state.agentForm) return;
      state.agentForm.manualModelMode = !state.agentForm.manualModelMode;
      renderAgentModal();
    },

    toggleAgentFavFilter() {
      if (!state.agentForm) return;
      state.agentForm.onlyFavorites = !state.agentForm.onlyFavorites;
      renderAgentModal();
    },

    selectModelInAgentModal(modelId) {
      const f = state.agentForm;
      if (!f) return;
      const picked = (f.models || []).find((m) => m.id === modelId);
      const prevEffort = f.reasoningEffort;
      f.model = modelId;
      f.modelDisplayName = picked?.customDisplayName || picked?.displayName || modelId;
      f.modelSource = picked?.source || f.modelSource;
      f.effortNotice = '';

      const supported = picked?.supportedReasoningEfforts || [];
      if (supported.length === 0) {
        if (prevEffort) {
          f.effortNotice = `模型「${f.modelDisplayName}」未声明可调推理等级，已自动隐藏并清除原推理参数（${prevEffort}）。`;
        }
        f.reasoningEffort = '';
      } else {
        const validValues = supported.map((e) => e.value);
        if (prevEffort && validValues.includes(prevEffort)) {
          f.reasoningEffort = prevEffort;
        } else {
          const fallback = picked?.defaultReasoningEffort && validValues.includes(picked.defaultReasoningEffort)
            ? picked.defaultReasoningEffort
            : supported[0].value;
          if (prevEffort && prevEffort !== fallback) {
            f.effortNotice = `原推理等级「${prevEffort}」不兼容当前所选模型「${f.modelDisplayName}」，已自动恢复为有效默认值「${fallback}」。`;
          }
          f.reasoningEffort = fallback;
        }
      }
      renderAgentModal();
    },

    restoreDefaultModelInForm() {
      const f = state.agentForm;
      if (!f || !f.models.length) return;
      const def = f.models.find((m) => m.isDefault) || f.models[0];
      if (def) this.selectModelInAgentModal(def.id);
    },

    async discoverModelsInAgentModal() {
      const f = state.agentForm;
      if (!f) return;
      f.discovering = true;
      f.effortNotice = '';
      renderAgentModal();
      try {
        const res = await api('/api/models/discover', {
          method: 'POST',
          body: JSON.stringify({
            adapter: f.adapter,
            cliPreset: f.adapter === 'cli' ? f.cliPreset : undefined,
            provider: f.adapter === 'cli' && f.cliPreset === 'dsh' ? f.dshProvider : undefined,
            providerId: f.adapter === 'api' && f.apiProviderId ? f.apiProviderId : undefined,
            apiFormat: f.adapter === 'api' ? f.apiFormat : undefined,
            apiBaseUrl: f.adapter === 'api' ? f.apiBaseUrl : undefined,
            apiKey: f.adapter === 'api' && f.apiKey ? f.apiKey : undefined,
            agentId: f.isEdit ? f.id : undefined,
            cliCommand: f.adapter === 'cli' && f.cliPreset !== 'dsh' ? f.cliPath || undefined : undefined,
            dshBinPath: f.adapter === 'cli' && f.cliPreset === 'dsh' ? f.cliPath || undefined : undefined,
            customDiscoveryCommand: f.adapter === 'cli' && f.cliPreset === 'generic' ? f.customDiscoveryCommand || undefined : undefined,
            forceRefresh: true,
          }),
        });
        f.discoveryResult = res;
        if (Array.isArray(res.models) && res.models.length > 0) {
          f.models = res.models;
          f.manualModelMode = false;
          // Auto-select default model if none chosen yet, or validate existing effort compatibility
          if (!f.model) {
            const def = res.models.find((m) => m.isDefault) || res.models[0];
            if (def) this.selectModelInAgentModal(def.id);
          } else {
            const matched = res.models.find((m) => m.id === f.model);
            if (matched) {
              const effs = (matched.supportedReasoningEfforts || []).map((e) => e.value);
              if (effs.length > 0 && (!f.reasoningEffort || !effs.includes(f.reasoningEffort))) {
                f.reasoningEffort = matched.defaultReasoningEffort || effs[0];
              }
            }
          }
          void fetchModelsOverview(true);
          showToast(
            `已获取 ${res.models.length} 个可用模型（来源：${res.sourceLabel}）`,
            res.fromCache ? 'info' : 'success'
          );
        } else if (!res.ok) {
          showToast(res.error || '获取模型列表失败，可手动输入模型 ID', 'error');
        } else {
          showToast(res.warning || '未发现可切换模型，可手动输入模型 ID', 'info');
        }
      } catch (err) {
        f.discoveryResult = { ok: false, error: err.message, suggestion: '请重试或切换至手动输入模型 ID。' };
        showToast(`获取可用模型失败：${err.message}`, 'error');
      } finally {
        if (state.agentForm) {
          state.agentForm.discovering = false;
          renderAgentModal();
        }
      }
    },

    async testModelInAgentModal() {
      const f = state.agentForm;
      if (!f) return;
      if (!f.model?.trim()) {
        showToast('请先选择或输入一个模型 ID 再测试', 'error');
        return;
      }
      f.testingModel = true;
      renderAgentModal();
      showToast(`正在发送最小化测试请求验证模型 ${f.model}（可能产生少量额度消耗）...`, 'info');
      try {
        const res = await api('/api/models/test', {
          method: 'POST',
          body: JSON.stringify({
            adapter: f.adapter,
            cliPreset: f.adapter === 'cli' ? f.cliPreset : undefined,
            provider: f.adapter === 'cli' && f.cliPreset === 'dsh' ? f.dshProvider : f.adapter === 'cli' && f.cliPreset === 'codex' ? 'codex' : f.apiProviderId || undefined,
            providerId: f.adapter === 'api' && f.apiProviderId ? f.apiProviderId : undefined,
            modelId: f.model.trim(),
            reasoningEffort: f.reasoningEffort || undefined,
            apiFormat: f.adapter === 'api' ? f.apiFormat : undefined,
            apiBaseUrl: f.adapter === 'api' ? f.apiBaseUrl : undefined,
            apiKey: f.adapter === 'api' && f.apiKey ? f.apiKey : undefined,
            agentId: f.isEdit ? f.id : undefined,
            cliCommand: f.adapter === 'cli' && f.cliPreset !== 'dsh' ? f.cliPath || undefined : undefined,
            dshBinPath: f.adapter === 'cli' && f.cliPreset === 'dsh' ? f.cliPath || undefined : undefined,
          }),
        });
        showToast(`模型验证通过（${res.model || f.model}，耗时 ${res.latencyMs}ms）：${(res.reply || 'OK').slice(0, 50)}`, 'success');
        void fetchModelsOverview(true);
      } catch (err) {
        showToast(`模型测试失败：${err.message}`, 'error');
      } finally {
        if (state.agentForm) {
          state.agentForm.testingModel = false;
          renderAgentModal();
        }
      }
    },

    async saveAgentModal() {
      const f = state.agentForm;
      if (!f) return;
      const name = (f.name || '').trim();
      if (!name) {
        showToast('请填写成员名称', 'error');
        return;
      }
      const id = f.isEdit
        ? f.id
        : (f.id || '').trim() || slugifyAgentId(name, f.adapter === 'cli' ? f.cliPreset || 'cli' : f.adapter);
      const modelVal = (f.model || '').trim();
      const timeoutSec = Math.max(30, Number(f.timeoutSec) || 900);

      const config = {
        cliTimeoutSec: timeoutSec,
        apiTimeoutSec: timeoutSec,
        modelDisplayName: (f.modelDisplayName || '').trim() || undefined,
        modelSource: f.modelSource || undefined,
      };

      if (f.adapter === 'cli') {
        config.cliPreset = f.cliPreset || 'generic';
        config.cliModel = modelVal || undefined;
        config.cliReuseSession = Boolean(f.cliReuseSession);
        config.cliUseJsonEvents = true;
        if (f.cliPreset === 'codex') {
          config.codexSandbox = f.codexSandbox || 'read-only';
          config.codexReasoningEffort = f.reasoningEffort || undefined;
          config.reasoningEffort = f.reasoningEffort || undefined;
          if (f.cliPath?.trim()) config.cliCommand = f.cliPath.trim();
        } else if (f.cliPreset === 'dsh') {
          config.dshProvider = f.dshProvider || 'deepseek-account';
          config.dshReasoningEffort = f.reasoningEffort || undefined;
          config.reasoningEffort = f.reasoningEffort || undefined;
          if (f.cliPath?.trim()) config.dshBinPath = f.cliPath.trim();
        } else if (f.cliPreset === 'claude') {
          config.claudePermissionMode = f.claudePermissionMode || 'default';
          if (f.cliPath?.trim()) config.cliCommand = f.cliPath.trim();
          config.reasoningEffort = f.reasoningEffort || undefined;
        } else {
          if (f.cliPath?.trim()) config.cliCommand = f.cliPath.trim();
          if (f.customDiscoveryCommand?.trim()) config.customDiscoveryCommand = f.customDiscoveryCommand.trim();
          config.reasoningEffort = f.reasoningEffort || undefined;
        }
      } else if (f.adapter === 'api') {
        config.apiFormat = f.apiFormat || 'openai';
        config.apiBaseUrl = (f.apiBaseUrl || '').trim() || undefined;
        config.apiProviderId = f.apiProviderId || undefined;
        config.apiKey = (f.apiKey || '').trim() || undefined;
        config.model = modelVal || undefined;
        config.reasoningEffort = f.reasoningEffort || undefined;
        config.allowWorkspaceWrite = Boolean(f.allowWorkspaceWrite);
      } else if (f.adapter === 'file_relay') {
        config.model = modelVal || undefined;
        if (f.relayDir?.trim()) config.relayDir = f.relayDir.trim();
      } else {
        config.model = modelVal || undefined;
      }

      try {
        if (f.isEdit) {
          await api(`/api/agents/${encodeURIComponent(id)}`, {
            method: 'PUT',
            body: JSON.stringify({
              name,
              role: f.role,
              color: f.color,
              adapter: f.adapter,
              personaMode: f.personaMode || 'auto',
              personaId: f.personaMode === 'manual' ? (f.personaId || undefined) : undefined,
              systemPrompt: f.systemPrompt || '',
              config,
            }),
          });
        } else {
          await api('/api/agents', {
            method: 'POST',
            body: JSON.stringify({
              id,
              name,
              role: f.role,
              color: f.color,
              adapter: f.adapter,
              personaMode: f.personaMode || 'auto',
              personaId: f.personaMode === 'manual' ? (f.personaId || undefined) : undefined,
              systemPrompt: f.systemPrompt || '',
              config,
            }),
          });
        }
        state.agentForm = null;
        closeModal();
        await refreshStateSilent();
        await fetchModelsOverview(true);
        showToast(f.isEdit ? `已保存「${name}」配置` : `已添加 AI 成员「${name}」`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    usePipelineInHome(pipelineId) {
      const pl = state.pipelines.find((p) => p.id === pipelineId);
      const map = {
        'dev-audit-loop': 'auto_dev_audit',
        'code-review-only': 'code_review',
        'two-ai-dialogue': 'roundtable',
        'direct-relay': 'single_ai',
      };
      if (pl && !pl.isBuiltin) {
        state.draft.collabMode = 'custom_workflow';
        state.draft.selectedPipelineId = pl.id;
        state.draft.selectedPipelineVersion = pl.version || 1;
        state.draft.customOverrides = {};
        state.draft.showCustomOverrides = false;
        writeStorage(LS.lastCollabMode, 'custom_workflow');
        writeStorage(LS.selectedPipelineId, pl.id);
        writeStorage(LS.selectedPipelineVersion, pl.version || 1);
      } else {
        const mapped = map[pipelineId] || 'auto_dev_audit';
        state.draft.collabMode = mapped;
        state.draft.selectedPipelineId = '';
        state.draft.selectedPipelineVersion = null;
        state.draft.customOverrides = {};
        state.draft.showCustomOverrides = false;
        writeStorage(LS.lastCollabMode, mapped);
        writeStorage(LS.selectedPipelineId, '');
        writeStorage(LS.selectedPipelineVersion, '');
      }
      navigate('home');
    },

    async clonePipeline(sourceId) {
      try {
        const res = await api(`/api/pipelines/${encodeURIComponent(sourceId)}/clone`, {
          method: 'POST',
          body: '{}',
        });
        await refreshStateSilent();
        showToast(`已复制为自定义工作流「${res.pipeline.name}」`, 'success');
        this.openPipelineEditorModal(res.pipeline.id);
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    deleteCustomPipeline(pipelineId) {
      const pl = state.pipelines.find((p) => p.id === pipelineId);
      if (!pl || pl.isBuiltin) {
        showToast('内置受保护模板不允许删除', 'error');
        return;
      }
      openModal(
        '删除自定义工作流',
        `<p>确定要永久删除工作流「<strong>${escapeHtml(pl.name)}</strong>」（v${pl.version || 1}）吗？</p>
         <p class="muted" style="font-size:13px;">已启动或历史任务的冻结快照不会受影响，仍可继续查看与导出；但无法再用此模板发起新任务。</p>`,
        `
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-danger btn-sm" onclick="window.appUI.confirmDeletePipeline(${jsArg(pipelineId)})">确认删除</button>
        `
      );
    },

    async confirmDeletePipeline(pipelineId) {
      try {
        await api(`/api/pipelines/${encodeURIComponent(pipelineId)}`, { method: 'DELETE' });
        if (state.draft.selectedPipelineId === pipelineId) {
          state.draft.selectedPipelineId = '';
          state.draft.selectedPipelineVersion = null;
          writeStorage(LS.selectedPipelineId, '');
          writeStorage(LS.selectedPipelineVersion, '');
        }
        closeModal();
        await refreshStateSilent();
        showToast('已删除自定义工作流', 'success');
        renderCurrentPage();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    openPipelineEditorModal(pipelineId = null) {
      const existing = pipelineId ? state.pipelines.find((p) => p.id === pipelineId) : null;
      if (existing && existing.isBuiltin) {
        void this.clonePipeline(existing.id);
        return;
      }
      const firstAgentId = state.agents[0]?.id || '';
      const secondAgentId = state.agents[1]?.id || firstAgentId;
      state.pipelineEditor = existing
        ? {
            isEdit: true,
            id: existing.id,
            expectedRevision: existing.revision || 1,
            name: existing.name || '',
            description: existing.description || '',
            purpose: existing.purpose || 'custom',
            requiresDeliverableFiles: Boolean(existing.requiresDeliverableFiles),
            readOnly: Boolean(existing.readOnly),
            defaultMaxRounds: existing.defaultMaxRounds || 3,
            defaultAutoFinalFix: Boolean(existing.defaultAutoFinalFix),
            defaultMaxFinalFixRounds: existing.defaultMaxFinalFixRounds ?? 2,
            defaultTimeoutSec:
              typeof existing.defaultTimeoutSec === 'number' ? existing.defaultTimeoutSec : '',
            defaultTestCommand: existing.defaultTestCommand || '',
            defaultRoles: { ...(existing.defaultRoles || {}) },
            steps: (existing.steps || []).map((s) => ({ ...s })),
            error: '',
            saving: false,
          }
        : {
            isEdit: false,
            id: `custom-wf-${Date.now().toString(36)}`,
            expectedRevision: null,
            name: '我的自定义工作流',
            description: '自定义多 AI 协作流程',
            purpose: 'code_dev',
            requiresDeliverableFiles: true,
            readOnly: false,
            defaultMaxRounds: 3,
            defaultAutoFinalFix: true,
            defaultMaxFinalFixRounds: 2,
            defaultTimeoutSec: '',
            defaultTestCommand: '',
            defaultRoles: {},
            steps: [
              {
                id: 'step-1',
                name: 'AI 执行',
                agentId: firstAgentId,
                bindingMode: 'role',
                roleSlot: 'developer',
                stepType: 'work',
                promptTemplate: '【任务需求（第 {{round}}/{{max_rounds}} 轮）】\n{{input}}\n\n{{#if last_audit}}## 返工意见\n{{last_audit}}\n{{/if}}',
              },
              {
                id: 'step-2',
                name: '代码审计',
                agentId: secondAgentId,
                bindingMode: 'role',
                roleSlot: 'auditor',
                stepType: 'audit',
                loopTargetStepId: 'step-1',
                maxRounds: 3,
                auditFormatRetryLimit: 2,
                promptTemplate: '【审计任务（第 {{round}}/{{max_rounds}} 轮）】\n需求：{{input}}\n方案/改动说明：\n{{prev_output}}\n\n{{#if test_results}}## 测试结果\n{{test_results}}\n{{/if}}\n第一行必须输出 [VERDICT: APPROVE] 或 [VERDICT: REJECT]。',
              },
            ],
            error: '',
            saving: false,
          };
      this.renderPipelineEditorModal();
    },

    setPipelineEditorField(key, val, rerender = false) {
      const ed = state.pipelineEditor;
      if (!ed) return;
      ed[key] = val;
      if (key === 'purpose') {
        if (val === 'code_review') {
          ed.readOnly = true;
          ed.requiresDeliverableFiles = false;
          ed.defaultAutoFinalFix = false;
          ed.defaultTestCommand = '';
          ed.defaultMaxRounds = 1;
        } else if (val === 'roundtable') {
          ed.readOnly = false;
          ed.requiresDeliverableFiles = false;
          ed.defaultAutoFinalFix = false;
          ed.defaultTestCommand = '';
        } else if (val === 'single_ai') {
          ed.readOnly = false;
          ed.requiresDeliverableFiles = false;
          ed.defaultAutoFinalFix = false;
          ed.defaultMaxRounds = 1;
        } else if (val === 'code_dev') {
          ed.readOnly = false;
          ed.requiresDeliverableFiles = true;
        }
        rerender = true;
      }
      if (key === 'readOnly' && val) {
        ed.requiresDeliverableFiles = false;
        ed.defaultAutoFinalFix = false;
        ed.defaultTestCommand = '';
        rerender = true;
      }
      if (key === 'defaultMaxRounds') {
        const n = Math.trunc(Number(val));
        if (Number.isInteger(n) && n >= 1 && n <= 10) {
          ed.defaultMaxRounds = n;
          for (const s of ed.steps || []) {
            if ((s.stepType === 'audit' || s.stepType === 'human_gate') && s.loopTargetStepId) {
              s.maxRounds = n;
            }
          }
        }
      }
      if (rerender) this.renderPipelineEditorModal();
    },

    setPipelineEditorDefaultRole(slot, agentId) {
      const ed = state.pipelineEditor;
      if (!ed) return;
      if (!ed.defaultRoles) ed.defaultRoles = {};
      const cleaned = typeof agentId === 'string' ? agentId.trim() : '';
      if (cleaned) ed.defaultRoles[slot] = cleaned;
      else delete ed.defaultRoles[slot];
    },

    setPipelineStepField(idx, key, val, rerender = false) {
      const ed = state.pipelineEditor;
      if (!ed || !ed.steps[idx]) return;
      ed.steps[idx][key] = val;
      if (key === 'bindingMode' && val === 'role' && !ed.steps[idx].roleSlot) {
        ed.steps[idx].roleSlot =
          ed.steps[idx].stepType === 'audit' ? 'auditor' : 'developer';
      }
      if (key === 'stepType' && val === 'audit') {
        if (!ed.steps[idx].maxRounds) ed.steps[idx].maxRounds = ed.defaultMaxRounds || 3;
        if (ed.steps[idx].auditFormatRetryLimit === undefined) ed.steps[idx].auditFormatRetryLimit = 2;
      }
      if (key === 'stepType' && val === 'human_gate') {
        delete ed.steps[idx].agentId;
        delete ed.steps[idx].bindingMode;
        delete ed.steps[idx].roleSlot;
        delete ed.steps[idx].modelOverride;
        delete ed.steps[idx].reasoningEffortOverride;
        delete ed.steps[idx].systemPromptOverride;
        delete ed.steps[idx].strictReadOnly;
        delete ed.steps[idx].onFailure;
        ed.steps[idx].promptTemplate = '';
        if (ed.steps[idx].loopTargetStepId && !ed.steps[idx].maxRounds) {
          ed.steps[idx].maxRounds = ed.defaultMaxRounds || 3;
        }
      }
      if (key === 'maxRounds' && (ed.steps[idx].stepType === 'audit' || ed.steps[idx].stepType === 'human_gate') && ed.steps[idx].loopTargetStepId) {
        const n = Math.trunc(Number(val));
        if (Number.isInteger(n) && n >= 1 && n <= 10) {
          ed.steps[idx].maxRounds = n;
          ed.defaultMaxRounds = n;
        }
      }
      if (rerender) this.renderPipelineEditorModal();
    },

    addPipelineEditorStep() {
      const ed = state.pipelineEditor;
      if (!ed) return;
      const nextNum = ed.steps.length + 1;
      let sid = `step-${nextNum}`;
      while (ed.steps.some((s) => s.id === sid)) {
        sid = `step-${nextNum}-${Math.random().toString(36).slice(2, 5)}`;
      }
      ed.steps.push({
        id: sid,
        name: `步骤 ${nextNum}`,
        agentId: state.agents[0]?.id || '',
        bindingMode: 'role',
        roleSlot: 'developer',
        stepType: 'work',
        promptTemplate: '【任务】\n{{input}}\n\n【上一步输出】\n{{prev_output}}',
      });
      this.renderPipelineEditorModal();
    },

    movePipelineEditorStep(idx, dir) {
      const ed = state.pipelineEditor;
      if (!ed) return;
      const target = idx + dir;
      if (target < 0 || target >= ed.steps.length) return;
      const [item] = ed.steps.splice(idx, 1);
      ed.steps.splice(target, 0, item);
      this.renderPipelineEditorModal();
    },

    removePipelineEditorStep(idx) {
      const ed = state.pipelineEditor;
      if (!ed || ed.steps.length <= 1) {
        showToast('工作流至少需要保留 1 个步骤', 'info');
        return;
      }
      const removedId = ed.steps[idx].id;
      ed.steps.splice(idx, 1);
      for (const s of ed.steps) {
        if (s.loopTargetStepId === removedId) s.loopTargetStepId = '';
      }
      this.renderPipelineEditorModal();
    },

    insertPromptVariable(idx, token) {
      const ed = state.pipelineEditor;
      if (!ed || !ed.steps[idx]) return;
      const ta = document.getElementById(`wfStepPrompt_${idx}`);
      if (!ta) {
        ed.steps[idx].promptTemplate = `${ed.steps[idx].promptTemplate || ''}${token}`;
        return;
      }
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const next = `${ta.value.slice(0, start)}${token}${ta.value.slice(end)}`;
      ta.value = next;
      ed.steps[idx].promptTemplate = next;
      ta.focus();
      ta.setSelectionRange(start + token.length, start + token.length);
    },

    async previewPipelineStepPrompt(idx) {
      const ed = state.pipelineEditor;
      if (!ed || !ed.steps[idx]) return;
      const box = document.getElementById(`wfPreviewArea_${idx}`);
      if (!box) return;
      box.innerHTML = '<span class="muted">正在生成预览...</span>';
      box.classList.remove('hidden');
      try {
        const validStepIds = ed.steps.map((s) => (s.id || '').trim()).filter(Boolean);
        const res = await api('/api/pipelines/preview-prompt', {
          method: 'POST',
          body: JSON.stringify({
            promptTemplate: ed.steps[idx].promptTemplate || '',
            validStepIds,
          }),
        });
        const warnHtml = [
          ...(res.unknownVariables?.length
            ? [`<div class="badge badge-error" style="margin-bottom:6px;">未知变量：${res.unknownVariables.map((v) => escapeHtml(`{{${v}}}`)).join('、')}</div>`]
            : []),
          ...(res.warnings || []).map(
            (w) => `<div class="badge badge-warning" style="margin-bottom:6px;">${escapeHtml(w)}</div>`
          ),
        ].join('');
        box.innerHTML = `
          ${warnHtml}
          <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:4px;"><strong>提示词渲染预览（使用示例变量）：</strong></div>
          <div class="wf-prompt-preview-box">${escapeHtml(res.rendered || '（空输出）')}</div>
        `;
      } catch (err) {
        box.innerHTML = `<span style="color:var(--error);">${escapeHtml(err.message)}</span>`;
      }
    },

    renderPipelineEditorModal() {
      const ed = state.pipelineEditor;
      if (!ed) return;
      const isReadOnly = ed.purpose === 'code_review' || ed.readOnly;
      const isRoundtable = ed.purpose === 'roundtable';
      const isSingle = ed.purpose === 'single_ai';
      const varTokens = [
        '{{input}}',
        '{{prev_output}}',
        '{{last_audit}}',
        '{{changed_files}}',
        '{{git_diff}}',
        '{{test_results}}',
        '{{context}}',
        '{{round}}',
        '{{max_rounds}}',
      ];

      const bodyHtml = `
        <div style="display:flex;flex-direction:column;gap:12px;">
          <div id="wfEditorError" class="${ed.error ? '' : 'hidden'}" style="padding:8px 10px;border-radius:var(--radius-md);background:var(--error-soft);border:1px solid rgba(239,68,68,0.45);color:var(--error);font-size:12.5px;">
            ${escapeHtml(ed.error || '')}
          </div>

          <div class="advanced-grid">
            <div class="field-group">
              <label class="field-label">工作流名称 *</label>
              <input id="wfNameInput" type="text" class="input input-sm" value="${escapeHtml(ed.name)}" oninput="window.appUI.setPipelineEditorField('name', this.value)" />
            </div>
            <div class="field-group">
              <label class="field-label">工作流用途 *</label>
              <select id="wfPurposeSelect" class="select select-sm" onchange="window.appUI.setPipelineEditorField('purpose', this.value, true)">
                <option value="code_dev" ${ed.purpose === 'code_dev' ? 'selected' : ''}>代码开发与审计（支持返工、测试与可选收尾）</option>
                <option value="roundtable" ${ed.purpose === 'roundtable' ? 'selected' : ''}>多 AI 圆桌讨论（不要求代码文件，禁止写代码收尾）</option>
                <option value="code_review" ${ed.purpose === 'code_review' ? 'selected' : ''}>严格只读审查（禁止修改文件与执行测试）</option>
                <option value="single_ai" ${ed.purpose === 'single_ai' ? 'selected' : ''}>单 AI 执行</option>
                <option value="custom" ${ed.purpose === 'custom' ? 'selected' : ''}>自定义多步编排</option>
              </select>
            </div>
            <div class="field-group" style="grid-column:1 / -1;">
              <label class="field-label">工作流说明</label>
              <input type="text" class="input input-sm" value="${escapeHtml(ed.description)}" oninput="window.appUI.setPipelineEditorField('description', this.value)" />
            </div>
            <div class="field-group">
              <label class="field-label">默认最大轮次（1–10）</label>
              <input id="wfMaxRoundsInput" type="number" class="input input-sm" min="1" max="10" ${isReadOnly || isSingle ? 'disabled' : ''} value="${ed.defaultMaxRounds}" oninput="window.appUI.setPipelineEditorField('defaultMaxRounds', Number(this.value) || 3)" />
            </div>
            <div class="field-group">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <label class="field-label" style="margin-bottom:0;">默认单步超时（秒，留空继承全局）</label>
                ${
                  ed.defaultTimeoutSec !== '' && ed.defaultTimeoutSec !== null && ed.defaultTimeoutSec !== undefined
                    ? `<button type="button" class="btn btn-secondary btn-xs" style="padding:1px 6px;font-size:11px;" onclick="window.appUI.setPipelineEditorField('defaultTimeoutSec', '', true)">恢复继承</button>`
                    : ''
                }
              </div>
              <input id="wfDefaultTimeoutInput" type="number" class="input input-sm" min="10" max="3600" placeholder="留空继承全局（当前 ${state.settings?.defaultTimeoutSec || 900} 秒）" value="${ed.defaultTimeoutSec === '' || ed.defaultTimeoutSec === null || ed.defaultTimeoutSec === undefined ? '' : ed.defaultTimeoutSec}" oninput="window.appUI.setPipelineEditorField('defaultTimeoutSec', this.value === '' ? '' : Number(this.value))" />
            </div>
            <div class="field-group" style="grid-column:1 / -1;">
              <label class="field-label">默认自动化测试命令（可选${isReadOnly || isRoundtable ? ' · 当前用途已禁用' : ''}）</label>
              <input type="text" class="input input-sm mono" ${isReadOnly || isRoundtable ? 'disabled' : ''} value="${escapeHtml(ed.defaultTestCommand)}" placeholder="例如：node --test" oninput="window.appUI.setPipelineEditorField('defaultTestCommand', this.value)" />
            </div>
            <div style="grid-column:1 / -1;display:flex;flex-wrap:wrap;gap:14px;font-size:12.5px;">
              <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
                <input type="checkbox" ${ed.readOnly ? 'checked' : ''} ${ed.purpose === 'code_review' ? 'disabled' : ''} onchange="window.appUI.setPipelineEditorField('readOnly', this.checked, true)" />
                <span>全程只读保护</span>
              </label>
              <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
                <input type="checkbox" ${ed.requiresDeliverableFiles ? 'checked' : ''} ${isReadOnly || isRoundtable ? 'disabled' : ''} onchange="window.appUI.setPipelineEditorField('requiresDeliverableFiles', this.checked)" />
                <span>要求产出代码文件变更才放行</span>
              </label>
              <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
                <input id="wfAutoFinalFixCheck" type="checkbox" ${ed.defaultAutoFinalFix ? 'checked' : ''} ${isReadOnly || isRoundtable || isSingle ? 'disabled' : ''} onchange="window.appUI.setPipelineEditorField('defaultAutoFinalFix', this.checked, true)" />
                <span>开启审计官自动接管收尾</span>
              </label>
              ${
                ed.defaultAutoFinalFix && !isReadOnly && !isRoundtable && !isSingle
                  ? `<label style="display:inline-flex;align-items:center;gap:6px;">
                      <span>收尾上限（1–5）：</span>
                      <input type="number" class="input input-sm" style="width:64px;" min="1" max="5" value="${ed.defaultMaxFinalFixRounds}" oninput="window.appUI.setPipelineEditorField('defaultMaxFinalFixRounds', Math.min(5, Math.max(1, Number(this.value) || 2)))" />
                    </label>`
                  : ''
              }
            </div>
          </div>

          <details class="collapsible-tech">
            <summary>工作流模板级默认角色映射（可选，优先级低于任务指派、高于项目与全局默认）</summary>
            <div class="advanced-grid" style="margin-top:8px;border-top:none;padding-top:0;">
              ${STANDARD_ROLES.map((r) => {
                const curVal = ed.defaultRoles?.[r.id] || '';
                return `
                  <div class="field-group">
                    <label class="field-label">${escapeHtml(r.label)}</label>
                    <select class="select select-sm" onchange="window.appUI.setPipelineEditorDefaultRole(${jsArg(r.id)}, this.value)">
                      <option value="" ${!curVal ? 'selected' : ''}>留空（继承项目/全局）</option>
                      ${renderAgentOptions(curVal)}
                    </select>
                  </div>
                `;
              }).join('')}
            </div>
          </details>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:13.5px;">执行步骤编排（${ed.steps.length} 步）</strong>
            <button type="button" class="btn btn-secondary btn-xs" onclick="window.appUI.addPipelineEditorStep()">+ 添加步骤</button>
          </div>

          <div style="display:flex;flex-direction:column;gap:10px;">
            ${ed.steps
              .map((st, idx) => {
                const isHumanGate = st.stepType === 'human_gate';
                const prevStepOpts = (isHumanGate ? ed.steps.slice(0, idx) : ed.steps.slice(0, idx + 1))
                  .map(
                    (ps) =>
                      `<option value="${escapeHtml(ps.id)}" ${st.loopTargetStepId === ps.id ? 'selected' : ''}>退回：${escapeHtml(ps.name || ps.id)} (${escapeHtml(ps.id)})</option>`
                  )
                  .join('');
                return `
                  <div class="wf-step-editor-card">
                    <div class="wf-step-editor-head">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex:1;">
                        <span class="badge ${isHumanGate ? 'badge-warning' : 'badge-primary'}">#${idx + 1}</span>
                        <input type="text" class="input input-sm mono" style="width:120px;" value="${escapeHtml(st.id)}" title="步骤 ID" oninput="window.appUI.setPipelineStepField(${idx}, 'id', this.value)" />
                        <input id="wfStepName_${idx}" type="text" class="input input-sm" style="flex:1;min-width:140px;" value="${escapeHtml(st.name)}" placeholder="步骤名称" oninput="window.appUI.setPipelineStepField(${idx}, 'name', this.value)" />
                        <select class="select select-sm" style="width:130px;" onchange="window.appUI.setPipelineStepField(${idx}, 'stepType', this.value, true)">
                          <option value="work" ${st.stepType === 'work' ? 'selected' : ''}>AI 执行</option>
                          <option value="audit" ${st.stepType === 'audit' ? 'selected' : ''}>代码审计</option>
                          <option value="notify" ${st.stepType === 'notify' ? 'selected' : ''}>汇总通知</option>
                          <option value="human_gate" ${isHumanGate ? 'selected' : ''}>人工确认门禁</option>
                        </select>
                      </div>
                      <div style="display:flex;gap:4px;">
                        <button type="button" class="btn btn-ghost btn-xs" ${idx === 0 ? 'disabled' : ''} onclick="window.appUI.movePipelineEditorStep(${idx}, -1)" title="上移">↑</button>
                        <button type="button" class="btn btn-ghost btn-xs" ${idx === ed.steps.length - 1 ? 'disabled' : ''} onclick="window.appUI.movePipelineEditorStep(${idx}, 1)" title="下移">↓</button>
                        <button type="button" class="btn btn-ghost btn-xs" style="color:var(--error);" onclick="window.appUI.removePipelineEditorStep(${idx})">移除</button>
                      </div>
                    </div>

                    ${
                      isHumanGate
                        ? `
                      <div class="human-gate-banner" style="margin-top:4px;">人工确认门禁节点（无 AI 成员）：执行到此节点将释放工作区锁，等待人工批准、退回或中止。</div>
                      <div class="advanced-grid">
                        <div class="field-group">
                          <label class="field-label">退回修改目标</label>
                          <select class="select select-sm" onchange="window.appUI.setPipelineStepField(${idx}, 'loopTargetStepId', this.value)">
                            <option value="" ${!st.loopTargetStepId ? 'selected' : ''}>不设置退回边（仅批准或中止）</option>
                            ${prevStepOpts}
                          </select>
                        </div>
                        <div class="field-group">
                          <label class="field-label">共享循环轮次上限（1–10）</label>
                          <input type="number" class="input input-sm" min="1" max="10" value="${st.maxRounds ?? ed.defaultMaxRounds ?? 3}" oninput="window.appUI.setPipelineStepField(${idx}, 'maxRounds', Number(this.value) || 3)" />
                        </div>
                      </div>
                      <div class="field-group" style="margin-top:6px;">
                        <label class="field-label">审批说明（可选，原样保留）</label>
                        <textarea id="wfStepPrompt_${idx}" class="input" rows="2" placeholder="可选：提示人工确认时重点核查的交付物说明..." oninput="window.appUI.setPipelineStepField(${idx}, 'promptTemplate', this.value)">${escapeHtml(st.promptTemplate || '')}</textarea>
                      </div>
                    `
                        : `
                    <div class="advanced-grid">
                      <div class="field-group">
                        <label class="field-label">成员指派方式</label>
                        <select class="select select-sm" onchange="window.appUI.setPipelineStepField(${idx}, 'bindingMode', this.value || undefined, true)">
                          <option value="role" ${st.bindingMode === 'role' ? 'selected' : ''}>继承角色默认（按四级优先级）</option>
                          <option value="fixed" ${st.bindingMode === 'fixed' ? 'selected' : ''}>固定指定成员（仅节点覆盖有效）</option>
                          <option value="" ${!st.bindingMode ? 'selected' : ''}>旧版步骤兼容（按步骤/默认）</option>
                        </select>
                      </div>
                      ${
                        st.bindingMode === 'role'
                          ? `
                        <div class="field-group">
                          <label class="field-label">绑定角色槽位</label>
                          <select class="select select-sm" onchange="window.appUI.setPipelineStepField(${idx}, 'roleSlot', this.value)">
                            ${STANDARD_ROLES.map((r) => `<option value="${escapeHtml(r.id)}" ${(st.roleSlot || 'developer') === r.id ? 'selected' : ''}>${escapeHtml(r.label)} (${escapeHtml(r.id)})</option>`).join('')}
                          </select>
                        </div>
                      `
                          : `
                        <div class="field-group">
                          <label class="field-label">指派 AI 成员</label>
                          <select id="wfStepAgent_${idx}" class="select select-sm" onchange="window.appUI.setPipelineStepField(${idx}, 'agentId', this.value)">
                            ${state.agents
                              .map((a) => {
                                const ro = getAgentReadOnlyInfo(a.id);
                                const warn = (isReadOnly || st.strictReadOnly) && !ro.canEnforce ? '（不支持只读）' : '';
                                return `<option value="${escapeHtml(a.id)}" ${st.agentId === a.id ? 'selected' : ''}>${escapeHtml(a.name)}${warn}</option>`;
                              })
                              .join('')}
                          </select>
                        </div>
                      `
                      }
                      <div class="field-group">
                        <label class="field-label">节点模型覆盖（留空=成员默认）</label>
                        <input id="wfStepModel_${idx}" type="text" class="input input-sm mono" value="${escapeHtml(st.modelOverride || '')}" placeholder="例如：gpt-6.2-sol 或 deepseek-v4-pro" oninput="window.appUI.setPipelineStepField(${idx}, 'modelOverride', this.value)" />
                      </div>
                      <div class="field-group">
                        <label class="field-label">推理等级覆盖（可选）</label>
                        <select class="select select-sm" onchange="window.appUI.setPipelineStepField(${idx}, 'reasoningEffortOverride', this.value)">
                          <option value="" ${!st.reasoningEffortOverride ? 'selected' : ''}>沿用成员默认</option>
                          ${['low', 'medium', 'high', 'xhigh', 'max']
                            .map((lvl) => `<option value="${lvl}" ${st.reasoningEffortOverride === lvl ? 'selected' : ''}>${lvl}</option>`)
                            .join('')}
                        </select>
                      </div>
                      <div class="field-group">
                        <label class="field-label">单步超时（秒，留空=工作流默认）</label>
                        <input type="number" class="input input-sm" min="10" max="3600" value="${st.timeoutSec ?? ''}" placeholder="留空按工作流" oninput="window.appUI.setPipelineStepField(${idx}, 'timeoutSec', this.value ? Number(this.value) : undefined)" />
                      </div>
                      ${
                        st.stepType === 'audit'
                          ? `
                        <div class="field-group">
                          <label class="field-label">未通过返工目标</label>
                          <select class="select select-sm" onchange="window.appUI.setPipelineStepField(${idx}, 'loopTargetStepId', this.value)">
                            <option value="" ${!st.loopTargetStepId ? 'selected' : ''}>不返工循环（单轮审计）</option>
                            ${prevStepOpts}
                          </select>
                        </div>
                        <div class="field-group">
                          <label class="field-label">循环轮次上限（1–10）</label>
                          <input type="number" class="input input-sm" min="1" max="10" value="${st.maxRounds ?? ed.defaultMaxRounds ?? 3}" oninput="window.appUI.setPipelineStepField(${idx}, 'maxRounds', Number(this.value) || 3)" />
                        </div>
                      `
                          : ''
                      }
                    </div>

                    <div style="margin-top:6px;display:flex;gap:14px;flex-wrap:wrap;font-size:12px;">
                      <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
                        <input type="checkbox" ${st.strictReadOnly ? 'checked' : ''} onchange="window.appUI.setPipelineStepField(${idx}, 'strictReadOnly', this.checked, true)" />
                        <span>强制只读保护（要求成员通道支持只读沙箱或纯文本无写入）</span>
                      </label>
                    </div>
                    <div class="field-group">
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                        <label class="field-label">提示词模板（双花括号变量语法）</label>
                        <button type="button" class="btn btn-secondary btn-xs" id="wfPreviewBtn_${idx}" onclick="window.appUI.previewPipelineStepPrompt(${idx})">${icon('eye', 'svg-icon-sm')}<span>预览提示词</span></button>
                      </div>
                      <div class="wf-var-chips">
                        <span class="subtle" style="font-size:11px;">点击插入变量：</span>
                        ${varTokens
                          .map(
                            (tok) =>
                              `<button type="button" class="wf-var-chip" onclick="window.appUI.insertPromptVariable(${idx}, ${jsArg(tok)})">${escapeHtml(tok)}</button>`
                          )
                          .join('')}
                      </div>
                      <textarea id="wfStepPrompt_${idx}" class="input" rows="4" oninput="window.appUI.setPipelineStepField(${idx}, 'promptTemplate', this.value)">${escapeHtml(st.promptTemplate || '')}</textarea>
                      <div id="wfPreviewArea_${idx}" class="hidden"></div>
                    </div>
                    `
                    }
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `;

      openModal(
        ed.isEdit ? `编辑自定义工作流：${ed.name}` : '新建自定义工作流',
        bodyHtml,
        `
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button type="button" id="wfSaveBtn" class="btn btn-primary btn-sm" onclick="window.appUI.savePipelineEditor()">保存工作流</button>
        `
      );
    },

    async savePipelineEditor() {
      const ed = state.pipelineEditor;
      if (!ed || ed.saving) return;
      const errBox = document.getElementById('wfEditorError');
      const saveBtn = document.getElementById('wfSaveBtn');
      const showEditorErr = (msg) => {
        ed.error = msg;
        if (errBox) {
          errBox.textContent = msg;
          errBox.classList.remove('hidden');
          errBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        showToast(msg, 'error');
      };

      const rawTimeout =
        ed.defaultTimeoutSec === null || ed.defaultTimeoutSec === undefined
          ? ''
          : String(ed.defaultTimeoutSec).trim();
      const payloadTimeout =
        rawTimeout === '' ? (ed.isEdit ? null : undefined) : Number(rawTimeout);

      const payload = {
        id: ed.id,
        name: (ed.name || '').trim(),
        description: (ed.description || '').trim(),
        purpose: ed.purpose,
        requiresDeliverableFiles: Boolean(ed.requiresDeliverableFiles),
        readOnly: Boolean(ed.readOnly),
        defaultMaxRounds: Number(ed.defaultMaxRounds) || 3,
        defaultAutoFinalFix: Boolean(ed.defaultAutoFinalFix),
        defaultMaxFinalFixRounds: ed.defaultAutoFinalFix
          ? Math.min(
              5,
              Math.max(
                1,
                Number.isFinite(Number(ed.defaultMaxFinalFixRounds)) && Number(ed.defaultMaxFinalFixRounds) > 0
                  ? Math.trunc(Number(ed.defaultMaxFinalFixRounds))
                  : 2
              )
            )
          : Number.isFinite(Number(ed.defaultMaxFinalFixRounds)) && Number(ed.defaultMaxFinalFixRounds) >= 0
            ? Math.min(5, Math.trunc(Number(ed.defaultMaxFinalFixRounds)))
            : 0,
        defaultTimeoutSec: payloadTimeout,
        defaultTestCommand: (ed.defaultTestCommand || '').trim() || undefined,
        defaultRoles: ed.defaultRoles && Object.keys(ed.defaultRoles).length > 0 ? ed.defaultRoles : undefined,
        expectedRevision: ed.isEdit ? ed.expectedRevision : undefined,
        steps: ed.steps.map((s) => {
          if (s.stepType === 'human_gate') {
            const target = (s.loopTargetStepId || '').trim() || undefined;
            return {
              ...s,
              id: (s.id || '').trim(),
              name: (s.name || '').trim(),
              stepType: 'human_gate',
              agentId: typeof s.agentId === 'string' ? s.agentId.trim() : '',
              promptTemplate: typeof s.promptTemplate === 'string' ? s.promptTemplate : '',
              loopTargetStepId: target,
              maxRounds: target ? Number(s.maxRounds) || ed.defaultMaxRounds || 3 : undefined,
              timeoutSec: s.timeoutSec ? Number(s.timeoutSec) : undefined,
            };
          }
          return {
            ...s,
            id: (s.id || '').trim(),
            name: (s.name || '').trim(),
            bindingMode: s.bindingMode === 'role' || s.bindingMode === 'fixed' ? s.bindingMode : undefined,
            roleSlot: s.bindingMode === 'role' ? (s.roleSlot || 'developer') : (s.roleSlot || undefined),
            agentId: s.bindingMode === 'role' ? '' : (s.agentId || '').trim(),
            strictReadOnly: s.strictReadOnly === true ? true : undefined,
            modelOverride: (s.modelOverride || '').trim() || undefined,
            reasoningEffortOverride: (s.reasoningEffortOverride || '').trim() || undefined,
            loopTargetStepId: (s.loopTargetStepId || '').trim() || undefined,
            maxRounds: s.stepType === 'audit' && s.loopTargetStepId ? Number(s.maxRounds) || ed.defaultMaxRounds || 3 : undefined,
            timeoutSec: s.timeoutSec ? Number(s.timeoutSec) : undefined,
          };
        }),
      };

      ed.saving = true;
      if (saveBtn) saveBtn.disabled = true;
      try {
        const res = ed.isEdit
          ? await api(`/api/pipelines/${encodeURIComponent(ed.id)}`, {
              method: 'PUT',
              body: JSON.stringify(payload),
            })
          : await api('/api/pipelines', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
        const saved = res.pipeline;
        if (state.draft.selectedPipelineId === saved.id) {
          state.draft.selectedPipelineVersion = saved.version || 1;
          writeStorage(LS.selectedPipelineVersion, saved.version || 1);
        }
        state.pipelineEditor = null;
        closeModal();
        await refreshStateSilent();
        showToast(`已保存工作流「${saved.name}」（v${saved.version || 1}）`, 'success');
        renderCurrentPage();
      } catch (err) {
        showEditorErr(err.message);
      } finally {
        ed.saving = false;
        if (saveBtn) saveBtn.disabled = false;
      }
    },

    setHistoryFilter(f) {
      state.historyFilter = f;
      state.selectedRunIds.clear();
      renderCurrentPage();
    },

    setHistoryQuery(q) {
      state.historyQuery = q;
      renderCurrentPage();
    },

    execContextAction(idx) {
      const fn = contextMenuActions?.[idx];
      closeContextMenu();
      if (typeof fn === 'function') fn();
    },

    openRunContextMenu(event, runId) {
      const r = getRunById(runId);
      if (!r) return;
      const isRunning = r.status === 'running' || r.status === 'paused' || r.status === 'waiting_input';
      openContextMenu(event, [
        { label: '打开任务', iconName: 'play', onClick: () => navigate('run', r.id) },
        { label: '重命名', iconName: 'edit', onClick: () => this.openRenameRunModal(r.id) },
        { label: r.pinned ? '取消置顶' : '置顶任务', iconName: 'star', onClick: () => this.togglePinRun(r.id) },
        { label: '复制为新任务', iconName: 'copy', onClick: () => this.duplicateRun(r.id) },
        {
          label: '打开工作目录',
          iconName: 'folderOpen',
          disabled: !r.workspaceDir,
          onClick: () => r.workspaceDir && this.openLocalFolder(r.workspaceDir),
        },
        {
          label: '导出 Markdown',
          iconName: 'download',
          onClick: () => {
            window.open(`/api/runs/${encodeURIComponent(r.id)}/export`, '_blank');
          },
        },
        { label: r.archived ? '取消归档' : '归档任务', iconName: 'package', onClick: () => this.toggleArchiveRun(r.id) },
        { sep: true },
        {
          label: isRunning ? '删除任务（需先停止）' : '删除任务（移入回收站）',
          iconName: 'trash',
          danger: true,
          onClick: () => this.softDeleteRun(r.id),
        },
      ]);
    },

    openProjectContextMenu(event, projectId) {
      const p = state.projects.find((x) => x.id === projectId);
      if (!p) return;
      openContextMenu(event, [
        { label: '在此发起任务', iconName: 'play', onClick: () => this.selectProject(p.id, true) },
        { label: '打开目录', iconName: 'folderOpen', onClick: () => this.openLocalFolder(p.path) },
        { label: '使用编辑器打开', iconName: 'fileCode', onClick: () => this.openLocalEditor(p.path) },
        { label: '编辑项目名称', iconName: 'edit', onClick: () => this.renameProjectModal(p.id) },
        { label: '编辑项目上下文', iconName: 'layers', onClick: () => this.openProjectContextModal(p.id) },
        { label: p.pinned ? '取消置顶' : '置顶项目', iconName: 'star', onClick: () => this.togglePinProject(p.id) },
        { label: '从最近项目移除', iconName: 'x', onClick: () => this.removeProjectFromRecent(p.id) },
        { sep: true },
        { label: '解除项目绑定', iconName: 'trash', danger: true, onClick: () => this.confirmDeleteProjectUnbind(p.id) },
      ]);
    },

    async softDeleteRun(runId) {
      const r = getRunById(runId);
      if (!r) return;
      if (r.status === 'running' || r.status === 'paused' || r.status === 'waiting_input') {
        showToast('运行中的任务必须先停止后才能删除', 'error');
        return;
      }
      try {
        await api(`/api/runs/${encodeURIComponent(runId)}`, { method: 'DELETE' });
        state.selectedRunIds.delete(runId);
        await refreshStateSilent();
        if (state.route.page === 'run' && state.route.id === runId) {
          navigate('history');
        }
        showToast(`已将「${r.title || r.id}」移入回收站（未删除项目源码）`, 'info', {
          label: '撤销删除',
          onClick: () => {
            void window.appUI.restoreRun(runId);
          },
        });
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async restoreRun(runId) {
      try {
        await api(`/api/runs/${encodeURIComponent(runId)}/restore`, { method: 'POST', body: '{}' });
        state.selectedRunIds.delete(runId);
        await refreshStateSilent();
        showToast('已恢复任务记录', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    openPermanentDeleteModal(runIds) {
      const ids = Array.isArray(runIds) ? runIds.filter(Boolean) : [runIds].filter(Boolean);
      if (ids.length === 0) return;
      state.pendingPermanentDeleteIds = ids;
      openModal(
        '确认永久删除任务记录',
        `
          <div style="display:flex;flex-direction:column;gap:10px;">
            <p style="margin:0;">确定永久删除选中的 <strong>${ids.length}</strong> 条任务记录吗？此操作无法撤销。</p>
            <div class="effort-hint-box">安全确认：永久删除仅清理 AI Combazation 中的任务日志与检查点元数据，<strong>不会删除项目目录与本地源代码文件</strong>。</div>
          </div>
        `,
        `
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-danger btn-sm" onclick="window.appUI.confirmPermanentDelete()">确认永久删除</button>
        `
      );
    },

    async confirmPermanentDelete() {
      const ids = state.pendingPermanentDeleteIds || [];
      if (ids.length === 0) return;
      try {
        await api('/api/runs/batch', {
          method: 'POST',
          body: JSON.stringify({ runIds: ids, action: 'permanent_delete', confirmed: true }),
        });
        state.pendingPermanentDeleteIds = [];
        ids.forEach((id) => state.selectedRunIds.delete(id));
        closeModal();
        await refreshStateSilent();
        showToast(`已永久删除 ${ids.length} 条任务记录（项目源代码保留完整）`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    toggleRunSelection(runId, checked) {
      if (checked) state.selectedRunIds.add(runId);
      else state.selectedRunIds.delete(runId);
      renderCurrentPage();
    },

    toggleSelectAllRuns(checked) {
      const isTrash = state.historyFilter === 'trash';
      const source = isTrash ? (state.trashedRuns || []) : state.runs.filter((r) => !r.deletedAt);
      const q = (state.historyQuery || '').trim().toLowerCase();
      const f = state.historyFilter;
      const visible = source.filter((r) => {
        if (isTrash) return true;
        if (f === 'archived') return Boolean(r.archived);
        if (r.archived) return false;
        if (f === 'running') return r.status === 'running' || r.status === 'paused' || r.status === 'waiting_input';
        if (f === 'attention') return r.status === 'review_failed' || r.status === 'waiting_input';
        if (f === 'failed') return r.status === 'failed' || r.status === 'review_failed' || r.status === 'aborted';
        if (f === 'completed') return r.status === 'completed';
        return true;
      }).filter((r) => !q || (r.title || '').toLowerCase().includes(q) || (r.input || '').toLowerCase().includes(q) || (r.workspaceDir || '').toLowerCase().includes(q) || r.id.toLowerCase().includes(q));
      if (checked) visible.forEach((r) => state.selectedRunIds.add(r.id));
      else visible.forEach((r) => state.selectedRunIds.delete(r.id));
      renderCurrentPage();
    },

    clearRunSelection() {
      state.selectedRunIds.clear();
      renderCurrentPage();
    },

    async batchRunAction(action) {
      const runIds = Array.from(state.selectedRunIds || []);
      if (runIds.length === 0) return;
      if (action === 'permanent_delete') {
        this.openPermanentDeleteModal(runIds);
        return;
      }
      try {
        const res = await api('/api/runs/batch', {
          method: 'POST',
          body: JSON.stringify({ runIds, action }),
        });
        state.selectedRunIds.clear();
        await refreshStateSilent();
        const labelMap = {
          archive: '批量归档',
          unarchive: '批量取消归档',
          delete: '批量移入回收站',
          restore: '批量恢复',
        };
        const okCount = (res.processed || res.succeeded || []).length;
        if (res.skipped?.length) {
          showToast(`${labelMap[action] || action}：成功 ${okCount} 个，跳过 ${res.skipped.length} 个（运行中任务需先停止）`, 'warning');
        } else {
          showToast(`已完成${labelMap[action] || action}（${okCount} 个任务）`, 'success');
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async roundControlAction(runId, action, extra = {}) {
      if (action === 'trigger_auditor_fix') {
        const run = getRunById(runId);
        if (run && run.status === 'review_failed' && run.workspaceDir) {
          const auditorAgent = resolveRunAuditorAgentClient(run);
          if (
            auditorAgent &&
            auditorAgent.adapter === 'api' &&
            !auditorAgent.config?.allowWorkspaceWrite
          ) {
            openGrantApiWorkspaceWriteModal(runId, auditorAgent);
            return { ok: false, cancelled: true };
          }
        }
      }
      try {
        const res = await api(`/api/runs/${encodeURIComponent(runId)}/round-control`, {
          method: 'POST',
          body: JSON.stringify({ action, ...(extra || {}) }),
        });
        const updated = res.run;
        if (updated) {
          const idx = state.runs.findIndex((x) => x.id === runId);
          if (idx >= 0) state.runs[idx] = updated;
          renderCurrentPage();
        }
        void refreshStateSilent();
        if (res.alreadyApplied) {
          showToast('当前轮次配置或控制状态已生效，无需重复操作', 'info');
          return { ok: true, run: updated, alreadyApplied: true };
        }
        const finalSummary = updated?.finalFixByAuditor
          ? `，自动收尾上限 ${updated.finalFixMaxRounds} 轮`
          : '（自动收尾未开启）';
        const msgMap = {
          add_round: `已追加开发轮次，当前上限 ${updated?.maxRounds || ''} 轮`,
          set_rounds: `已更新轮次上限：常规开发 ${updated?.maxRounds || ''} 轮${finalSummary}`,
          stop_after_round: '已设定在当前轮次完成后停止自动循环',
          skip_to_manual: '已标记跳过后续自动轮次，进入人工验收',
          trigger_auditor_fix:
            updated?.status === 'running' && updated?.currentStepId !== 'auditor-fix'
              ? '已设定本轮审计未通过后转由审计官接管收尾'
              : '已触发审计官接管修复流程',
        };
        showToast(msgMap[action] || '轮次控制已生效', 'success');
        return { ok: true, run: updated };
      } catch (err) {
        showToast(err.message, 'error');
        return { ok: false, error: err.message };
      }
    },

    openSetRoundsModal(runId) {
      const r = getRunById(runId);
      if (!r) return;
      const isFinalPhase = r.currentStepId === 'auditor-fix' || r.currentStepId === 'final-audit';
      const activeFixRound = isFinalPhase
        ? Math.max(r.finalFixRound || 1, r.finalizationHistory?.length || 0)
        : r.finalizationHistory?.length || 0;
      openModal(
        '调整任务轮次上限',
        `
          <div style="display:flex;flex-direction:column;gap:12px;">
            <div class="field-group">
              <label class="field-label">常规开发上限（${Math.max(1, r.round || 1)} ～ 10 轮，当前已执行第 ${r.round || 1} 轮）</label>
              <input id="ctrlMaxRoundsInput" type="number" min="${Math.max(1, r.round || 1)}" max="10" class="input input-sm" value="${r.maxRounds || 3}" ${isFinalPhase ? 'disabled' : ''} />
              ${isFinalPhase ? '<div class="subtle" style="font-size:11.5px;">已进入审计官收尾阶段，常规开发上限已锁定。</div>' : ''}
            </div>
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;">
              <input id="ctrlAutoFinalFixToggle" type="checkbox" ${r.finalFixByAuditor ? 'checked' : ''} ${isFinalPhase ? 'disabled' : ''} onchange="const g=document.getElementById('ctrlFinalRoundsGroup');if(g)g.style.display=this.checked?'':'none';" />
              <span>开启审计官自动接管收尾</span>
            </label>
            <div id="ctrlFinalRoundsGroup" class="field-group" style="${r.finalFixByAuditor ? '' : 'display:none;'}">
              <label class="field-label">审计官收尾上限（${Math.max(1, activeFixRound)} ～ 5 轮${activeFixRound > 0 ? `，当前已执行第 ${activeFixRound} 轮` : ''}）</label>
              <input id="ctrlFinalRoundsInput" type="number" min="${Math.max(1, activeFixRound)}" max="5" class="input input-sm" value="${Math.max(1, activeFixRound, r.finalFixMaxRounds || 2)}" />
            </div>
            <div id="ctrlRoundsError" class="effort-hint-box hidden" style="background:var(--error-soft);border-color:rgba(239,68,68,0.4);"></div>
          </div>
        `,
        `
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-primary btn-sm" onclick="window.appUI.submitSetRoundsModal(${jsArg(runId)})">保存调整</button>
        `
      );
    },

    async submitSetRoundsModal(runId) {
      const devInp = document.getElementById('ctrlMaxRoundsInput');
      const autoToggle = document.getElementById('ctrlAutoFinalFixToggle');
      const finalInp = document.getElementById('ctrlFinalRoundsInput');
      const errBox = document.getElementById('ctrlRoundsError');
      if (errBox) {
        errBox.classList.add('hidden');
        errBox.textContent = '';
      }

      const payload = {};
      if (devInp && !devInp.disabled) {
        payload.maxRounds = Number(devInp.value);
      }
      if (autoToggle && !autoToggle.disabled) {
        payload.finalFixByAuditor = Boolean(autoToggle.checked);
        if (autoToggle.checked && finalInp) {
          payload.finalFixMaxRounds = Number(finalInp.value);
        }
      } else if (autoToggle?.checked && finalInp) {
        payload.finalFixMaxRounds = Number(finalInp.value);
      }

      const res = await this.roundControlAction(runId, 'set_rounds', payload);
      if (res?.ok) {
        closeModal();
      } else if (errBox) {
        errBox.textContent = res?.error || '轮次设置不合法，请检查后重试';
        errBox.classList.remove('hidden');
      }
    },

    async removeProjectFromRecent(projectId) {
      try {
        await api(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: 'PUT',
          body: JSON.stringify({ hiddenFromRecent: true }),
        });
        await refreshStateSilent();
        showToast('已从侧栏最近项目移除（项目管理页与磁盘文件均保留）', 'info');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    renameProjectModal(projectId) {
      const p = state.projects.find((x) => x.id === projectId);
      if (!p) return;
      openModal(
        '重命名项目',
        `<div class="field-group">
          <label class="field-label">项目显示名称（仅修改工作台显示名，不修改磁盘文件夹名称）</label>
          <input id="renameProjNameInput" class="input" value="${escapeHtml(p.name)}" />
        </div>`,
        `
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-primary btn-sm" onclick="window.appUI.submitRenameProject(${jsArg(projectId)})">保存名称</button>
        `
      );
    },

    async submitRenameProject(projectId) {
      const name = document.getElementById('renameProjNameInput')?.value?.trim();
      if (!name) return;
      try {
        await api(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: 'PUT',
          body: JSON.stringify({ name }),
        });
        if (state.draft.workspacePath) {
          const matched = state.projects.find((x) => x.id === projectId);
          if (matched && matched.path.toLowerCase() === state.draft.workspacePath.toLowerCase()) {
            state.draft.projectName = name;
            writeStorage(LS.activeProjectName, name);
          }
        }
        closeModal();
        await refreshStateSilent();
        showToast('已更新项目名称', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    confirmDeleteProjectUnbind(projectId) {
      const p = state.projects.find((x) => x.id === projectId);
      if (!p) return;
      openModal(
        '确认解除项目绑定',
        `
          <div style="display:flex;flex-direction:column;gap:10px;">
            <p style="margin:0;">确定将项目 <strong>${escapeHtml(p.name)}</strong> 从 AI Combazation 移除绑定吗？</p>
            <div class="mono subtle" style="font-size:12px;word-break:break-all;">${escapeHtml(p.path)}</div>
            <div class="effort-hint-box">安全提示：解除绑定仅清理列表记录，绝不会删除您硬盘上的任何项目文件夹或代码。</div>
          </div>
        `,
        `
          <button class="btn btn-secondary btn-sm" onclick="window.appUI.closeModal()">取消</button>
          <button class="btn btn-danger btn-sm" onclick="window.appUI.deleteProject(${jsArg(projectId)});window.appUI.closeModal();">确认解除绑定</button>
        `
      );
    },

    async saveGeneralSettings() {
      const defaultWorkspaceDir = document.getElementById('setDefaultWs')?.value?.trim() || '';
      const defaultTimeoutSec = Math.max(30, Number(document.getElementById('setDefaultTimeout')?.value) || 900);
      const clipboardWatcherEnabled = Boolean(document.getElementById('setClipboardEnabled')?.checked);
      const defaultRoles = {};
      for (const r of STANDARD_ROLES) {
        const el = document.getElementById(`setDefaultRole_${r.id}`);
        if (el) {
          const v = el.value.trim();
          if (v) defaultRoles[r.id] = v;
        }
      }
      const patch = { defaultWorkspaceDir, defaultTimeoutSec, clipboardWatcherEnabled };
      if (document.getElementById('setDefaultRole_coordinator')) {
        patch.defaultRoles = defaultRoles;
      }
      try {
        await api('/api/settings', {
          method: 'PUT',
          body: JSON.stringify(patch),
        });
        await refreshStateSilent();
        showToast('全局角色与系统设置已保存', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async writeAntigravityMcp() {
      try {
        const res = await api('/api/clients/antigravity/apply', {
          method: 'POST',
          body: JSON.stringify({ writeAntigravityMcpFile: true }),
        });
        await refreshStateSilent();
        showToast(res.message || '已写入 Antigravity MCP 配置', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },

    async exportBrowserExtension() {
      try {
        const res = await api('/api/bridge/export-extension', { method: 'POST', body: '{}' });
        showToast(`浏览器扩展已导出至：${res.dir}`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
  };

  // ------------------------------------------------------------------------
  // 16. Boot & Event Wiring (Sidebar, Drag-Resizer, Shortcuts, Theme Sync)
  // ------------------------------------------------------------------------
  function initStaticIconsAndListeners() {
    const setHtml = (id, html) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = html;
    };

    setHtml('brandIcon', icon('zap'));
    setHtml('collapseSidebarBtn', icon('panelLeft'));
    setHtml('newTaskBtnInner', `${icon('plus', 'svg-icon-sm')}<span class="sidebar-label">新建任务</span>`);
    setHtml('sidebarSearchIcon', icon('search', 'svg-icon-sm'));
    setHtml('mobileMenuBtn', icon('menu'));
    setHtml('settingsQuickBtn', icon('settings'));

    document.getElementById('collapseSidebarBtn')?.addEventListener('click', () => {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      writeStorage(LS.sidebarCollapsed, state.sidebarCollapsed);
      renderChrome();
    });

    document.getElementById('mobileMenuBtn')?.addEventListener('click', () => {
      state.mobileSidebarOpen = !state.mobileSidebarOpen;
      renderChrome();
    });

    document.getElementById('newTaskBtn')?.addEventListener('click', () => navigate('home'));
    document.getElementById('backHomeBtn')?.addEventListener('click', () => navigate('home'));
    document.getElementById('topProjectPill')?.addEventListener('click', () => navigate('projects'));
    document.getElementById('topAiStatusPill')?.addEventListener('click', () => navigate('team'));
    document.getElementById('inspectorToggleBtn')?.addEventListener('click', () => window.appUI.toggleInspector());
    document.getElementById('themeQuickBtn')?.addEventListener('click', cycleTheme);
    document.getElementById('settingsQuickBtn')?.addEventListener('click', () => navigate('settings'));

    document.getElementById('btnModeSimple')?.addEventListener('click', () => setUiMode('simple'));
    document.getElementById('btnModePro')?.addEventListener('click', () => setUiMode('pro'));

    document.getElementById('sidebarSearch')?.addEventListener('input', (e) => {
      state.sidebarQuery = e.target.value || '';
      renderSidebarLists();
    });

    // Drag-resizer for Right Detail Inspector
    const resizer = document.getElementById('inspectorResizer');
    if (resizer) {
      let dragging = false;
      resizer.addEventListener('mousedown', (e) => {
        dragging = true;
        resizer.classList.add('dragging');
        e.preventDefault();
      });
      window.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        const w = Math.min(640, Math.max(300, window.innerWidth - e.clientX));
        state.inspectorWidth = w;
        const panel = document.getElementById('rightInspector');
        if (panel) panel.style.width = `${w}px`;
      });
      window.addEventListener('mouseup', () => {
        if (!dragging) return;
        dragging = false;
        resizer.classList.remove('dragging');
        writeStorage(LS.rightWidth, state.inspectorWidth);
      });
    }

    // Close context menu and round popovers on outside click / scroll / Escape
    document.addEventListener('click', (e) => {
      const ctxRoot = document.getElementById('contextMenuRoot');
      if (ctxRoot && !ctxRoot.classList.contains('hidden') && !ctxRoot.contains(e.target)) {
        closeContextMenu();
      }
      if (state.roundPopoverOpen && !e.target.closest?.('.round-control-chip-wrap')) {
        state.roundPopoverOpen = null;
        renderCurrentPage();
      }
    });
    window.addEventListener('scroll', () => closeContextMenu(), true);

    // Keyboard shortcuts: Ctrl+N new task, Esc close modal / menu / popover
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        navigate('home');
      } else if (e.key === 'Escape') {
        closeContextMenu();
        if (state.roundPopoverOpen) {
          state.roundPopoverOpen = null;
          renderCurrentPage();
        }
        closeModal();
      }
    });

    // Follow System live OS theme listener
    if (window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (state.themePref === 'system') applyTheme('system', false);
      });
    }

    window.addEventListener('hashchange', handleRouteChange);
  }

  async function boot() {
    initStaticIconsAndListeners();
    applyTheme(state.themePref, false);
    if (typeof window.createWorkflowCanvasController === 'function') {
      window.workflowCanvas = window.createWorkflowCanvasController({
        api,
        getAgents: () => state.agents,
        getRoles: () => [
          { id: 'developer', label: '开发工程师' },
          { id: 'auditor', label: '代码审计员' },
          { id: 'architect', label: '架构师' },
          { id: 'coordinator', label: '统筹师' },
          { id: 'reviewer', label: '复审员' },
        ],
        toast: showToast,
        onSaved: async () => {
          await refreshStateSilent();
          renderCurrentPage();
        },
        onAgentsChanged: async () => {
          await refreshStateSilent();
          renderCurrentPage();
        },
        onUseInHome: (savedId) => {
          window.appUI.usePipelineInHome(savedId);
        },
      });
    }
    if (typeof window.createGroupChatController === 'function') {
      window.groupChatUI = window.createGroupChatController({
        api,
        getAgents: () => state.agents,
        getRooms: () => state.chatRooms,
        setRooms: (next) => {
          state.chatRooms = Array.isArray(next) ? next : [];
        },
        getVibePresets: () => state.chatVibePresets,
        toast: showToast,
        openModal,
        closeModal,
        onOpenFolder: (dirPath) => {
          void window.appUI.openLocalFolder(dirPath);
        },
        onNavBadgeUpdate: () => {
          renderChrome();
        },
      });
    }

    // Restore route on refresh (or default to #/home)
    if (!location.hash) {
      const saved = readStorage(LS.lastRoute, '#/home');
      location.hash = saved && saved.startsWith('#/') ? saved : '#/home';
    }
    state.route = parseHash();
    renderChrome();

    try {
      const snap = await api('/api/state');
      applySnapshot(snap);
    } catch (err) {
      showToast(`初始化连接失败：${err.message}`, 'error');
    }

    handleRouteChange();
    connectWs();
  }

  boot();
})();
