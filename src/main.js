import './styles.css';
import { APP_VERSION } from './core/constants.js';
import { formatTimestamp } from './core/crypto.js';
import { consumeGoogleOAuthCallback } from './core/googleAuth.js';
import { AppStore } from './app/store.js';
import { copyToClipboard, createSpinner, el, isIosSafariBrowser, isRunningStandalonePwa } from './ui/dom.js';
import { icon } from './ui/icons.js';
import { mountModal, openEnlargedQrModal, openPwaInstallGuideModal } from './ui/modals.js';
import { renderBindingView } from './ui/bindingView.js';
import { renderScanView, stopMainScanCamera } from './ui/scanView.js';
import { renderProfilesView } from './ui/profilesView.js';
import { renderSettingsView } from './ui/settingsView.js';

const store = new AppStore();
const appRoot = document.getElementById('app');

let activeQrModalClose = null;
let lastQrModalRef = null;
let activeDeviceFlowClose = null;
let lastDeviceFlowRef = null;
let activePendingConfirmClose = null;
let lastPendingConfirmVal = null;
let activeImportedSummaryClose = null;
let lastImportedSummaryRef = null;
let toastTimer = null;
let currentToastEl = null;
let lastToastId = 0;
let deferredInstallPrompt = null;
let pendingAutoInstallPrompt = false;

async function triggerNativeInstallPrompt() {
  if (!deferredInstallPrompt) return false;
  const promptEvt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  store.setState({ canNativeInstallPwa: false });
  try {
    await promptEvt.prompt();
    const choice = await promptEvt.userChoice;
    if (choice?.outcome === 'accepted') {
      store.showToast('正在將 BatchQR 安裝至主畫面...');
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function handleInstallButtonClick() {
  if (isRunningStandalonePwa()) {
    store.showToast('目前已於主畫面獨立模式運行');
    return;
  }
  if (deferredInstallPrompt) {
    const accepted = await triggerNativeInstallPrompt();
    if (!accepted) {
      store.showToast('已取消安裝，隨時可再次點擊安裝');
    }
    return;
  }
  openPwaInstallGuideModal({
    isIos: isIosSafariBrowser(),
    hasDeferredPrompt: false,
    onTriggerNativeInstall: triggerNativeInstallPrompt,
    onToast: (m) => store.showToast(m)
  });
}

function setupPwaInstallListeners() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    store.setState({ canNativeInstallPwa: true });

    if (pendingAutoInstallPrompt && !isRunningStandalonePwa()) {
      pendingAutoInstallPrompt = false;
      triggerNativeInstallPrompt().then((ok) => {
        if (!ok && deferredInstallPrompt) {
          openPwaInstallGuideModal({
            isIos: false,
            hasDeferredPrompt: true,
            onTriggerNativeInstall: triggerNativeInstallPrompt,
            onToast: (m) => store.showToast(m)
          });
        }
      });
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    pendingAutoInstallPrompt = false;
    store.setState({ canNativeInstallPwa: false });
    store.showToast('BatchQR 已成功加入主畫面！');
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((reg) => {
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              store.showToast('發現新版 PWA 快取，重新整理即可套用更新');
            }
          });
        });
      })
      .catch(() => {
        // Ignore SW errors in non-HTTPS local preview environments
      });
  });
}

