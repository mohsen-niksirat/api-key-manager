// app.js - Main application logic

import { APIKeyStorage } from './storage.js';
import { ProviderManager, maskKey, getProviderIcon, getProviderAccent, escapeHtml } from './providers.js';
import {
  encryptWithPassword,
  decryptWithPassword,
  isEncrypted,
  makeVerifier,
  verifyPassword
} from './crypto.js';
import { I18n } from './i18n.js';
import { testKey, testAllKeys, fetchModels, parseModelsResponse } from './keytester.js';
import { initVault3DCanvas, bindCardTilt3D } from './vault3d.js';

const BACKUP_PREFIX = 'AKM-ENCRYPTED-BACKUP:v1:';

/** Inline SVG icon from the sprite defined in index.html. */
const icon = (name, cls = 'icon') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

export class App {
  constructor() {
    this.storage = new APIKeyStorage();
    this.providerManager = new ProviderManager(this.storage);
    this.activeProvider = null;
    this.editMode = false;
    this.masterPassword = null;
    this.encryptEnabled = false;
    this.i18n = new I18n(I18n.detectLang());
    this.visibleKeys = new Set(); // key ids currently revealed via eye toggle
    this.decryptedKeys = new Map(); // in-memory cache of decrypted key values
    this.pendingEncryptedImport = null;
    this.listFilter = 'all';
    this.listSort = 'pinned';
    this.cardLayout = 'auto';
    this.vault3d = null;
    this.lock3d = null;
  }

  /** Translate helper bound to the current language. */
  t(key, params) {
    return this.i18n.t(key, params);
  }

  async init() {
    await this.storage.init();
    await this.providerManager.seedIfEmpty();
    const savedLang = await this.storage.getSetting('language');
    this.i18n.setLang(savedLang || I18n.detectLang());
    this.bindEvents();
    this.init3D();
    await this.loadSettings();
    await this.initEncryption();
    await this.loadProviders();
    this.registerServiceWorker();
  }

  init3D() {
    this.vault3d = initVault3DCanvas(document.getElementById('vault3dCanvas'), { mode: 'hero' });
    this.lock3d = initVault3DCanvas(document.getElementById('vaultLock3dCanvas'), { mode: 'lock' });
    bindCardTilt3D(document.getElementById('providersContainer'));

    const modalEncrypt = document.getElementById('modalEncrypt');
    modalEncrypt?.addEventListener('input', (e) => {
      if (e.target instanceof HTMLInputElement && e.target.type === 'password') {
        this.lock3d?.pulse(0.45);
      }
    });
  }

  registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(err => {
        console.warn('Service worker registration failed:', err);
      });
    }
  }

  bindEvents() {
    document.getElementById('btnAddProvider')?.addEventListener('click', () => this.openModal('modalAddProvider'));
    document.getElementById('btnBrowseDirectory')?.addEventListener('click', () => this.openDirectory());
    document.getElementById('btnImport')?.addEventListener('click', () => document.getElementById('importFile').click());
    document.getElementById('importFile')?.addEventListener('change', (e) => this.handleImport(e));
    document.getElementById('btnExport')?.addEventListener('click', () => this.exportData());
    document.getElementById('btnDownload')?.addEventListener('click', () => this.downloadData());
    document.getElementById('btnSettings')?.addEventListener('click', () => this.openSettings());
    document.getElementById('globalSearch')?.addEventListener('input', (e) => this.handleSearch(e.target.value));
    document.getElementById('btnClearSearch')?.addEventListener('click', () => this.clearSearch());
    document.getElementById('themeToggle')?.addEventListener('click', () => this.toggleTheme());
    document.getElementById('directorySearch')?.addEventListener('input', (e) => this.renderDirectory(e.target.value));
    document.getElementById('langSelect')?.addEventListener('change', (e) => this.changeLanguage(e.target.value));
    document.getElementById('langSelectSettings')?.addEventListener('change', (e) => this.changeLanguage(e.target.value));
    document.getElementById('btnTrash')?.addEventListener('click', () => this.openTrash());
    document.getElementById('exportProvidersOnly')?.addEventListener('change', () => this.refreshExportTextarea());

    // Auto-extract model IDs when pasting a /models JSON response into a models input
    document.addEventListener('paste', (e) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement) || target.name !== 'models') return;
      const text = (e.clipboardData || window.clipboardData)?.getData('text')?.trim();
      if (!text || (text[0] !== '{' && text[0] !== '[')) return;
      try {
        const models = parseModelsResponse(JSON.parse(text));
        if (models.length > 0) {
          e.preventDefault();
          target.value = models.join(', ');
          this.showToast(this.t('toastModelsFetched', { n: models.length }));
        }
      } catch {
        // Not valid JSON; let normal paste proceed
      }
    });
    document.getElementById('sortSelect')?.addEventListener('change', (e) => {
      this.listSort = e.target.value;
      this.loadProviders();
    });
    document.getElementById('filterChips')?.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      this.listFilter = chip.dataset.filter;
      document.querySelectorAll('#filterChips .chip').forEach(c => c.classList.toggle('active', c === chip));
      this.loadProviders();
    });
    document.getElementById('layoutSwitcher')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.layout-btn');
      if (!btn) return;
      this.setCardLayout(btn.dataset.layout);
    });

    // Close modals via backdrop click
    document.querySelectorAll('.modal').forEach(modal => {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) this.closeModal(modal.id);
      });
    });

    // Global delegated handlers for data-action and [data-stop]
    document.addEventListener('click', (e) => {
      const stopper = e.target.closest('[data-stop]');
      if (stopper) e.stopPropagation();

      const actionEl = e.target.closest('[data-action]');
      if (!actionEl) return;

      const { action, id, keyId, value, url, modal } = actionEl.dataset;
      switch (action) {
        case 'copy':
          this.copyToClipboard(value ?? '', actionEl);
          break;
        case 'view':
          this.viewProvider(id);
          break;
        case 'add-key':
          this.addKeyToProvider(id);
          break;
        case 'toggle-pin':
          this.togglePin(id);
          break;
        case 'open-website':
          this.openWebsite(url);
          break;
        case 'open-key-tester':
          this.openKeyTester(id);
          break;
        case 'delete-provider':
          this.deleteProvider(id);
          break;
        case 'restore-provider':
          this.restoreProvider(id);
          break;
        case 'purge-provider':
          this.purgeProvider(id);
          break;
        case 'run-bulk-key-test':
          this.runBulkKeyTest(id);
          break;
        case 'add-from-directory':
          this.addFromDirectory(id);
          break;
        case 'toggle-key-visibility':
          this.toggleKeyVisibility(Number(keyId));
          break;
        case 'test-single-key':
          this.testSingleKey(Number(keyId));
          break;
        case 'copy-key':
          this.copyKey(Number(keyId), actionEl);
          break;
        case 'delete-key':
          this.deleteKey(Number(keyId));
          break;
        case 'restore-key':
          this.restoreKey(Number(keyId));
          break;
        case 'purge-key':
          this.purgeKey(Number(keyId));
          break;
        case 'close-modal':
          this.closeModal(modal);
          break;
        case 'disable-encryption':
          this.disableEncryption();
          break;
        case 'toggle-edit-mode':
          this.toggleEditMode();
          break;
        case 'copy-export':
          this.copyExport?.();
          break;
        case 'cancel-encrypted-import':
          this.cancelEncryptedImport();
          break;
        case 'confirm-encrypted-import':
          this.confirmEncryptedImport();
          break;
        case 'download-plain-backup':
          this.downloadPlainBackup();
          break;
        case 'download-providers-only':
          this.downloadProvidersOnly();
          break;
        case 'empty-trash':
          this.emptyTrash();
          break;
        case 'toggle-encrypt-settings':
          this.toggleEncryptFromSettings(actionEl);
          break;
        case 'fetch-models':
          this.fetchModelsForForm(modal, actionEl);
          break;
      }
    });

    // Escape closes the topmost open modal; Tab stays trapped inside it
    document.addEventListener('keydown', (e) => {
      const open = document.querySelector('.modal.open');
      if (!open) return;
      if (e.key === 'Escape') {
        this.closeModal(open.id);
        return;
      }
      if (e.key !== 'Tab') return;
      const focusables = Array.from(
        open.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
      ).filter(el => el instanceof HTMLElement && !el.disabled && el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!open.contains(document.activeElement)) {
        first.focus();
        e.preventDefault();
      } else if (e.shiftKey && document.activeElement === first) {
        last.focus();
        e.preventDefault();
      } else if (!e.shiftKey && document.activeElement === last) {
        first.focus();
        e.preventDefault();
      }
    });
  }

  // ---------- i18n ----------

  changeLanguage(lang) {
    this.i18n.setLang(lang);
    this.storage.saveSetting('language', lang);
    this.applyLanguage();
  }

  applyLanguage() {
    this.i18n.applyToDOM();
    const langSelect = document.getElementById('langSelect');
    const langSelectSettings = document.getElementById('langSelectSettings');
    if (langSelect) langSelect.value = this.i18n.getLang();
    if (langSelectSettings) langSelectSettings.value = this.i18n.getLang();
    document.title = this.t('appTitle');
    this.loadProviders();
    if (document.getElementById('modalDirectory')?.classList.contains('open')) {
      this.renderDirectory(document.getElementById('directorySearch')?.value || '');
    }
  }

  async loadProviders() {
    const query = document.getElementById('globalSearch')?.value || '';
    const [providers, allProviders] = await Promise.all([
      this.providerManager.listProviders({
        query,
        filter: this.listFilter,
        sort: this.listSort
      }),
      this.providerManager.getAllProviders(true)
    ]);
    this.renderProviders(providers, { query, allCount: allProviders.length });
    await this.updateStatsStrip(allProviders);
  }

  async updateStatsStrip(allProviders) {
    const strip = document.getElementById('statsStrip');
    if (!strip) return;
    const totalProviders = allProviders.length;
    const totalKeys = allProviders.reduce((sum, p) => sum + (p.keys?.length || 0), 0);
    const encStateKey = !this.encryptEnabled ? 'plaintext' : (this.masterPassword ? 'unlocked' : 'locked');
    this.vault3d?.setState(encStateKey);
    this.lock3d?.setState(encStateKey);

    const encState = !this.encryptEnabled
      ? { label: this.t('statsEncryptedOff'), cls: 'off' }
      : (this.masterPassword
        ? { label: this.t('statsEncryptedOn'), cls: 'ok' }
        : { label: this.t('statsEncryptedLocked'), cls: 'warn' });
    const lastBackupRaw = await this.storage.getSetting('lastBackup');
    const lastBackup = lastBackupRaw ? new Date(lastBackupRaw).toLocaleDateString() : this.t('statsNever');

    strip.innerHTML = `
      <div class="stat-pill"><span class="stat-label">${escapeHtml(this.t('statsProviders'))}</span><strong class="stat-val">${totalProviders}</strong></div>
      <div class="stat-pill"><span class="stat-label">${escapeHtml(this.t('statsKeys'))}</span><strong class="stat-val">${totalKeys}</strong></div>
      <div class="stat-pill"><span class="stat-dot ${encState.cls}" aria-hidden="true"></span><span class="stat-label">${escapeHtml(this.t('statsEncryption'))}</span><strong class="stat-val">${escapeHtml(encState.label)}</strong></div>
      <div class="stat-pill"><span class="stat-label">${escapeHtml(this.t('statsLastBackup'))}</span><strong class="stat-val">${escapeHtml(lastBackup)}</strong></div>
    `;
  }

  renderProviders(providers, meta = {}) {
    const container = document.getElementById('providersContainer');
    if (!container) return;

    if (!providers.length) {
      const hasFilter = Boolean((meta.query || '').trim() || this.listFilter !== 'all');
      const title = hasFilter ? this.t('noResults') : this.t('noProviders');
      const hint = hasFilter ? this.t('noResultsHint') : this.t('noProvidersHint');
      container.innerHTML = `
        <div class="empty-state-full">
          <div class="empty-icon-ring">${icon(hasFilter ? 'search' : 'dial')}</div>
          <h3>${escapeHtml(title)}</h3>
          <p>${escapeHtml(hint)}</p>
        </div>`;
      return;
    }

    const pinned = providers.filter(p => p.pinned);
    const rest = providers.filter(p => !p.pinned);

    if (pinned.length && rest.length && this.listSort === 'pinned') {
      container.innerHTML = `
        <section class="providers-section pinned-section">
          <div class="section-heading">${icon('pin-filled')}<span>${escapeHtml(this.t('pinnedSection'))}</span><span class="section-count">${pinned.length}</span></div>
          <div class="providers-grid pinned-grid">${pinned.map((p, i) => this.renderProviderCard(p, i)).join('')}</div>
        </section>
        <section class="providers-section all-providers-section">
          <div class="section-heading"><span>${escapeHtml(this.t('allProvidersSection'))}</span><span class="section-count">${rest.length}</span></div>
          <div class="providers-grid">${rest.map((p, i) => this.renderProviderCard(p, pinned.length + i)).join('')}</div>
        </section>`;
    } else {
      container.innerHTML = `<div class="providers-grid ${pinned.length === providers.length ? 'pinned-grid' : ''}">${providers.map((p, i) => this.renderProviderCard(p, i)).join('')}</div>`;
    }

    container.querySelectorAll('.provider-card').forEach(card => {
      card.addEventListener('click', (e) => {
        if (!e.target.closest('button')) {
          this.viewProvider(card.dataset.provider);
        }
      });
    });
  }

  renderProviderCard(provider, index = 0) {
    const safeId = escapeHtml(provider.id);
    const accent = getProviderAccent(provider.id);
    const name = escapeHtml(provider.name || 'Untitled');
    const baseUrl = escapeHtml(provider.base_url || '');
    const keyCount = provider.keys?.length || 0;
    const activeKeys = provider.keys?.filter(k => k.status === 'active').length || 0;

    let body = `<div class="provider-body"><button class="no-keys" data-stop data-action="add-key" data-id="${safeId}">${escapeHtml(this.t('noKeysYet'))}</button></div>`;
    if (keyCount > 0) {
      const previews = provider.keys.slice(0, 2).map(k =>
        `<button class="key-preview" data-stop data-action="view" data-id="${safeId}">${isEncrypted(k.key) ? icon('lock') + ' ••••••••••••' : escapeHtml(maskKey(k.key))}</button>`
      ).join('');
      const more = keyCount > 2 ? `<span class="key-preview more">+${keyCount - 2} ${escapeHtml(this.t('more'))}</span>` : '';
      body = `
        <div class="provider-body">
          <div class="provider-meta-line">
            <span class="meta-dot ${activeKeys > 0 ? 'active' : ''}" aria-hidden="true"></span>
            <span>${activeKeys} ${escapeHtml(this.t('active'))}</span>
            <span class="meta-sep" aria-hidden="true">·</span>
            <span>${escapeHtml(this.t('total'))}: ${keyCount}</span>
          </div>
          <div class="keys-preview">${previews}${more}</div>
        </div>`;
    }

    const models = provider.models || [];
    const modelChips = models.length
      ? `<div class="card-models">${models.slice(0, 3).map(m =>
          `<button class="model-chip" data-stop data-action="copy" data-value="${escapeHtml(m)}" title="${escapeHtml(this.t('toastCopied'))}">${escapeHtml(m)}</button>`
        ).join('')}${models.length > 3 ? `<span class="model-chip more">+${models.length - 3}</span>` : ''}</div>`
      : '';

    const pinTitle = escapeHtml(provider.pinned ? this.t('unpin') : this.t('pin'));
    const pinBtn = `<button class="pin-btn ${provider.pinned ? 'pinned' : ''}" data-stop
      data-action="toggle-pin" data-id="${safeId}" title="${pinTitle}" aria-label="${pinTitle}">${icon(provider.pinned ? 'pin-filled' : 'pin')}</button>`;

    const staggerIndex = Math.min(index, 8);
    return `
      <div class="provider-card ${provider.pinned ? 'is-pinned' : ''}" data-provider="${safeId}" style="--brand: ${accent}; --i: ${staggerIndex}">
        <div class="provider-header">
          ${getProviderIcon(provider)}
          <div class="provider-info">
            <h3>${name} ${provider.pinned ? `<span class="pin-flag">${icon('pin-filled')}</span>` : ''}</h3>
            <button class="provider-base-url" data-stop data-action="copy" data-value="${baseUrl}" title="${escapeHtml(this.t('copyBaseUrl'))}" aria-label="${escapeHtml(this.t('copyBaseUrl'))}"><span class="url">${baseUrl}</span>${icon('copy')}</button>
          </div>
          ${pinBtn}
        </div>
        ${modelChips}
        ${body}
      </div>
    `;
  }

  openModal(id) {
    // Close any currently open modal (except the one we're opening)
    document.querySelectorAll('.modal.open').forEach(m => {
      if (m.id !== id) m.classList.remove('open');
    });

    const modal = document.getElementById(id);
    if (modal) {
      modal.classList.add('open');
      const firstInput = modal.querySelector('input, textarea, select');
      firstInput?.focus();
      return true;
    }
    return false;
  }

  closeModal(id) {
    const modal = document.getElementById(id);
    if (modal) {
      modal.classList.remove('open');
      this.editMode = false;
      this.activeProvider = null;
    }
  }

  async viewProvider(id) {
    const provider = await this.providerManager.getProvider(id);
    if (!provider) return;

    this.activeProvider = provider;
    this.editMode = false;
    const keys = await this.providerManager.getAPIKeys(id);

    const modal = document.getElementById('modalProviderDetail');
    const body = modal.querySelector('.modal-body');

    // Reset edit toggle
    const editToggle = document.getElementById('editModeToggle');
    if (editToggle) {
      editToggle.textContent = this.t('edit');
      editToggle.classList.remove('editing');
    }

    body.innerHTML = this.renderProviderDetail(provider, keys);
    this.openModal('modalProviderDetail');
  }

  renderProviderDetail(provider, keys) {
    const safeId = escapeHtml(provider.id);
    const accent = getProviderAccent(provider.id);
    const name = escapeHtml(provider.name || 'Untitled');
    const baseUrl = escapeHtml(provider.base_url || '');

    const keysTableHead = keys.length > 0 ? `
      <div class="keys-table-head" aria-hidden="true">
        <span>${escapeHtml(this.t('tableKeyName'))} / ${escapeHtml(this.t('tableValue'))}</span>
        <span>${escapeHtml(this.t('tableStatus'))}</span>
        <span>${escapeHtml(this.t('tableActions'))}</span>
      </div>` : '';

    const keysList = keys.length > 0 ? keysTableHead + keys.map(k => {
      const keyName = escapeHtml(k.name || this.t('unnamedKey'));
      const isEnc = isEncrypted(k.key);
      const lockBadge = isEnc ? `<span class="key-lock" title="${escapeHtml(this.t('encryptedAtRest'))}">${icon('lock')}</span>` : '';
      const revealed = this.visibleKeys.has(Number(k.id));
      const rawKey = this.decryptedKeys?.get(Number(k.id));
      const displayKey = revealed
        ? (rawKey ?? k.key)
        : (isEnc && !rawKey ? '••••••••••••' : maskKey(rawKey ?? k.key));
      const keyValue = escapeHtml(displayKey);
      const eyeTitle = escapeHtml(revealed ? this.t('hideKey') : this.t('showKey'));
      const eyeBtn = `
        <button class="icon-btn eye-btn${revealed ? ' revealed' : ''}" data-action="toggle-key-visibility" data-key-id="${Number(k.id)}" title="${eyeTitle}" aria-label="${eyeTitle}">${icon(revealed ? 'eye-off' : 'eye')}</button>`;
      const notes = k.notes ? `<div class="key-notes">${escapeHtml(k.notes)}</div>` : '';
      const expiry = k.expiry ? `<div class="key-expiry">${escapeHtml(this.t('expires'))}: ${new Date(k.expiry).toLocaleDateString()}</div>` : '';
      return `
        <div class="key-row ${revealed ? 'key-revealed' : ''}" data-key-id="${escapeHtml(k.id)}">
          <div class="key-info">
            <div class="key-name">${keyName} ${lockBadge}</div>
            <div class="key-value">${keyValue}</div>
            ${notes}${expiry}
          </div>
          <span class="key-status st-${escapeHtml(k.status || 'active')}">${escapeHtml(k.status || 'active')}</span>
          <div class="key-actions">
            ${eyeBtn}
            <button class="icon-btn" data-action="test-single-key" data-key-id="${Number(k.id)}" title="${escapeHtml(this.t('testThisKey'))}" aria-label="${escapeHtml(this.t('testThisKey'))}">${icon('test')}</button>
            <button class="icon-btn" data-action="copy-key" data-key-id="${Number(k.id)}" title="${escapeHtml(this.t('copyKey'))}" aria-label="${escapeHtml(this.t('copyKey'))}">${icon('copy')}</button>
            <button class="icon-btn danger" data-action="delete-key" data-key-id="${Number(k.id)}" title="${escapeHtml(this.t('deleteKey'))}" aria-label="${escapeHtml(this.t('deleteKey'))}">${icon('trash')}</button>
          </div>
        </div>
      `;
    }).join('') : `<div class="empty-state">${icon('key')}<span>${escapeHtml(this.t('noKeysForProvider'))}</span></div>`;

    const models = provider.models || [];
    const modelsList = models.length > 0 ?
      `<div class="models-section">
        <h4>${escapeHtml(this.t('models'))}</h4>
        <div class="models-tags">${models.map(m => {
          const model = escapeHtml(m);
          return `<button class="model-tag" title="${escapeHtml(this.t('toastCopied'))}" data-action="copy" data-value="${model}">${model}</button>`;
        }).join('')}</div>
        <div class="actions-row">
          <button class="btn btn-secondary btn-sm" data-action="copy" data-value="${baseUrl}">
            ${icon('copy')} ${escapeHtml(this.t('copyBaseUrl'))}
          </button>
          ${provider.website ? `<button class="btn btn-secondary btn-sm" data-action="open-website" data-url="${escapeHtml(provider.website)}">${icon('link')} ${escapeHtml(this.t('website'))}</button>` : ''}
        </div>
      </div>` : '';

    return `
      <div class="provider-detail">
        <div class="provider-detail-header" style="--brand: ${accent}">
          ${getProviderIcon(provider)}
          <div class="provider-detail-info">
            <h2>${name}</h2>
            <button class="provider-detail-base" data-action="copy" data-value="${baseUrl}" title="${escapeHtml(this.t('copyBaseUrl'))}" aria-label="${escapeHtml(this.t('copyBaseUrl'))}"><span class="url">${baseUrl}</span>${icon('copy')}</button>
          </div>
        </div>

        ${modelsList}

        <div class="keys-section">
          <div class="keys-header">
            <h3>${escapeHtml(this.t('apiKeys'))} (${keys.length})</h3>
            <div>
              ${keys.length > 0 ? `<button class="btn btn-secondary btn-sm" data-action="open-key-tester" data-id="${safeId}">${icon('test')} ${escapeHtml(this.t('testAllKeys'))}</button>` : ''}
              <button class="btn btn-primary btn-sm" data-action="add-key" data-id="${safeId}">
                ${icon('plus')} ${escapeHtml(this.t('addKey'))}
              </button>
              <button class="btn btn-secondary btn-sm" data-action="delete-provider" data-id="${safeId}">
                ${icon('trash')} ${escapeHtml(this.t('deleteProvider'))}
              </button>
            </div>
          </div>
          <div class="keys-list">${keysList}</div>
        </div>
      </div>
    `;
  }

  toggleEditMode() {
    if (!this.activeProvider) return;
    this.openEditProvider(this.activeProvider.id);
  }

  /** Resolve a key's plaintext value (decrypting if encrypted and masterPassword is available). */
  async resolveKeyPlaintext(keyObj) {
    if (!keyObj) return null;
    if (!isEncrypted(keyObj.key)) return keyObj.key;
    if (!this.masterPassword) {
      await this.openEncryptModal();
      return null;
    }
    try {
      const plain = await decryptWithPassword(this.masterPassword, keyObj.key);
      if (!this.decryptedKeys) this.decryptedKeys = new Map();
      this.decryptedKeys.set(Number(keyObj.id), plain);
      return plain;
    } catch (err) {
      this.showToast(this.t('toastDecryptFail'), 'error');
      return null;
    }
  }

  /** Reveal/hide the full key value for one row. */
  async toggleKeyVisibility(id) {
    id = Number(id);
    if (this.visibleKeys.has(id)) {
      this.visibleKeys.delete(id);
    } else {
      const keyObj = await this.providerManager.getAPIKeyById(id);
      if (keyObj && isEncrypted(keyObj.key)) {
        const plain = await this.resolveKeyPlaintext(keyObj);
        if (plain === null) return;
      }
      this.visibleKeys.add(id);
    }
    // Re-render just the detail modal if open
    if (this.activeProvider && document.getElementById('modalProviderDetail')?.classList.contains('open')) {
      this.viewProvider(this.activeProvider.id);
    }
  }

  async openEditProvider(id) {
    const provider = await this.providerManager.getProvider(id);
    if (!provider) return;

    const modal = document.getElementById('modalEditProvider');
    const form = modal.querySelector('form');
    form.dataset.providerId = provider.id;
    form.querySelector('input[name="name"]').value = provider.name || '';
    form.querySelector('input[name="base_url"]').value = provider.base_url || '';
    form.querySelector('input[name="models"]').value = (provider.models || []).join(', ');
    form.querySelector('input[name="website"]').value = provider.website || '';
    form.querySelector('input[name="logo"]').value = provider.logo || '';
    this.openModal('modalEditProvider');
  }

  async saveProviderEdits() {
    const modal = document.getElementById('modalEditProvider');
    const form = modal.querySelector('form');
    const id = form.dataset.providerId;
    if (!id) return;

    const name = form.querySelector('input[name="name"]').value.trim();
    const baseUrl = form.querySelector('input[name="base_url"]').value.trim();
    if (!name || !baseUrl) {
      this.showToast(this.t('toastFillRequired'), 'error');
      return;
    }

    const models = form.querySelector('input[name="models"]').value
      .split(',').map(s => s.trim()).filter(Boolean);
    const website = form.querySelector('input[name="website"]').value.trim() || null;
    const logo = form.querySelector('input[name="logo"]').value.trim() || null;

    try {
      await this.providerManager.updateProvider(id, { name, base_url: baseUrl, models, website, logo });
      modal.classList.remove('open');
      form.reset();
      this.loadProviders();
      if (this.activeProvider?.id === id) {
        this.viewProvider(id);
      }
      this.showToast(this.t('toastProviderUpdated'));
    } catch (err) {
      console.error('Error updating provider:', err);
      this.showToast(this.t('toastUpdateFailed'), 'error');
    }
  }

  async addKeyToProvider(providerId) {
    const modal = document.getElementById('modalAddKey');
    if (!modal) return;
    modal.dataset.providerId = providerId;
    modal.querySelector('form').reset();
    if (this.encryptEnabled && !this.masterPassword) {
      await this.openEncryptModal();
      return;
    }
    this.openModal('modalAddKey');
  }

  async saveKey() {
    const modal = document.getElementById('modalAddKey');
    const providerId = modal.dataset.providerId;
    const form = modal.querySelector('form');

    const key = form.querySelector('input[name="key"]').value.trim();
    const name = form.querySelector('input[name="name"]').value.trim();
    const expiry = form.querySelector('input[name="expiry"]').value;

    if (!key || !providerId) {
      this.showToast(this.t('toastEnterKey'), 'error');
      return;
    }

    if (this.encryptEnabled && !this.masterPassword) {
      await this.openEncryptModal();
      return;
    }

    try {
      await this.providerManager.addAPIKey(providerId, {
        name,
        key,
        notes: '',
        expiry: expiry ? new Date(expiry).toISOString() : null
      });

      modal.classList.remove('open');
      form.reset();
      this.loadProviders();
      if (this.activeProvider?.id === providerId) {
        this.viewProvider(providerId);
      }
      this.showToast(this.t('toastKeyAdded'));
    } catch (err) {
      console.error('Error saving key:', err);
      this.showToast(err.message, 'error');
    }
  }

  async copyKey(id, triggerEl) {
    const key = await this.providerManager.getAPIKeyById(id);
    if (key) {
      const plain = await this.resolveKeyPlaintext(key);
      if (plain !== null) {
        await this.copyToClipboard(plain, triggerEl);
      }
    }
  }

  async copyToClipboard(text, triggerEl) {
    const flashCopied = () => {
      if (!triggerEl) return;
      triggerEl.classList.add('copied');
      setTimeout(() => triggerEl.classList.remove('copied'), 1200);
    };
    try {
      await navigator.clipboard.writeText(text);
      flashCopied();
      this.showToast(this.t('toastCopied'));
    } catch (e) {
      // Fallback for non-secure contexts (e.g. plain http:// LAN access)
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        flashCopied();
        this.showToast(this.t('toastCopied'));
      } catch (err) {
        this.showToast(this.t('toastCopyFailed'), 'error');
      }
      ta.remove();
    }
  }

  openWebsite(url) {
    window.open(url, '_blank', 'noopener');
  }

  async deleteKey(id) {
    if (!confirm(this.t('confirmDeleteKey'))) return;
    await this.providerManager.softDeleteAPIKey(id);
    this.visibleKeys.delete(Number(id));
    this.decryptedKeys.delete(Number(id));
    this.showToast(this.t('toastTrashed'));
    if (this.activeProvider) {
      this.viewProvider(this.activeProvider.id);
    }
    this.loadProviders();
  }

  async deleteProvider(id) {
    const provider = await this.providerManager.getProvider(id);
    if (!confirm(this.t('confirmDeleteProvider', { name: provider?.name || '' }))) return;

    await this.providerManager.softDeleteProvider(id);
    this.closeModal('modalProviderDetail');
    this.loadProviders();
    this.showToast(this.t('toastTrashed'));
  }

  // ---------- Pin ----------

  async togglePin(id) {
    const pinned = await this.providerManager.togglePin(id);
    this.showToast(pinned ? this.t('pinned') : this.t('unpin'));
    this.loadProviders();
  }

  // ---------- Recycle bin ----------

  async openTrash() {
    this.openModal('modalTrash');
    await this.renderTrash();
  }

  async renderTrash() {
    const list = document.getElementById('trashList');
    if (!list) return;

    const { providers, keys } = await this.providerManager.getTrash();
    if (!providers.length && !keys.length) {
      list.innerHTML = `<div class="empty-state">${icon('trash')}<span>${escapeHtml(this.t('trashEmpty'))}</span></div>`;
      return;
    }

    const providerSection = providers.length ? `
      <h4 class="trash-section-title">${escapeHtml(this.t('deletedProviders'))} (${providers.length})</h4>
      ${providers.map(p => `
        <div class="trash-item">
          ${getProviderIcon(p)}
          <div class="trash-info">
            <div class="trash-name">${escapeHtml(p.name || p.id)}</div>
            <div class="trash-date">${p.deleted_at ? new Date(p.deleted_at).toLocaleString() : ''}</div>
          </div>
          <button class="btn btn-secondary btn-sm" data-action="restore-provider" data-id="${escapeHtml(p.id)}">${icon('restore')} ${escapeHtml(this.t('restore'))}</button>
          <button class="btn btn-danger btn-sm" data-action="purge-provider" data-id="${escapeHtml(p.id)}">${escapeHtml(this.t('deleteForever'))}</button>
        </div>
      `).join('')}` : '';

    const keysSection = keys.length ? `
      <h4 class="trash-section-title">${escapeHtml(this.t('deletedKeys'))} (${keys.length})</h4>
      ${keys.map(k => `
        <div class="trash-item">
          <div class="provider-icon-placeholder">${icon('key')}</div>
          <div class="trash-info">
            <div class="trash-name">${escapeHtml(k.name || this.t('unnamedKey'))}</div>
            <div class="trash-date">${k.deleted_at ? new Date(k.deleted_at).toLocaleString() : ''}</div>
          </div>
          <button class="btn btn-secondary btn-sm" data-action="restore-key" data-key-id="${Number(k.id)}">${icon('restore')} ${escapeHtml(this.t('restore'))}</button>
          <button class="btn btn-danger btn-sm" data-action="purge-key" data-key-id="${Number(k.id)}">${escapeHtml(this.t('deleteForever'))}</button>
        </div>
      `).join('')}` : '';

    list.innerHTML = providerSection + keysSection;
  }

  async restoreProvider(id) {
    await this.providerManager.restoreProvider(id);
    this.showToast(this.t('toastRestored'));
    this.loadProviders();
    this.renderTrash();
  }

  async restoreKey(id) {
    await this.providerManager.restoreAPIKey(id);
    this.showToast(this.t('toastRestored'));
    this.loadProviders();
    this.renderTrash();
  }

  async purgeProvider(id) {
    const provider = await this.providerManager.getProvider(id);
    if (!confirm(this.t('confirmPurge', { name: provider?.name || id }))) return;
    await this.providerManager.purgeProvider(id);
    this.renderTrash();
    this.loadProviders();
  }

  async purgeKey(id) {
    await this.providerManager.purgeAPIKey(id);
    this.renderTrash();
    this.loadProviders();
  }

  async emptyTrash() {
    if (!confirm(this.t('confirmEmptyTrash'))) return;
    await this.providerManager.emptyTrash();
    this.showToast(this.t('toastEmptied'));
    this.renderTrash();
    this.loadProviders();
  }

  // ---------- Key tester ----------

  async openKeyTester(providerId) {
    const provider = await this.providerManager.getProvider(providerId);
    if (!provider) return;
    const keys = await this.providerManager.getAPIKeys(providerId);
    if (!keys.length) return;

    const body = document.getElementById('keyTestBody');
    const modelOptions = (provider.models || []).map(m =>
      `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');

    body.innerHTML = `
      <div class="keytest-provider">${getProviderIcon(provider)} <strong>${escapeHtml(provider.name)}</strong></div>
      <div class="form-group keytest-controls">
        <label>${escapeHtml(this.t('testModel'))}</label>
        <select id="keyTestModel">
          <option value="">${escapeHtml(this.t('modelAuto'))}</option>
          ${modelOptions}
        </select>
      </div>
      <div class="keytest-actions">
        <button type="button" class="btn btn-primary" data-action="run-bulk-key-test" data-id="${escapeHtml(providerId)}">${icon('test')} ${escapeHtml(this.t('testAll'))} (${keys.length})</button>
      </div>
      <div id="keyTestResults" class="keytest-results">
        <p class="form-hint">${escapeHtml(this.t('corsHint'))}</p>
      </div>
    `;
    this.openModal('modalKeyTest');
  }

  async testSingleKey(keyId) {
    const key = await this.providerManager.getAPIKeyById(keyId);
    if (!key) return;
    const provider = await this.providerManager.getProvider(key.provider_id);
    if (!provider) return;

    const plain = await this.resolveKeyPlaintext(key);
    if (plain === null) return;
    const resolvedKey = { ...key, key: plain };

    // Ensure the test modal is visible with a spinner row for this key
    await this.openKeyTester(key.provider_id);
    const results = document.getElementById('keyTestResults');
    results.innerHTML = `
      <div class="keytest-row testing-row" id="singleTestRow">
        <span class="keytest-name">${escapeHtml(key.name || this.t('unnamedKey'))}</span>
        <span class="keytest-status pending"><span class="keytest-spinner" aria-hidden="true"></span>${escapeHtml(this.t('testing'))}</span>
      </div>`;

    const result = await testKey(provider, resolvedKey);
    const row = document.getElementById('singleTestRow');
    if (row) {
      row.className = `keytest-row ${result.ok ? 'pass' : 'fail'}`;
      row.innerHTML = `
        <span class="keytest-name">${escapeHtml(key.name || this.t('unnamedKey'))}</span>
        <span class="keytest-status ${result.ok ? 'pass' : 'fail'}">${icon(result.ok ? 'check' : 'x')} ${escapeHtml(result.detail)} <small>${result.ms}ms</small></span>`;
    }
  }

  async runBulkKeyTest(providerId) {
    const provider = await this.providerManager.getProvider(providerId);
    if (!provider) return;
    const keys = await this.providerManager.getAPIKeys(providerId);
    if (!keys.length) return;

    const resolvedKeys = [];
    for (const k of keys) {
      const plain = await this.resolveKeyPlaintext(k);
      if (plain === null) return;
      resolvedKeys.push({ ...k, key: plain });
    }

    const model = document.getElementById('keyTestModel')?.value || undefined;
    const results = document.getElementById('keyTestResults');

    results.innerHTML = resolvedKeys.map(k => `
      <div class="keytest-row testing-row" id="test-row-${Number(k.id)}">
        <span class="keytest-name">${escapeHtml(k.name || this.t('unnamedKey'))}</span>
        <span class="keytest-status pending"><span class="keytest-spinner" aria-hidden="true"></span>${escapeHtml(this.t('testing'))}</span>
      </div>`).join('');

    await testAllKeys(provider, resolvedKeys, {
      model,
      onProgress: (done, total, r) => {
        const row = document.getElementById(`test-row-${Number(r.keyId)}`);
        if (!row) return;
        row.className = `keytest-row ${r.ok ? 'pass' : 'fail'}`;
        row.innerHTML = `
          <span class="keytest-name">${escapeHtml(r.keyName || this.t('unnamedKey'))}</span>
          <span class="keytest-status ${r.ok ? 'pass' : 'fail'}">${icon(r.ok ? 'check' : 'x')} ${escapeHtml(r.detail)} <small>${r.ms}ms</small></span>`;
      }
    });
  }

  async fetchModelsForForm(modalId, btn) {
    const modal = document.getElementById(modalId);
    const form = modal?.querySelector('form');
    if (!form) return;

    const baseUrl = form.querySelector('input[name="base_url"]')?.value.trim() || '';
    if (!baseUrl) {
      this.showToast(this.t('toastEnterBaseUrl'), 'error');
      return;
    }

    let apiKey = form.querySelector('input[name="initial_key"]')?.value.trim() || '';
    if (!apiKey && modalId === 'modalEditProvider' && form.dataset.providerId) {
      const keys = await this.providerManager.getAPIKeys(form.dataset.providerId);
      if (keys.length > 0) {
        const plain = await this.resolveKeyPlaintext(keys[0]);
        if (plain === null) return; // locked vault modal opened
        apiKey = plain;
      }
    }

    const origText = btn?.textContent;
    if (btn) {
      btn.disabled = true;
      btn.textContent = this.t('fetchingModels');
    }

    try {
      const models = await fetchModels(baseUrl, apiKey);
      if (!models.length) {
        this.showToast(this.t('toastNoModelsFound'), 'error');
        return;
      }
      const modelsInput = form.querySelector('input[name="models"]');
      if (modelsInput) {
        modelsInput.value = models.join(', ');
      }
      this.showToast(this.t('toastModelsFetched', { n: models.length }));
    } catch (err) {
      console.warn('Fetch models failed:', err);
      this.showToast(this.t('toastFetchModelsFailed'), 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText || this.t('fetchModels');
      }
    }
  }

  async saveProvider() {
    const modal = document.getElementById('modalAddProvider');
    const form = modal.querySelector('form');
    const name = form.querySelector('input[name="name"]').value.trim();
    const baseUrl = form.querySelector('input[name="base_url"]').value.trim();
    const models = form.querySelector('input[name="models"]').value
      .split(',').map(s => s.trim()).filter(Boolean);
    const website = form.querySelector('input[name="website"]').value.trim();
    const logo = form.querySelector('input[name="logo"]').value.trim();
    const initialKey = form.querySelector('input[name="initial_key"]')?.value.trim() || '';
    const initialKeyName = form.querySelector('input[name="initial_key_name"]')?.value.trim() || '';

    if (!name || !baseUrl) {
      this.showToast(this.t('toastFillRequired'), 'error');
      return;
    }

    if (initialKey && this.encryptEnabled && !this.masterPassword) {
      await this.openEncryptModal();
      return;
    }

    const created = await this.providerManager.addProvider({
      name,
      base_url: baseUrl,
      models,
      website,
      logo,
      is_custom: true,
      category: 'custom'
    });

    if (initialKey && created?.id) {
      await this.providerManager.addAPIKey(created.id, {
        name: initialKeyName || this.t('unnamedKey'),
        key: initialKey,
        notes: '',
        expiry: null
      });
    }

    modal.classList.remove('open');
    form.reset();
    this.loadProviders();
    this.showToast(this.t('toastProviderAdded'));
  }

  async buildProvidersOnlyExport() {
    const activeProviders = await this.providerManager.getAllProviders(false);
    const providers = activeProviders.map(p => ({
      id: p.id,
      name: p.name,
      base_url: p.base_url,
      models: Array.isArray(p.models) ? [...p.models] : [],
      website: p.website || null,
      logo: p.logo || null,
      category: p.category || 'other',
      is_custom: !!p.is_custom,
      pinned: !!p.pinned
    }));
    return {
      version: this.storage.version,
      type: 'providers-only',
      timestamp: new Date().toISOString(),
      providers,
      api_keys: [],
      settings: {}
    };
  }

  async refreshExportTextarea() {
    const modal = document.getElementById('modalExport');
    const providersOnly = document.getElementById('exportProvidersOnly')?.checked;
    const data = providersOnly
      ? await this.buildProvidersOnlyExport()
      : await this.storage.exportData();
    modal.querySelector('textarea').value = JSON.stringify(data, null, 2);
  }

  async exportData() {
    const checkbox = document.getElementById('exportProvidersOnly');
    if (checkbox) checkbox.checked = false;
    await this.refreshExportTextarea();
    this.openModal('modalExport');
  }

  async copyExport() {
    const textarea = document.getElementById('exportTextarea');
    if (textarea?.value) {
      await this.copyToClipboard(textarea.value);
    }
  }

  // ---------- Backup (encrypted or plain) ----------

  /** Download button opens the encrypted-backup flow. */
  async downloadData() {
    const form = document.getElementById('formBackup');
    form.reset();
    // Pre-fill with master password if encryption is unlocked
    if (this.encryptEnabled && this.masterPassword) {
      form.querySelector('input[name="password"]').value = this.masterPassword;
    }
    document.getElementById('backupDecryptSection').hidden = true;
    form.hidden = false;
    this.openModal('modalBackup');
  }

  async downloadEncryptedBackup() {
    const form = document.getElementById('formBackup');
    const password = form.querySelector('input[name="password"]').value;

    if (password.length < 8) {
      this.showToast(this.t('toastPwShort'), 'error');
      return;
    }

    try {
      const data = await this.storage.exportData();
      const cipher = await encryptWithPassword(password, JSON.stringify(data));
      this.saveBackupFile(BACKUP_PREFIX + cipher, 'application/octet-stream', '.akmbak');
      await this.storage.saveSetting('lastBackup', new Date().toISOString());
      this.loadProviders();
      this.showToast(this.t('toastEncryptedBackup'));
      this.closeModal('modalBackup');
    } catch (err) {
      console.error('Encrypted backup failed:', err);
      this.showToast(err.message, 'error');
    }
  }

  async downloadPlainBackup() {
    const data = await this.storage.exportData();
    this.saveBackupFile(JSON.stringify(data, null, 2), 'application/json', '.json');
    await this.storage.saveSetting('lastBackup', new Date().toISOString());
    this.loadProviders();
    this.showToast(this.t('toastBackupDownloaded'));
  }

  async downloadProvidersOnly() {
    const data = await this.buildProvidersOnlyExport();
    this.saveBackupFile(JSON.stringify(data, null, 2), 'application/json', '.json', 'api-providers-public');
    this.showToast(this.t('toastProvidersExported'));
  }

  saveBackupFile(content, mime, ext, prefix = 'api-keys-backup') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${prefix}-${new Date().toISOString().split('T')[0]}${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async handleImport(e) {
    const file = e.target.files[0];
    if (!file) return;

    try {
      const text = await file.text();

      // Encrypted backup?
      if (text.startsWith(BACKUP_PREFIX)) {
        this.pendingEncryptedImport = text.slice(BACKUP_PREFIX.length);
        const form = document.getElementById('formBackup');
        form.reset();
        form.hidden = true;
        document.getElementById('backupDecryptSection').hidden = false;
        this.openModal('modalBackup');
        document.getElementById('backupDecryptPassword')?.focus();
        return;
      }

      const data = JSON.parse(text);
      if (!data || !Array.isArray(data.providers)) {
        throw new Error('Invalid file format');
      }

      await this.confirmAndImport(data);
    } catch (err) {
      this.showToast(this.t('toastInvalidFile') + ': ' + err.message, 'error');
    } finally {
      e.target.value = '';
    }
  }

  cancelEncryptedImport() {
    this.pendingEncryptedImport = null;
    this.closeModal('modalBackup');
  }

  async confirmEncryptedImport() {
    if (!this.pendingEncryptedImport) return;
    const password = document.getElementById('backupDecryptPassword').value;

    try {
      const json = await decryptWithPassword(password, this.pendingEncryptedImport);
      const data = JSON.parse(json);
      if (!data || !Array.isArray(data.providers)) {
        throw new Error('Invalid backup structure');
      }
      this.pendingEncryptedImport = null;
      await this.confirmAndImport(data);
      this.showToast(this.t('toastBackupDecrypted'));
    } catch (err) {
      this.showToast(this.t('toastWrongPw'), 'error');
    }
  }

  async confirmAndImport(data) {
    const count = data.providers.length;
    if (!confirm(this.t('confirmImport', { n: count }))) return;

    await this.storage.importData(data);
    this.visibleKeys.clear();
    this.decryptedKeys.clear();
    this.masterPassword = null;
    await this.loadSettings();
    await this.initEncryption();
    this.showToast(this.t('toastImported'));
    this.loadProviders();
  }

  async openSettings() {
    const theme = await this.storage.getSetting('theme') || 'theme-dark';
    const autoSave = await this.storage.getSetting('autoSave');
    const modal = document.getElementById('modalSettings');
    modal.querySelector('#themeSelect').value = theme;
    modal.querySelector('#langSelectSettings').value = this.i18n.getLang();
    modal.querySelector('#autoSave').checked = autoSave !== false;
    modal.querySelector('#encryptToggle').checked = this.encryptEnabled;
    this.openModal('modalSettings');
  }

  toggleEncryptFromSettings(checkbox) {
    if (checkbox.checked && !this.encryptEnabled) {
      checkbox.checked = false;
      this.openEncryptModal();
    } else if (!checkbox.checked && this.encryptEnabled) {
      checkbox.checked = true;
      this.openEncryptModal();
    }
  }

  // ---------- Encryption ----------

  async initEncryption() {
    const verifier = await this.storage.getSetting('masterVerifier');
    this.encryptEnabled = !!verifier;
    this.providerManager.crypto = {
      encrypt: async (plain) => {
        if (!this.encryptEnabled || !this.masterPassword) return plain;
        return encryptWithPassword(this.masterPassword, plain);
      }
    };

    if (this.encryptEnabled && !this.masterPassword) {
      this.openEncryptModal();
    }
    this.updateEncryptStatus();
  }

  async openEncryptModal() {
    const setup = document.getElementById('formEncryptSetup');
    const unlock = document.getElementById('formEncryptUnlock');
    const actions = document.getElementById('encryptActions');

    if (this.encryptEnabled) {
      setup.hidden = true;
      unlock.hidden = false;
      actions.hidden = false;
    } else {
      setup.hidden = false;
      unlock.hidden = true;
      actions.hidden = true;
    }
    this.updateEncryptStatus();
    this.openModal('modalEncrypt');
  }

  async updateEncryptStatus() {
    const el = document.getElementById('encryptStatus');
    if (!el) return;
    if (!this.encryptEnabled) {
      el.innerHTML = `<span class="status-off">${escapeHtml(this.t('encryptStatusOff'))}</span>`;
      return;
    }
    const unlocked = !!this.masterPassword;
    const { encrypted, total } = await this.providerManager.refreshEncryptionStats();
    const text = unlocked
      ? this.t('encryptStatusUnlocked', { n: encrypted, t: total })
      : this.t('encryptStatusLocked', { n: encrypted, t: total });
    const cls = unlocked ? 'status-on' : 'status-locked';
    el.innerHTML = `<span class="${cls}">${escapeHtml(text)}</span>`;
  }

  async setupEncryption() {
    const form = document.getElementById('formEncryptSetup');
    const password = form.querySelector('input[name="password"]').value;
    const confirm = form.querySelector('input[name="confirm"]').value;

    if (password.length < 8) {
      this.showToast(this.t('toastPwShort'), 'error');
      return;
    }
    if (password !== confirm) {
      this.showToast(this.t('toastPwMismatch'), 'error');
      return;
    }

    try {
      this.showToast(this.t('toastEncrypting'));
      const count = await this.providerManager.encryptAllKeys(password);
      const verifier = await makeVerifier(password);
      await this.storage.saveSetting('masterVerifier', verifier);
      this.masterPassword = password;
      this.encryptEnabled = true;

      form.reset();
      this.closeModal('modalEncrypt');
      this.loadProviders();
      this.showToast(this.t('toastEncEnabled', { n: count }));
    } catch (err) {
      console.error('Encryption setup failed:', err);
      this.showToast(this.t('toastEncFail') + ': ' + err.message, 'error');
    }
  }

  async unlockEncryption() {
    const form = document.getElementById('formEncryptUnlock');
    const password = form.querySelector('input[name="password"]').value;
    const verifier = await this.storage.getSetting('masterVerifier');

    if (await verifyPassword(password, verifier)) {
      this.masterPassword = password;
      form.reset();
      this.closeModal('modalEncrypt');
      this.showToast(this.t('toastEncUnlocked'));
      this.updateEncryptStatus();
      this.loadProviders();
      this.vault3d?.pulse(1);
    } else {
      this.showToast(this.t('toastWrongPw'), 'error');
    }
  }

  async disableEncryption() {
    if (!confirm(this.t('confirmDisableEnc'))) return;

    const form = document.getElementById('formEncryptUnlock');
    let password = this.masterPassword;

    if (!password) {
      password = form.querySelector('input[name="password"]').value;
      const verifier = await this.storage.getSetting('masterVerifier');
      if (!(await verifyPassword(password, verifier))) {
        this.showToast(this.t('toastWrongPw'), 'error');
        return;
      }
    }

    try {
      const count = await this.providerManager.decryptAllKeys(password);
      await this.storage.saveSetting('masterVerifier', null);
      this.masterPassword = null;
      this.encryptEnabled = false;
      this.decryptedKeys.clear();
      this.closeModal('modalEncrypt');
      this.loadProviders();
      this.showToast(this.t('toastEncDisabled', { n: count }));
    } catch (err) {
      console.error('Decryption failed:', err);
      this.showToast(this.t('toastDecryptFail') + ': ' + err.message, 'error');
    }
  }

  // ---------- Provider Directory ----------

  async openDirectory() {
    this.openModal('modalDirectory');
    await this.renderDirectory('');
  }

  async renderDirectory(filter = '') {
    const list = document.getElementById('directoryList');
    if (!list) return;

    const directory = await this.providerManager.loadDirectory();
    const existing = await this.providerManager.getAllProviders();
    const existingIds = new Set(existing.map(p => p.id));

    const lower = (filter || '').toLowerCase();
    const items = directory.filter(p =>
      !lower ||
      (p.name || '').toLowerCase().includes(lower) ||
      (p.category || '').toLowerCase().includes(lower) ||
      (p.base_url || '').toLowerCase().includes(lower)
    );

    if (!items.length) {
      list.innerHTML = `<div class="empty-state">${escapeHtml(this.t('noMatch'))}</div>`;
      return;
    }

    list.innerHTML = items.map(p => {
      const added = existingIds.has(p.id);
      const safeId = escapeHtml(p.id);
      return `
        <div class="directory-item">
          ${getProviderIcon(p)}
          <div class="directory-info">
            <div class="directory-name">${escapeHtml(p.name)} <span class="directory-category">${escapeHtml(p.category || '')}</span></div>
            <div class="directory-url">${escapeHtml(p.base_url)}</div>
          </div>
          ${added
            ? `<span class="directory-added">${escapeHtml(this.t('added'))}</span>`
            : `<button class="btn btn-primary btn-sm" data-action="add-from-directory" data-id="${safeId}">${escapeHtml(this.t('addAction'))}</button>`}
        </div>
      `;
    }).join('');
  }

  async addFromDirectory(id) {
    const directory = await this.providerManager.loadDirectory();
    const entry = directory.find(p => p.id === id);
    if (!entry) return;

    const result = await this.providerManager.addFromDirectory(entry);
    if (result.added) {
      this.showToast(this.t('toastAddedProvider', { name: entry.name }));
      this.loadProviders();
      this.renderDirectory(document.getElementById('directorySearch')?.value || '');
    } else {
      this.showToast(this.t('toastAlreadyExists'), 'error');
    }
  }

  // ---------- Search ----------

  clearSearch() {
    const input = document.getElementById('globalSearch');
    if (input) {
      input.value = '';
      input.focus();
    }
    this.loadProviders();
  }

  setCardLayout(layout, persist = true) {
    const valid = ['auto', '2col', '1col', 'minimal'];
    const next = valid.includes(layout) ? layout : 'auto';
    this.cardLayout = next;
    const container = document.getElementById('providersContainer');
    if (container) container.dataset.layout = next;
    document.querySelectorAll('#layoutSwitcher .layout-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.layout === next);
    });
    if (persist) {
      this.storage.saveSetting('cardLayout', next);
    }
  }

  async loadSettings() {
    const theme = await this.storage.getSetting('theme');
    this.applyTheme(theme || 'theme-dark');
    const savedLayout = await this.storage.getSetting('cardLayout');
    this.setCardLayout(savedLayout || 'auto', false);
    this.applyLanguage();
    // Reflect system theme changes live when theme=system
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
      this.storage.getSetting('theme').then(t => {
        if (t === 'theme-system') this.applyTheme('theme-system');
      });
    });
  }

  applyTheme(theme) {
    if (theme === 'theme-system') {
      const prefersLight = window.matchMedia('(prefers-color-scheme: light)').matches;
      document.body.className = prefersLight ? 'theme-light' : 'theme-dark';
    } else if (theme === 'theme-light' || theme === 'theme-dark') {
      document.body.className = theme;
    }
    this.vault3d?.redraw();
    this.lock3d?.redraw();
  }

  async saveSettings() {
    const modal = document.getElementById('modalSettings');
    const theme = modal.querySelector('#themeSelect').value;
    const autoSave = modal.querySelector('#autoSave').checked;

    await this.storage.saveSetting('theme', theme);
    await this.storage.saveSetting('autoSave', autoSave);

    this.applyTheme(theme);
    modal.classList.remove('open');
    this.showToast(this.t('toastSettingsSaved'));
  }

  async toggleTheme() {
    const next = document.body.classList.contains('theme-dark') ? 'theme-light' : 'theme-dark';
    this.applyTheme(next);
    await this.storage.saveSetting('theme', next);
  }

  async handleSearch(query) {
    const clearBtn = document.getElementById('btnClearSearch');
    if (clearBtn) clearBtn.hidden = !query;
    await this.loadProviders();
  }

  showToast(message, type = 'success') {
    let container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast ${type === 'error' ? 'error' : ''}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('show');
      setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
      }, 2400);
    }, 40);
  }
}

// Initialize app in browser context
if (typeof window !== 'undefined') {
  window.app = new App();
  window.addEventListener('load', () => {
    window.app.init().then(() => {
      window.app.showToast(window.app.t('toastLoaded'));
    }).catch(err => {
      console.error('Init error:', err);
      window.app.showToast('Failed to load', 'error');
    });
  });
}
