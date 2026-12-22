/* ==========================================================================
   AI Combazation — Original Offline Anime-Style AI Persona Avatars
   100% original crafted SVG illustrations (zero external URLs / zero downloads).
   Visual appearance only: never changes role, model, adapter, or dispatch.
   ========================================================================== */
(function () {
  'use strict';

  const PERSONA_META = {
    codex: {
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

  const uriCache = new Map();

  function escAttr(v) {
    return String(v ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function detectPersona(agent) {
    if (!agent) return 'generic';
    const hay = [
      agent.id,
      agent.name,
      agent.config?.cliPreset,
      agent.config?.apiFormat,
      agent.config?.model,
      agent.config?.cliModel,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (/claude|anthropic|sonnet|opus|haiku/.test(hay)) return 'claude';
    if (/gemini|hydrogen|google|antigravity/.test(hay)) return 'gemini';
    if (/deepseek|dsh|fish/.test(hay)) return 'deepseek';
    if (/codex|gpt|openai|astra/.test(hay)) return 'codex';
    return 'generic';
  }

  function getSvgDataUri(persona) {
    const key = PERSONA_META[persona] ? persona : 'generic';
    if (!uriCache.has(key)) {
      const compact = PERSONA_META[key].svg.replace(/\s+/g, ' ').trim();
      uriCache.set(key, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(compact)}`);
    }
    return uriCache.get(key);
  }

  function getAvatarSrc(agent) {
    if (agent && agent.avatarFile && agent.id) {
      const v = agent.avatarUpdatedAt || '1';
      return `/api/agents/${encodeURIComponent(agent.id)}/avatar?v=${encodeURIComponent(v)}`;
    }
    return getSvgDataUri(detectPersona(agent));
  }

  function getPersonaLabel(agentOrPersona) {
    const key = typeof agentOrPersona === 'string' ? agentOrPersona : detectPersona(agentOrPersona);
    return (PERSONA_META[key] || PERSONA_META.generic).label;
  }

  function renderAvatarHtml(agent, opts = {}) {
    const persona = detectPersona(agent);
    const size = Number(opts.size) || 32;
    const cls = opts.className ? ` ${opts.className}` : '';
    const src = getAvatarSrc(agent);
    const fallback = getSvgDataUri(persona);
    const alt = agent?.name || getPersonaLabel(persona);
    return `<span class="ai-avatar-wrap persona-${escAttr(persona)}${cls}" data-persona="${escAttr(persona)}" data-custom-avatar="${agent?.avatarFile ? '1' : '0'}" style="width:${size}px;height:${size}px;"><img class="ai-avatar-img" src="${escAttr(src)}" alt="${escAttr(alt)}" width="${size}" height="${size}" draggable="false" onerror="this.onerror=null;this.src='${escAttr(fallback)}';" /></span>`;
  }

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
    getSvgDataUri,
    getAvatarSrc,
    getPersonaLabel,
    renderAvatarHtml,
    verifyLocalImageFile,
  };
})();