function syncReactiveModals(state) {
  // 1. Enlarged High-Contrast QR Modal (BQR2 / BQR2A / BQRS / BQRA)
  if (state.activeQrModal !== lastQrModalRef) {
    if (activeQrModalClose) {
      activeQrModalClose();
      activeQrModalClose = null;
    }
    lastQrModalRef = state.activeQrModal;
    if (state.activeQrModal) {
      const modalCfg = state.activeQrModal;
      activeQrModalClose = openEnlargedQrModal({
        ...modalCfg,
        onToast: (m) => store.showToast(m),
        onDismiss: () => {
          activeQrModalClose = null;
          if (store.state.activeQrModal === modalCfg) {
            lastQrModalRef = null;
            store.setState({ activeQrModal: null });
          }
        }
      });
    }
  }

  // 2. GitHub Device Flow Modal (aligned with MainActivity.kt)
  if (state.activeDeviceFlow !== lastDeviceFlowRef) {
    if (activeDeviceFlowClose) {
      activeDeviceFlowClose();
      activeDeviceFlowClose = null;
    }
    lastDeviceFlowRef = state.activeDeviceFlow;
    if (state.activeDeviceFlow) {
      const dev = state.activeDeviceFlow;
      activeDeviceFlowClose = mountModal(
        (close) =>
          el(
            'div',
            { className: 'modal-card', style: { alignItems: 'center', textAlign: 'center' } },
            el('h3', { className: 'card-title' }, 'GitHub Device Flow 授權'),
            el(
              'div',
              { className: 'body-small muted' },
              '請點擊下方按鈕複製 8 碼驗證碼並前往 GitHub 頁面輸入授權（支援帳密與 2FA）：'
            ),
            el(
              'div',
              {
                className: 'info-box primary mono',
                style: {
                  width: '100%',
                  fontSize: '26px',
                  fontWeight: '700',
                  letterSpacing: '3px',
                  padding: '14px 16px',
                  borderRadius: '12px'
                }
              },
              dev.userCode
            ),
            el(
              'button',
              {
                className: 'btn btn-primary btn-full',
                onClick: async () => {
                  await copyToClipboard(dev.userCode);
                  store.showToast(`已複製驗證碼 ${dev.userCode}`);
                  window.open(dev.verificationUri, '_blank', 'noopener');
                }
              },
              icon('copy', 18),
              icon('open_in_browser', 18),
              '複製驗證碼並開啟瀏覽器'
            ),
            el(
              'div',
              { className: 'row', style: { justifyContent: 'center', color: 'var(--md-on-surface-variant)' } },
              createSpinner(16),
              el('span', { className: 'small' }, '等待瀏覽器完成授權輪詢中...')
            ),
            el(
              'div',
              { className: 'row', style: { width: '100%', justifyContent: 'flex-end' } },
              el(
                'button',
                {
                  className: 'btn btn-text',
                  onClick: () => {
                    close();
                    store.cancelGitHubDeviceFlow();
                  }
                },
                '取消'
              )
            )
          ),
        {
          onClose: () => {
            activeDeviceFlowClose = null;
            if (store.state.activeDeviceFlow === dev) {
              lastDeviceFlowRef = null;
              store.cancelGitHubDeviceFlow();
            }
          }
        }
      );
    }
  }

  // 3. Pending Confirm QR Modal (aligned with ScanScreen.kt)
  if (state.pendingConfirmQr !== lastPendingConfirmVal) {
    if (activePendingConfirmClose) {
      activePendingConfirmClose();
      activePendingConfirmClose = null;
    }
    lastPendingConfirmVal = state.pendingConfirmQr;
    if (state.pendingConfirmQr !== null) {
      const enabledCount = state.profiles.filter((p) => p.enabled).length;
      const ta = el('textarea', {
        className: 'textarea mono',
        rows: 3,
        value: state.pendingConfirmQr
      });
      activePendingConfirmClose = mountModal(
        (close) =>
          el(
            'div',
            { className: 'modal-card' },
            el('h3', { className: 'card-title' }, '確認送出 QR Code'),
            el('div', { className: 'body-small muted' }, `即將並行送出給 ${enabledCount} 組已啟用的設定檔：`),
            el('div', { className: 'field' }, el('label', {}, 'QR Code 內容（可編輯）'), ta),
            el(
              'div',
              { className: 'label-small muted mono clamp-2' },
              `目標 URL：${state.apiConfig.submitUrl || '(尚未同步)'}`
            ),
            el(
              'div',
              { className: 'row', style: { justifyContent: 'flex-end' } },
              el(
                'button',
                {
                  className: 'btn btn-text',
                  onClick: () => {
                    close();
                    store.dismissPendingConfirm();
                  }
                },
                '取消'
              ),
              el(
                'button',
                {
                  className: 'btn btn-primary',
                  onClick: () => {
                    const val = ta.value;
                    close();
                    store.confirmPendingQr(val);
                  }
                },
                '確認批次送出'
              )
            )
          ),
        {
          onClose: () => {
            activePendingConfirmClose = null;
            if (store.state.pendingConfirmQr !== null) {
              lastPendingConfirmVal = null;
              store.dismissPendingConfirm();
            }
          }
        }
      );
    }
  }

  // 4. Imported Cloud Share Summary Modal (aligned with MainActivity.kt)
  if (state.importedShareSummary !== lastImportedSummaryRef) {
    if (activeImportedSummaryClose) {
      activeImportedSummaryClose();
      activeImportedSummaryClose = null;
    }
    lastImportedSummaryRef = state.importedShareSummary;
    if (state.importedShareSummary) {
      const sum = state.importedShareSummary;
      activeImportedSummaryClose = mountModal(
        (close) =>
          el(
            'div',
            { className: 'modal-card' },
            el('h3', { className: 'card-title' }, `已匯入 ${sum.importedAccounts.length} 組雲端受控帳號`),
            el(
              'div',
              { className: 'small', style: { color: 'var(--md-primary)', fontWeight: '600' } },
              `由 ${sum.sharedByEmail} 分享 · 憑證 ${sum.shareId}`
            ),
            el(
              'div',
              { className: 'label-small muted' },
              `有效期限：${formatTimestamp(sum.shareExp)}（本機不儲存密碼，打卡時即時雲端解密）`
            ),
            el(
              'div',
              { className: 'col' },
              ...sum.importedAccounts.map((acc) =>
                el(
                  'div',
                  { className: 'info-box' },
                  el('div', { className: 'title-small' }, acc.label),
                  el('div', { className: 'label-small mono muted' }, `學號 / 帳號：${acc.username || '(未填)'}`)
                )
              )
            ),
            el(
              'div',
              { className: 'row', style: { justifyContent: 'flex-end' } },
              el(
                'button',
                {
                  className: 'btn btn-primary',
                  onClick: () => {
                    close();
                    store.setState({ importedShareSummary: null, activeTab: 'profiles' });
                  }
                },
                '太好了'
              )
            )
          ),
        {
          onClose: () => {
            activeImportedSummaryClose = null;
            lastImportedSummaryRef = null;
            if (store.state.importedShareSummary) {
              store.setState({ importedShareSummary: null });
            }
          }
        }
      );
    }
  }

  // 5. Material 3 Snackbar Toast
  if (state.toastMessage && state.toastId !== lastToastId) {
    lastToastId = state.toastId;
    if (currentToastEl) currentToastEl.remove();
    if (toastTimer) clearTimeout(toastTimer);
    currentToastEl = el('div', { className: 'toast' }, state.toastMessage);
    document.body.appendChild(currentToastEl);
    toastTimer = setTimeout(() => {
      currentToastEl?.remove();
      currentToastEl = null;
      store.clearToast();
    }, 3600);
  }
}

