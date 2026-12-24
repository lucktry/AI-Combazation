/* ==========================================================================
   AI Combazation — Unified Offline AI Persona Avatars, Local Artwork Pack,
   Per-Character Face Framing, Full Portrait & Third-Party Attribution Viewer.
   Priority: 1) User Custom Upload  2) Optional Local Offline Artwork Pack
             3) Project Original Offline SVG Fallback (ordinary build / unknown)
   Visual appearance only: never changes role, model, adapter, or dispatch.
   ========================================================================== */
(function () {
  'use strict';

  const PERSONA_META = {
    gpt: {
      label: 'GPT / Codex 拟人',
      accent: '#34d399',
      bgA: '#0b2926',
      bgB: '#115e59',
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
        <defs>
          <linearGradient id="g-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0a2e2a"/><stop offset="100%" stop-color="#134e4a"/></linearGradient>
          <linearGradient id="g-hair" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#e6fff7"/><stop offset="55%" stop-color="#99f6e4"/><stop offset="100%" stop-color="#2dd4bf"/></linearGradient>
        </defs>
        <rect width="64" height="64" rx="16" fill="url(#g-bg)"/>
        <circle cx="52" cy="12" r="14" fill="#34d399" opacity="0.14"/>
        <path d="M13 64 C14 51 22 46 32 46 C42 46 50 51 51 64 Z" fill="#0f172a"/>
        <path d="M24 47 L32 55 L40 47 L37 64 L27 64 Z" fill="#1e293b"/>
        <path d="M24 47 L32 55 L40 47" fill="none" stroke="#34d399" stroke-width="1.8"/>
        <rect x="28" y="40" width="8" height="9" rx="3" fill="#fde4d2"/>
        <path d="M14 34 C13 18 20 10 32 10 C44 10 51 18 50 34 C50 43 46 49 43 51 L41 38 L23 38 L21 51 C18 49 14 43 14 34 Z" fill="url(#g-hair)"/>
        <ellipse cx="32" cy="31" rx="13.5" ry="13.5" fill="#fff0e5"/>
        <ellipse cx="23.5" cy="35" rx="2.6" ry="1.4" fill="#fda4af" opacity="0.5"/>
        <ellipse cx="40.5" cy="35" rx="2.6" ry="1.4" fill="#fda4af" opacity="0.5"/>
        <ellipse cx="26" cy="31.5" rx="2.6" ry="3.1" fill="#064e3b"/>
        <ellipse cx="38" cy="31.5" rx="2.6" ry="3.1" fill="#064e3b"/>
        <circle cx="26" cy="32" r="1.7" fill="#10b981"/>
        <circle cx="38" cy="32" r="1.7" fill="#10b981"/>
        <circle cx="25.2" cy="30.2" r="1" fill="#ffffff"/>
        <circle cx="37.2" cy="30.2" r="1" fill="#ffffff"/>
        <path d="M23 27.6 Q26 26.2 29 27.6" fill="none" stroke="#0f766e" stroke-width="1.2" stroke-linecap="round"/>
        <path d="M35 27.6 Q38 26.2 41 27.6" fill="none" stroke="#0f766e" stroke-width="1.2" stroke-linecap="round"/>
        <path d="M29.2 38.2 Q32 40.4 34.8 38.2" fill="none" stroke="#be6b5b" stroke-width="1.3" stroke-linecap="round"/>
        <path d="M16 26 C18 14 25 10 32 10 C40 10 47 15 48 26 C44 21 40 20 37 25 C35 20 31 20 29 26 C26 20 21 21 16 26 Z" fill="url(#g-hair)"/>
        <polygon points="44,17 47,19 47,22.5 44,24.5 41,22.5 41,19" fill="#10b981" stroke="#ecfdf5" stroke-width="1.1"/>
        <circle cx="44" cy="20.8" r="1.1" fill="#ecfdf5"/>
      </svg>`,
    },
    gemini: {
      label: 'Gemini 拟人',
      accent: '#60a5fa',
      bgA: '#17153b',
      bgB: '#312e81',
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
        <defs>
          <linearGradient id="m-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#17153b"/><stop offset="100%" stop-color="#3730a3"/></linearGradient>
          <linearGradient id="m-hair" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#93c5fd"/><stop offset="55%" stop-color="#6366f1"/><stop offset="100%" stop-color="#a855f7"/></linearGradient>
        </defs>
        <rect width="64" height="64" rx="16" fill="url(#m-bg)"/>
        <circle cx="14" cy="12" r="1.5" fill="#fde047" opacity="0.85"/>
        <circle cx="52" cy="15" r="1.2" fill="#38bdf8" opacity="0.9"/>
        <circle cx="49" cy="24" r="0.9" fill="#e9d5ff" opacity="0.8"/>
        <path d="M9 28 C5 39 7 50 13 54 C15 46 16 39 17 31 Z" fill="url(#m-hair)"/>
        <path d="M55 28 C59 39 57 50 51 54 C49 46 48 39 47 31 Z" fill="url(#m-hair)"/>
        <circle cx="15" cy="26" r="3.2" fill="#38bdf8"/>
        <circle cx="49" cy="26" r="3.2" fill="#c084fc"/>
        <path d="M14 64 C15 51 23 46 32 46 C41 46 49 51 50 64 Z" fill="#f8fafc"/>
        <path d="M21 48 L32 58 L43 48 L47 56 L32 64 L17 56 Z" fill="#4f46e5"/>
        <path d="M32 54 L33.5 57 L36.5 58.5 L33.5 60 L32 63 L30.5 60 L27.5 58.5 L30.5 57 Z" fill="#fde047"/>
        <rect x="28" y="40" width="8" height="9" rx="3" fill="#fde6d8"/>
        <path d="M16 32 C16 17 22 10 32 10 C42 10 48 17 48 32 C48 40 44 45 40 46 L24 46 C20 45 16 40 16 32 Z" fill="url(#m-hair)"/>
        <ellipse cx="32" cy="31" rx="13.2" ry="13.2" fill="#fff2ea"/>
        <ellipse cx="23.5" cy="35" rx="2.7" ry="1.4" fill="#f472b6" opacity="0.45"/>
        <ellipse cx="40.5" cy="35" rx="2.7" ry="1.4" fill="#f472b6" opacity="0.45"/>
        <ellipse cx="26" cy="31.3" rx="2.7" ry="3.2" fill="#1e3a8a"/>
        <ellipse cx="38" cy="31.3" rx="2.7" ry="3.2" fill="#4c1d95"/>
        <circle cx="26" cy="32" r="1.8" fill="#38bdf8"/>
        <circle cx="38" cy="32" r="1.8" fill="#c084fc"/>
        <circle cx="25.1" cy="29.9" r="1.05" fill="#ffffff"/>
        <circle cx="37.1" cy="29.9" r="1.05" fill="#ffffff"/>
        <circle cx="27.1" cy="33" r="0.55" fill="#ffffff"/>
        <circle cx="39.1" cy="33" r="0.55" fill="#ffffff"/>
        <path d="M29.4 37.8 Q32 40.5 34.6 37.8" fill="none" stroke="#c06c64" stroke-width="1.35" stroke-linecap="round"/>
        <path d="M17 27 C19 14 25 10 32 10 C39 10 45 14 47 27 C43 21 38 20 35 26 C33 19 31 19 29 26 C26 20 21 21 17 27 Z" fill="url(#m-hair)"/>
        <path d="M21 16 L22.6 19.6 L26.2 21.2 L22.6 22.8 L21 26.4 L19.4 22.8 L15.8 21.2 L19.4 19.6 Z" fill="#fde047" stroke="#ffffff" stroke-width="0.7"/>
      </svg>`,
    },
    claude: {
      label: 'Claude 拟人',
      accent: '#fb923c',
      bgA: '#3b1f14',
      bgB: '#7c2d12',
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
        <defs>
          <linearGradient id="c-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3a1e14"/><stop offset="100%" stop-color="#7c3a1d"/></linearGradient>
          <linearGradient id="c-hair" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fed7aa"/><stop offset="50%" stop-color="#ea8c4c"/><stop offset="100%" stop-color="#9a3412"/></linearGradient>
        </defs>
        <rect width="64" height="64" rx="16" fill="url(#c-bg)"/>
        <circle cx="52" cy="14" r="14" fill="#fb923c" opacity="0.16"/>
        <path d="M13 64 C14 51 22 46 32 46 C42 46 50 51 51 64 Z" fill="#fff7ed"/>
        <path d="M20 48 Q32 56 44 48 L47 64 L17 64 Z" fill="#c2410c"/>
        <path d="M22 48 Q32 55 42 48" fill="none" stroke="#fed7aa" stroke-width="2.2" stroke-linecap="round"/>
        <rect x="28" y="40" width="8" height="9" rx="3" fill="#fde4d0"/>
        <path d="M12 36 C12 18 20 9 32 9 C44 9 52 18 52 36 C52 46 47 52 42 54 L41 37 L23 37 L22 54 C17 52 12 46 12 36 Z" fill="url(#c-hair)"/>
        <ellipse cx="32" cy="31" rx="13.2" ry="13.2" fill="#fff3e8"/>
        <ellipse cx="23.5" cy="35" rx="2.7" ry="1.4" fill="#fb7185" opacity="0.42"/>
        <ellipse cx="40.5" cy="35" rx="2.7" ry="1.4" fill="#fb7185" opacity="0.42"/>
        <ellipse cx="26" cy="31.5" rx="2.6" ry="3" fill="#7c2d12"/>
        <ellipse cx="38" cy="31.5" rx="2.6" ry="3" fill="#7c2d12"/>
        <circle cx="26" cy="32.1" r="1.7" fill="#f59e0b"/>
        <circle cx="38" cy="32.1" r="1.7" fill="#f59e0b"/>
        <circle cx="25.2" cy="30.2" r="1" fill="#ffffff"/>
        <circle cx="37.2" cy="30.2" r="1" fill="#ffffff"/>
        <path d="M29.4 38.2 Q32 40.3 34.6 38.2" fill="none" stroke="#b45345" stroke-width="1.3" stroke-linecap="round"/>
        <path d="M16 27 C18 14 25 10 32 10 C39 10 46 14 48 27 C44 21 39 20 36 25 C34 19 30 19 28 25 C25 20 20 21 16 27 Z" fill="url(#c-hair)"/>
        <circle cx="44.5" cy="20" r="3.4" fill="#fef3c7" stroke="#ea580c" stroke-width="1.2"/>
        <circle cx="44.5" cy="20" r="1.2" fill="#ea580c"/>
      </svg>`,
    },
    deepseek: {
      label: 'DeepSeek 拟人',
      accent: '#22d3ee',
      bgA: '#082f49',
      bgB: '#0e7490',
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
        <defs>
          <linearGradient id="d-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#082f49"/><stop offset="100%" stop-color="#0e7490"/></linearGradient>
          <linearGradient id="d-hair" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="45%" stop-color="#1d4ed8"/><stop offset="100%" stop-color="#1e1b4b"/></linearGradient>
        </defs>
        <rect width="64" height="64" rx="16" fill="url(#d-bg)"/>
        <path d="M4 54 Q18 48 32 54 T60 54 L60 64 L4 64 Z" fill="#22d3ee" opacity="0.14"/>
        <path d="M13 64 C14 51 22 46 32 46 C42 46 50 51 51 64 Z" fill="#0f172a"/>
        <path d="M23 47 L32 56 L41 47" fill="none" stroke="#22d3ee" stroke-width="2" stroke-linecap="round"/>
        <rect x="28" y="40" width="8" height="9" rx="3" fill="#fde6da"/>
        <path d="M12 36 C12 17 20 9 32 9 C44 9 52 17 52 36 L50 56 L42 54 L41 37 L23 37 L22 54 L14 56 Z" fill="url(#d-hair)"/>
        <path d="M15 34 L18 52 L21 51 L19 35 Z" fill="#22d3ee" opacity="0.55"/>
        <path d="M49 34 L46 52 L43 51 L45 35 Z" fill="#22d3ee" opacity="0.55"/>
        <ellipse cx="32" cy="31" rx="13.2" ry="13.2" fill="#fff2ec"/>
        <ellipse cx="23.5" cy="35" rx="2.5" ry="1.3" fill="#f472b6" opacity="0.4"/>
        <ellipse cx="40.5" cy="35" rx="2.5" ry="1.3" fill="#f472b6" opacity="0.4"/>
        <ellipse cx="26" cy="31.5" rx="2.6" ry="3" fill="#0c4a6e"/>
        <ellipse cx="38" cy="31.5" rx="2.6" ry="3" fill="#0c4a6e"/>
        <circle cx="26" cy="32" r="1.7" fill="#22d3ee"/>
        <circle cx="38" cy="32" r="1.7" fill="#22d3ee"/>
        <circle cx="25.2" cy="30.2" r="1" fill="#ffffff"/>
        <circle cx="37.2" cy="30.2" r="1" fill="#ffffff"/>
        <path d="M29.5 38.3 Q32 39.8 34.5 38.3" fill="none" stroke="#b96d66" stroke-width="1.3" stroke-linecap="round"/>
        <path d="M16 27 C18 14 25 10 32 10 C39 10 46 14 48 27 C44 21 39 20 36 25 C34 20 30 20 28 25 C25 20 20 21 16 27 Z" fill="url(#d-hair)"/>
        <path d="M18 19 Q22 15 26 19 Q22 22 18 19 Z" fill="#67e8f9" stroke="#ffffff" stroke-width="0.8"/>
      </svg>`,
    },
    generic: {
      label: '通用 AI 拟人',
      accent: '#a78bfa',
      bgA: '#1e293b',
      bgB: '#475569',
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
        <defs>
          <linearGradient id="x-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1e293b"/><stop offset="100%" stop-color="#4338ca"/></linearGradient>
          <linearGradient id="x-hair" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ede9fe"/><stop offset="55%" stop-color="#c4b5fd"/><stop offset="100%" stop-color="#7c3aed"/></linearGradient>
        </defs>
        <rect width="64" height="64" rx="16" fill="url(#x-bg)"/>
        <path d="M13 64 C14 51 22 46 32 46 C42 46 50 51 51 64 Z" fill="#334155"/>
        <path d="M24 47 L32 55 L40 47" fill="none" stroke="#c4b5fd" stroke-width="1.8"/>
        <rect x="28" y="40" width="8" height="9" rx="3" fill="#fde6d8"/>
        <path d="M14 34 C14 18 21 10 32 10 C43 10 50 18 50 34 C50 43 45 49 41 51 L40 37 L24 37 L23 51 C19 49 14 43 14 34 Z" fill="url(#x-hair)"/>
        <ellipse cx="32" cy="31" rx="13.2" ry="13.2" fill="#fff2ea"/>
        <ellipse cx="23.5" cy="35" rx="2.5" ry="1.3" fill="#f472b6" opacity="0.42"/>
        <ellipse cx="40.5" cy="35" rx="2.5" ry="1.3" fill="#f472b6" opacity="0.42"/>
        <ellipse cx="26" cy="31.5" rx="2.6" ry="3" fill="#3b0764"/>
        <ellipse cx="38" cy="31.5" rx="2.6" ry="3" fill="#3b0764"/>
        <circle cx="26" cy="32" r="1.7" fill="#a78bfa"/>
        <circle cx="38" cy="32" r="1.7" fill="#a78bfa"/>
        <circle cx="25.2" cy="30.2" r="1" fill="#ffffff"/>
        <circle cx="37.2" cy="30.2" r="1" fill="#ffffff"/>
        <path d="M29.4 38.2 Q32 40.3 34.6 38.2" fill="none" stroke="#be6b5b" stroke-width="1.3" stroke-linecap="round"/>
        <path d="M16 27 C18 14 25 10 32 10 C39 10 46 14 48 27 C44 21 39 20 36 25 C34 20 30 20 28 25 C25 20 20 21 16 27 Z" fill="url(#x-hair)"/>
        <polygon points="44,18 47,21 44,24 41,21" fill="#e9d5ff" stroke="#7c3aed" stroke-width="1"/>
      </svg>`,
    },
  };

  // Extended persona labels for all 11 vendors (unknown/non-pack falls back to original SVG)
  const EXTENDED_LABELS = {
    gpt: 'GPT / Codex 娘',
    codex: 'GPT / Codex 娘',
    gemini: 'Gemini 娘',
    claude: 'Claude 娘',
    deepseek: 'DeepSeek 娘',
    glm: 'GLM 娘',
    grok: 'Grok 娘',
    kimi: 'Kimi 娘',
    llama: 'Llama 娘',
    minimax: 'MiniMax 娘',
    qwen: 'Qwen 娘',
    seed: 'Seed / 豆包娘',
    generic: '通用 AI 拟人',
  };

  // Per-character CSS face framing for the 11 full-body artworks so avatars focus cleanly on faces
  const FACE_FRAMING = {
    gpt: { pos: '49% 11%', origin: '49% 16%', scale: 1.75 },
    gemini: { pos: '50% 12%', origin: '50% 18%', scale: 1.65 },
    claude: { pos: '50% 6%', origin: '50% 12%', scale: 1.9 },
    deepseek: { pos: '49% 10%', origin: '49% 16%', scale: 1.7 },
    glm: { pos: '51% 10%', origin: '51% 16%', scale: 1.85 },
    grok: { pos: '57% 17%', origin: '57% 23%', scale: 1.85 },
    kimi: { pos: '51% 10%', origin: '51% 16%', scale: 1.85 },
    llama: { pos: '49% 13%', origin: '49% 13%', scale: 2.85 },
    minimax: { pos: '48% 12%', origin: '48% 12%', scale: 2.75 },
    qwen: { pos: '51% 10%', origin: '51% 16%', scale: 1.8 },
    seed: { pos: '49% 9%', origin: '49% 15%', scale: 1.85 },
  };

  const uriCache = new Map();
  let hoverTimer = null;

  function getPackManifest() {
    const raw = window.__AI_GIRLS_PACK__;
    if (raw && typeof raw === 'object') return raw;
    return {
      enabled: false,
      count: 0,
      disclaimer: '当前为普通离线构建，未内嵌第三方实图素材，默认使用项目原创离线 SVG 拟人头像。',
      noticesHeader: '',
      items: [],
    };
  }

  function getPackItem(key) {
    const norm = key === 'codex' ? 'gpt' : key;
    const manifest = getPackManifest();
    if (!manifest.enabled || !Array.isArray(manifest.items)) return null;
    return manifest.items.find((it) => it && it.key === norm) || null;
  }

  function escHtml(v) {
    return String(v ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function detectPersona(agent) {
    if (!agent) return 'generic';
    const apiFormatHint =
      agent.config?.apiFormat &&
      agent.config.apiFormat !== 'openai' &&
      agent.config.apiFormat !== 'ollama'
        ? agent.config.apiFormat
        : '';
    const hay = [
      agent.id,
      agent.name,
      agent.config?.cliPreset,
      apiFormatHint,
      agent.config?.model,
      agent.config?.cliModel,
      agent.config?.modelDisplayName,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (/claude|anthropic|sonnet|opus|haiku/.test(hay)) return 'claude';
    if (/gemini|hydrogen|google|antigravity/.test(hay)) return 'gemini';
    if (/deepseek|dsh|whale|鲸|大肥鱼|fish/.test(hay)) return 'deepseek';
    if (/codex|gpt|openai|chatgpt|astra|\bo1\b|\bo3\b|\bo4\b/.test(hay)) return 'gpt';
    if (/\bglm\b|zhipu|chatglm|智谱|bigmodel/.test(hay)) return 'glm';
    if (/grok|\bxai\b/.test(hay)) return 'grok';
    if (/kimi|moonshot|月之暗面/.test(hay)) return 'kimi';
    if (/llama|meta-llama/.test(hay)) return 'llama';
    if (/minimax|abab|海螺/.test(hay)) return 'minimax';
    if (/qwen|tongyi|通义|千问|dashscope/.test(hay)) return 'qwen';
    if (/\bseed\b|doubao|豆包|bytedance|volc|火山/.test(hay)) return 'seed';
    return 'generic';
  }

  function getSvgDataUri(persona) {
    const norm = persona === 'codex' ? 'gpt' : persona;
    const key = PERSONA_META[norm] ? norm : 'generic';
    if (!uriCache.has(key)) {
      const compact = PERSONA_META[key].svg.replace(/\s+/g, ' ').trim();
      uriCache.set(key, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(compact)}`);
    }
    return uriCache.get(key);
  }

  function getAvatarInfo(agent) {
    const persona = detectPersona(agent);
    const svgFallback = getSvgDataUri(persona);
    if (agent && agent.avatarFile && agent.id) {
      const v = agent.avatarUpdatedAt || '1';
      const url = `/api/agents/${encodeURIComponent(agent.id)}/avatar?v=${encodeURIComponent(v)}`;
      return {
        source: 'custom',
        persona,
        src: url,
        fullSrc: url,
        fallback: svgFallback,
        packItem: null,
        framing: null,
      };
    }
    const packItem = getPackItem(persona);
    if (packItem) {
      return {
        source: 'pack',
        persona,
        src: packItem.url,
        fullSrc: packItem.url,
        fallback: svgFallback,
        packItem,
        framing: FACE_FRAMING[persona] || { pos: '50% 12%', origin: '50% 16%', scale: 1.75 },
      };
    }
    return {
      source: 'svg',
      persona,
      src: svgFallback,
      fullSrc: svgFallback,
      fallback: svgFallback,
      packItem: null,
      framing: null,
    };
  }

  function getAvatarSrc(agent) {
    return getAvatarInfo(agent).src;
  }

  function getPersonaLabel(agentOrPersona) {
    const key = typeof agentOrPersona === 'string' ? agentOrPersona : detectPersona(agentOrPersona);
    const pack = getPackItem(key);
    if (pack) return `${pack.displayName}（本地实图）`;
    return EXTENDED_LABELS[key] || PERSONA_META.generic.label;
  }

  function renderAvatarHtml(agent, opts = {}) {
    const info = getAvatarInfo(agent);
    const size = Number(opts.size) || 32;
    const cls = opts.className ? ` ${opts.className}` : '';
    const alt = agent?.name || EXTENDED_LABELS[info.persona] || 'AI 成员';
    const isPack = info.source === 'pack';
    const isCustom = info.source === 'custom';
    const imgCls = isPack ? 'ai-avatar-img ai-avatar-pack-img' : 'ai-avatar-img';
    const imgStyle = isPack && info.framing
      ? `style="--ai-obj-pos:${info.framing.pos};--ai-origin:${info.framing.origin};--ai-scale:${info.framing.scale};"`
      : '';
    const clickAttr = opts.interactive
      ? `onclick="event.stopPropagation();window.aiAvatars.openPortraitFromEl(this)" role="button" tabindex="0"`
      : '';
    const interactiveCls = opts.interactive ? ' ai-avatar-clickable' : '';
    const titleTip = isPack
      ? `${alt} · 点击头像查看完整立绘与署名`
      : isCustom
        ? `${alt} · 用户自定义头像（点击查看大图）`
        : `${alt} · 原创离线拟人头像`;

    return `<span class="ai-avatar-wrap persona-${escHtml(info.persona)}${cls}${interactiveCls}" data-persona="${escHtml(info.persona)}" data-avatar-source="${escHtml(info.source)}" data-custom-avatar="${isCustom ? '1' : '0'}" data-pack-key="${escHtml(info.packItem?.key || '')}" data-portrait-name="${escHtml(alt)}" data-portrait-src="${escHtml(info.fullSrc)}" data-portrait-key="${escHtml(info.persona)}" title="${escHtml(titleTip)}" style="width:${size}px;height:${size}px;" ${clickAttr}><img class="${imgCls}" ${imgStyle} src="${escHtml(info.src)}" alt="${escHtml(alt)}" width="${size}" height="${size}" draggable="false" onerror="this.onerror=null;this.classList.remove('ai-avatar-pack-img');this.style.removeProperty('--ai-scale');this.src='${escHtml(info.fallback)}';" /></span>`;
  }

  function hideHoverPreview() {
    clearTimeout(hoverTimer);
    hoverTimer = null;
    document.getElementById('aiAvatarHoverCard')?.remove();
  }

  function showHoverPreviewForEl(el) {
    if (!el || window.__aiAvatarSuppressHover) return;
    if (document.getElementById('aiPortraitModal') || document.getElementById('aiNoticesModal')) return;
    const src = el.dataset.portraitSrc || el.querySelector('img')?.getAttribute('src');
    const source = el.dataset.avatarSource || 'svg';
    const packKey = el.dataset.packKey || '';
    const name = el.dataset.portraitName || 'AI 成员';
    if (!src) return;
    const packItem = packKey ? getPackItem(packKey) : null;
    const r = el.getBoundingClientRect();

    let card = document.getElementById('aiAvatarHoverCard');
    if (!card) {
      card = document.createElement('div');
      card.id = 'aiAvatarHoverCard';
      card.className = 'ai-avatar-hover-card';
      document.body.appendChild(card);
    }

    const creatorsText = packItem?.creators?.length ? packItem.creators.join('；') : '';
    const subText =
      source === 'pack' && creatorsText
        ? `署名：${creatorsText}`
        : source === 'custom'
          ? '用户本地自定义头像'
          : '项目原创离线 SVG 拟人头像';

    card.innerHTML = `
      <div class="ai-hover-img-box">
        <img src="${escHtml(src)}" alt="${escHtml(name)}" draggable="false" />
      </div>
      <div class="ai-hover-meta">
        <strong class="truncate">${escHtml(name)}</strong>
        <div class="ai-hover-sub">${escHtml(subText)}</div>
        <div class="ai-hover-tip">点头像看完整立绘与署名</div>
      </div>
    `;

    const cardW = 196;
    const cardH = 276;
    let left = r.right + 12;
    if (left + cardW > window.innerWidth - 12) {
      left = Math.max(12, r.left - cardW - 12);
    }
    let top = r.top - 10;
    if (top + cardH > window.innerHeight - 12) {
      top = Math.max(12, window.innerHeight - cardH - 12);
    }
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function closePortraitModal() {
    document.getElementById('aiPortraitModal')?.remove();
  }

  function closeNoticesModal() {
    document.getElementById('aiNoticesModal')?.remove();
  }

  function formatLicenseLine(item) {
    if (!item) return '';
    const parts = [];
    if (item.licenseIdentifier) parts.push(item.licenseIdentifier);
    if (item.licenseStatus) parts.push(item.licenseStatus);
    return parts.join(' / ') || '见原作者声明';
  }

  function openPortraitModal(opts = {}) {
    hideHoverPreview();
    closePortraitModal();
    const persona = opts.persona || 'generic';
    const source = opts.source || (getPackItem(persona) ? 'pack' : 'svg');
    const packItem = source === 'pack' ? getPackItem(opts.packKey || persona) : null;
    const src = opts.src || packItem?.url || getSvgDataUri(persona);
    const name = opts.name || packItem?.displayName || EXTENDED_LABELS[persona] || 'AI 成员';

    const sourceBadge =
      source === 'custom'
        ? '<span class="badge badge-primary">用户本地自定义头像</span>'
        : source === 'pack'
          ? '<span class="badge badge-success">本地离线实图立绘（非 MIT）</span>'
          : '<span class="badge badge-muted">项目原创离线 SVG 头像</span>';

    let creditHtml = '';
    if (packItem) {
      creditHtml = `
        <div class="ai-portrait-credits">
          <div class="ai-credit-row"><span class="ai-credit-k">角色与图目</span><span class="ai-credit-v">${escHtml(packItem.displayName)} · ${escHtml(packItem.title || packItem.previewPath)}</span></div>
          <div class="ai-credit-row"><span class="ai-credit-k">作者署名</span><span class="ai-credit-v"><strong>${escHtml((packItem.creators || []).join('；'))}</strong></span></div>
          <div class="ai-credit-row"><span class="ai-credit-k">许可协议</span><span class="ai-credit-v mono">${escHtml(formatLicenseLine(packItem))}</span></div>
          ${packItem.licenseNote ? `<div class="ai-credit-row"><span class="ai-credit-k">许可说明</span><span class="ai-credit-v">${escHtml(packItem.licenseNote)}</span></div>` : ''}
          <div class="ai-credit-row"><span class="ai-credit-k">作品来源</span><span class="ai-credit-v mono" style="word-break:break-all;">${escHtml(packItem.sourceUrl || '—')}</span></div>
          ${packItem.licenseEvidenceUrl ? `<div class="ai-credit-row"><span class="ai-credit-k">许可声明</span><span class="ai-credit-v mono" style="word-break:break-all;">${escHtml(packItem.licenseEvidenceUrl)}</span></div>` : ''}
          <div class="ai-credit-row"><span class="ai-credit-k">上游供应方</span><span class="ai-credit-v mono">${escHtml(packItem.supplier || '—')} @ ${escHtml((packItem.supplierTreeSha || '').slice(0, 12) || '—')}</span></div>
          <div class="ai-credit-row"><span class="ai-credit-k">预览 SHA-256</span><span class="ai-credit-v mono" style="word-break:break-all;">${escHtml(packItem.sha256)}</span></div>
          ${packItem.originalSha256 ? `<div class="ai-credit-row"><span class="ai-credit-k">原图 SHA-256</span><span class="ai-credit-v mono" style="word-break:break-all;">${escHtml(packItem.originalSha256)}</span></div>` : ''}
          <div class="ai-credit-note">第三方图像保留原始字节与原作者条款，仅限本地离线自用，不按项目 MIT 许可处理。</div>
        </div>
      `;
    } else if (source === 'custom') {
      creditHtml = `<div class="ai-portrait-credits"><div class="ai-credit-note">当前显示的是用户从本机上传的自定义头像，仅保存在本地数据目录，不会上传或跨工作流传递。</div></div>`;
    } else {
      creditHtml = `<div class="ai-portrait-credits"><div class="ai-credit-note">当前使用项目内置原创离线 SVG 拟人头像（未命中或未内嵌第三方实图素材时自动兜底）。</div></div>`;
    }

    const modal = document.createElement('div');
    modal.id = 'aiPortraitModal';
    modal.className = 'ai-portrait-modal-backdrop';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `
      <div class="ai-portrait-modal-card" onclick="event.stopPropagation()">
        <div class="ai-portrait-modal-head">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;">
            <strong class="truncate" style="font-size:15px;">${escHtml(name)}</strong>
            ${sourceBadge}
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="btn btn-secondary btn-xs" onclick="window.aiAvatars.openNoticesModal()">全部素材署名</button>
            <button type="button" class="btn btn-ghost btn-xs" onclick="window.aiAvatars.closePortraitModal()" aria-label="关闭">✕</button>
          </div>
        </div>
        <div class="ai-portrait-modal-body">
          <div class="ai-portrait-full-stage">
            <img class="ai-portrait-full-img" src="${escHtml(src)}" alt="${escHtml(name)}" draggable="false" />
          </div>
          ${creditHtml}
        </div>
      </div>
    `;
    modal.addEventListener('click', () => closePortraitModal());
    document.body.appendChild(modal);
  }

  function openPortraitFromEl(el) {
    if (!el) return;
    openPortraitModal({
      name: el.dataset.portraitName || '',
      src: el.dataset.portraitSrc || el.querySelector('img')?.getAttribute('src') || '',
      source: el.dataset.avatarSource || 'svg',
      persona: el.dataset.portraitKey || el.dataset.persona || 'generic',
      packKey: el.dataset.packKey || '',
    });
  }

  function getPersonasManifest() {
    const raw = window.__AI_GIRLS_PERSONAS__;
    if (raw && typeof raw === 'object') return raw;
    return {
      enabled: false,
      count: 0,
      attribution: 'HABAI182 / AI Girls Atlas',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      scopeNote: '当前为无图集普通构建，未内嵌 AI 娘人设资料，不影响正常使用。',
      adaptationNote: '',
      items: [],
    };
  }

  function detectPersonaNullable(agent) {
    const p = detectPersona(agent);
    return p === 'generic' ? null : p;
  }

  function resolvePersonaPreview(agent) {
    const manifest = getPersonasManifest();
    const rawMode = agent?.personaMode;
    const mode = rawMode === 'manual' || rawMode === 'off' ? rawMode : 'auto';
    const rawId = String(agent?.personaId || '').trim().toLowerCase();
    const reqId = rawId === 'codex' ? 'gpt' : rawId;
    if (mode === 'off') {
      return { mode: 'off', resolvedKey: null, matchedBy: 'off', profile: null, manifest };
    }
    const key = mode === 'manual' ? reqId : detectPersonaNullable(agent);
    if (!key) {
      return { mode, resolvedKey: null, matchedBy: 'none', profile: null, manifest };
    }
    const profile =
      manifest.enabled && Array.isArray(manifest.items)
        ? manifest.items.find((it) => it && it.key === key) || null
        : null;
    return {
      mode,
      resolvedKey: profile ? profile.key : key,
      matchedBy: profile ? mode : 'unavailable',
      profile,
      manifest,
    };
  }

  function openNoticesModal() {
    hideHoverPreview();
    closeNoticesModal();
    const manifest = getPackManifest();
    const items = Array.isArray(manifest.items) ? manifest.items : [];

    const listHtml = items.length
      ? `<div class="ai-notices-list">
          ${items
            .map(
              (it) => `
            <div class="ai-notice-item" data-notice-key="${escHtml(it.key)}">
              <div class="ai-notice-thumb" onclick="window.aiAvatars.openPortraitModal({ name: '${escHtml(it.displayName)}', src: '${escHtml(it.url)}', source: 'pack', persona: '${escHtml(it.key)}', packKey: '${escHtml(it.key)}' })" title="点击查看完整立绘">
                <img class="ai-avatar-img ai-avatar-pack-img" style="--ai-obj-pos:${(FACE_FRAMING[it.key] || {}).pos || '50% 12%'};--ai-origin:${(FACE_FRAMING[it.key] || {}).origin || '50% 16%'};--ai-scale:${(FACE_FRAMING[it.key] || {}).scale || 1.75};" src="${escHtml(it.url)}" alt="${escHtml(it.displayName)}" draggable="false" />
              </div>
              <div class="ai-notice-body">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong>${escHtml(it.displayName)}</strong>
                  <span class="badge badge-muted mono">${escHtml(it.previewPath)}</span>
                  <span class="badge badge-muted mono">${escHtml(formatLicenseLine(it))}</span>
                </div>
                <div class="ai-notice-line"><strong>署名：</strong>${escHtml((it.creators || []).join('；'))}</div>
                <div class="ai-notice-line"><strong>来源：</strong><span class="mono">${escHtml(it.sourceUrl)}</span> · 供应方 <span class="mono">${escHtml(it.supplier)}</span> (${escHtml((it.supplierTreeSha || '').slice(0, 10))})</div>
                <div class="ai-notice-line"><strong>SHA-256：</strong><span class="mono">${escHtml(it.sha256)}</span></div>
                ${it.licenseNote ? `<div class="ai-notice-line muted">${escHtml(it.licenseNote)}</div>` : ''}
              </div>
            </div>
          `
            )
            .join('')}
        </div>`
      : `<div class="ai-credit-note" style="padding:16px;">${escHtml(manifest.disclaimer)}</div>`;

    const modal = document.createElement('div');
    modal.id = 'aiNoticesModal';
    modal.className = 'ai-portrait-modal-backdrop';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `
      <div class="ai-portrait-modal-card ai-notices-modal-card" onclick="event.stopPropagation()">
        <div class="ai-portrait-modal-head">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;">
            <strong style="font-size:15px;">AI 拟人立绘素材署名与第三方许可</strong>
            <span class="badge ${manifest.enabled ? 'badge-success' : 'badge-muted'}">${manifest.enabled ? `已内嵌 ${items.length} 张本地实图` : '普通构建（原创 SVG）'}</span>
          </div>
          <button type="button" class="btn btn-ghost btn-xs" onclick="window.aiAvatars.closeNoticesModal()" aria-label="关闭">✕</button>
        </div>
        <div class="ai-notices-disclaimer">
          ${escHtml(manifest.disclaimer)}
          ${manifest.noticesHeader ? `<div class="muted" style="margin-top:4px;font-size:11.5px;white-space:pre-line;">${escHtml(manifest.noticesHeader)}</div>` : ''}
        </div>
        ${(() => {
          const pm = getPersonasManifest();
          return `
            <div class="ai-notices-disclaimer" style="margin-top:8px;border-color:rgba(59,130,246,0.35);">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
                <strong>AI 娘人设资料署名与许可</strong>
                <span class="badge ${pm.enabled ? 'badge-primary' : 'badge-muted'}">${pm.enabled ? `已内嵌 ${pm.count} 位人设` : '普通构建（未内嵌）'}</span>
              </div>
              <div class="muted" style="font-size:12px;line-height:1.55;">
                署名：<strong>${escHtml(pm.attribution || 'HABAI182 / AI Girls Atlas')}</strong> · 许可：<strong>${escHtml(pm.license || 'CC BY 4.0')}</strong>（<a href="${escHtml(pm.licenseUrl || 'https://creativecommons.org/licenses/by/4.0/')}" target="_blank" rel="noopener">${escHtml(pm.licenseUrl || 'https://creativecommons.org/licenses/by/4.0/')}</a>）<br />
                ${escHtml(pm.scopeNote || '')}${pm.adaptationNote ? `<br />改编说明：${escHtml(pm.adaptationNote)}` : ''}
              </div>
            </div>
          `;
        })()}
        ${listHtml}
      </div>
    `;
    modal.addEventListener('click', () => closeNoticesModal());
    document.body.appendChild(modal);
  }

  // Global non-blocking hover preview & Esc close for portrait/notices modals
  document.addEventListener('mouseover', (ev) => {
    if (window.__aiAvatarSuppressHover) return;
    const wrap = ev.target?.closest?.('.ai-avatar-wrap');
    if (!wrap) return;
    if (ev.relatedTarget && wrap.contains(ev.relatedTarget)) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => showHoverPreviewForEl(wrap), 220);
  });

  document.addEventListener('mouseout', (ev) => {
    const wrap = ev.target?.closest?.('.ai-avatar-wrap');
    if (!wrap) return;
    if (ev.relatedTarget && wrap.contains(ev.relatedTarget)) return;
    hideHoverPreview();
  });

  document.addEventListener('mousedown', () => {
    hideHoverPreview();
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      if (document.getElementById('aiNoticesModal')) closeNoticesModal();
      else if (document.getElementById('aiPortraitModal')) closePortraitModal();
    }
  });

  async function verifyLocalImageFile(file) {
    if (!file || file.size <= 0) {
      throw new Error('头像文件为空');
    }
    if (file.size > 512 * 1024) {
      throw new Error('头像图片不能超过 512 KB');
    }
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(file);
      try {
        if (!bmp.width || !bmp.height || bmp.width > 4096 || bmp.height > 4096) {
          throw new Error('图片尺寸不合法（须为 1–4096 px）');
        }
      } finally {
        bmp.close?.();
      }
      return true;
    }
    const url = URL.createObjectURL(file);
    try {
      await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          if (img.naturalWidth > 0 && img.naturalHeight > 0 && img.naturalWidth <= 4096 && img.naturalHeight <= 4096) {
            resolve();
          } else {
            reject(new Error('图片尺寸不合法'));
          }
        };
        img.onerror = () => reject(new Error('图片无法解码，请选择完整的 PNG/JPEG/WebP 图片'));
        img.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
    return true;
  }

  window.aiAvatars = {
    detectPersona,
    getPackManifest,
    getPackItem,
    getPersonasManifest,
    resolvePersonaPreview,
    getSvgDataUri,
    getAvatarInfo,
    getAvatarSrc,
    getPersonaLabel,
    renderAvatarHtml,
    openPortraitModal,
    openPortraitFromEl,
    closePortraitModal,
    openNoticesModal,
    closeNoticesModal,
    hideHoverPreview,
    verifyLocalImageFile,
    FACE_FRAMING,
  };
})();
