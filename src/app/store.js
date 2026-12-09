import {
  APP_VERSION,
  DEFAULT_GITHUB_CLIENT_ID,
  DEFAULT_PRIVATE_CONFIG_REPO
} from '../core/constants.js';
import {
  buildShareLinksAndMessage,
  createAnySubAdminAssignCode,
  createBindingApprovalCode,
  createBindingRequestCode,
  createGistHubSyncCode,
  createGistUpdateCode,
  createSubAdminAssignCode,
  decryptAccounts,
  encryptAccounts,
  generateAesKeyBase64,
  generateUuid,
  isNewerVersion,
  parseBindingRequest,
  parseGistHubSyncCode,
  parseGistUpdateCode,
  parseShareReference,
  parseSubAdminAssignCode,
  verifyBindingApprovalCode
} from '../core/crypto.js';
import {
  ensureOrCreateStateGist,
  fetchGistState,
  fetchPrivateRepoApiConfig,
  normalizeSubAdminForToday,
  saveGistState,
  todayDateString
} from '../core/gistHub.js';
import {
  fetchLatestRelease,
  pollGitHubDeviceToken,
  requestGitHubDeviceCode,
  resolveLatestReleaseDownloadInfo,
  verifyAdminGitHubToken
} from '../core/githubAuth.js';
import { submitQrForProfile, testProfileLogin } from '../core/apiClient.js';
import {
  clearSubAdminCredential,
  exportConfigToJson,
  exportHubCredentialsJson,
  factoryResetAllData,
  importConfigFromJson,
  importHubCredentialsJson,
  loadApiConfig,
  loadApiReadOnlyToken,
  loadDeviceBindingState,
  loadMyShareIds,
  loadPrivateApiSyncedAt,
  loadPrivateConfigPath,
  loadPrivateConfigRepo,
  loadProfiles,
  loadPwaSettings,
  loadSubAdminCredential,
  loadSyncedGistHub,
  loadUpdateConfig,
  recordMyShareId,
  saveApiConfig,
  saveApiReadOnlyToken,
  saveDeviceBinding,
  savePrivateApiSyncedAt,
  savePrivateConfigRepo,
  saveProfiles,
  savePwaSettings,
  saveSelectedBindEmail,
  saveSubAdminCredential,
  saveSyncedGistHub,
  saveUpdateConfig
} from '../core/storage.js';

