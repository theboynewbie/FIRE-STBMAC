(() => {
  'use strict';

  const state = {
    setupRequired: false,
    authenticated: false,
    username: '',
    search: '',
    portal: '',
    status: 'all',
    sort: 'exp_asc',
    importTab: 'paste',
    selectedFile: null,
    collapsedPortals: new Set(),
    pendingDelete: null,
    lastResult: null,
  };

  const els = {
    bootLoader: document.getElementById('boot-loader'),
    authView: document.getElementById('auth-view'),
    appView: document.getElementById('app-view'),

    authSetupBanner: document.getElementById('auth-setup-banner'),
    authTitle: document.getElementById('auth-title'),
    authDesc: document.getElementById('auth-desc'),
    authError: document.getElementById('auth-error'),
    authForm: document.getElementById('auth-form'),
    authUsername: document.getElementById('auth-username'),
    authPassword: document.getElementById('auth-password'),
    authConfirmWrap: document.getElementById('auth-confirm-wrap'),
    authConfirm: document.getElementById('auth-confirm'),
    authSubmitBtn: document.getElementById('auth-submit-btn'),
    authThemeBtn: document.getElementById('auth-theme-btn'),

    themeToggleBtn: document.getElementById('theme-toggle-btn'),
    adminUsernameLabel: document.getElementById('admin-username-label'),
    accountMenuBtn: document.getElementById('account-menu-btn'),
    accountDropdown: document.getElementById('account-dropdown'),
    openPasswordBtn: document.getElementById('open-password-btn'),
    logoutBtn: document.getElementById('logout-btn'),

    statTotal: document.getElementById('stat-total'),
    statPortals: document.getElementById('stat-portals'),
    statUnused: document.getElementById('stat-unused'),
    statUsed: document.getElementById('stat-used'),
    statDisabled: document.getElementById('stat-disabled'),

    searchInput: document.getElementById('search-input'),
    portalFilter: document.getElementById('portal-filter'),
    sortSelect: document.getElementById('sort-select'),
    deleteAllBtn: document.getElementById('delete-all-btn'),
    statusTabs: document.querySelectorAll('.tab-btn'),

    listLoading: document.getElementById('list-loading'),
    listError: document.getElementById('list-error'),
    listErrorMsg: document.getElementById('list-error-msg'),
    retryLoadBtn: document.getElementById('retry-load-btn'),
    listEmpty: document.getElementById('list-empty'),
    emptyTitle: document.getElementById('empty-title'),
    emptyDesc: document.getElementById('empty-desc'),
    emptyImportBtn: document.getElementById('empty-import-btn'),
    emptyResetBtn: document.getElementById('empty-reset-btn'),
    portalGroups: document.getElementById('portal-groups'),

    openImportBtn: document.getElementById('open-import-btn'),
    importModal: document.getElementById('import-modal'),
    importError: document.getElementById('import-error'),
    importTabs: document.querySelectorAll('.modal-tab'),
    importTabPaste: document.getElementById('import-tab-paste'),
    importTabFile: document.getElementById('import-tab-file'),
    pasteTextarea: document.getElementById('paste-textarea'),
    fileDropzone: document.getElementById('file-dropzone'),
    fileInput: document.getElementById('file-input'),
    fileNameLabel: document.getElementById('file-name-label'),
    submitImportBtn: document.getElementById('submit-import-btn'),

    confirmModal: document.getElementById('confirm-modal'),
    confirmModalTitle: document.getElementById('confirm-modal-title'),
    confirmModalMsg: document.getElementById('confirm-modal-msg'),
    confirmDeleteBtn: document.getElementById('confirm-delete-btn'),

    passwordModal: document.getElementById('password-modal'),
    passwordForm: document.getElementById('password-form'),
    passwordError: document.getElementById('password-error'),
    currentPassword: document.getElementById('current-password'),
    newPassword: document.getElementById('new-password'),
    savePasswordBtn: document.getElementById('save-password-btn'),

    toastContainer: document.getElementById('toast-container'),
  };

  function initTheme() {
    const saved = localStorage.getItem('fire_stbmac_theme') || 'dark';
    applyTheme(saved);
  }

  function applyTheme(theme) {
    const mode = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', mode);
    localStorage.setItem('fire_stbmac_theme', mode);
    const label = mode === 'dark' ? 'Mode Terang' : 'Mode Gelap';
    document.querySelectorAll('.theme-label').forEach((el) => {
      el.textContent = label;
    });
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'dark' ? 'light' : 'dark');
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      credentials: 'same-origin',
      ...options,
    });
    let data = {};
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      data = await res.json().catch(() => ({}));
    }
    if (!res.ok) {
      if (res.status === 401 && state.authenticated) {
        state.authenticated = false;
        showAuthView();
      }
      throw new Error(data.error || `Permintaan gagal (${res.status})`);
    }
    return data;
  }

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type === 'success' ? 'toast-success' : type === 'error' ? 'toast-error' : ''}`;
    toast.textContent = message;
    els.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3400);
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '0';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.focus({ preventScroll: true });
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (!ok) {
      throw new Error('Gagal menyalin ke clipboard');
    }
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('hidden');
  }

  function closeAllModals() {
    closeModal('import-modal');
    closeModal('confirm-modal');
    closeModal('password-modal');
    els.accountDropdown.classList.add('hidden');
    els.accountMenuBtn.setAttribute('aria-expanded', 'false');
  }

  async function boot() {
    initTheme();
    try {
      const status = await api('/api/auth/status');
      state.setupRequired = Boolean(status.setup_required);
      state.authenticated = Boolean(status.authenticated);
      state.username = status.username || '';

      els.bootLoader.classList.add('hidden');
      if (state.authenticated) {
        showDashboard();
      } else {
        showAuthView();
      }
    } catch (err) {
      els.bootLoader.innerHTML = `<p>Gagal terhubung ke server: ${escapeHtml(err.message)}</p>`;
    }
  }

  function showAuthView() {
    els.appView.classList.add('hidden');
    els.authView.classList.remove('hidden');
    els.authError.classList.add('hidden');
    els.authForm.reset();

    if (state.setupRequired) {
      els.authSetupBanner.classList.remove('hidden');
      els.authTitle.textContent = 'Daftar Akun Admin';
      els.authDesc.textContent = 'Buat akun admin pertama untuk mulai mengelola STB MAC address.';
      els.authConfirmWrap.classList.remove('hidden');
      els.authSubmitBtn.textContent = 'Daftarkan Admin';
      els.authPassword.setAttribute('autocomplete', 'new-password');
    } else {
      els.authSetupBanner.classList.add('hidden');
      els.authTitle.textContent = 'Masuk Admin';
      els.authDesc.textContent = 'Masuk dengan akun admin FIRE STBMAC Anda.';
      els.authConfirmWrap.classList.add('hidden');
      els.authSubmitBtn.textContent = 'Masuk ke Dashboard';
      els.authPassword.setAttribute('autocomplete', 'current-password');
    }
    els.authUsername.focus();
  }

  function showDashboard() {
    els.authView.classList.add('hidden');
    els.appView.classList.remove('hidden');
    els.adminUsernameLabel.textContent = state.username || 'Admin';
    loadMacs();
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    els.authError.classList.add('hidden');

    const username = els.authUsername.value.trim();
    const password = els.authPassword.value;
    const confirm = els.authConfirm.value;

    if (username.length < 3) {
      showAuthError('Username minimal 3 karakter.');
      return;
    }
    if (password.length < 6) {
      showAuthError('Password minimal 6 karakter.');
      return;
    }
    if (state.setupRequired && password !== confirm) {
      showAuthError('Konfirmasi password tidak cocok.');
      return;
    }

    els.authSubmitBtn.disabled = true;
    try {
      const endpoint = state.setupRequired ? '/api/auth/setup' : '/api/auth/login';
      const data = await api(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      state.setupRequired = false;
      state.authenticated = true;
      state.username = data.username || username;
      showDashboard();
      showToast('Berhasil masuk sebagai admin.', 'success');
    } catch (err) {
      showAuthError(err.message);
    } finally {
      els.authSubmitBtn.disabled = false;
    }
  }

  function showAuthError(msg) {
    els.authError.textContent = msg;
    els.authError.classList.remove('hidden');
  }

  async function loadMacs({ silent = false } = {}) {
    if (!silent) {
      els.listError.classList.add('hidden');
      els.listEmpty.classList.add('hidden');
      els.portalGroups.classList.add('hidden');
      els.listLoading.classList.remove('hidden');
    }

    const params = new URLSearchParams();
    if (state.search.trim()) params.set('q', state.search.trim());
    if (state.portal) params.set('portal', state.portal);
    if (state.status) params.set('status', state.status);
    if (state.sort) params.set('sort', state.sort);

    try {
      const data = await api(`/api/macs?${params.toString()}`);
      state.lastResult = data;
      renderStats(data.stats);
      renderPortalOptions(data.portals || []);
      renderGroups(data);
    } catch (err) {
      if (!silent) {
        els.listLoading.classList.add('hidden');
        els.listErrorMsg.textContent = err.message;
        els.listError.classList.remove('hidden');
      }
    }
  }

  function renderStats(stats = {}) {
    els.statTotal.textContent = stats.total ?? 0;
    els.statPortals.textContent = stats.portal_count ?? 0;
    els.statUnused.textContent = stats.unused ?? 0;
    els.statUsed.textContent = stats.used ?? 0;
    els.statDisabled.textContent = stats.disabled ?? 0;
  }

  function renderPortalOptions(portals) {
    const current = state.portal;
    els.portalFilter.innerHTML = '<option value="">Semua Portal</option>';
    portals.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p;
      opt.textContent = p;
      if (p === current) opt.selected = true;
      els.portalFilter.appendChild(opt);
    });
  }

  function renderGroups(data) {
    els.listLoading.classList.add('hidden');
    const groups = data.groups || [];
    const hasAnyData = (data.stats?.total || 0) > 0;

    if (groups.length === 0) {
      els.listEmpty.classList.remove('hidden');
      if (!hasAnyData) {
        els.emptyTitle.textContent = 'Belum ada data STB MAC';
        els.emptyDesc.textContent = 'Tambahkan daftar MAC address dengan copas teks atau upload file .txt.';
        els.emptyImportBtn.classList.remove('hidden');
        els.emptyResetBtn.classList.add('hidden');
      } else {
        els.emptyTitle.textContent = 'Tidak ada data yang cocok';
        els.emptyDesc.textContent = 'Ubah kata kunci pencarian, status filter, atau pilihan portal.';
        els.emptyImportBtn.classList.add('hidden');
        els.emptyResetBtn.classList.remove('hidden');
      }
      return;
    }

    els.portalGroups.innerHTML = '';
    groups.forEach((grp) => {
      els.portalGroups.appendChild(buildPortalSection(grp));
    });
    els.portalGroups.classList.remove('hidden');
  }

  function matchesActiveStatus(entry) {
    const isExpired = Boolean(entry.exp_at && new Date(entry.exp_at).getTime() < Date.now());
    switch (state.status) {
      case 'unused':
        return !entry.is_used;
      case 'used':
        return entry.is_used;
      case 'active':
        return !entry.is_disabled;
      case 'disabled':
        return entry.is_disabled;
      case 'expired':
        return isExpired;
      default:
        return true;
    }
  }

  function formatPortalMeta(grp) {
    return `${grp.total} MAC | ${grp.unused} belum dipakai | ${grp.used} sudah dipakai | ${grp.disabled} nonaktif`;
  }

  function findEntryLocation(id) {
    const groups = state.lastResult?.groups || [];
    for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
      const group = groups[groupIndex];
      const entryIndex = group.entries.findIndex((e) => e.id === id);
      if (entryIndex !== -1) {
        return { group, groupIndex, entry: group.entries[entryIndex], entryIndex };
      }
    }
    return null;
  }

  function syncEmptyState() {
    const groups = state.lastResult?.groups || [];
    const hasAnyData = (state.lastResult?.stats?.total || 0) > 0;
    if (groups.length === 0) {
      els.portalGroups.classList.add('hidden');
      els.listEmpty.classList.remove('hidden');
      if (!hasAnyData) {
        els.emptyTitle.textContent = 'Belum ada data STB MAC';
        els.emptyDesc.textContent = 'Tambahkan daftar MAC address dengan copas teks atau upload file .txt.';
        els.emptyImportBtn.classList.remove('hidden');
        els.emptyResetBtn.classList.add('hidden');
      } else {
        els.emptyTitle.textContent = 'Tidak ada data yang cocok';
        els.emptyDesc.textContent = 'Ubah kata kunci pencarian, status filter, atau pilihan portal.';
        els.emptyImportBtn.classList.add('hidden');
        els.emptyResetBtn.classList.remove('hidden');
      }
    } else {
      els.listEmpty.classList.add('hidden');
      els.portalGroups.classList.remove('hidden');
    }
  }

  function applyCounterDelta(target, oldEntry, nextEntry) {
    if (oldEntry.is_used !== nextEntry.is_used) {
      if (nextEntry.is_used) {
        target.used = (target.used || 0) + 1;
        target.unused = Math.max(0, (target.unused || 0) - 1);
      } else {
        target.used = Math.max(0, (target.used || 0) - 1);
        target.unused = (target.unused || 0) + 1;
      }
    }
    if (oldEntry.is_disabled !== nextEntry.is_disabled) {
      if (nextEntry.is_disabled) {
        target.disabled = (target.disabled || 0) + 1;
        target.active = Math.max(0, (target.active || 0) - 1);
      } else {
        target.disabled = Math.max(0, (target.disabled || 0) - 1);
        target.active = (target.active || 0) + 1;
      }
    }
  }

  function applyEntryUpdateInPlace(updatedEntry) {
    const prevScrollY = window.scrollY;
    const loc = findEntryLocation(updatedEntry.id);
    if (!loc) {
      loadMacs({ silent: true });
      return;
    }

    const { group, groupIndex, entry: oldEntry, entryIndex } = loc;
    const stats = state.lastResult.stats;
    applyCounterDelta(stats, oldEntry, updatedEntry);
    renderStats(stats);

    const section = Array.from(els.portalGroups.children).find(
      (el) => el.dataset.portal === group.portal
    );
    const oldRow = section ? section.querySelector(`.mac-row[data-id="${CSS.escape(updatedEntry.id)}"]`) : null;

    if (matchesActiveStatus(updatedEntry)) {
      applyCounterDelta(group, oldEntry, updatedEntry);
      group.entries[entryIndex] = updatedEntry;
      if (oldRow) {
        oldRow.replaceWith(buildMacRow(updatedEntry));
      }
      if (section) {
        const metaEl = section.querySelector('.portal-meta');
        if (metaEl) metaEl.textContent = formatPortalMeta(group);
      }
    } else {
      group.entries.splice(entryIndex, 1);
      group.total = Math.max(0, (group.total || 0) - 1);
      if (oldEntry.is_used) {
        group.used = Math.max(0, (group.used || 0) - 1);
      } else {
        group.unused = Math.max(0, (group.unused || 0) - 1);
      }
      if (oldEntry.is_disabled) {
        group.disabled = Math.max(0, (group.disabled || 0) - 1);
      } else {
        group.active = Math.max(0, (group.active || 0) - 1);
      }
      if (oldRow) oldRow.remove();

      if (group.entries.length === 0) {
        state.lastResult.groups.splice(groupIndex, 1);
        if (section) section.remove();
        syncEmptyState();
      } else if (section) {
        const metaEl = section.querySelector('.portal-meta');
        if (metaEl) metaEl.textContent = formatPortalMeta(group);
      }
    }

    if (window.scrollY !== prevScrollY) {
      window.scrollTo({ top: prevScrollY, behavior: 'instant' });
    }
  }

  function applyDeleteOneInPlace(id) {
    const prevScrollY = window.scrollY;
    const loc = findEntryLocation(id);
    if (!loc) {
      loadMacs({ silent: true });
      return;
    }

    const { group, groupIndex, entry, entryIndex } = loc;
    const stats = state.lastResult.stats;
    const isExpired = Boolean(entry.exp_at && new Date(entry.exp_at).getTime() < Date.now());

    stats.total = Math.max(0, (stats.total || 0) - 1);
    if (entry.is_used) stats.used = Math.max(0, (stats.used || 0) - 1);
    else stats.unused = Math.max(0, (stats.unused || 0) - 1);
    if (entry.is_disabled) stats.disabled = Math.max(0, (stats.disabled || 0) - 1);
    else stats.active = Math.max(0, (stats.active || 0) - 1);
    if (isExpired) stats.expired = Math.max(0, (stats.expired || 0) - 1);

    group.entries.splice(entryIndex, 1);
    group.total = Math.max(0, (group.total || 0) - 1);
    if (entry.is_used) group.used = Math.max(0, (group.used || 0) - 1);
    else group.unused = Math.max(0, (group.unused || 0) - 1);
    if (entry.is_disabled) group.disabled = Math.max(0, (group.disabled || 0) - 1);
    else group.active = Math.max(0, (group.active || 0) - 1);

    const section = Array.from(els.portalGroups.children).find(
      (el) => el.dataset.portal === group.portal
    );
    const oldRow = section ? section.querySelector(`.mac-row[data-id="${CSS.escape(id)}"]`) : null;
    if (oldRow) oldRow.remove();

    if (group.entries.length === 0) {
      state.lastResult.groups.splice(groupIndex, 1);
      if (section) section.remove();
      if (!state.search.trim() && state.status === 'all') {
        state.lastResult.portals = (state.lastResult.portals || []).filter((p) => p !== group.portal);
        stats.portal_count = state.lastResult.portals.length;
        renderPortalOptions(state.lastResult.portals);
      }
    } else if (section) {
      const metaEl = section.querySelector('.portal-meta');
      if (metaEl) metaEl.textContent = formatPortalMeta(group);
    }

    renderStats(stats);
    syncEmptyState();
    if (window.scrollY !== prevScrollY) {
      window.scrollTo({ top: prevScrollY, behavior: 'instant' });
    }
  }

  function applyDeletePortalInPlace(portal) {
    const groups = state.lastResult?.groups || [];
    const idx = groups.findIndex((g) => g.portal === portal);
    if (idx !== -1) {
      groups.splice(idx, 1);
    }
    const section = Array.from(els.portalGroups.children).find(
      (el) => el.dataset.portal === portal
    );
    if (section) section.remove();

    state.lastResult.portals = (state.lastResult.portals || []).filter((p) => p !== portal);
    if (state.portal === portal) {
      state.portal = '';
    }
    renderPortalOptions(state.lastResult.portals);
    syncEmptyState();
    loadMacs({ silent: true });
  }

  function applyDeleteAllInPlace() {
    state.lastResult = {
      stats: { total: 0, active: 0, disabled: 0, used: 0, unused: 0, expired: 0, portal_count: 0 },
      portals: [],
      groups: [],
      filtered_total: 0,
    };
    state.portal = '';
    els.portalGroups.innerHTML = '';
    renderStats(state.lastResult.stats);
    renderPortalOptions([]);
    syncEmptyState();
  }

  function buildPortalSection(grp) {
    const section = document.createElement('article');
    section.className = 'portal-section';
    section.dataset.portal = grp.portal;
    const isCollapsed = state.collapsedPortals.has(grp.portal);

    const header = document.createElement('div');
    header.className = 'portal-divider-header';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'portal-title-group';

    const urlRow = document.createElement('div');
    urlRow.className = 'portal-url-row';
    const urlEl = document.createElement('span');
    urlEl.className = 'portal-url';
    urlEl.textContent = grp.portal;
    urlRow.appendChild(urlEl);

    const meta = document.createElement('div');
    meta.className = 'portal-meta';
    meta.textContent = formatPortalMeta(grp);

    titleGroup.appendChild(urlRow);
    titleGroup.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'portal-actions';

    const copyPortalBtn = document.createElement('button');
    copyPortalBtn.type = 'button';
    copyPortalBtn.className = 'btn btn-secondary btn-sm';
    copyPortalBtn.textContent = 'Copy Portal';
    copyPortalBtn.addEventListener('click', async () => {
      try {
        await copyToClipboard(grp.portal);
        showToast('Link portal disalin.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    const toggleCollapseBtn = document.createElement('button');
    toggleCollapseBtn.type = 'button';
    toggleCollapseBtn.className = 'btn btn-secondary btn-sm';
    toggleCollapseBtn.textContent = isCollapsed ? 'Buka Daftar' : 'Lipat';
    toggleCollapseBtn.addEventListener('click', () => {
      const existingList = section.querySelector('.mac-list');
      if (state.collapsedPortals.has(grp.portal)) {
        state.collapsedPortals.delete(grp.portal);
        toggleCollapseBtn.textContent = 'Lipat';
        if (!existingList) {
          const list = document.createElement('div');
          list.className = 'mac-list';
          grp.entries.forEach((entry) => {
            list.appendChild(buildMacRow(entry));
          });
          section.appendChild(list);
        }
      } else {
        state.collapsedPortals.add(grp.portal);
        toggleCollapseBtn.textContent = 'Buka Daftar';
        if (existingList) existingList.remove();
      }
    });

    const deletePortalBtn = document.createElement('button');
    deletePortalBtn.type = 'button';
    deletePortalBtn.className = 'btn btn-danger-outline btn-sm';
    deletePortalBtn.textContent = 'Hapus Portal';
    deletePortalBtn.addEventListener('click', () => {
      askDelete({
        type: 'portal',
        portal: grp.portal,
        title: 'Hapus Semua MAC di Portal Ini',
        message: `Hapus ${grp.total} MAC address untuk portal ${grp.portal}?`,
      });
    });

    actions.append(copyPortalBtn, toggleCollapseBtn, deletePortalBtn);
    header.append(titleGroup, actions);
    section.appendChild(header);

    if (!isCollapsed) {
      const list = document.createElement('div');
      list.className = 'mac-list';
      grp.entries.forEach((entry) => {
        list.appendChild(buildMacRow(entry));
      });
      section.appendChild(list);
    }

    return section;
  }

  function buildMacRow(entry) {
    const row = document.createElement('div');
    const isExpired = Boolean(entry.exp_at && new Date(entry.exp_at).getTime() < Date.now());
    row.className = 'mac-row';
    row.dataset.id = entry.id;
    if (entry.is_disabled) row.classList.add('is-disabled');
    if (entry.is_used) row.classList.add('is-used');

    const macEl = document.createElement('div');
    macEl.className = 'mac-code';
    macEl.textContent = entry.mac;

    const expEl = document.createElement('div');
    expEl.className = 'mac-exp';
    const expMain = document.createElement('span');
    expMain.className = 'mac-exp-main';
    expMain.textContent = entry.exp_raw || 'Tanggal tidak tersedia';
    const expSub = document.createElement('span');
    expSub.className = 'mac-exp-sub';
    expSub.textContent = formatRemaining(entry.exp_at);
    expEl.append(expMain, expSub);

    const chEl = document.createElement('div');
    chEl.className = 'mac-channels';
    chEl.textContent = entry.channels > 0 ? `${entry.channels.toLocaleString('id-ID')} Ch` : '-';

    const badgesEl = document.createElement('div');
    badgesEl.className = 'mac-badges';

    const statusBadge = document.createElement('span');
    statusBadge.className = `badge ${entry.is_disabled ? 'badge-disabled' : 'badge-active'}`;
    statusBadge.textContent = entry.is_disabled ? 'Nonaktif' : 'Aktif';
    badgesEl.appendChild(statusBadge);

    const usedBadge = document.createElement('span');
    usedBadge.className = `badge ${entry.is_used ? 'badge-used' : 'badge-unused'}`;
    usedBadge.textContent = entry.is_used ? 'Sudah Dipakai' : 'Belum Dipakai';
    badgesEl.appendChild(usedBadge);

    if (isExpired) {
      const expBadge = document.createElement('span');
      expBadge.className = 'badge badge-expired';
      expBadge.textContent = 'Expired';
      badgesEl.appendChild(expBadge);
    }

    const actionsEl = document.createElement('div');
    actionsEl.className = 'mac-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = `btn btn-sm ${entry.is_used ? 'btn-copy-done' : 'btn-primary'}`;
    copyBtn.textContent = entry.is_used ? 'Copy Lagi' : 'Copy MAC';
    copyBtn.addEventListener('click', async () => {
      copyBtn.disabled = true;
      try {
        await copyToClipboard(entry.mac);
        const updated = await api(`/api/macs/${encodeURIComponent(entry.id)}/used`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ used: true }),
        });
        showToast(`MAC ${entry.mac} disalin dan ditandai sudah dipakai.`, 'success');
        applyEntryUpdateInPlace(updated);
      } catch (err) {
        copyBtn.disabled = false;
        showToast(err.message, 'error');
      }
    });

    if (entry.is_used) {
      const resetUsedBtn = document.createElement('button');
      resetUsedBtn.type = 'button';
      resetUsedBtn.className = 'btn btn-secondary btn-sm';
      resetUsedBtn.textContent = 'Reset Pakai';
      resetUsedBtn.addEventListener('click', async () => {
        resetUsedBtn.disabled = true;
        try {
          const updated = await api(`/api/macs/${encodeURIComponent(entry.id)}/used`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ used: false }),
          });
          showToast(`Status pakai ${entry.mac} direset.`, 'success');
          applyEntryUpdateInPlace(updated);
        } catch (err) {
          resetUsedBtn.disabled = false;
          showToast(err.message, 'error');
        }
      });
      actionsEl.appendChild(resetUsedBtn);
    }

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn btn-secondary btn-sm';
    toggleBtn.textContent = entry.is_disabled ? 'Aktifkan' : 'Nonaktifkan';
    toggleBtn.addEventListener('click', async () => {
      toggleBtn.disabled = true;
      try {
        const updated = await api(`/api/macs/${encodeURIComponent(entry.id)}/toggle`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ disabled: !entry.is_disabled }),
        });
        showToast(
          entry.is_disabled ? `MAC ${entry.mac} diaktifkan.` : `MAC ${entry.mac} dinonaktifkan.`,
          'success'
        );
        applyEntryUpdateInPlace(updated);
      } catch (err) {
        toggleBtn.disabled = false;
        showToast(err.message, 'error');
      }
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn btn-danger-outline btn-sm';
    deleteBtn.textContent = 'Hapus';
    deleteBtn.addEventListener('click', () => {
      askDelete({
        type: 'one',
        id: entry.id,
        title: 'Hapus MAC Address',
        message: `Hapus MAC ${entry.mac} dari daftar?`,
      });
    });

    actionsEl.prepend(copyBtn);
    actionsEl.append(toggleBtn, deleteBtn);

    row.append(macEl, expEl, chEl, badgesEl, actionsEl);
    return row;
  }

  function formatRemaining(expIso) {
    if (!expIso) return 'Tanpa tanggal valid';
    const diffMs = new Date(expIso).getTime() - Date.now();
    const days = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    if (days < 0) return `Sudah lewat ${Math.abs(days)} hari`;
    if (days === 0) return 'Berakhir hari ini';
    return `Sisa ${days} hari`;
  }

  function askDelete(payload) {
    state.pendingDelete = payload;
    els.confirmModalTitle.textContent = payload.title;
    els.confirmModalMsg.textContent = payload.message;
    openModal('confirm-modal');
  }

  async function executePendingDelete() {
    if (!state.pendingDelete) return;
    els.confirmDeleteBtn.disabled = true;
    try {
      const p = state.pendingDelete;
      if (p.type === 'one') {
        await api(`/api/macs/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
        showToast('MAC berhasil dihapus.', 'success');
        applyDeleteOneInPlace(p.id);
      } else if (p.type === 'portal') {
        await api(`/api/macs/portal?portal=${encodeURIComponent(p.portal)}`, { method: 'DELETE' });
        showToast(`Semua MAC di ${p.portal} dihapus.`, 'success');
        applyDeletePortalInPlace(p.portal);
      } else if (p.type === 'all') {
        await api('/api/macs', {
          method: 'DELETE',
          headers: { 'X-Confirm-Delete': 'ALL' },
        });
        showToast('Semua data MAC berhasil dihapus.', 'success');
        applyDeleteAllInPlace();
      }
      closeModal('confirm-modal');
      state.pendingDelete = null;
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      els.confirmDeleteBtn.disabled = false;
    }
  }

  async function handleImportSubmit() {
    els.importError.classList.add('hidden');
    els.submitImportBtn.disabled = true;

    try {
      let result;
      if (state.importTab === 'paste') {
        const text = els.pasteTextarea.value.trim();
        if (!text) {
          throw new Error('Tempel teks daftar MAC terlebih dahulu.');
        }
        result = await api('/api/macs/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });
      } else {
        if (!state.selectedFile) {
          throw new Error('Pilih file .txt terlebih dahulu.');
        }
        const fd = new FormData();
        fd.append('file', state.selectedFile);
        result = await api('/api/macs/import', {
          method: 'POST',
          body: fd,
        });
      }

      closeModal('import-modal');
      els.pasteTextarea.value = '';
      state.selectedFile = null;
      els.fileInput.value = '';
      els.fileNameLabel.textContent = 'Maksimal ukuran file 20 MB';
      showToast(
        `Terdeteksi ${result.detected} MAC (${result.added} baru, ${result.updated} diperbarui).`,
        'success'
      );
      loadMacs();
    } catch (err) {
      els.importError.textContent = err.message;
      els.importError.classList.remove('hidden');
    } finally {
      els.submitImportBtn.disabled = false;
    }
  }

  async function handlePasswordSubmit(e) {
    e.preventDefault();
    els.passwordError.classList.add('hidden');
    const currentPassword = els.currentPassword.value;
    const newPassword = els.newPassword.value;

    if (newPassword.length < 6) {
      els.passwordError.textContent = 'Password baru minimal 6 karakter.';
      els.passwordError.classList.remove('hidden');
      return;
    }

    els.savePasswordBtn.disabled = true;
    try {
      await api('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      closeModal('password-modal');
      els.passwordForm.reset();
      showToast('Password admin berhasil diperbarui.', 'success');
    } catch (err) {
      els.passwordError.textContent = err.message;
      els.passwordError.classList.remove('hidden');
    } finally {
      els.savePasswordBtn.disabled = false;
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  // Event Wiring
  els.authForm.addEventListener('submit', handleAuthSubmit);
  els.authThemeBtn.addEventListener('click', toggleTheme);
  els.themeToggleBtn.addEventListener('click', toggleTheme);

  els.accountMenuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = els.accountDropdown.classList.toggle('hidden');
    els.accountMenuBtn.setAttribute('aria-expanded', String(!open));
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.account-menu')) {
      els.accountDropdown.classList.add('hidden');
      els.accountMenuBtn.setAttribute('aria-expanded', 'false');
    }
  });

  els.openPasswordBtn.addEventListener('click', () => {
    els.accountDropdown.classList.add('hidden');
    els.passwordError.classList.add('hidden');
    els.passwordForm.reset();
    openModal('password-modal');
    els.currentPassword.focus();
  });

  els.logoutBtn.addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state.authenticated = false;
    showAuthView();
  });

  let searchTimer = null;
  els.searchInput.addEventListener('input', (e) => {
    state.search = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadMacs, 220);
  });

  els.portalFilter.addEventListener('change', (e) => {
    state.portal = e.target.value;
    loadMacs();
  });

  els.sortSelect.addEventListener('change', (e) => {
    state.sort = e.target.value;
    loadMacs();
  });

  els.statusTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      els.statusTabs.forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      state.status = btn.dataset.status || 'all';
      loadMacs();
    });
  });

  els.deleteAllBtn.addEventListener('click', () => {
    const total = state.lastResult?.stats?.total || 0;
    if (total === 0) {
      showToast('Tidak ada data untuk dihapus.');
      return;
    }
    askDelete({
      type: 'all',
      title: 'Hapus Semua Data MAC',
      message: `Semua ${total} MAC address akan dihapus permanen. Lanjutkan?`,
    });
  });

  els.retryLoadBtn.addEventListener('click', loadMacs);
  els.emptyImportBtn.addEventListener('click', () => {
    els.importError.classList.add('hidden');
    openModal('import-modal');
  });
  els.emptyResetBtn.addEventListener('click', () => {
    state.search = '';
    state.portal = '';
    state.status = 'all';
    els.searchInput.value = '';
    els.portalFilter.value = '';
    els.statusTabs.forEach((b) => {
      const active = b.dataset.status === 'all';
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    loadMacs();
  });

  els.openImportBtn.addEventListener('click', () => {
    els.importError.classList.add('hidden');
    openModal('import-modal');
  });

  els.importTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.importTab;
      state.importTab = target;
      els.importTabs.forEach((t) => {
        const active = t.dataset.importTab === target;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      els.importTabPaste.classList.toggle('hidden', target !== 'paste');
      els.importTabFile.classList.toggle('hidden', target !== 'file');
    });
  });

  els.fileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) {
      state.selectedFile = file;
      els.fileNameLabel.textContent = `File dipilih: ${file.name} (${Math.ceil(file.size / 1024)} KB)`;
    }
  });

  els.fileDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.fileDropzone.classList.add('dragover');
  });

  els.fileDropzone.addEventListener('dragleave', () => {
    els.fileDropzone.classList.remove('dragover');
  });

  els.fileDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.fileDropzone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      state.selectedFile = file;
      els.fileNameLabel.textContent = `File dipilih: ${file.name} (${Math.ceil(file.size / 1024)} KB)`;
    }
  });

  els.submitImportBtn.addEventListener('click', handleImportSubmit);
  els.confirmDeleteBtn.addEventListener('click', executePendingDelete);
  els.passwordForm.addEventListener('submit', handlePasswordSubmit);

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        backdrop.classList.add('hidden');
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllModals();
    }
  });

  boot();
})();