function renderApp(state) {
  syncReactiveModals(state);

  if (!state.initialized) {
    appRoot.innerHTML = '';
    appRoot.appendChild(
      el(
        'div',
        { className: 'app-shell', style: { justifyContent: 'center', alignItems: 'center', padding: '32px', gap: '12px' } },
        createSpinner(24),
        el('div', { className: 'muted' }, '載入 BatchQRClient Web...')
      )
    );
    return;
  }

  const unlocked = store.isUnlocked();
  const isSettings = unlocked && state.activeTab === 'settings';
  const showBottomNav = unlocked && !isSettings;

  if (!unlocked || state.activeTab !== 'scan') {
    stopMainScanCamera();
  }

  const pageTitle = !unlocked
    ? '裝置綁定驗證'
    : isSettings
      ? '設定'
      : state.activeTab === 'scan'
        ? '掃碼執行'
        : '設定檔管理';

  const identitySub = state.deviceBinding.isBound
    ? state.deviceBinding.boundEmail
    : state.isAdminUnlocked
      ? `@${state.adminUsername}`
      : `v${APP_VERSION} · Web PWA`;

  const shell = el('div', { className: 'app-shell' });

  // CenterAlignedTopAppBar (matching MainActivity.kt)
  const leftSlot = isSettings
    ? el(
        'button',
        {
          className: 'icon-btn',
          title: '返回',
          onClick: () => store.setActiveTab(state.previousTab === 'profiles' ? 'profiles' : 'scan')
        },
        icon('arrow_back', 22)
      )
    : !isRunningStandalonePwa()
      ? el(
          'button',
          {
            className: 'btn btn-tonal btn-xs',
            onClick: () => handleInstallButtonClick()
          },
          icon('install_mobile', 15),
          isIosSafariBrowser() ? '安裝教學' : '安裝'
        )
      : el('div', { style: { width: '40px' } });

  const rightSlot =
    unlocked && !isSettings
      ? el(
          'button',
          {
            className: 'icon-btn',
            title: '設定',
            onClick: () => store.setActiveTab('settings')
          },
          icon('settings', 22)
        )
      : el('div', { style: { width: '40px' } });

  shell.appendChild(
    el(
      'header',
      { className: 'topbar' },
      el('div', { className: 'topbar-slot-left' }, leftSlot),
      el(
        'div',
        { className: 'topbar-title-group' },
        el(
          'div',
          { className: 'topbar-title-row' },
          el('img', { src: './icons/icon.svg', alt: 'BatchQRClient 圖示', className: 'topbar-logo' }),
          el('div', { className: 'topbar-title' }, `BatchQRClient · ${pageTitle}`)
        ),
        el('div', { className: 'topbar-sub' }, identitySub)
      ),
      el('div', { className: 'topbar-slot-right' }, rightSlot)
    )
  );

  // Main View
  const mainEl = el('main', { className: `main-content ${showBottomNav ? '' : 'no-nav'}` });

  // Persistent web-only install banner when running in browser tab (not standalone & not in settings where dedicated card exists)
  if (!isRunningStandalonePwa() && !isSettings) {
    mainEl.appendChild(
      el(
        'div',
        { className: 'info-box primary row-between' },
        el(
          'div',
          { className: 'row flex-1' },
          icon('install_mobile', 18),
          el(
            'div',
            { className: 'small flex-1' },
            isIosSafariBrowser()
              ? '加入 iPhone 主畫面可全螢幕執行、免重簽永不過期'
              : '將 BatchQR 加入主畫面，享有全螢幕獨立 App 體驗'
          )
        ),
        el(
          'button',
          {
            className: 'btn btn-primary btn-xs',
            onClick: () => handleInstallButtonClick()
          },
          state.canNativeInstallPwa ? '一鍵安裝' : isIosSafariBrowser() ? '安裝教學' : '加入主畫面'
        )
      )
    );
  }

  if (!unlocked) {
    mainEl.appendChild(renderBindingView(store, state));
  } else if (state.activeTab === 'scan') {
    mainEl.appendChild(renderScanView(store, state));
  } else if (state.activeTab === 'profiles') {
    mainEl.appendChild(renderProfilesView(store, state));
  } else {
    mainEl.appendChild(renderSettingsView(store, state, { onTriggerInstall: handleInstallButtonClick }));
  }
  shell.appendChild(mainEl);

  // Material 3 2-tab Bottom NavigationBar (hidden when unbound or in Settings, matching MainActivity.kt)
  if (showBottomNav) {
    shell.appendChild(
      el(
        'nav',
        { className: 'bottom-nav' },
        el(
          'button',
          {
            className: `nav-item ${state.activeTab === 'scan' ? 'active' : ''}`,
            onClick: () => store.setActiveTab('scan')
          },
          el('span', { className: 'nav-indicator' }, icon('qr_scanner', 22)),
          el('span', {}, '掃碼執行')
        ),
        el(
          'button',
          {
            className: `nav-item ${state.activeTab === 'profiles' ? 'active' : ''}`,
            onClick: () => store.setActiveTab('profiles')
          },
          el('span', { className: 'nav-indicator' }, icon('group', 22)),
          el('span', {}, `設定檔 (${state.profiles.length})`)
        )
      )
    );
  }

  appRoot.innerHTML = '';
  appRoot.appendChild(shell);
}