export class AppStore {
  constructor() {
    this.listeners = new Set();
    this.deviceFlowAbort = null;
    this.state = {
      initialized: false,
      activeTab: 'scan', // 'scan' | 'profiles' | 'settings'
      previousTab: 'scan',
      deviceBinding: { deviceId: '', selectedEmail: '', boundEmail: '', isBound: false },
      bindingRequestCode: '',
      profiles: [],
      apiConfig: loadApiConfig(),
      updateConfig: loadUpdateConfig(),
      pwaSettings: loadPwaSettings(),
      subAdminCredential: loadSubAdminCredential(),
      subAdminRemoteRule: null,
      isSubAdminSyncing: false,
      gistState: null,
      isGistSyncing: false,
      isGistHubSynced: false,
      privateConfigRepo: loadPrivateConfigRepo(),
      hasApiReadOnlyToken: Boolean(loadApiReadOnlyToken()),
      privateApiSyncedAt: loadPrivateApiSyncedAt(),
      isSyncingPrivateApi: false,
      isAdminUnlocked: false,
      adminUsername: '',
      isRequestingDeviceCode: false,
      activeDeviceFlow: null,
      activeQrModal: null, // { title, subtitle, qrContent, copyLabel, copyValue, saveFilePrefix, expiresAtMs }
      pendingApprovalOutput: null,
      isBatchRunning: false,
      isCameraActive: false,
      lastQrContent: '',
      pendingConfirmQr: null,
      executionResults: [],
      testingProfileIds: new Set(),
      lastLoginResults: {},
      isIssuingTempQr: false,
      isCreatingAccountShare: false,
      isSyncingMyShares: false,
      isRedeemingAccountShare: false,
      lastCreatedShare: null,
      myAccountShares: [],
      allAccountShares: [],
      importedShareSummary: null,
      pendingIncomingShareRef: null,
      pendingIncomingBqrCode: null,
      availableRelease: null,
      remoteCorsProxyUrl: '',
      isSyncingRemoteConfig: false,
      canNativeInstallPwa: false,
      toastMessage: null,
      toastId: 0
    };
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this.state);
  }

  setState(patch) {
    this.state = { ...this.state, ...(typeof patch === 'function' ? patch(this.state) : patch) };
    this.emit();
  }

  showToast(message) {
    if (!message) return;
    this.setState((s) => ({ toastMessage: String(message), toastId: s.toastId + 1 }));
  }

  clearToast() {
    this.setState({ toastMessage: null });
  }

  isUnlocked() {
    return Boolean(this.state.deviceBinding.isBound || this.state.isAdminUnlocked);
  }

  isMasterAdmin() {
    return Boolean(this.state.isAdminUnlocked);
  }

  isSubAdmin() {
    return Boolean(!this.state.isAdminUnlocked && this.state.subAdminCredential.isActiveLocal);
  }

  currentIdentityLabel() {
    const s = this.state;
    const raw =
      s.deviceBinding.boundEmail ||
      s.deviceBinding.selectedEmail ||
      (s.adminUsername ? `@${s.adminUsername}` : 'local_user');
    return raw.trim().toLowerCase();
  }

  resolveAvailableGistHub() {
    const s = this.state;
    if (s.updateConfig.gistId && s.updateConfig.gistToken) {
      return { gistId: s.updateConfig.gistId.trim(), gistToken: s.updateConfig.gistToken.trim() };
    }
    if (s.subAdminCredential.gistId && s.subAdminCredential.gistToken) {
      return {
        gistId: s.subAdminCredential.gistId.trim(),
        gistToken: s.subAdminCredential.gistToken.trim()
      };
    }
    const synced = loadSyncedGistHub();
    if (synced.gistId && synced.gistToken) {
      return synced;
    }
    return null;
  }

  /**
   * Returns ONLY the single-repo read-only token safe to embed inside BQR2/BQR2A/BQRS
   * (never returns Master Admin's full GitHub OAuth token).
   */
  resolveDistributableApiReadOnlyToken() {
    const masterReadOnly = String(this.state.updateConfig.apiReadOnlyToken || '').trim();
    if (masterReadOnly) return masterReadOnly;
    return loadApiReadOnlyToken();
  }

  /**
   * Token used locally to fetch private repo config/api_config.json.
   */
  resolveApiReadTokenForFetch() {
    const ro = this.resolveDistributableApiReadOnlyToken();
    if (ro) return ro;
    if (this.isMasterAdmin() && this.state.updateConfig.githubToken) {
      return this.state.updateConfig.githubToken.trim();
    }
    return '';
  }

  saveMasterApiReadOnlyToken(tokenInput, repoInput = '') {
    if (!this.isMasterAdmin()) return;
    const clean = String(tokenInput || '').trim();
    const cleanRepo = String(repoInput || '').trim().replace(/^\/+|\/+$/g, '') || loadPrivateConfigRepo() || DEFAULT_PRIVATE_CONFIG_REPO;
    const nextCfg = saveUpdateConfig({
      ...this.state.updateConfig,
      configRepo: cleanRepo,
      apiReadOnlyToken: clean
    });
    savePrivateConfigRepo(cleanRepo);
    saveApiReadOnlyToken(clean);
    this.setState({
      updateConfig: nextCfg,
      privateConfigRepo: cleanRepo,
      hasApiReadOnlyToken: Boolean(clean)
    });
    this.showToast(
      clean
        ? '已儲存 API 唯讀同步 Token（後續產生的 BQR2 / BQRS 將自動夾帶）'
        : '已清除 API 唯讀同步 Token'
    );
  }

  exportHubCredentials() {
    return exportHubCredentialsJson();
  }

  async importHubCredentials(rawJson) {
    try {
      const imported = importHubCredentialsJson(rawJson);
      const nextUpdate = loadUpdateConfig();
      const hasHub = Boolean(imported.gistId && imported.gistToken);
      const hasApiRo = Boolean(imported.apiReadOnlyToken);
      this.setState({
        updateConfig: nextUpdate,
        privateConfigRepo: imported.configRepo,
        isGistHubSynced: hasHub || this.state.isGistHubSynced,
        hasApiReadOnlyToken: hasApiRo
      });
      this.showToast('已匯入中樞與同步憑證，正在自動同步狀態中樞與私人 API 規格...');

      if (this.isMasterAdmin() && hasHub) {
        await this.initOrSyncMasterGistHub(imported.gistToken, imported.gistId, true);
      }
      if (hasApiRo || this.isMasterAdmin()) {
        await this.syncApiConfigFromPrivateRepo({ silent: false });
      }
      return true;
    } catch (err) {
      this.showToast(`匯入中樞憑證失敗：${err?.message || err}`);
      return false;
    }
  }

  async syncApiConfigFromPrivateRepo({ silent = true, overrideRepo = '', overrideToken = '' } = {}) {
    const token = String(overrideToken || '').trim() || this.resolveApiReadTokenForFetch();
    if (!token) {
      if (!silent) this.showToast('尚未取得私人儲存庫 API 唯讀同步 Token');
      return false;
    }
    const repo =
      String(overrideRepo || '').trim().replace(/^\/+|\/+$/g, '') ||
      this.state.updateConfig.configRepo ||
      loadPrivateConfigRepo();
    if (overrideRepo && overrideToken && this.isMasterAdmin()) {
      this.saveMasterApiReadOnlyToken(overrideToken, repo);
    }
    this.setState({ isSyncingPrivateApi: true });
    try {
      const path = loadPrivateConfigPath();
      const mergedRemote = await fetchPrivateRepoApiConfig(token, repo, path, this.state.apiConfig);
      const merged = saveApiConfig(mergedRemote);
      const syncedAt = savePrivateApiSyncedAt(Date.now());
      this.setState({ apiConfig: merged, privateApiSyncedAt: syncedAt, isSyncingPrivateApi: false });
      if (!silent) {
        this.showToast(`已從私人儲存庫 (${repo}) 同步最新 API 規格`);
      }
      return true;
    } catch (err) {
      this.setState({ isSyncingPrivateApi: false });
      if (!silent) {
        this.showToast(err?.message || '同步私人儲存庫 API 規格失敗，沿用本機快取');
      }
      return false;
    }
  }

  async init() {
    const deviceBinding = await loadDeviceBindingState();
    const profiles = loadProfiles();
    const apiConfig = loadApiConfig();
    const updateConfig = loadUpdateConfig();
    const pwaSettings = loadPwaSettings();
    const subAdminCredential = loadSubAdminCredential();
    const syncedHub = loadSyncedGistHub();
    const localApiRoToken = loadApiReadOnlyToken();

    const isAdminUnlocked = Boolean(updateConfig.githubToken && updateConfig.adminUsername);
    const hasHub = Boolean(
      (updateConfig.gistId && updateConfig.gistToken) ||
      (subAdminCredential.gistId && subAdminCredential.gistToken) ||
      (syncedHub.gistId && syncedHub.gistToken)
    );
    const hasApiRo = Boolean(updateConfig.apiReadOnlyToken || localApiRoToken);

    const bindingRequestCode =
      deviceBinding.selectedEmail && deviceBinding.deviceId
        ? await createBindingRequestCode(deviceBinding.selectedEmail, deviceBinding.deviceId)
        : '';

    this.setState({
      initialized: true,
      deviceBinding,
      bindingRequestCode,
      profiles,
      apiConfig,
      updateConfig,
      pwaSettings,
      subAdminCredential,
      isAdminUnlocked,
      adminUsername: updateConfig.adminUsername || '',
      isGistHubSynced: hasHub,
      privateConfigRepo: loadPrivateConfigRepo(),
      hasApiReadOnlyToken: hasApiRo,
      privateApiSyncedAt: loadPrivateApiSyncedAt()
    });

    if (subAdminCredential.isActiveLocal && !isAdminUnlocked) {
      this.syncSubAdminRule(true);
    } else if (isAdminUnlocked && updateConfig.gistToken && updateConfig.gistId) {
      this.initOrSyncMasterGistHub(updateConfig.gistToken, updateConfig.gistId, true);
    }

    // Automatically pull private repo config/api_config.json on startup for authorized devices
    if (hasApiRo || isAdminUnlocked) {
      this.syncApiConfigFromPrivateRepo({ silent: true });
    }
  }

  setActiveTab(tab) {
    const prev = this.state.activeTab !== 'settings' ? this.state.activeTab : this.state.previousTab;
    this.setState({
      activeTab: tab,
      previousTab: prev || 'scan',
      isCameraActive: tab === 'scan' ? this.state.isCameraActive : false
    });
    if (tab === 'settings') {
      this.syncRemoteCorsProxyConfig({ silent: true });
      if (this.isMasterAdmin() && this.state.updateConfig.gistToken) {
        this.initOrSyncMasterGistHub(this.state.updateConfig.gistToken, this.state.updateConfig.gistId, true);
      } else if (this.isSubAdmin()) {
        this.syncSubAdminRule(true);
      }
    }
  }

  getInitialZoomRatio() {
    const pwa = this.state.pwaSettings;
    if (pwa.zoomStartupMode === 'FIXED_CUSTOM') {
      return Math.max(1.0, Number(pwa.defaultZoomRatio) || 1.0);
    }
    return Math.max(1.0, Number(pwa.lastZoomRatio) || 1.0);
  }

  onCameraZoomCommitted(ratio) {
    const clamped = Math.round(Math.max(1.0, Number(ratio) || 1.0) * 10) / 10;
    const next = savePwaSettings({ ...this.state.pwaSettings, lastZoomRatio: clamped });
    this.state = { ...this.state, pwaSettings: next };
  }

  updateZoomConfig(patch) {
    this.updatePwaSettings(patch, '已儲存相機變焦設定');
  }

  async syncRemoteCorsProxyConfig({ silent = true } = {}) {
    if (this.state.isSyncingRemoteConfig) return;
    this.setState({ isSyncingRemoteConfig: true });
    try {
      const resp = await fetch(`./config.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const remoteUrl = String(data?.corsProxyUrl || '').trim();
      if (!/^https?:\/\/\S+/i.test(remoteUrl)) {
        throw new Error('config.json 未包含有效的 corsProxyUrl');
      }

      const locked = Boolean(this.state.pwaSettings.lockCustomCorsProxy);
      if (!locked) {
        const nextPwa = savePwaSettings({
          ...this.state.pwaSettings,
          corsProxyUrl: remoteUrl
        });
        this.setState({
          pwaSettings: nextPwa,
          remoteCorsProxyUrl: remoteUrl,
          isSyncingRemoteConfig: false
        });
        if (!silent) {
          this.showToast(`已從遠端 config.json 同步代理網址`);
        }
      } else {
        this.setState({
          remoteCorsProxyUrl: remoteUrl,
          isSyncingRemoteConfig: false
        });
        if (!silent) {
          this.showToast('目前為手動鎖定模式，未覆蓋您的自訂代理網址');
        }
      }
    } catch (err) {
      this.setState({ isSyncingRemoteConfig: false });
      if (!silent) {
        this.showToast(`讀取遠端 config.json 失敗，沿用本機快取網址 (${err?.message || '離線'})`);
      }
    }
  }

  setScanMode(mode) {
    const next = savePwaSettings({ ...this.state.pwaSettings, scanMode: mode });
    this.setState({ pwaSettings: next });
  }

  updatePwaSettings(patch, toast = '已儲存 PWA 設定') {
    const next = savePwaSettings({ ...this.state.pwaSettings, ...patch });
    this.setState({ pwaSettings: next });
    if (toast) this.showToast(toast);
  }

  // --- URL Query Parameter Auto-Import (?id=<shareId> & ?code=<BQR...>) ---

  async handleUrlParamsOnStartup(searchString) {
    const params = new URLSearchParams(searchString || '');
    const shareId = (params.get('id') || '').trim();
    const g = (params.get('g') || '').trim();
    const t = (params.get('t') || '').trim();
    const code = (params.get('code') || '').trim();

    if (shareId || code) {
      // Clean URL query params so reload won't re-trigger
      try {
        window.history.replaceState(null, '', window.location.pathname);
      } catch {
        // Ignore
      }
    }

    if (code) {
      await this.dispatchBqrOrSpecialCode(code, { fromUrl: true });
    }
    if (shareId) {
      const ref = { shareId: shareId.toUpperCase(), gistId: g, gistToken: t };
      await this.handleIncomingShareRef(ref);
    }
  }

  // --- Device Binding Flow ---

  async setSelectedGoogleEmail(email) {
    const norm = String(email || '').trim().toLowerCase();
    if (!norm || !norm.includes('@')) {
      this.showToast('請輸入有效的 Google / Gmail 信箱');
      return;
    }
    await saveSelectedBindEmail(norm);
    const binding = await loadDeviceBindingState();
    const reqCode = await createBindingRequestCode(binding.selectedEmail, binding.deviceId);
    this.setState({ deviceBinding: binding, bindingRequestCode: reqCode });
    this.showToast(`已設定帳號：${norm}`);
  }

  async processScannedBindingApprovalQr(raw) {
    try {
      const expectedEmail = this.state.deviceBinding.selectedEmail;
      const localDeviceId = this.state.deviceBinding.deviceId;
      const verified = await verifyBindingApprovalCode(raw, localDeviceId, expectedEmail);
      await saveDeviceBinding(verified.email, verified.sig);
      if (verified.embeddedGistId && verified.embeddedGistToken) {
        saveSyncedGistHub(verified.embeddedGistId, verified.embeddedGistToken);
      }
      if (verified.embeddedConfigRepo) {
        savePrivateConfigRepo(verified.embeddedConfigRepo);
      }
      if (verified.embeddedApiReadOnlyToken) {
        saveApiReadOnlyToken(verified.embeddedApiReadOnlyToken);
      }
      const updatedBinding = await loadDeviceBindingState();
      const hubReady = Boolean(this.resolveAvailableGistHub());
      const apiTokenReady = Boolean(this.resolveDistributableApiReadOnlyToken());
      const pendingShare = this.state.pendingIncomingShareRef;

      this.setState({
        deviceBinding: updatedBinding,
        isGistHubSynced: hubReady,
        privateConfigRepo: loadPrivateConfigRepo(),
        hasApiReadOnlyToken: apiTokenReady,
        pendingIncomingShareRef: null
      });
      this.showToast(
        hubReady
          ? `裝置綁定完成：${verified.email}（已自動同步中樞${apiTokenReady ? '與 API 規格' : ''}）`
          : `裝置綁定完成：${verified.email}`
      );

      if (apiTokenReady) {
        await this.syncApiConfigFromPrivateRepo({ silent: true });
      }
      if (pendingShare) {
        await this.redeemAccountShareRef(pendingShare);
      }
      return true;
    } catch (err) {
      this.showToast(err?.message || '核准 QR 碼驗證失敗');
      return false;
    }
  }

  async processBindingUnlockCode(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return false;
    if (trimmed.startsWith('BQRS|')) {
      const parsed = await parseGistHubSyncCode(trimmed);
      if (!parsed) {
        this.showToast('BQRS 同步碼格式或簽章無效');
        return false;
      }
      saveSyncedGistHub(parsed.gistId, parsed.gistToken);
      if (parsed.configRepo) savePrivateConfigRepo(parsed.configRepo);
      if (parsed.apiReadOnlyToken) saveApiReadOnlyToken(parsed.apiReadOnlyToken);

      const expectedEmail = this.state.deviceBinding.selectedEmail;
      const localDeviceId = this.state.deviceBinding.deviceId;
      if (!expectedEmail || !localDeviceId) {
        this.setState({
          isGistHubSynced: true,
          privateConfigRepo: loadPrivateConfigRepo(),
          hasApiReadOnlyToken: Boolean(this.resolveDistributableApiReadOnlyToken())
        });
        this.showToast('已透過 BQRS 同步中樞連線，請先於步驟 1 填寫您的 Gmail 後再次掃描解鎖');
        return true;
      }

      const approvalCode = await createBindingApprovalCode({
        email: expectedEmail,
        deviceId: localDeviceId,
        isSubAdminApprover: false,
        gistId: parsed.gistId,
        gistToken: parsed.gistToken,
        configRepo: parsed.configRepo || loadPrivateConfigRepo(),
        apiReadOnlyToken: parsed.apiReadOnlyToken
      });
      return this.processScannedBindingApprovalQr(approvalCode);
    }
    return this.processScannedBindingApprovalQr(trimmed);
  }

  async tryHandleAdminScanBindingRequest(raw) {
    const req = await parseBindingRequest(raw);
    if (!req) return false;

    const isMaster = this.isMasterAdmin();
    const isSub = this.isSubAdmin();
    if (!isMaster && !isSub) {
      this.showToast('收到裝置綁定請求 (BQR1)，但本機尚未具備管理員或副管理員權限');
      return true;
    }
    if (isSub && this.state.subAdminRemoteRule && !this.state.subAdminRemoteRule.active) {
      this.showToast('您的副管理員權限已被主管理員暫停，無法核准裝置綁定');
      return true;
    }

    const hub = this.resolveAvailableGistHub();
    const apiRoToken = this.resolveDistributableApiReadOnlyToken();
    const configRepo = this.state.updateConfig.configRepo || loadPrivateConfigRepo();
    const approvalCode = await createBindingApprovalCode({
      email: req.email,
      deviceId: req.deviceId,
      isSubAdminApprover: isSub,
      gistId: hub?.gistId || '',
      gistToken: hub?.gistToken || '',
      configRepo,
      apiReadOnlyToken: apiRoToken
    });

    const embeddedNotes = [];
    if (hub) embeddedNotes.push('Secret Gist 狀態中樞');
    if (apiRoToken) embeddedNotes.push('私人儲存庫 API 唯讀同步 Token');

    this.setState({
      isCameraActive: false,
      activeQrModal: {
        title: isSub ? '已核准裝置綁定 (BQR2A)' : '已核准裝置綁定 (BQR2)',
        subtitle:
          `目標帳號：${req.email} · 裝置指紋：${req.deviceId}` +
          (embeddedNotes.length ? `（已內嵌：${embeddedNotes.join('、')}）` : ''),
        qrContent: approvalCode,
        copyLabel: '複製核准碼',
        copyValue: approvalCode,
        saveFilePrefix: `BQR2_${req.email.split('@')[0]}`,
        expiresAtMs: null
      }
    });
    return true;
  }

  // --- Member Hub Sync (BQRS) ---

  async generateMemberHubSyncQr() {
    if (!this.isMasterAdmin()) {
      this.showToast('僅主管理員可產生組員中樞同步碼');
      return;
    }
    const cfg = this.state.updateConfig;
    if (!cfg.gistId || !cfg.gistToken) {
      this.showToast('請先填入受限 Gist Token 並初始化／同步 Secret Gist 狀態中樞');
      return;
    }
    const apiRoToken = this.resolveDistributableApiReadOnlyToken();
    const configRepo = this.state.updateConfig.configRepo || loadPrivateConfigRepo();
    const code = await createGistHubSyncCode(cfg.gistId, cfg.gistToken, apiRoToken, configRepo);
    this.setState({
      activeQrModal: {
        title: '組員中樞同步碼 (BQRS)',
        subtitle:
          '供已完成綁定的組員掃描一次補齊狀態中樞連線，立即啟用純雲端憑證帳號分享（不會授予副管理員權限）' +
          (apiRoToken ? '；已自動夾帶 API 唯讀同步 Token。' : '。'),
        qrContent: code,
        copyLabel: '複製同步碼',
        copyValue: code,
        saveFilePrefix: 'BQRS_HubSync',
        expiresAtMs: null
      }
    });
  }

  async processGistHubSyncQr(raw) {
    const parsed = await parseGistHubSyncCode(raw);
    if (!parsed) return false;
    if (!this.isUnlocked()) {
      this.showToast('僅限已完成 Google 帳號裝置綁定的組員掃描中樞同步碼 (BQRS)');
      return true;
    }
    saveSyncedGistHub(parsed.gistId, parsed.gistToken);
    if (parsed.configRepo) {
      savePrivateConfigRepo(parsed.configRepo);
    }
    if (parsed.apiReadOnlyToken) {
      saveApiReadOnlyToken(parsed.apiReadOnlyToken);
    }
    const apiTokenReady = Boolean(this.resolveDistributableApiReadOnlyToken());
    this.setState({
      isGistHubSynced: true,
      privateConfigRepo: loadPrivateConfigRepo(),
      hasApiReadOnlyToken: apiTokenReady,
      isCameraActive: false
    });
    if (apiTokenReady) {
      await this.syncApiConfigFromPrivateRepo({ silent: true });
      this.showToast('已同步雲端狀態中樞與私人儲存庫 API 規格！');
    } else {
      this.showToast('已同步雲端狀態中樞！現在可使用純雲端受控憑證分享與匯入帳號');
    }
    return true;
  }

  // --- Master Admin GitHub Device Flow & PAT Fallback ---

  async startGitHubDeviceFlow(clientIdInput) {
    if (this.state.isRequestingDeviceCode || this.state.activeDeviceFlow) return;
    const cleanClientId = String(clientIdInput || '').trim() || DEFAULT_GITHUB_CLIENT_ID;
    const updatedCfg = saveUpdateConfig({ ...this.state.updateConfig, githubClientId: cleanClientId });
    this.setState({ updateConfig: updatedCfg, isRequestingDeviceCode: true });

    try {
      const { corsProxyUrl, corsProxySecret } = this.state.pwaSettings;
      const device = await requestGitHubDeviceCode(cleanClientId, corsProxyUrl, corsProxySecret);
      this.setState({ isRequestingDeviceCode: false, activeDeviceFlow: device });

      this.deviceFlowAbort = new AbortController();
      const auth = await pollGitHubDeviceToken({
        clientId: cleanClientId,
        device,
        corsProxyUrl,
        corsProxySecret,
        signal: this.deviceFlowAbort.signal
      });
      await this.onAdminLoginSuccess(auth.username, auth.accessToken, cleanClientId);
    } catch (err) {
      this.setState({ isRequestingDeviceCode: false, activeDeviceFlow: null });
      if (err?.message !== '已取消登入') {
        this.showToast(err?.message || 'GitHub Device Flow 驗證失敗');
      }
    } finally {
      this.deviceFlowAbort = null;
    }
  }

  cancelGitHubDeviceFlow() {
    if (this.deviceFlowAbort) {
      this.deviceFlowAbort.abort();
      this.deviceFlowAbort = null;
    }
    this.setState({ activeDeviceFlow: null, isRequestingDeviceCode: false });
  }

  async loginAdminWithPat(patToken) {
    if (this.state.isRequestingDeviceCode) return;
    this.setState({ isRequestingDeviceCode: true });
    try {
      const auth = await verifyAdminGitHubToken(patToken);
      await this.onAdminLoginSuccess(auth.username, auth.accessToken, this.state.updateConfig.githubClientId);
    } catch (err) {
      this.showToast(err?.message || 'GitHub Token 驗證失敗');
    } finally {
      this.setState({ isRequestingDeviceCode: false });
    }
  }

  async onAdminLoginSuccess(username, accessToken, clientId) {
    const nextCfg = saveUpdateConfig({
      ...this.state.updateConfig,
      adminUsername: username,
      githubToken: accessToken,
      githubClientId: clientId || DEFAULT_GITHUB_CLIENT_ID
    });
    const pendingShare = this.state.pendingIncomingShareRef;
    this.setState({
      activeDeviceFlow: null,
      isRequestingDeviceCode: false,
      isAdminUnlocked: true,
      adminUsername: username,
      updateConfig: nextCfg,
      isGistHubSynced: Boolean(this.resolveAvailableGistHub() || (nextCfg.gistId && nextCfg.gistToken)),
      pendingIncomingShareRef: null
    });
    this.showToast(`已驗證主管理員：@${username}`);

    if (nextCfg.gistToken) {
      this.initOrSyncMasterGistHub(nextCfg.gistToken, nextCfg.gistId, true);
    }
    if (pendingShare) {
      await this.redeemAccountShareRef(pendingShare);
    }
  }

  logoutAdmin() {
    const nextCfg = saveUpdateConfig({
      ...this.state.updateConfig,
      adminUsername: '',
      githubToken: ''
    });
    this.setState({
      isAdminUnlocked: false,
      adminUsername: '',
      gistState: null,
      activeQrModal: null,
      updateConfig: nextCfg
    });
    this.showToast('已登出主管理員並清除憑證');
  }

  // --- Secret Gist Hub (Master Admin) ---

  async initOrSyncMasterGistHub(gistTokenInput, gistIdInput, silentSuccess = false) {
    if (!this.isMasterAdmin()) return;
    const cleanToken = String(gistTokenInput || '').trim();
    const cleanId = String(gistIdInput || '').trim();
    if (!cleanToken) {
      this.showToast('請先填入僅具 gist 權限的 Gist Token');
      return;
    }

    const savedCfg = saveUpdateConfig({
      ...this.state.updateConfig,
      gistToken: cleanToken,
      gistId: cleanId
    });
    this.setState({ updateConfig: savedCfg, isGistSyncing: true });

    try {
      const { gistId: resolvedId, doc: loadedDoc } = await ensureOrCreateStateGist(cleanToken, cleanId);
      const cfgWithId = saveUpdateConfig({
        ...this.state.updateConfig,
        gistToken: cleanToken,
        gistId: resolvedId
      });

      let releaseInfo = null;
      try {
        releaseInfo = await resolveLatestReleaseDownloadInfo(
          cfgWithId,
          this.state.pwaSettings.corsProxyUrl,
          this.state.pwaSettings.corsProxySecret
        );
      } catch {
        releaseInfo = null;
      }

      const normalizedSubs = {};
      for (const [email, rec] of Object.entries(loadedDoc.subAdmins || {})) {
        normalizedSubs[email] = normalizeSubAdminForToday(rec);
      }

      const updatedDoc = releaseInfo
        ? {
            ...loadedDoc,
            latestVersion: releaseInfo.version,
            latestDirectUrl: releaseInfo.directUrl,
            latestBrowserDownloadUrl: releaseInfo.browserDownloadUrl,
            latestSyncedAt: Date.now(),
            subAdmins: normalizedSubs
          }
        : { ...loadedDoc, subAdmins: normalizedSubs };

      const finalDoc = await saveGistState(resolvedId, cleanToken, updatedDoc);
      const allShares = Object.values(finalDoc.accountShares || {}).sort((a, b) => b.createdAt - a.createdAt);
      this.setState({
        updateConfig: cfgWithId,
        gistState: finalDoc,
        allAccountShares: allShares,
        isGistHubSynced: true,
        isGistSyncing: false
      });
      if (!silentSuccess) {
        this.showToast(
          `Gist 狀態中樞已同步 (${resolvedId.slice(0, 8)}… · ${finalDoc.latestVersion || '無版號'})`
        );
      }
    } catch (err) {
      this.setState({ isGistSyncing: false });
      if (!silentSuccess) {
        this.showToast(err?.message || '初始化或同步 Secret Gist 失敗');
      }
    }
  }

  // --- Master Admin Sub-Admin Governance ---

  async assignSubAdmin(emailInput, canIssueUpdate) {
    if (!this.isMasterAdmin()) return;
    const email = String(emailInput || '').trim().toLowerCase();
    if (email && !email.includes('@')) {
      this.showToast('請輸入有效的組員 Gmail 信箱，或留空產生免填信箱現場認領碼');
      return;
    }
    const cfg = this.state.updateConfig;
    if (!cfg.gistToken || !cfg.gistId) {
      this.showToast('請先設定 Gist Token 並初始化狀態中樞');
      return;
    }

    this.setState({ isGistSyncing: true });
    try {
      const doc = await fetchGistState(cfg.gistId, cfg.gistToken);
      const today = todayDateString();

      if (!email) {
        const claimId = generateUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
        const claimRecord = {
          claimId,
          canIssueUpdate: Boolean(canIssueUpdate),
          dailyQuota: 2,
          codeTtlSeconds: 30,
          codeMaxUses: 5,
          claimed: false,
          claimedBy: '',
          createdAt: Date.now()
        };
        const updatedDoc = {
          ...doc,
          pendingClaims: { ...doc.pendingClaims, [claimId]: claimRecord }
        };
        const saved = await saveGistState(cfg.gistId, cfg.gistToken, updatedDoc);
        const assignCode = await createAnySubAdminAssignCode(claimId, cfg.gistId, cfg.gistToken);
        this.setState({
          gistState: saved,
          isGistSyncing: false,
          activeQrModal: {
            title: '現場一次性副管理員指派碼 (BQRA|ANY)',
            subtitle: `認領編號：${claimId} · 請現場任一已綁定組員掃描認領（僅限領取一次）`,
            qrContent: assignCode,
            copyLabel: '複製認領碼',
            copyValue: assignCode,
            saveFilePrefix: `BQRA_ANY_${claimId}`,
            expiresAtMs: null
          }
        });
        this.showToast(`已產生現場副管理員認領碼 (${claimId})`);
      } else {
        const existing = doc.subAdmins[email];
        const newRecord = {
          email,
          active: true,
          canIssueUpdate: Boolean(canIssueUpdate),
          dailyQuota: existing?.dailyQuota ?? 2,
          usedToday: existing && existing.lastResetDate === today ? existing.usedToday : 0,
          lastResetDate: today,
          codeTtlSeconds: existing?.codeTtlSeconds ?? 30,
          codeMaxUses: existing?.codeMaxUses ?? 5,
          claimed: existing?.claimed ?? false,
          deviceId: existing?.deviceId || ''
        };
        const updatedDoc = {
          ...doc,
          subAdmins: { ...doc.subAdmins, [email]: newRecord }
        };
        const saved = await saveGistState(cfg.gistId, cfg.gistToken, updatedDoc);
        const assignCode = await createSubAdminAssignCode(email, cfg.gistId, cfg.gistToken);
        this.setState({
          gistState: saved,
          isGistSyncing: false,
          activeQrModal: {
            title: '副管理員指派憑證 (BQRA)',
            subtitle: `限定帳號：${email}（請對方於設定頁掃描或貼上認領）`,
            qrContent: assignCode,
            copyLabel: '複製指派碼',
            copyValue: assignCode,
            saveFilePrefix: `BQRA_${email.split('@')[0]}`,
            expiresAtMs: null
          }
        });
        this.showToast(`已指派副管理員：${email}`);
      }
    } catch (err) {
      this.setState({ isGistSyncing: false });
      this.showToast(err?.message || '指派副管理員失敗');
    }
  }

  async showExistingSubAdminAssignQr(email) {
    const cfg = this.state.updateConfig;
    if (!cfg.gistId || !cfg.gistToken) return;
    const norm = email.trim().toLowerCase();
    const code = await createSubAdminAssignCode(norm, cfg.gistId, cfg.gistToken);
    this.setState({
      activeQrModal: {
        title: '副管理員指派憑證 (BQRA)',
        subtitle: `限定帳號：${norm}`,
        qrContent: code,
        copyLabel: '複製指派碼',
        copyValue: code,
        saveFilePrefix: `BQRA_${norm.split('@')[0]}`,
        expiresAtMs: null
      }
    });
  }

  async updateSubAdminRule(record) {
    if (!this.isMasterAdmin()) return;
    const cfg = this.state.updateConfig;
    if (!cfg.gistId || !cfg.gistToken) return;
    this.setState({ isGistSyncing: true });
    try {
      const doc = await fetchGistState(cfg.gistId, cfg.gistToken);
      const key = record.email.trim().toLowerCase();
      const updatedDoc = { ...doc, subAdmins: { ...doc.subAdmins, [key]: record } };
      const saved = await saveGistState(cfg.gistId, cfg.gistToken, updatedDoc);
      this.setState({ gistState: saved, isGistSyncing: false });
      this.showToast(`已更新副管理員規則：${key}`);
    } catch (err) {
      this.setState({ isGistSyncing: false });
      this.showToast(err?.message || '更新副管理員失敗');
    }
  }

  async removeSubAdmin(email) {
    if (!this.isMasterAdmin()) return;
    const cfg = this.state.updateConfig;
    if (!cfg.gistId || !cfg.gistToken) return;
    const norm = email.trim().toLowerCase();
    this.setState({ isGistSyncing: true });
    try {
      const doc = await fetchGistState(cfg.gistId, cfg.gistToken);
      const nextSubs = { ...doc.subAdmins };
      delete nextSubs[norm];
      const saved = await saveGistState(cfg.gistId, cfg.gistToken, { ...doc, subAdmins: nextSubs });
      this.setState({ gistState: saved, isGistSyncing: false });
      this.showToast(`已移除副管理員：${norm}`);
    } catch (err) {
      this.setState({ isGistSyncing: false });
      this.showToast(err?.message || '移除副管理員失敗');
    }
  }

  // --- Temporary Update Grant Governance (BQRU) ---

  saveDefaultAdminUpdateParams(validSeconds, maxUses) {
    const next = saveUpdateConfig({
      ...this.state.updateConfig,
      tempGrantValidSeconds: validSeconds,
      tempGrantMaxUses: maxUses
    });
    this.setState({ updateConfig: next });
    this.showToast(`已儲存預設時間與人數（${next.tempGrantValidSeconds} 秒 / ${next.tempGrantMaxUses} 人）`);
  }

  async issueMasterGistUpdateGrant(validSeconds, maxUses) {
    if (!this.isMasterAdmin()) return;
    const cfg = saveUpdateConfig({
      ...this.state.updateConfig,
      tempGrantValidSeconds: validSeconds,
      tempGrantMaxUses: maxUses
    });
    this.setState({ updateConfig: cfg });

    if (!cfg.gistId || !cfg.gistToken) {
      this.showToast('請先設定 Gist Token 並初始化狀態中樞');
      return;
    }
    if (this.state.isIssuingTempQr) return;
    this.setState({ isIssuingTempQr: true });

    try {
      const doc = await fetchGistState(cfg.gistId, cfg.gistToken);
      let releaseInfo = null;
      try {
        releaseInfo = await resolveLatestReleaseDownloadInfo(
          cfg,
          this.state.pwaSettings.corsProxyUrl,
          this.state.pwaSettings.corsProxySecret
        );
      } catch {
        releaseInfo = null;
      }

      const version = releaseInfo?.version || doc.latestVersion || `v${APP_VERSION}`;
      const directUrl = releaseInfo?.directUrl || doc.latestDirectUrl || '';
      const fallbackUrl = releaseInfo?.browserDownloadUrl || doc.latestBrowserDownloadUrl || '';
      const now = Date.now();
      const grantId = generateUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
      const exp = now + cfg.tempGrantValidSeconds * 1000;

      const grant = {
        grantId,
        issuedBy: `@${cfg.adminUsername || 'hmy0901'}`,
        version,
        downloadUrl: directUrl,
        fallbackUrl,
        exp,
        maxUses: cfg.tempGrantMaxUses,
        scannedEmails: [],
        revoked: false,
        createdAt: now
      };

      const updatedDoc = {
        ...doc,
        latestVersion: version,
        latestDirectUrl: directUrl,
        latestBrowserDownloadUrl: fallbackUrl,
        latestSyncedAt: now,
        grants: { ...doc.grants, [grantId]: grant }
      };
      const saved = await saveGistState(cfg.gistId, cfg.gistToken, updatedDoc);
      const compactCode = createGistUpdateCode(grantId, cfg.gistId, cfg.gistToken);

      this.setState({
        gistState: saved,
        isIssuingTempQr: false,
        activeQrModal: {
          title: `臨時更新授權 (${version})`,
          subtitle: `授權碼：${grantId} · 上限 ${cfg.tempGrantMaxUses} 人`,
          qrContent: compactCode,
          copyLabel: '複製 BQRU 更新碼',
          copyValue: compactCode,
          saveFilePrefix: `BQRU_${grantId}`,
          expiresAtMs: exp
        }
      });
    } catch (err) {
      this.setState({ isIssuingTempQr: false });
      this.showToast(`產生臨時更新授權失敗：${err?.message || err}`);
    }
  }

  async revokeGistGrant(grantId) {
    if (!this.isMasterAdmin()) return;
    const cfg = this.state.updateConfig;
    if (!cfg.gistId || !cfg.gistToken) return;
    this.setState({ isGistSyncing: true });
    try {
      const doc = await fetchGistState(cfg.gistId, cfg.gistToken);
      const target = doc.grants[grantId];
      if (!target) {
        this.setState({ isGistSyncing: false });
        this.showToast(`找不到更新碼 ${grantId}`);
        return;
      }
      const updatedDoc = {
        ...doc,
        grants: { ...doc.grants, [grantId]: { ...target, revoked: true } }
      };
      const saved = await saveGistState(cfg.gistId, cfg.gistToken, updatedDoc);
      this.setState({ gistState: saved, isGistSyncing: false });
      this.showToast(`已立即停用更新碼：${grantId}`);
    } catch (err) {
      this.setState({ isGistSyncing: false });
      this.showToast(err?.message || '停用失敗');
    }
  }

  async deleteGistGrant(grantId) {
    if (!this.isMasterAdmin()) return;
    const cfg = this.state.updateConfig;
    if (!cfg.gistId || !cfg.gistToken) return;
    this.setState({ isGistSyncing: true });
    try {
      const doc = await fetchGistState(cfg.gistId, cfg.gistToken);
      const nextGrants = { ...doc.grants };
      delete nextGrants[grantId];
      const saved = await saveGistState(cfg.gistId, cfg.gistToken, { ...doc, grants: nextGrants });
      this.setState({ gistState: saved, isGistSyncing: false });
      this.showToast(`已徹底刪除更新碼紀錄：${grantId}`);
    } catch (err) {
      this.setState({ isGistSyncing: false });
      this.showToast(err?.message || '刪除失敗');
    }
  }

  async cleanupExpiredAndRevokedGrants() {
    if (!this.isMasterAdmin()) return;
    const cfg = this.state.updateConfig;
    if (!cfg.gistId || !cfg.gistToken) return;
    this.setState({ isGistSyncing: true });
    try {
      const doc = await fetchGistState(cfg.gistId, cfg.gistToken);
      const now = Date.now();
      const kept = {};
      let removed = 0;
      for (const [id, grant] of Object.entries(doc.grants || {})) {
        const expired = grant.exp > 0 && now > grant.exp;
        if (grant.revoked || expired) {
          removed++;
        } else {
          kept[id] = grant;
        }
      }
      if (removed === 0) {
        this.setState({ gistState: doc, isGistSyncing: false });
        this.showToast('目前沒有可清理的過期或停用更新碼紀錄');
        return;
      }
      const saved = await saveGistState(cfg.gistId, cfg.gistToken, { ...doc, grants: kept });
      this.setState({ gistState: saved, isGistSyncing: false });
      this.showToast(`已一鍵清理 ${removed} 筆已過期／停用更新碼紀錄`);
    } catch (err) {
      this.setState({ isGistSyncing: false });
      this.showToast(err?.message || '清理失敗');
    }
  }

  // --- Sub-Admin Claim, Sync & Issue ---

  async claimSubAdminAssignCode(raw) {
    const payload = await parseSubAdminAssignCode(raw);
    if (!payload) return false;

    const localEmail = this.state.deviceBinding.boundEmail.trim().toLowerCase();
    const localDeviceId = this.state.deviceBinding.deviceId;
    if (!localEmail) {
      this.showToast('請先完成本機 Google 帳號綁定再領取副管理員權限');
      return true;
    }
    if (!payload.isAnyClaim && payload.email !== localEmail) {
      this.showToast(`此指派碼限定 ${payload.email}，與本機綁定帳號 (${localEmail}) 不符`);
      return true;
    }

    this.setState({ isSubAdminSyncing: true, isCameraActive: false });
    try {
      const doc = await fetchGistState(payload.gistId, payload.gistToken);
      const today = todayDateString();
      let finalRule;

      if (payload.isAnyClaim) {
        const claim = doc.pendingClaims[payload.claimId];
        if (!claim) throw new Error(`找不到此現場認領碼 (${payload.claimId})`);
        if (claim.claimed) throw new Error('此現場指派 QR 碼已被其他人認領，無法重複使用');

        const existingSub = doc.subAdmins[localEmail];
        finalRule = {
          email: localEmail,
          active: true,
          canIssueUpdate: claim.canIssueUpdate,
          dailyQuota: claim.dailyQuota,
          usedToday: existingSub && existingSub.lastResetDate === today ? existingSub.usedToday : 0,
          lastResetDate: today,
          codeTtlSeconds: claim.codeTtlSeconds,
          codeMaxUses: claim.codeMaxUses,
          claimed: true,
          deviceId: localDeviceId
        };
        const updatedDoc = {
          ...doc,
          pendingClaims: {
            ...doc.pendingClaims,
            [payload.claimId]: { ...claim, claimed: true, claimedBy: localEmail }
          },
          subAdmins: { ...doc.subAdmins, [localEmail]: finalRule }
        };
        await saveGistState(payload.gistId, payload.gistToken, updatedDoc);
      } else {
        const existing = doc.subAdmins[localEmail];
        if (!existing) throw new Error('Gist 狀態中樞查無您的副管理員指派紀錄');
        if (!existing.active) throw new Error('您的副管理員權限已被主管理員暫停');
        finalRule = {
          ...normalizeSubAdminForToday(existing),
          claimed: true,
          deviceId: localDeviceId
        };
        const updatedDoc = {
          ...doc,
          subAdmins: { ...doc.subAdmins, [localEmail]: finalRule }
        };
        await saveGistState(payload.gistId, payload.gistToken, updatedDoc);
      }

      const cred = saveSubAdminCredential(localEmail, payload.gistId, payload.gistToken);
      saveSyncedGistHub(payload.gistId, payload.gistToken);
      this.setState({
        subAdminCredential: cred,
        subAdminRemoteRule: finalRule,
        isGistHubSynced: true,
        isSubAdminSyncing: false
      });
      this.showToast(`已領取並啟用副管理員模式 (${localEmail})`);
    } catch (err) {
      this.setState({ isSubAdminSyncing: false });
      this.showToast(`領取副管理員權限失敗：${err?.message || err}`);
    }
    return true;
  }

  async syncSubAdminRule(silent = false) {
    const cred = this.state.subAdminCredential;
    if (!cred.isActiveLocal) return;
    this.setState({ isSubAdminSyncing: true });
    try {
      const doc = await fetchGistState(cred.gistId, cred.gistToken);
      const raw = doc.subAdmins[cred.email.toLowerCase()] || null;
      const normalized = raw ? normalizeSubAdminForToday(raw) : null;
      const allShares = Object.values(doc.accountShares || {}).sort((a, b) => b.createdAt - a.createdAt);
      this.setState({ subAdminRemoteRule: normalized, allAccountShares: allShares, isSubAdminSyncing: false });
      if (!silent) {
        this.showToast(normalized ? '已同步最新副管理員配額規則' : '您的副管理員權限已被主管理員移除');
      }
    } catch (err) {
      this.setState({ isSubAdminSyncing: false });
      if (!silent) this.showToast(`同步規則失敗：${err?.message || err}`);
    }
  }

  async issueSubAdminUpdateGrant() {
    const cred = this.state.subAdminCredential;
    if (!cred.isActiveLocal) {
      this.showToast('尚未領取副管理員權限');
      return;
    }
    if (this.state.isIssuingTempQr) return;
    this.setState({ isIssuingTempQr: true });

    try {
      const doc = await fetchGistState(cred.gistId, cred.gistToken);
      const rawRule = doc.subAdmins[cred.email.toLowerCase()];
      if (!rawRule) throw new Error('權限未開啟或已被主管理員移除');
      const rule = normalizeSubAdminForToday(rawRule);
      if (!rule.active || !rule.canIssueUpdate) {
        throw new Error('權限未開啟或已被主管理員暫停');
      }
      if (rule.usedToday >= rule.dailyQuota) {
        throw new Error(`今日更新下發配額已用完 (${rule.usedToday}/${rule.dailyQuota})`);
      }
      if (!doc.latestDirectUrl && !doc.latestBrowserDownloadUrl) {
        throw new Error('主管理員尚未同步最新版本載點');
      }

      const now = Date.now();
      const grantId = generateUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
      const exp = now + rule.codeTtlSeconds * 1000;

      const grant = {
        grantId,
        issuedBy: cred.email.toLowerCase(),
        version: doc.latestVersion,
        downloadUrl: doc.latestDirectUrl,
        fallbackUrl: doc.latestBrowserDownloadUrl,
        exp,
        maxUses: rule.codeMaxUses,
        scannedEmails: [],
        revoked: false,
        createdAt: now
      };
      const updatedRule = { ...rule, usedToday: rule.usedToday + 1 };
      const updatedDoc = {
        ...doc,
        subAdmins: { ...doc.subAdmins, [cred.email.toLowerCase()]: updatedRule },
        grants: { ...doc.grants, [grantId]: grant }
      };
      await saveGistState(cred.gistId, cred.gistToken, updatedDoc);
      const compactCode = createGistUpdateCode(grantId, cred.gistId, cred.gistToken);

      this.setState({
        subAdminRemoteRule: updatedRule,
        isIssuingTempQr: false,
        activeQrModal: {
          title: `臨時更新授權 (${doc.latestVersion || 'latest'})`,
          subtitle: `授權碼：${grantId} · 上限 ${rule.codeMaxUses} 人`,
          qrContent: compactCode,
          copyLabel: '複製 BQRU 更新碼',
          copyValue: compactCode,
          saveFilePrefix: `BQRU_${grantId}`,
          expiresAtMs: exp
        }
      });
    } catch (err) {
      this.setState({ isIssuingTempQr: false });
      this.showToast(err?.message || '產生臨時更新碼失敗');
    }
  }

  async processGistUpdateCode(raw) {
    const payload = parseGistUpdateCode(raw);
    if (!payload) return false;

    saveSyncedGistHub(payload.gistId, payload.gistToken);
    this.setState({ isGistHubSynced: true, isCameraActive: false });
    this.showToast('正在向 Secret Gist 驗證更新授權碼 (BQRU)...');

    try {
      const state = await fetchGistState(payload.gistId, payload.gistToken);
      const grant = state.grants[payload.grantId];
      if (!grant) throw new Error(`找不到此更新授權碼 (${payload.grantId})`);
      if (grant.revoked) throw new Error('此更新授權碼已被主管理員立即停用');
      if (grant.exp > 0 && Date.now() > grant.exp) throw new Error('此更新授權碼已超過有效期限');

      const myEmail = this.currentIdentityLabel();
      const already = grant.scannedEmails.includes(myEmail);
      if (!already && grant.scannedEmails.length >= grant.maxUses) {
        throw new Error(`此更新授權碼已達使用人數上限 (${grant.maxUses} 人)`);
      }

      if (!already) {
        const updatedDoc = {
          ...state,
          grants: {
            ...state.grants,
            [payload.grantId]: {
              ...grant,
              scannedEmails: [...grant.scannedEmails, myEmail]
            }
          }
        };
        await saveGistState(payload.gistId, payload.gistToken, updatedDoc);
      }

      const targetVersion = grant.version || state.latestVersion || APP_VERSION;
      const downloadUrl = grant.downloadUrl || state.latestDirectUrl || grant.fallbackUrl || state.latestBrowserDownloadUrl;
      const isNewer = isNewerVersion(targetVersion, APP_VERSION);

      this.showToast(
        isNewer
          ? `驗證通過（${targetVersion}）！PWA 版透過網頁自動更新；已同步中樞連線`
          : `BQRU 驗證通過並已同步狀態中樞（目前 PWA 已是 v${APP_VERSION}）`
      );
      if (isNewer && downloadUrl) {
        this.setState({
          availableRelease: {
            tagName: targetVersion,
            releaseName: `授權版本 ${targetVersion}`,
            releaseNotes: 'iOS PWA 版直接重新整理即可取得最新網頁版本；若需 Android APK 可點擊下方連結下載。',
            browserDownloadUrl: downloadUrl
          }
        });
      }
    } catch (err) {
      this.showToast(`更新碼驗證失敗：${err?.message || err}`);
    }
    return true;
  }

  // --- Unified BQR* Code Dispatcher ---

  async dispatchBqrOrSpecialCode(raw, { fromUrl = false } = {}) {
    const clean = String(raw || '').trim();
    if (!clean) return false;

    // 1. Approval code BQR2 / BQR2A (or BQRS unlock when device is not yet bound)
    if (clean.startsWith('BQR2|') || clean.startsWith('BQR2A|')) {
      return this.processScannedBindingApprovalQr(clean);
    }
    if (!this.isUnlocked() && clean.startsWith('BQRS|')) {
      return this.processBindingUnlockCode(clean);
    }
    // 2. Binding request BQR1 (Admin / Sub-Admin approves)
    if (await this.tryHandleAdminScanBindingRequest(clean)) return true;
    // 3. Hub sync code BQRS
    if (await this.processGistHubSyncQr(clean)) return true;
    // 4. Sub-Admin assign code BQRA / BQRA|ANY
    if (await this.claimSubAdminAssignCode(clean)) return true;
    // 5. Temp Update grant BQRU
    if (await this.processGistUpdateCode(clean)) return true;
    // 6. Account share link or SH... ID
    const shareRef = parseShareReference(clean);
    if (shareRef) {
      await this.handleIncomingShareRef(shareRef);
      return true;
    }

    if (fromUrl) {
      this.showToast('無法辨識網址參數中的授權碼格式');
    }
    return false;
  }

  // --- Profiles Management ---

  addOrUpdateProfile({ id, label, username, password, cachedToken, enabled }) {
    const cleanLabel = String(label || '').trim() || String(username || '').trim() || '未命名設定檔';
    const cleanUsername = String(username || '').trim();
    const cleanToken = String(cachedToken || '').trim();

    let updated;
    if (!id) {
      updated = [
        ...this.state.profiles,
        {
          id: generateUuid(),
          label: cleanLabel,
          username: cleanUsername,
          password: String(password || ''),
          cachedToken: cleanToken,
          enabled: enabled !== false,
          lastTokenStatus: cleanToken ? '手動設定 Token' : '未驗證',
          lastTokenUpdatedAt: cleanToken ? Date.now() : 0,
          isShared: false
        }
      ];
    } else {
      updated = this.state.profiles.map((p) => {
        if (p.id !== id) return p;
        if (p.isShared) {
          const isExpired = p.shareExp > 0 && Date.now() > p.shareExp;
          return {
            ...p,
            label: cleanLabel,
            password: '',
            cachedToken: '',
            enabled: p.isShareRevokedLocal || isExpired ? false : enabled !== false
          };
        }
        const tokenChanged = p.cachedToken !== cleanToken;
        return {
          ...p,
          label: cleanLabel,
          username: cleanUsername,
          password: String(password || ''),
          cachedToken: cleanToken,
          enabled: enabled !== false,
          lastTokenStatus: !cleanToken ? '未驗證' : tokenChanged ? '手動設定 Token' : p.lastTokenStatus,
          lastTokenUpdatedAt: tokenChanged ? Date.now() : p.lastTokenUpdatedAt
        };
      });
    }

    const saved = saveProfiles(updated);
    this.setState({ profiles: saved });
    this.showToast(id ? `已更新設定檔：${cleanLabel}` : `已新增設定檔：${cleanLabel}`);
  }

  deleteProfile(profileId) {
    const target = this.state.profiles.find((p) => p.id === profileId);
    const saved = saveProfiles(this.state.profiles.filter((p) => p.id !== profileId));
    this.setState({ profiles: saved });
    if (target) this.showToast(`已刪除設定檔：${target.label}`);
  }

  toggleProfileEnabled(profileId, enabled) {
    const target = this.state.profiles.find((p) => p.id === profileId);
    if (target?.isShared && enabled) {
      const isExpired = target.shareExp > 0 && Date.now() > target.shareExp;
      if (target.isShareRevokedLocal || isExpired) {
        this.showToast('分享憑證已過期或被撤銷，無法啟用');
        return;
      }
    }
    const saved = saveProfiles(
      this.state.profiles.map((p) => (p.id === profileId ? { ...p, enabled } : p))
    );
    this.setState({ profiles: saved });
  }

  markSharedProfileInvalid(profileId, reason) {
    const saved = saveProfiles(
      this.state.profiles.map((p) =>
        p.id === profileId
          ? {
              ...p,
              password: '',
              cachedToken: '',
              enabled: false,
              isShareRevokedLocal: true,
              lastTokenStatus: reason
            }
          : p
      )
    );
    this.setState({ profiles: saved });
  }

  /**
   * Fetches cloud credential for a shared profile right before check-in/test and decrypts strictly in memory.
   * Caller MUST wipe ephemeral.password immediately after HTTP request completes!
   */
  async resolveRuntimeProfile(profile, gistDocCache) {
    if (!profile.isShared) {
      return { ephemeral: { ...profile }, isEphemeralSecret: false };
    }

    const now = Date.now();
    if (profile.isShareRevokedLocal || (profile.shareExp > 0 && now > profile.shareExp)) {
      this.markSharedProfileInvalid(profile.id, '分享憑證已過期或被分享者撤銷');
      throw new Error('分享憑證已過期或被分享者撤銷');
    }

    const hub =
      profile.shareGistId && profile.shareGistToken
        ? { gistId: profile.shareGistId, gistToken: profile.shareGistToken }
        : this.resolveAvailableGistHub();
    if (!hub) {
      throw new Error('缺少雲端狀態中樞連線參數，無法擷取分享憑證');
    }

    const cacheKey = `${hub.gistId}:${hub.gistToken}`;
    let doc = gistDocCache.get(cacheKey);
    if (!doc) {
      doc = await fetchGistState(hub.gistId, hub.gistToken);
      gistDocCache.set(cacheKey, doc);
    }

    const record = doc.accountShares[profile.shareId];
    const myEmail = this.currentIdentityLabel();
    const isAuthorized =
      record &&
      (record.claimedBy.some((e) => e.toLowerCase() === myEmail) ||
        record.sharedByEmail.toLowerCase() === myEmail);
    const isExpiredCloud = record && record.exp > 0 && now > record.exp;

    if (!record || record.revoked || isExpiredCloud || !isAuthorized || !record.encryptionKey) {
      this.markSharedProfileInvalid(profile.id, '分享憑證已過期或被分享者撤銷');
      throw new Error('分享憑證已過期或被分享者撤銷');
    }

    const decryptedItems = await decryptAccounts(record.ciphertext, record.encryptionKey);
    const matched = decryptedItems.find(
      (item) => item.username.toLowerCase() === profile.username.toLowerCase()
    );
    if (!matched) {
      this.markSharedProfileInvalid(profile.id, '雲端憑證已不含此帳號');
      throw new Error('分享憑證已不含此帳號');
    }

    const ephemeral = {
      ...profile,
      password: matched.password,
      cachedToken: ''
    };
    // Immediately clear decrypted array password references
    decryptedItems.forEach((item) => {
      item.password = '';
    });
    return { ephemeral, isEphemeralSecret: true };
  }

  async testLogin(profileId) {
    const profile = this.state.profiles.find((p) => p.id === profileId);
    if (!profile) return;

    const nextTesting = new Set(this.state.testingProfileIds);
    nextTesting.add(profileId);
    this.setState({ testingProfileIds: nextTesting });

    // Auto-sync latest private repo api_config.json before testing connection
    await this.syncApiConfigFromPrivateRepo({ silent: true });

    let result;
    let ephemeralRef = null;
    try {
      const resolved = await this.resolveRuntimeProfile(profile, new Map());
      ephemeralRef = resolved.ephemeral;
      result = await testProfileLogin(ephemeralRef, this.state.apiConfig, this.state.pwaSettings);
    } catch (err) {
      result = {
        success: false,
        httpCode: null,
        extractedToken: '',
        responseBody: err?.message || '分享憑證已失效',
        elapsedMs: 0,
        message: err?.message || '分享憑證已失效'
      };
    } finally {
      // Wipe in-memory plaintext password immediately
      if (ephemeralRef) ephemeralRef.password = '';
    }

    const updatedProfiles = saveProfiles(
      this.state.profiles.map((p) =>
        p.id === profileId
          ? {
              ...p,
              cachedToken: p.isShared ? '' : result.extractedToken || p.cachedToken,
              lastTokenStatus: result.message,
              lastTokenUpdatedAt: Date.now()
            }
          : p
      )
    );

    const afterTesting = new Set(this.state.testingProfileIds);
    afterTesting.delete(profileId);
    this.setState({
      profiles: updatedProfiles,
      testingProfileIds: afterTesting,
      lastLoginResults: { ...this.state.lastLoginResults, [profileId]: result }
    });
    this.showToast(`${profile.label}：${result.message} (${result.elapsedMs} ms)`);
  }

  async testAllEnabledLogins() {
    const enabled = this.state.profiles.filter((p) => p.enabled);
    if (enabled.length === 0) {
      this.showToast('目前沒有已啟用的設定檔可測試');
      return;
    }

    const nextTesting = new Set(this.state.testingProfileIds);
    enabled.forEach((p) => nextTesting.add(p.id));
    this.setState({ testingProfileIds: nextTesting });

    // Auto-sync latest private repo api_config.json before batch connection test
    await this.syncApiConfigFromPrivateRepo({ silent: true });

    const gistCache = new Map();
    const resultsMap = {};
    await Promise.all(
      enabled.map(async (profile) => {
        let ephemeralRef = null;
        try {
          const resolved = await this.resolveRuntimeProfile(profile, gistCache);
          ephemeralRef = resolved.ephemeral;
          resultsMap[profile.id] = await testProfileLogin(
            ephemeralRef,
            this.state.apiConfig,
            this.state.pwaSettings
          );
        } catch (err) {
          resultsMap[profile.id] = {
            success: false,
            httpCode: null,
            extractedToken: '',
            responseBody: err?.message || '分享憑證已失效',
            elapsedMs: 0,
            message: err?.message || '分享憑證已失效'
          };
        } finally {
          if (ephemeralRef) ephemeralRef.password = '';
        }
      })
    );

    const now = Date.now();
    const updatedProfiles = saveProfiles(
      this.state.profiles.map((p) => {
        const r = resultsMap[p.id];
        if (!r) return p;
        return {
          ...p,
          cachedToken: p.isShared ? '' : r.extractedToken || p.cachedToken,
          lastTokenStatus: r.message,
          lastTokenUpdatedAt: now
        };
      })
    );
    const afterTesting = new Set(this.state.testingProfileIds);
    enabled.forEach((p) => afterTesting.delete(p.id));
    const okCount = Object.values(resultsMap).filter((r) => r.success).length;

    this.setState({
      profiles: updatedProfiles,
      testingProfileIds: afterTesting,
      lastLoginResults: { ...this.state.lastLoginResults, ...resultsMap }
    });
    this.showToast(`批次連線測試完成：成功 ${okCount} / ${enabled.length}`);
  }

  // --- QR Scan & Batch Check-in ---

  async onQrDetected(rawContent) {
    const clean = String(rawContent || '').trim();
    if (!clean) return;
    if (this.state.isBatchRunning || this.state.pendingConfirmQr !== null) return;

    if (await this.dispatchBqrOrSpecialCode(clean)) return;

    if (this.state.pwaSettings.scanMode === 'CONFIRM') {
      this.setState({ pendingConfirmQr: clean, isCameraActive: false });
    } else {
      this.setState({ isCameraActive: false });
      await this.executeBatchSubmit(clean);
    }
  }

  async submitManualQr(rawContent) {
    const clean = String(rawContent || '').trim();
    if (!clean) {
      this.showToast('請輸入 QR Code 字串');
      return;
    }
    if (await this.dispatchBqrOrSpecialCode(clean)) return;

    if (this.state.pwaSettings.scanMode === 'CONFIRM') {
      this.setState({ pendingConfirmQr: clean, isCameraActive: false });
    } else {
      await this.executeBatchSubmit(clean);
    }
  }

  confirmPendingQr(editedContent) {
    const clean = String(editedContent || '').trim();
    this.setState({ pendingConfirmQr: null });
    if (!clean) {
      this.showToast('QR 內容不可為空');
      return;
    }
    this.executeBatchSubmit(clean);
  }

  dismissPendingConfirm() {
    this.setState({ pendingConfirmQr: null });
  }

  clearResults() {
    this.setState({ executionResults: [], lastQrContent: '' });
  }

  async executeBatchSubmit(qrContent) {
    const enabledProfiles = this.state.profiles.filter((p) => p.enabled);
    if (enabledProfiles.length === 0) {
      this.setState({ lastQrContent: qrContent });
      this.showToast('請先在「設定檔」分頁新增並啟用至少一組帳號');
      return;
    }

    const initialRows = enabledProfiles.map((p) => ({
      profileId: p.id,
      profileLabel: p.label,
      username: p.username,
      status: 'PENDING',
      httpCode: null,
      summaryText: '',
      responseHeaders: {},
      finalUrl: '',
      responseBody: '',
      elapsedMs: 0,
      usedAutoLogin: false,
      errorMessage: null
    }));

    this.setState({
      isBatchRunning: true,
      isCameraActive: false,
      lastQrContent: qrContent,
      executionResults: initialRows
    });

    // Auto-sync latest private repo api_config.json before batch check-in
    await this.syncApiConfigFromPrivateRepo({ silent: true });

    const config = this.state.apiConfig;
    const pwaSettings = this.state.pwaSettings;
    const gistCache = new Map();
    const updateRow = (profileId, transform) => {
      this.setState((s) => ({
        executionResults: s.executionResults.map((row) =>
          row.profileId === profileId ? transform(row) : row
        )
      }));
    };

    await Promise.all(
      enabledProfiles.map(async (profile, idx) => {
        if (config.accountRequestDelayMs > 0 && idx > 0) {
          await new Promise((r) => setTimeout(r, idx * config.accountRequestDelayMs));
        }

        let ephemeralRef = null;
        try {
          const resolved = await this.resolveRuntimeProfile(profile, gistCache);
          ephemeralRef = resolved.ephemeral;
          const finalRes = await submitQrForProfile({
            profile: ephemeralRef,
            qrContent,
            apiConfig: config,
            pwaSettings,
            onStatusUpdate: (nextStatus) => {
              updateRow(profile.id, (row) => ({ ...row, status: nextStatus }));
            },
            onTokenRefreshed: (newToken, statusText) => {
              if (!profile.isShared) {
                const updated = saveProfiles(
                  this.state.profiles.map((p) =>
                    p.id === profile.id
                      ? {
                          ...p,
                          cachedToken: newToken || p.cachedToken,
                          lastTokenStatus: statusText,
                          lastTokenUpdatedAt: Date.now()
                        }
                      : p
                  )
                );
                this.setState({ profiles: updated });
              }
            }
          });
          updateRow(profile.id, () => finalRes);
        } catch (err) {
          const msg = err?.message || '分享憑證已過期或被分享者撤銷';
          updateRow(profile.id, (row) => ({
            ...row,
            status: 'ERROR',
            summaryText: msg,
            responseBody: msg,
            errorMessage: msg
          }));
        } finally {
          // Security guarantee: immediately wipe in-memory plaintext password
          if (ephemeralRef) {
            ephemeralRef.password = '';
            ephemeralRef = null;
          }
        }
      })
    );

    const okCount = this.state.executionResults.filter((r) => r.status === 'SUCCESS').length;
    this.setState({ isBatchRunning: false });
    this.showToast(`批次請求完成：成功 ${okCount} / ${this.state.executionResults.length}`);
  }

  // --- Encrypted Cloud-Controlled Multi-Account Sharing (AES-256-GCM) ---

  async createEncryptedAccountShare({ selectedProfileIds, expTimestampMs, maxUses, targetEmailInput }) {
    const selected = this.state.profiles.filter(
      (p) => selectedProfileIds.includes(p.id) && !p.isShared
    );
    if (selected.length === 0) {
      this.showToast('請至少勾選一組本機自有帳號（受分享憑證禁止二次轉傳）');
      return;
    }

    const now = Date.now();
    if (expTimestampMs !== 0 && expTimestampMs <= now + 5000) {
      this.showToast('到期時間必須晚於目前時間（或選擇無期限）');
      return;
    }
    if (this.state.isCreatingAccountShare) return;

    const clampedMaxUses = Math.max(1, Math.min(100, Number.parseInt(maxUses, 10) || 1));
    const normalizedTarget = String(targetEmailInput || '').trim().toLowerCase();
    if (normalizedTarget && !normalizedTarget.includes('@')) {
      this.showToast('限定接收者 Gmail 格式不正確');
      return;
    }

    const gistHub = this.resolveAvailableGistHub();
    if (!gistHub) {
      this.showToast('尚未同步 Secret Gist 狀態中樞，無法建立純雲端受控分享憑證');
      return;
    }

    const myIdentity = this.currentIdentityLabel();
    this.setState({ isCreatingAccountShare: true });

    try {
      const keyBase64 = generateAesKeyBase64();
      const shareId = 'SH' + generateUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
      const ciphertext = await encryptAccounts(selected, keyBase64);

      const record = {
        shareId,
        sharedByEmail: myIdentity,
        ciphertext,
        encryptionKey: keyBase64,
        exp: expTimestampMs,
        maxUses: clampedMaxUses,
        claimedBy: [],
        targetEmail: normalizedTarget,
        revoked: false,
        createdAt: now,
        accountCount: selected.length
      };

      const doc = await fetchGistState(gistHub.gistId, gistHub.gistToken);
      const updatedDoc = { ...doc, accountShares: { ...doc.accountShares, [shareId]: record } };
      const savedDoc = await saveGistState(gistHub.gistId, gistHub.gistToken, updatedDoc);
      recordMyShareId(shareId);

      const { pwaLink, customLink, message } = buildShareLinksAndMessage({
        shareId,
        exp: expTimestampMs,
        maxUses: clampedMaxUses,
        accountCount: selected.length,
        targetEmail: normalizedTarget,
        sharedByEmail: myIdentity
      });

      const myIds = new Set(loadMyShareIds());
      const allShares = Object.values(savedDoc.accountShares || {}).sort((a, b) => b.createdAt - a.createdAt);
      const myShares = allShares.filter(
        (s) => s.sharedByEmail.toLowerCase() === myIdentity || myIds.has(s.shareId)
      );

      this.setState({
        isCreatingAccountShare: false,
        gistState: this.isMasterAdmin() ? savedDoc : this.state.gistState,
        myAccountShares: myShares,
        allAccountShares: allShares,
        lastCreatedShare: {
          shareId,
          pwaLink,
          customLink,
          shareMessage: message,
          exp: expTimestampMs,
          maxUses: clampedMaxUses,
          accountCount: selected.length,
          targetEmail: normalizedTarget
        }
      });
      this.showToast(`已建立純雲端受控分享憑證 (${shareId})`);
    } catch (err) {
      this.setState({ isCreatingAccountShare: false });
      this.showToast(`建立加密分享失敗：${err?.message || err}`);
    }
  }

  async refreshMyAccountShares(silent = false) {
    const gistHub = this.resolveAvailableGistHub();
    if (!gistHub || this.state.isSyncingMyShares) return;

    const myIdentity = this.currentIdentityLabel();
    const myIds = new Set(loadMyShareIds());
    this.setState({ isSyncingMyShares: true });
    try {
      const doc = await fetchGistState(gistHub.gistId, gistHub.gistToken);
      const allShares = Object.values(doc.accountShares || {}).sort((a, b) => b.createdAt - a.createdAt);
      const mine = allShares.filter(
        (s) => s.sharedByEmail.toLowerCase() === myIdentity || myIds.has(s.shareId)
      );
      this.setState({
        isSyncingMyShares: false,
        gistState: this.isMasterAdmin() ? doc : this.state.gistState,
        myAccountShares: mine,
        allAccountShares: allShares
      });
    } catch (err) {
      this.setState({ isSyncingMyShares: false });
      if (!silent) this.showToast(`同步分享清單失敗：${err?.message || err}`);
    }
  }

  async revokeAccountShare(shareId) {
    const gistHub = this.resolveAvailableGistHub();
    if (!gistHub) {
      this.showToast('缺少狀態中樞連線參數');
      return;
    }
    const myIdentity = this.currentIdentityLabel();
    const myIds = new Set(loadMyShareIds());
    this.setState({ isSyncingMyShares: true });

    try {
      const doc = await fetchGistState(gistHub.gistId, gistHub.gistToken);
      const target = doc.accountShares[shareId];
      if (!target) {
        this.setState({ isSyncingMyShares: false });
        this.showToast(`找不到分享憑證 ${shareId}`);
        return;
      }
      const isOwner = target.sharedByEmail.toLowerCase() === myIdentity || myIds.has(shareId);
      const isActiveSubAdmin = this.isSubAdmin() && (!this.state.subAdminRemoteRule || this.state.subAdminRemoteRule.active);
      if (!isOwner && !this.isMasterAdmin() && !isActiveSubAdmin) {
        this.setState({ isSyncingMyShares: false });
        this.showToast('僅分享者本人或主／副管理員可作廢此分享憑證');
        return;
      }
      const updatedDoc = {
        ...doc,
        accountShares: { ...doc.accountShares, [shareId]: { ...target, revoked: true } }
      };
      const saved = await saveGistState(gistHub.gistId, gistHub.gistToken, updatedDoc);
      const allShares = Object.values(saved.accountShares || {}).sort((a, b) => b.createdAt - a.createdAt);
      const mine = allShares.filter(
        (s) => s.sharedByEmail.toLowerCase() === myIdentity || myIds.has(s.shareId)
      );
      this.setState({
        isSyncingMyShares: false,
        gistState: this.isMasterAdmin() ? saved : this.state.gistState,
        myAccountShares: mine,
        allAccountShares: allShares
      });
      this.showToast(`已立即作廢分享憑證：${shareId}`);
    } catch (err) {
      this.setState({ isSyncingMyShares: false });
      this.showToast(`作廢失敗：${err?.message || err}`);
    }
  }

  async deleteAccountShare(shareId) {
    const gistHub = this.resolveAvailableGistHub();
    if (!gistHub) {
      this.showToast('缺少狀態中樞連線參數');
      return;
    }
    const myIdentity = this.currentIdentityLabel();
    const myIds = new Set(loadMyShareIds());
    this.setState({ isSyncingMyShares: true });

    try {
      const doc = await fetchGistState(gistHub.gistId, gistHub.gistToken);
      const target = doc.accountShares[shareId];
      if (target) {
        const isOwner = target.sharedByEmail.toLowerCase() === myIdentity || myIds.has(shareId);
        const isActiveSubAdmin = this.isSubAdmin() && (!this.state.subAdminRemoteRule || this.state.subAdminRemoteRule.active);
        if (!isOwner && !this.isMasterAdmin() && !isActiveSubAdmin) {
          this.setState({ isSyncingMyShares: false });
          this.showToast('僅分享者本人或主／副管理員可刪除此分享憑證');
          return;
        }
      }
      const nextShares = { ...doc.accountShares };
      delete nextShares[shareId];
      const saved = await saveGistState(gistHub.gistId, gistHub.gistToken, {
        ...doc,
        accountShares: nextShares
      });
      const allShares = Object.values(saved.accountShares || {}).sort((a, b) => b.createdAt - a.createdAt);
      const mine = allShares.filter(
        (s) => s.sharedByEmail.toLowerCase() === myIdentity || myIds.has(s.shareId)
      );
      this.setState({
        isSyncingMyShares: false,
        gistState: this.isMasterAdmin() ? saved : this.state.gistState,
        myAccountShares: mine,
        allAccountShares: allShares
      });
      this.showToast(`已從雲端徹底刪除分享憑證：${shareId}`);
    } catch (err) {
      this.setState({ isSyncingMyShares: false });
      this.showToast(`刪除失敗：${err?.message || err}`);
    }
  }

  async importAccountShareFromText(rawText) {
    const ref = parseShareReference(rawText);
    if (!ref) {
      this.showToast('未偵測到有效的分享連結或代碼（?id=SH... / batchqr://import?id=... / SH...）');
      return;
    }
    await this.handleIncomingShareRef(ref);
  }

  async handleIncomingShareRef(ref) {
    if (!ref?.shareId) return;
    if (!this.isUnlocked()) {
      this.setState({ pendingIncomingShareRef: ref });
      this.showToast('已暫存雲端帳號分享連結，請先完成本機 Google 帳號綁定後將自動匯入');
      return;
    }
    await this.redeemAccountShareRef(ref);
  }

  async redeemAccountShareRef(ref) {
    if (this.state.isRedeemingAccountShare) return;
    const myEmail = this.currentIdentityLabel();
    this.setState({ isRedeemingAccountShare: true });
    this.showToast('正在向雲端驗證受控帳號分享憑證...');

    try {
      const now = Date.now();
      let hub = null;
      if (ref.gistId && ref.gistToken) {
        saveSyncedGistHub(ref.gistId, ref.gistToken);
        hub = { gistId: ref.gistId, gistToken: ref.gistToken };
      } else {
        hub = this.resolveAvailableGistHub();
      }
      if (!hub) {
        throw new Error('本機尚未同步狀態中樞（請先掃描管理員 BQRS 中樞同步碼或 BQR2 核准碼）');
      }

      const doc = await fetchGistState(hub.gistId, hub.gistToken);
      const record = doc.accountShares[ref.shareId];
      if (!record) throw new Error(`找不到此分享憑證 (${ref.shareId}) 或已被分享者刪除`);
      if (record.revoked) throw new Error('此分享憑證已被分享者撤銷');
      if (record.exp > 0 && now > record.exp) throw new Error('此分享憑證已超過有效期限');
      if (record.targetEmail && record.targetEmail.toLowerCase() !== myEmail) {
        throw new Error(`此分享憑證限定 ${record.targetEmail} 領取`);
      }

      const alreadyClaimed = record.claimedBy.some((e) => e.toLowerCase() === myEmail);
      if (!alreadyClaimed && record.claimedBy.length >= record.maxUses) {
        throw new Error(`此分享憑證已達最大領取人數上限 (${record.maxUses} 人)`);
      }
      if (!record.encryptionKey) {
        throw new Error('雲端憑證缺少金鑰，請分享者重新產生');
      }

      // Decrypt strictly in memory to read label & username, then immediately discard passwords
      const decrypted = await decryptAccounts(record.ciphertext, record.encryptionKey);
      const metadataOnly = decrypted.map((item) => ({
        label: item.label,
        username: item.username
      }));
      decrypted.forEach((item) => {
        item.password = '';
      });

      if (!alreadyClaimed) {
        const updatedRecord = { ...record, claimedBy: [...record.claimedBy, myEmail] };
        const updatedDoc = {
          ...doc,
          accountShares: { ...doc.accountShares, [ref.shareId]: updatedRecord }
        };
        await saveGistState(hub.gistId, hub.gistToken, updatedDoc);
      }

      const merged = this.mergeImportedSharedProfiles(metadataOnly, record, hub.gistId, hub.gistToken);
      const saved = saveProfiles(merged);

      this.setState({
        isRedeemingAccountShare: false,
        isGistHubSynced: true,
        profiles: saved,
        importedShareSummary: {
          shareId: record.shareId,
          sharedByEmail: record.sharedByEmail,
          shareExp: record.exp,
          importedAccounts: metadataOnly
        }
      });
      this.showToast(`已匯入 ${metadataOnly.length} 組雲端受控帳號（由 ${record.sharedByEmail} 分享）`);
    } catch (err) {
      this.setState({ isRedeemingAccountShare: false });
      this.showToast(`領取分享憑證失敗：${err?.message || err}`);
    }
  }

  mergeImportedSharedProfiles(metadataList, record, gistId, gistToken) {
    const next = [...this.state.profiles];
    for (const item of metadataList) {
      const idx = item.username
        ? next.findIndex((p) => p.username.toLowerCase() === item.username.toLowerCase())
        : -1;
      const sharedFields = {
        label: item.label || item.username || '分享帳號',
        username: item.username,
        password: '',
        cachedToken: '',
        enabled: true,
        lastTokenStatus: '雲端受控憑證（無本機密碼）',
        isShared: true,
        sharedByEmail: record.sharedByEmail,
        shareId: record.shareId,
        shareExp: record.exp,
        shareGistId: gistId,
        shareGistToken: gistToken,
        isShareRevokedLocal: false
      };
      if (idx >= 0) {
        next[idx] = { ...next[idx], ...sharedFields };
      } else {
        next.push({ id: generateUuid(), lastTokenUpdatedAt: 0, ...sharedFields });
      }
    }
    return next;
  }

  // --- Request Behavior & JSON Import / Export (Web API endpoints are Read-Only synced from Private Repo) ---

  updateRequestBehavior({ autoLoginIfNoToken, timeoutSeconds, accountRequestDelayMs }) {
    const saved = saveApiConfig({
      ...this.state.apiConfig,
      autoLoginIfNoToken,
      timeoutSeconds,
      accountRequestDelayMs
    });
    this.setState({ apiConfig: saved });
    this.showToast(`已儲存請求行為與延遲設定 (${saved.accountRequestDelayMs} ms)`);
  }

  exportConfigJson() {
    return exportConfigToJson(this.state.profiles, this.state.apiConfig, this.state.pwaSettings.scanMode);
  }

  importConfigJson(rawJson, replaceExisting) {
    try {
      const bundle = importConfigFromJson(rawJson);
      const mergedProfiles = replaceExisting
        ? bundle.profiles
        : [
            ...this.state.profiles,
            ...bundle.profiles.filter((bp) => !this.state.profiles.some((p) => p.id === bp.id))
          ];
      const savedProfiles = saveProfiles(mergedProfiles);
      const nextApi = bundle.apiConfig
        ? saveApiConfig({
            ...this.state.apiConfig,
            ...(this.state.apiConfig.submitUrl ? {} : bundle.apiConfig),
            autoLoginIfNoToken: bundle.apiConfig.autoLoginIfNoToken,
            timeoutSeconds: bundle.apiConfig.timeoutSeconds,
            accountRequestDelayMs: bundle.apiConfig.accountRequestDelayMs
          })
        : this.state.apiConfig;
      const nextPwa = bundle.scanMode
        ? savePwaSettings({ ...this.state.pwaSettings, scanMode: bundle.scanMode })
        : this.state.pwaSettings;

      this.setState({
        profiles: savedProfiles,
        apiConfig: nextApi,
        pwaSettings: nextPwa
      });
      this.showToast(
        `匯入成功：共 ${bundle.profiles.length} 組設定檔${bundle.apiConfig ? '（含 API 設定）' : ''}`
      );
    } catch (err) {
      this.showToast(`JSON 匯入失敗：${err?.message || err}`);
    }
  }

  async checkForReleaseUpdates() {
    try {
      const release = await fetchLatestRelease(this.state.updateConfig);
      if (isNewerVersion(release.tagName, APP_VERSION)) {
        this.setState({ availableRelease: release });
      } else {
        this.showToast(`目前已是最新版本 (v${APP_VERSION})`);
      }
    } catch (err) {
      this.showToast(`檢查更新失敗：${err?.message || err}`);
    }
  }

  async factoryReset() {
    this.cancelGitHubDeviceFlow();
    clearSubAdminCredential();
    await factoryResetAllData({ keepDeviceId: true });
    await this.init();
    this.setState({
      activeTab: 'scan',
      previousTab: 'scan',
      gistState: null,
      subAdminRemoteRule: null,
      executionResults: [],
      lastQrContent: '',
      activeQrModal: null,
      myAccountShares: [],
      allAccountShares: [],
      privateApiSyncedAt: 0,
      lastCreatedShare: null
    });
    this.showToast('已登出並清除所有本機資料（已保留固定裝置指紋）');
  }
}
