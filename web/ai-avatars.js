/* ==========================================================================
   AI Combazation — Unified Offline AI Persona Avatars, Local Artwork Pack,
   Per-Character Face Framing, Full Portrait & Third-Party Attribution Viewer.
   Priority: 1) User Custom Upload  2) Local Offline Artwork Pack
             3) Neutral Text Placeholder (no default cartoon SVG avatars or fallbacks)
   Visual appearance only: never changes role, model, adapter, or dispatch.
   ========================================================================== */
(function () {
  'use strict';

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
    generic: '未匹配角色',
  };

  const IDENTITY_LABELS = {
    gpt: 'GPT 娘',
    gemini: 'Gemini 娘',
    claude: 'Claude 娘',
    deepseek: 'DeepSeek 娘',
    glm: 'GLM 娘',
    grok: 'Grok 娘',
    kimi: 'Kimi 娘',
    llama: 'Llama 娘',
    minimax: 'MiniMax 娘',
    qwen: 'Qwen 娘',
    seed: 'Seed 娘',
  };

  function getIdentityLabel(key) {
    if (!key) return null;
    const norm = key === 'codex' ? 'gpt' : String(key).trim().toLowerCase();
    return IDENTITY_LABELS[norm] || null;
  }

  function getOwnIdentityOption(agent) {
    const key = detectPersona(agent);
    if (!key || key === 'generic') return null;
    const label = getIdentityLabel(key);
    return label ? { key, label } : null;
  }

  function getGroupChatIdentityLabel(agent) {
    const key = detectPersona(agent);
    if (!key || key === 'generic') return '群成员';
    return getIdentityLabel(key) || '群成员';
  }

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

  let hoverTimer = null;

  function getPackManifest() {
    const raw = window.__AI_GIRLS_PACK__;
    if (raw && typeof raw === 'object') return raw;
    return {
      enabled: false,
      count: 0,
      disclaimer: '当前构建未内嵌本地离线图集，未匹配或缺失图集时仅显示中性文字占位（已停用默认卡通 SVG 头像）。',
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

  function getInitials(name) {
    const cleaned = String(name || 'AI').trim();
    if (!cleaned) return 'AI';
    const compact = cleaned.replace(/\s+/g, '');
    return compact.slice(0, 2).toUpperCase();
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
    if (/codex|gpt|openai|chatgpt|astra|(?<![a-z])o[134](?![a-z0-9])/.test(hay)) return 'gpt';
    if (/(?<![a-z])glm(?![a-z])|zhipu|chatglm|智谱|bigmodel/.test(hay)) return 'glm';
    if (/grok|(?<![a-z])xai(?![a-z])/.test(hay)) return 'grok';
    if (/kimi|moonshot|月之暗面/.test(hay)) return 'kimi';
    if (/llama|meta-llama/.test(hay)) return 'llama';
    if (/minimax|abab|海螺/.test(hay)) return 'minimax';
    if (/qwen|tongyi|通义|千问|dashscope/.test(hay)) return 'qwen';
    if (/(?<![a-z])seed(?![a-z])|doubao|豆包|bytedance|volc|火山/.test(hay)) return 'seed';
    return 'generic';
  }

  // Default cartoon SVG avatars are disabled. Retained as a safe empty stub for external callers.
  function getSvgDataUri() {
    return '';
  }

  function buildPackUrl(packItem) {
    if (!packItem || !packItem.url) return '';
    const ver = packItem.sha256 ? String(packItem.sha256).slice(0, 8) : '';
    return ver ? `${packItem.url}?v=${encodeURIComponent(ver)}` : packItem.url;
  }

  function getAvatarInfo(agent) {
    const persona = detectPersona(agent);
    const initials = getInitials(agent?.name || EXTENDED_LABELS[persona] || 'AI');
    if (agent && agent.avatarFile && agent.id) {
      const v = agent.avatarUpdatedAt || '1';
      const url = `/api/agents/${encodeURIComponent(agent.id)}/avatar?v=${encodeURIComponent(v)}`;
      return {
        source: 'custom',
        persona,
        initials,
        src: url,
        fullSrc: url,
        fallback: '',
        packItem: null,
        framing: null,
        reason: '',
      };
    }
    const packItem = getPackItem(persona);
    if (packItem) {
      const packUrl = buildPackUrl(packItem);
      return {
        source: 'pack',
        persona,
        initials,
        src: packUrl,
        fullSrc: packUrl,
        fallback: '',
        packItem,
        framing: FACE_FRAMING[persona] || { pos: '50% 12%', origin: '50% 16%', scale: 1.75 },
        reason: '',
      };
    }
    const manifest = getPackManifest();
    const reason =
      persona === 'generic'
        ? '未匹配到对应 AI 图集素材（显示中性文字占位）'
        : manifest.enabled
          ? `未找到「${EXTENDED_LABELS[persona] || persona}」对应图集文件（显示中性文字占位）`
          : '当前构建未内嵌本地离线图集（显示中性文字占位）';
    return {
      source: 'placeholder',
      persona,
      initials,
      src: '',
      fullSrc: '',
      fallback: '',
      packItem: null,
      framing: null,
      reason,
    };
  }

  function getAvatarSrc(agent) {
    return getAvatarInfo(agent).src;
  }

  function getPersonaLabel(agentOrPersona) {
    const key = typeof agentOrPersona === 'string' ? agentOrPersona : detectPersona(agentOrPersona);
    const pack = getPackItem(key);
    if (pack) return `${pack.displayName}（本地实图）`;
    return EXTENDED_LABELS[key] || '未匹配角色';
  }

  function handleImgError(imgEl, initials) {
    if (!imgEl) return;
    const wrap = imgEl.closest('.ai-avatar-wrap');
    const safeInitials = String(initials || getInitials(imgEl.getAttribute('alt') || 'AI'));
    if (wrap) {
      wrap.dataset.avatarSource = 'error';
      wrap.dataset.avatarError = '1';
      wrap.dataset.portraitSrc = '';
      const name = wrap.dataset.portraitName || imgEl.getAttribute('alt') || 'AI 成员';
      wrap.title = `${name} · 头像加载失败，已切换为中性文字占位`;
      const span = document.createElement('span');
      span.className = 'ai-avatar-placeholder ai-avatar-placeholder-error';
      span.setAttribute('aria-label', `${name} 头像加载失败`);
      span.textContent = safeInitials;
      imgEl.replaceWith(span);
    } else {
      const span = document.createElement('span');
      span.className = 'ai-avatar-placeholder ai-avatar-placeholder-error';
      span.textContent = safeInitials;
      imgEl.replaceWith(span);
    }
  }

  function renderAvatarHtml(agent, opts = {}) {
    const info = getAvatarInfo(agent);
    const size = Number(opts.size) || 32;
    const cls = opts.className ? ` ${opts.className}` : '';
    const alt = agent?.name || EXTENDED_LABELS[info.persona] || 'AI 成员';
    const isPack = info.source === 'pack';
    const isCustom = info.source === 'custom';
    const clickAttr = opts.interactive
      ? `onclick="event.stopPropagation();window.aiAvatars.openPortraitFromEl(this)" role="button" tabindex="0"`
      : '';
    const interactiveCls = opts.interactive ? ' ai-avatar-clickable' : '';
    const titleTip = isPack
      ? `${alt} · 点击头像查看完整立绘与署名`
      : isCustom
        ? `${alt} · 用户自定义头像（点击查看大图）`
        : `${alt} · ${info.reason}`;
    const fontSize = Math.max(10, Math.round(size * 0.34));
    const innerHtml =
      isPack || isCustom
        ? `<img class="${isPack ? 'ai-avatar-img ai-avatar-pack-img' : 'ai-avatar-img'}" ${isPack && info.framing ? `style="--ai-obj-pos:${info.framing.pos};--ai-origin:${info.framing.origin};--ai-scale:${info.framing.scale};"` : ''} src="${escHtml(info.src)}" alt="${escHtml(alt)}" width="${size}" height="${size}" draggable="false" onerror="window.aiAvatars.handleImgError(this, ${escHtml(JSON.stringify(info.initials))});" />`
        : `<span class="ai-avatar-placeholder" style="font-size:${fontSize}px;" aria-label="${escHtml(titleTip)}">${escHtml(info.initials)}</span>`;

    return `<span class="ai-avatar-wrap persona-${escHtml(info.persona)}${cls}${interactiveCls}" data-persona="${escHtml(info.persona)}" data-avatar-source="${escHtml(info.source)}" data-custom-avatar="${isCustom ? '1' : '0'}" data-pack-key="${escHtml(info.packItem?.key || '')}" data-portrait-name="${escHtml(alt)}" data-portrait-src="${escHtml(info.fullSrc)}" data-portrait-key="${escHtml(info.persona)}" data-avatar-initials="${escHtml(info.initials)}" title="${escHtml(titleTip)}" style="width:${size}px;height:${size}px;" ${clickAttr}>${innerHtml}</span>`;
  }

  function hideHoverPreview() {
    clearTimeout(hoverTimer);
    hoverTimer = null;
    document.getElementById('aiAvatarHoverCard')?.remove();
  }

  function showHoverPreviewForEl(el) {
    if (!el || window.__aiAvatarSuppressHover) return;
    if (document.getElementById('aiPortraitModal') || document.getElementById('aiNoticesModal')) return;
    const src = el.dataset.portraitSrc || el.querySelector('img')?.getAttribute('src') || '';
    const source = el.dataset.avatarSource || 'placeholder';
    const packKey = el.dataset.packKey || '';
    const name = el.dataset.portraitName || 'AI 成员';
    const initials = el.dataset.avatarInitials || getInitials(name);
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
      source === 'error'
        ? '头像加载失败，已切换中性文字占位'
        : source === 'pack' && creatorsText
          ? `署名：${creatorsText}`
          : source === 'custom'
            ? '用户本地自定义头像'
            : '中性文字占位（未匹配或未内嵌图集）';

    const visualHtml = src && source !== 'error' && source !== 'placeholder'
      ? `<img src="${escHtml(src)}" alt="${escHtml(name)}" draggable="false" onerror="this.onerror=null;this.replaceWith(Object.assign(document.createElement('div'),{className:'ai-hover-placeholder',textContent:${escHtml(JSON.stringify(initials))}}));" />`
      : `<div class="ai-hover-placeholder">${escHtml(initials)}</div>`;

    card.innerHTML = `
      <div class="ai-hover-img-box">${visualHtml}</div>
      <div class="ai-hover-meta">
        <strong class="truncate">${escHtml(name)}</strong>
        <div class="ai-hover-sub">${escHtml(subText)}</div>
        <div class="ai-hover-tip">${source === 'error' ? '请检查图集构建或自定义头像文件' : '点头像看详情与署名'}</div>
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
    const source = opts.source || (getPackItem(persona) ? 'pack' : 'placeholder');
    const packItem = source === 'pack' ? getPackItem(opts.packKey || persona) : null;
    const src = opts.src || (packItem ? buildPackUrl(packItem) : '');
    const name = opts.name || packItem?.displayName || EXTENDED_LABELS[persona] || 'AI 成员';
    const initials = opts.initials || getInitials(name);

    const sourceBadge =
      source === 'custom'
        ? '<span class="badge badge-primary">用户本地自定义头像</span>'
        : source === 'pack'
          ? '<span class="badge badge-success">本地离线实图立绘（非 MIT）</span>'
          : source === 'error'
            ? '<span class="badge badge-warning">头像加载失败（中性文字占位）</span>'
            : '<span class="badge badge-muted">中性文字占位（未匹配图集）</span>';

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
    } else if (source === 'error') {
      creditHtml = `<div class="ai-portrait-credits"><div class="ai-credit-note">图片加载失败，已停用默认卡通 SVG 回退并改为中性文字占位。请确认当前运行的是带图集版构建，或重新上传自定义头像。</div></div>`;
    } else {
      creditHtml = `<div class="ai-portrait-credits"><div class="ai-credit-note">未匹配到对应 AI 娘图集素材（或当前构建未内嵌本地图集），已显示中性文字占位（已停用默认卡通 SVG）。可在「AI 团队」上传本地自定义头像。</div></div>`;
    }

    const stageHtml = src && source !== 'error' && source !== 'placeholder'
      ? `<img class="ai-portrait-full-img" src="${escHtml(src)}" alt="${escHtml(name)}" draggable="false" onerror="this.onerror=null;this.replaceWith(Object.assign(document.createElement('div'),{className:'ai-portrait-placeholder',textContent:${escHtml(JSON.stringify(initials))}}));" />`
      : `<div class="ai-portrait-placeholder">${escHtml(initials)}</div>`;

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
          <div class="ai-portrait-full-stage">${stageHtml}</div>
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
      source: el.dataset.avatarSource || 'placeholder',
      persona: el.dataset.portraitKey || el.dataset.persona || 'generic',
      packKey: el.dataset.packKey || '',
      initials: el.dataset.avatarInitials || '',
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
    const safeHttpLink = (url) => {
      const s = String(url || '').trim();
      if (!s) return '';
      if (/^https?:\/\//i.test(s)) {
        return `<a href="${escHtml(s)}" target="_blank" rel="noopener">${escHtml(s)}</a>`;
      }
      return escHtml(s);
    };

    const listHtml =
      items.length > 0
        ? `<div class="ai-notices-list">
            ${items
              .map(
                (it) => `
              <div class="ai-notice-item">
                <div class="ai-notice-thumb-wrap">
                  <img class="ai-avatar-img ai-avatar-pack-img" src="${escHtml(buildPackUrl(it))}" alt="${escHtml(it.displayName)}" draggable="false" style="--ai-obj-pos:${(FACE_FRAMING[it.key] || {}).pos || '50% 12%'};--ai-origin:${(FACE_FRAMING[it.key] || {}).origin || '50% 16%'};--ai-scale:${(FACE_FRAMING[it.key] || {}).scale || 1.75};" />
                </div>
                <div class="ai-notice-body">
                  <div class="ai-notice-title-row">
                    <strong>${escHtml(it.displayName)}</strong>
                    <span class="badge badge-muted mono">${escHtml(formatLicenseLine(it))}</span>
                  </div>
                  <div class="ai-notice-line">署名：<strong>${escHtml((it.creators || []).join('；'))}</strong></div>
                  ${it.sourceUrl ? `<div class="ai-notice-line muted mono">来源：${safeHttpLink(it.sourceUrl)}</div>` : ''}
                  ${it.licenseEvidenceUrl ? `<div class="ai-notice-line muted mono">声明：${safeHttpLink(it.licenseEvidenceUrl)}</div>` : ''}
                  <div class="ai-notice-line muted mono">SHA-256：${escHtml(it.sha256)}</div>
                  ${it.licenseNote ? `<div class="ai-notice-note muted">${escHtml(it.licenseNote)}</div>` : ''}
                </div>
              </div>`
              )
              .join('')}
          </div>`
        : `<div class="ai-notices-empty muted">当前为无图集普通构建，未内嵌第三方实图素材（仅显示中性文字占位，已停用默认卡通 SVG）。</div>`;

    const pm = getPersonasManifest();
    const personaDisclaimerHtml = `
      <div class="ai-notices-disclaimer ai-notices-disclaimer-persona">
        <div class="ai-notices-disclaimer-head">
          <strong>AI 娘人设资料署名与许可</strong>
          <span class="badge ${pm.enabled ? 'badge-primary' : 'badge-muted'}">${pm.enabled ? `已内嵌 ${pm.count} 位人设` : '普通构建（未内嵌）'}</span>
        </div>
        <div class="muted" style="font-size:12px;line-height:1.55;">
          署名：<strong>${escHtml(pm.attribution || 'HABAI182 / AI Girls Atlas')}</strong> · 许可：<strong>${escHtml(pm.license || 'CC BY 4.0')}</strong>（<a href="${escHtml(pm.licenseUrl || 'https://creativecommons.org/licenses/by/4.0/')}" target="_blank" rel="noopener">${escHtml(pm.licenseUrl || 'https://creativecommons.org/licenses/by/4.0/')}</a>）<br />
          ${escHtml(pm.scopeNote || '')}${pm.adaptationNote ? `<br />改编说明：${escHtml(pm.adaptationNote)}` : ''}
        </div>
      </div>
    `;

    const modal = document.createElement('div');
    modal.id = 'aiNoticesModal';
    modal.className = 'ai-portrait-modal-backdrop';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `
      <div class="ai-portrait-modal-card ai-notices-modal-card" onclick="event.stopPropagation()">
        <div class="ai-portrait-modal-head">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;">
            <strong style="font-size:15px;">AI 拟人立绘素材署名与第三方许可</strong>
            <span class="badge ${manifest.enabled ? 'badge-success' : 'badge-muted'}">${manifest.enabled ? `已内嵌 ${items.length} 张本地实图` : '未内嵌图集（中性文字占位）'}</span>
          </div>
          <button type="button" class="btn btn-ghost btn-xs" onclick="window.aiAvatars.closeNoticesModal()" aria-label="关闭">✕</button>
        </div>
        <div class="ai-notices-scroll-body">
          <div class="ai-notices-disclaimer">
            ${escHtml(manifest.disclaimer)}
            ${manifest.noticesHeader ? `<div class="muted" style="margin-top:4px;font-size:11.5px;white-space:pre-line;">${escHtml(manifest.noticesHeader)}</div>` : ''}
          </div>
          ${personaDisclaimerHtml}
          ${listHtml}
        </div>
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
    getIdentityLabel,
    getOwnIdentityOption,
    getGroupChatIdentityLabel,
    renderAvatarHtml,
    handleImgError,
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