async function bootstrap() {
  setupPwaInstallListeners();
  registerServiceWorker();
  store.subscribe(renderApp);

  const initialParams = new URLSearchParams(window.location.search || '');
  const wantsInstall = initialParams.get('install') === '1';

  await store.init();

  // Background non-blocking sync of remote config.json (corsProxyUrl)
  store.syncRemoteCorsProxyConfig({ silent: true });

  // Consume Google OAuth callback (#access_token=...) if returning from accounts.google.com
  try {
    const googleUser = await consumeGoogleOAuthCallback();
    if (googleUser?.email) {
      await store.setSelectedGoogleEmail(googleUser.email);
    }
  } catch (err) {
    store.showToast(err?.message || 'Google 登入回傳驗證失敗');
  }

  // Handle ?id=<shareId> and ?code=<BQR...> query parameters
  await store.handleUrlParamsOnStartup(window.location.search);

  // Handle ?install=1 cross-platform install trigger & iOS visual guide
  if (wantsInstall && !isRunningStandalonePwa()) {
    try {
      const cleaned = new URL(window.location.href);
      cleaned.searchParams.delete('install');
      window.history.replaceState(null, '', `${cleaned.pathname}${cleaned.search}`);
    } catch {
      // Ignore
    }

    if (isIosSafariBrowser()) {
      openPwaInstallGuideModal({
        isIos: true,
        hasDeferredPrompt: false,
        onToast: (m) => store.showToast(m)
      });
    } else if (deferredInstallPrompt) {
      openPwaInstallGuideModal({
        isIos: false,
        hasDeferredPrompt: true,
        onTriggerNativeInstall: triggerNativeInstallPrompt,
        onToast: (m) => store.showToast(m)
      });
    } else {
      pendingAutoInstallPrompt = true;
      setTimeout(() => {
        if (pendingAutoInstallPrompt && !deferredInstallPrompt && !isRunningStandalonePwa()) {
          pendingAutoInstallPrompt = false;
          openPwaInstallGuideModal({
            isIos: isIosSafariBrowser(),
            hasDeferredPrompt: false,
            onTriggerNativeInstall: triggerNativeInstallPrompt,
            onToast: (m) => store.showToast(m)
          });
        }
      }, 1200);
    }
  } else if (isIosSafariBrowser() && !window.sessionStorage.getItem('bqr_ios_guide_shown')) {
    window.sessionStorage.setItem('bqr_ios_guide_shown', '1');
    openPwaInstallGuideModal({
      isIos: true,
      hasDeferredPrompt: false,
      onToast: (m) => store.showToast(m)
    });
  }
}

bootstrap();
