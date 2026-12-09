import {
  APP_VERSION,
  DEFAULT_GITHUB_CLIENT_ID,
  DEFAULT_PRIVATE_CONFIG_REPO
} from '../core/constants.js';
import { formatTimestamp } from '../core/crypto.js';
import {
  copyToClipboard,
  createSecretInput,
  createSpinner,
  createSwitch,
  el,
  isIosSafariBrowser,
  isRunningStandalonePwa
} from './dom.js';
import { icon } from './icons.js';
import { mountModal, openConfirmModal, openInlineQrScannerModal } from './modals.js';
import { renderIssuedShareRow } from './profilesView.js';

export function renderSettingsView(store, state, { onTriggerInstall = () => {} } = {}) {
  const root = el('div', { className: 'col', style: { gap: '12px' } });
  const isMaster = store.isMasterAdmin();
  const isSub = store.isSubAdmin();

  // 0. Identity & Role Card + BQRS Sync + Private API Sync + Factory Reset (matching SettingsScreen.kt)
  root.appendChild(buildIdentityCard(store, state, { isMaster, isSub }));

  // 1. Web-specific: PWA Install / Add to Home Screen Card
  root.appendChild(buildPwaInstallCard(state, onTriggerInstall));

  // 2. Web-specific: CORS Proxy Auto-Sync Card
  root.appendChild(buildCorsProxyCard(store, state));

  // 3. Camera Zoom Settings Card (matching CameraZoomSettingsCard in SettingsScreen.kt)
  root.appendChild(buildCameraZoomCard(store, state));

  // 4. PWA Cache Refresh & Auth Code Redemption (without APK auto-update / BQRU)
  root.appendChild(buildPwaCacheAndRedeemCard(store, state));

  // 5. Sub-Admin Claim / Sub-Admin Control Panel (Strictly isolated from Master Admin)
  if (!isMaster) {
    if (isSub) {
      root.appendChild(buildSubAdminPanelCard(store, state));
    } else {
      root.appendChild(buildSubAdminClaimCard(store, state));
    }
  }

  // 6. Master Admin Authentication Card
  root.appendChild(buildMasterAdminAuthCard(store, state));

  // 7. Master Admin-only Governance Panels (Strictly hidden from Sub-Admin & Member)
  if (isMaster) {
    root.appendChild(buildMasterGistHubCard(store, state));
    root.appendChild(buildMasterPrivateApiConfigRepoCard(store, state));
    root.appendChild(buildMasterHubBackupRestoreCard(store));
    root.appendChild(buildMasterSubAdminAssignCard(store, state));
    root.appendChild(buildMasterMonitoringPanel(store, state));
    root.appendChild(buildReadOnlyApiConfigCard(store, state));
  }

  return root;
}

function buildIdentityCard(store, state, { isMaster, isSub }) {
  const roleLabel = isMaster ? '主管理員' : isSub ? '副管理員' : '組員';
  const roleBadgeClass = isMaster ? 'badge-success' : isSub ? 'badge-secondary' : 'badge-muted';
  const syncedAtText = state.privateApiSyncedAt > 0 ? `（${formatTimestamp(state.privateApiSyncedAt)}）` : '';

  return el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el(
        'h3',
        { className: 'card-title' },
        el('span', { style: { color: 'var(--md-primary)', display: 'inline-flex' } }, icon('account_circle', 22)),
        '裝置授權身分'
      ),
      el('span', { className: `badge ${roleBadgeClass}` }, roleLabel)
    ),
    state.deviceBinding.isBound
      ? el(
          'div',
          { className: 'col', style: { gap: '4px' } },
          el(
            'div',
            { className: 'body-small', style: { color: 'var(--status-success-text)', fontWeight: '600' } },
            `已綁定帳號：${state.deviceBinding.boundEmail}`
          ),
          el('div', { className: 'label-small mono muted' }, `裝置指紋：${state.deviceBinding.deviceId}`),
          el(
            'div',
            {
              className: 'label-small',
              style: { color: state.isGistHubSynced ? 'var(--status-success-text)' : 'var(--md-on-surface-variant)' }
            },
            state.isGistHubSynced
              ? '雲端狀態中樞：已同步（可直接加密分享帳號）'
              : '雲端狀態中樞：尚未同步（掃描管理員 BQRS 可立即啟用帳號分享）'
          ),
          !isMaster
            ? el(
                'div',
                {
                  className: 'label-small',
                  style: {
                    color:
                      state.hasApiReadOnlyToken && state.privateApiSyncedAt > 0
                        ? 'var(--status-success-text)'
                        : 'var(--md-on-surface-variant)'
                  }
                },
                state.hasApiReadOnlyToken && state.privateApiSyncedAt > 0
                  ? `私人 API 配置庫：已從私人配置庫同步最新 API 端點${syncedAtText}`
                  : state.hasApiReadOnlyToken
                    ? '私人 API 配置庫：已設定唯讀連線，點擊下方即可同步'
                    : '私人 API 配置庫：尚未同步（掃描管理員核准碼或 BQRS 即可自動拉取）'
              )
            : null
        )
      : el(
          'div',
          { className: 'body-small muted' },
          isMaster
            ? `目前以主管理員身分（@${state.adminUsername}）免綁定使用`
            : '尚未完成 Google 帳號綁定'
        ),
    !isMaster && state.deviceBinding.isBound
      ? el(
          'div',
          { className: 'col', style: { gap: '8px' } },
          el(
            'button',
            {
              className: 'btn btn-tonal btn-full',
              onClick: () =>
                openInlineQrScannerModal({
                  title: '掃描組員中樞同步碼 (BQRS)',
                  placeholder: '貼上 BQRS|<gistId>|<gistToken>|<sig>|...',
                  onCodeDetected: (raw) => store.processGistHubSyncQr(raw),
                  onToast: (m) => store.showToast(m)
                })
            },
            icon('qr_scanner', 18),
            state.isGistHubSynced ? '重新掃描中樞同步碼 (BQRS)' : '掃描中樞同步碼 (BQRS) 啟用分享'
          ),
          state.hasApiReadOnlyToken
            ? el(
                'button',
                {
                  className: 'btn btn-outline btn-full',
                  disabled: state.isSyncingPrivateApi,
                  onClick: () => store.syncApiConfigFromPrivateRepo({ silent: false })
                },
                state.isSyncingPrivateApi ? createSpinner(16) : icon('refresh', 18),
                state.isSyncingPrivateApi ? '正在從私人配置庫同步...' : '手動重新同步最新 API 端點'
              )
            : null
        )
      : null,
    el(
      'button',
      {
        className: 'btn btn-danger-outline btn-full',
        onClick: () =>
          openConfirmModal({
            title: '確認登出並清除所有資料？',
            message:
              '此操作將徹底清除本機所有資料（包含 Google 帳號綁定、副管理員憑證、所有多帳號設定檔、API 設定與 GitHub 管理員憑證；固定裝置指紋將保留），並返回初始裝置綁定畫面。確定要繼續嗎？',
            confirmLabel: '確認重設',
            danger: true,
            onConfirm: () => store.factoryReset()
          })
      },
      icon('delete_forever', 18),
      '登出 Google 帳號並清除資料（重設）'
    )
  );
}

function buildPwaInstallCard(state, onTriggerInstall) {
  if (isRunningStandalonePwa()) {
    return el(
      'div',
      { className: 'info-box success row' },
      icon('check_circle', 18),
      el('span', { className: 'small' }, '目前已於「主畫面全螢幕獨立模式 (Standalone PWA)」運行，免重簽且永不過期。')
    );
  }
  return el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el(
        'h3',
        { className: 'card-title' },
        el('span', { style: { color: 'var(--md-primary)', display: 'inline-flex' } }, icon('install_mobile', 20)),
        '加入主畫面安裝引導'
      ),
      el('span', { className: 'badge badge-primary' }, isIosSafariBrowser() ? 'iOS Safari' : 'PWA')
    ),
    el(
      'div',
      { className: 'body-small muted' },
      isIosSafariBrowser()
        ? '將 BatchQR 加入 iPhone 主畫面即可隱藏 Safari 網址列、全螢幕獨立執行，且免重簽永不過期。'
        : '一鍵安裝至桌面，免下載安裝包，享有全螢幕獨立視窗與離線快速啟動。'
    ),
    el(
      'button',
      {
        className: 'btn btn-primary btn-full',
        onClick: () => onTriggerInstall()
      },
      icon('install_mobile', 18),
      state.canNativeInstallPwa
        ? '立即安裝 App / 加入主畫面'
        : isIosSafariBrowser()
          ? '查看 iOS 加入主畫面圖文教學'
          : '安裝 App / 加入主畫面'
    )
  );
}

function buildCorsProxyCard(store, state) {
  let lockCustom = Boolean(state.pwaSettings.lockCustomCorsProxy);
  const urlInput = el('input', {
    className: 'input mono small',
    type: 'url',
    placeholder: 'https://batchqr-proxy.mikeyuan-yt.workers.dev',
    value: state.pwaSettings.corsProxyUrl || ''
  });
  const secretField = createSecretInput({
    value: state.pwaSettings.corsProxySecret || '',
    placeholder: '選填：若 Worker 有設定 PROXY_SECRET 請填入'
  });

  const badgeText = !state.pwaSettings.corsProxyUrl
    ? '未設定'
    : lockCustom
      ? '手動鎖定'
      : '遠端自動同步';
  const badgeClass = !state.pwaSettings.corsProxyUrl
    ? 'badge-warning'
    : lockCustom
      ? 'badge-primary'
      : 'badge-success';

  return el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el(
        'h3',
        { className: 'card-title' },
        el('span', { style: { color: 'var(--md-secondary)', display: 'inline-flex' } }, icon('public_globe', 20)),
        'CORS 代理自動同步'
      ),
      el('span', { className: `badge ${badgeClass}` }, badgeText)
    ),
    el(
      'div',
      { className: 'body-small muted' },
      '啟動與開啟設定頁時會自動向同網域 config.json 拉取最新代理網址；每個帳號請求皆於代理端以獨立無痕 CookieJar 執行，確保 Session 零汙染。'
    ),
    el('div', { className: 'field' }, el('label', {}, 'CORS 轉發代理網址 (Cloudflare Worker URL)'), urlInput),
    el(
      'div',
      { className: 'row-between' },
      el(
        'div',
        { className: 'flex-1' },
        el('div', { className: 'body-small', style: { fontWeight: '500' } }, '手動鎖定自訂代理網址'),
        el('div', { className: 'label-small muted' }, '開啟後將停用遠端 config.json 自動覆蓋')
      ),
      createSwitch(lockCustom, (v) => {
        lockCustom = v;
        store.updatePwaSettings(
          {
            corsProxyUrl: urlInput.value.trim(),
            lockCustomCorsProxy: lockCustom,
            corsProxySecret: secretField.input.value.trim()
          },
          lockCustom ? '已鎖定自訂代理網址' : '已恢復遠端 config.json 自動同步'
        );
        if (!lockCustom) {
          store.syncRemoteCorsProxyConfig({ silent: false });
        }
      })
    ),
    el('div', { className: 'field' }, el('label', {}, '代理驗證金鑰 X-Proxy-Key（選填）'), secretField.wrapper),
    el(
      'div',
      { className: 'grid-2' },
      el(
        'button',
        {
          className: 'btn btn-tonal',
          disabled: state.isSyncingRemoteConfig,
          onClick: () => store.syncRemoteCorsProxyConfig({ silent: false })
        },
        state.isSyncingRemoteConfig ? createSpinner(16) : icon('refresh', 17),
        state.isSyncingRemoteConfig ? '同步中...' : '同步 config.json'
      ),
      el(
        'button',
        {
          className: 'btn btn-primary',
          onClick: () =>
            store.updatePwaSettings(
              {
                corsProxyUrl: urlInput.value.trim(),
                lockCustomCorsProxy: lockCustom,
                corsProxySecret: secretField.input.value.trim()
              },
              '已儲存 CORS 轉發代理設定'
            )
        },
        '儲存代理設定'
      )
    )
  );
}

function buildCameraZoomCard(store, state) {
  const mode = state.pwaSettings.zoomStartupMode || 'REMEMBER_LAST';
  const lastRatio = Number(state.pwaSettings.lastZoomRatio) || 1.0;
  let customRatio = Number(state.pwaSettings.defaultZoomRatio) || 1.0;

  const ratioLabel = el('div', { className: 'body-small' }, `自訂啟動預設倍率：${customRatio.toFixed(1)}x`);
  const slider = el('input', {
    type: 'range',
    className: 'm3-range',
    min: '1.0',
    max: '4.0',
    step: '0.1',
    value: String(customRatio),
    onInput: (e) => {
      customRatio = Number(e.target.value);
      ratioLabel.textContent = `自訂啟動預設倍率：${customRatio.toFixed(1)}x`;
    },
    onChange: () => {
      store.updateZoomConfig({ zoomStartupMode: 'FIXED_CUSTOM', defaultZoomRatio: customRatio });
    }
  });

  return el(
    'div',
    { className: 'card' },
    el(
      'h3',
      { className: 'card-title' },
      el('span', { style: { color: 'var(--md-primary)', display: 'inline-flex' } }, icon('zoom_in', 20)),
      '相機變焦設定'
    ),
    el(
      'div',
      { className: 'row-wrap' },
      el(
        'button',
        {
          className: `chip ${mode === 'REMEMBER_LAST' ? 'selected' : ''}`,
          onClick: () => store.updateZoomConfig({ zoomStartupMode: 'REMEMBER_LAST' })
        },
        mode === 'REMEMBER_LAST' ? icon('check', 14) : null,
        '記憶上次倍率'
      ),
      el(
        'button',
        {
          className: `chip ${mode === 'FIXED_CUSTOM' ? 'selected' : ''}`,
          onClick: () => store.updateZoomConfig({ zoomStartupMode: 'FIXED_CUSTOM', defaultZoomRatio: customRatio })
        },
        mode === 'FIXED_CUSTOM' ? icon('check', 14) : null,
        '固定自訂倍率'
      )
    ),
    mode === 'REMEMBER_LAST'
      ? el('div', { className: 'body-small muted' }, `目前記憶倍率：${lastRatio.toFixed(1)}x（若裝置鏡頭支援硬體變焦將自動套用）`)
      : el('div', { className: 'col', style: { gap: '6px' } }, ratioLabel, slider)
  );
}

function buildPwaCacheAndRedeemCard(store, state) {
  const codeInput = el('input', {
    className: 'input mono small',
    placeholder: '貼上 BQRS|...、BQRA|... 或 SH... 授權／分享碼'
  });

  return el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el(
        'h3',
        { className: 'card-title' },
        el('span', { style: { color: 'var(--md-primary)', display: 'inline-flex' } }, icon('cloud_sync', 20)),
        'Web 快取與授權碼兌換'
      ),
      el(
        'span',
        { className: 'badge badge-secondary' },
        `v${APP_VERSION}${isRunningStandalonePwa() ? ' · PWA' : ''}`
      )
    ),
    el(
      'div',
      { className: 'grid-2' },
      el(
        'button',
        {
          className: 'btn btn-outline btn-sm',
          onClick: async () => {
            if ('serviceWorker' in navigator) {
              const regs = await navigator.serviceWorker.getRegistrations();
              await Promise.all(regs.map((r) => r.update()));
            }
            window.location.reload();
          }
        },
        icon('refresh', 16),
        '重新整理快取'
      ),
      state.hasApiReadOnlyToken || store.isMasterAdmin()
        ? el(
            'button',
            {
              className: 'btn btn-tonal btn-sm',
              disabled: state.isSyncingPrivateApi,
              onClick: () => store.syncApiConfigFromPrivateRepo({ silent: false })
            },
            state.isSyncingPrivateApi ? createSpinner(14) : icon('cloud_sync', 16),
            '同步私人 API 規格'
          )
        : el(
            'div',
            { className: 'label-small muted', style: { display: 'flex', alignItems: 'center', justifyContent: 'center' } },
            '尚未取得 API 唯讀 Token'
          )
    ),
    el(
      'div',
      { className: 'row' },
      codeInput,
      el(
        'button',
        {
          className: 'btn btn-primary btn-sm',
          onClick: async () => {
            const val = codeInput.value.trim();
            if (!val) return;
            const ok = await store.dispatchBqrOrSpecialCode(val);
            if (ok) codeInput.value = '';
            else store.showToast('非有效的 BQRS / BQRA / SH 授權碼格式');
          }
        },
        '領取'
      )
    )
  );
}

function buildSubAdminClaimCard(store, state) {
  return el(
    'div',
    { className: 'card' },
    el(
      'h3',
      { className: 'card-title' },
      el('span', { style: { color: 'var(--md-secondary)', display: 'inline-flex' } }, icon('supervisor', 22)),
      '副管理員權限領取'
    ),
    el(
      'div',
      { className: 'body-small muted' },
      '若主管理員已將您的 Gmail 指派為副管理員，或現場出示免填信箱認領碼 (BQRA|ANY)，請掃描指派碼以領取權限。'
    ),
    el(
      'button',
      {
        className: 'btn btn-tonal btn-full',
        disabled: state.isSubAdminSyncing,
        onClick: () =>
          openInlineQrScannerModal({
            title: '掃描或貼上副管理員指派碼 (BQRA)',
            placeholder: '貼上 BQRA|... 或 BQRA|ANY|...',
            onCodeDetected: (raw) => store.claimSubAdminAssignCode(raw),
            onToast: (m) => store.showToast(m)
          })
      },
      state.isSubAdminSyncing ? createSpinner(16) : icon('qr_scanner', 18),
      state.isSubAdminSyncing ? '同步中...' : '領取副管理員權限／掃描指派碼 (BQRA)'
    )
  );
}

function buildSubAdminPanelCard(store, state) {
  const cred = state.subAdminCredential;
  const rule = state.subAdminRemoteRule;
  const isActive = rule ? rule.active : true;
  const shares = state.allAccountShares || [];

  const card = el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el(
        'h3',
        { className: 'card-title' },
        el('span', { style: { color: 'var(--md-secondary)', display: 'inline-flex' } }, icon('supervisor', 22)),
        '副管理員治理面板'
      ),
      el(
        'button',
        {
          className: 'icon-btn icon-btn-sm',
          disabled: state.isSubAdminSyncing,
          title: '同步狀態',
          onClick: () => store.syncSubAdminRule(false)
        },
        state.isSubAdminSyncing ? createSpinner(16) : icon('refresh', 18)
      )
    ),
    el('div', { className: 'label-small muted' }, `授權身分：${cred.email}`),
    rule
      ? el(
          'div',
          { className: `info-box ${isActive ? 'secondary' : 'danger'} small` },
          isActive
            ? '副管理員狀態：啟用中（可於「掃碼執行」掃描組員 BQR1 核准並簽發 BQR2A，亦可管理下方雲端帳號分享憑證）'
            : '權限已被主管理員暫停，目前無法核准新裝置或管理分享紀錄'
        )
      : el('div', { className: 'body-small muted' }, '尚未同步遠端規則或已被移除，請點擊右上角重新整理。')
  );

  if (isActive) {
    card.appendChild(el('div', { className: 'divider' }));
    card.appendChild(el('div', { className: 'title-small' }, `雲端帳號分享紀錄管理 (${shares.length})`));
    if (shares.length === 0) {
      card.appendChild(el('div', { className: 'body-small muted' }, '目前尚無雲端分享憑證紀錄'));
    } else {
      const list = el('div', { className: 'col', style: { gap: '8px' } });
      shares.slice(0, 20).forEach((share) => {
        list.appendChild(renderIssuedShareRow(share, store, { showSharer: true }));
      });
      card.appendChild(list);
    }
  }

  return card;
}

function buildMasterAdminAuthCard(store, state) {
  const isMaster = store.isMasterAdmin();
  const clientIdInput = el('input', {
    className: 'input mono small',
    value: state.updateConfig.githubClientId || DEFAULT_GITHUB_CLIENT_ID
  });
  const patField = createSecretInput({
    placeholder: 'ghp_... / github_pat_...'
  });

  if (isMaster) {
    return el(
      'div',
      { className: 'card' },
      el(
        'h3',
        { className: 'card-title' },
        el('span', { style: { color: 'var(--status-success-text)', display: 'inline-flex' } }, icon('verified_user', 22)),
        `已驗證主管理員：@${state.adminUsername}`
      ),
      el(
        'div',
        { className: 'body-small', style: { color: 'var(--status-success-text)' } },
        '已透過 GitHub 驗證取得主管理員權限，可初始化 Secret Gist、管理私人 API 唯讀下發、指派／停權副管理員與作廢／刪除分享紀錄。'
      ),
      el(
        'button',
        { className: 'btn btn-outline btn-full', onClick: () => store.logoutAdmin() },
        icon('logout', 18),
        '登出主管理員（清除憑證）'
      )
    );
  }

  return el(
    'div',
    { className: 'card' },
    el(
      'h3',
      { className: 'card-title' },
      el('span', { style: { color: 'var(--md-primary)', display: 'inline-flex' } }, icon('lock', 20)),
      '主管理員驗證（已上鎖）'
    ),
    el(
      'div',
      { className: 'body-small muted' },
      'Secret Gist 狀態中樞、私人 API 配置庫下發與副管理員治理面板僅限主管理員 (@hmy0901) 存取。'
    ),
    el('div', { className: 'field' }, el('label', {}, 'GitHub OAuth Client ID'), clientIdInput),
    el(
      'button',
      {
        className: 'btn btn-primary btn-full',
        disabled: state.isRequestingDeviceCode || Boolean(state.activeDeviceFlow),
        onClick: () => store.startGitHubDeviceFlow(clientIdInput.value)
      },
      state.isRequestingDeviceCode ? createSpinner(16) : icon('verified_user', 18),
      state.isRequestingDeviceCode ? '正在申請裝置驗證碼...' : '以 GitHub 帳號登入驗證'
    ),
    el(
      'details',
      { className: 'info-box' },
      el(
        'summary',
        { className: 'details-summary small' },
        el('span', { className: 'row' }, icon('key', 16), '使用 GitHub Personal Access Token 直接驗證'),
        icon('expand_more', 18, 'details-chevron')
      ),
      el(
        'div',
        { className: 'col', style: { marginTop: '8px' } },
        patField.wrapper,
        el(
          'button',
          {
            className: 'btn btn-tonal btn-sm',
            disabled: state.isRequestingDeviceCode,
            onClick: () => store.loginAdminWithPat(patField.input.value)
          },
          '驗證 PAT 並登入'
        )
      )
    )
  );
}

function buildMasterGistHubCard(store, state) {
  const cfg = state.updateConfig;
  const gistTokenField = createSecretInput({
    value: cfg.gistToken || '',
    placeholder: '僅具 gist 權限的 GitHub Token'
  });
  const gistIdInput = el('input', {
    className: 'input mono small',
    placeholder: 'Secret Gist ID（首次留空自動建立）',
    value: cfg.gistId || ''
  });

  return el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el('h3', { className: 'card-title' }, icon('cloud_sync', 20), 'Secret Gist 狀態中樞'),
      el(
        'span',
        { className: `badge ${cfg.gistId && cfg.gistToken ? 'badge-success' : 'badge-warning'}` },
        cfg.gistId ? `${cfg.gistId.slice(0, 8)}…` : '未初始化'
      )
    ),
    el(
      'div',
      { className: 'body-small muted' },
      '請填入僅具 gist 權限的受限 Token（與 Android 共用同一組）。若 Gist ID 留空，點擊初始化將自動建立私密 Secret Gist (batchqr_state.json)。'
    ),
    el('div', { className: 'field' }, el('label', {}, '受限 Gist Token（僅具 gist 權限）'), gistTokenField.wrapper),
    el('div', { className: 'field' }, el('label', {}, 'Secret Gist ID (batchqr_state.json)'), gistIdInput),
    el(
      'button',
      {
        className: 'btn btn-tonal btn-full',
        disabled: state.isGistSyncing,
        onClick: () => store.initOrSyncMasterGistHub(gistTokenField.input.value, gistIdInput.value, false)
      },
      state.isGistSyncing ? createSpinner(16) : icon('cloud_sync', 18),
      state.isGistSyncing
        ? '同步中...'
        : cfg.gistId
          ? '同步 Gist 狀態中樞'
          : '自動建立 Secret Gist 並初始化'
    ),
    el(
      'button',
      {
        className: 'btn btn-outline btn-full',
        disabled: state.isGistSyncing || !cfg.gistId || !cfg.gistToken,
        onClick: () => store.generateMemberHubSyncQr()
      },
      icon('qr_code', 18),
      '產生組員中樞同步碼（BQRS）'
    )
  );
}

function buildMasterPrivateApiConfigRepoCard(store, state) {
  const cfg = state.updateConfig;
  const configRepoInput = el('input', {
    className: 'input mono small',
    placeholder: DEFAULT_PRIVATE_CONFIG_REPO,
    value: cfg.configRepo || state.privateConfigRepo || DEFAULT_PRIVATE_CONFIG_REPO
  });
  const apiRoTokenField = createSecretInput({
    value: cfg.apiReadOnlyToken || '',
    placeholder: 'github_pat_...（Contents: Read-only）'
  });

  return el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el(
        'h3',
        { className: 'card-title' },
        el('span', { style: { color: 'var(--md-primary)', display: 'inline-flex' } }, icon('ethernet', 20)),
        '私人 API 配置庫（唯讀下發）'
      ),
      el(
        'span',
        { className: `badge ${cfg.apiReadOnlyToken ? 'badge-success' : 'badge-muted'}` },
        cfg.apiReadOnlyToken ? '已設定' : '未設定'
      )
    ),
    el(
      'div',
      { className: 'body-small muted' },
      '請貼入僅具 Contents: Read-only 權限的 Fine-grained Token。之後產生 BQR2 / BQR2A / BQRS 時將自動附帶，讓核准組員於綁定後與每次啟動自動唯讀拉取 config/api_config.json。'
    ),
    el('div', { className: 'field' }, el('label', {}, '私人配置庫 (owner/repo)'), configRepoInput),
    el('div', { className: 'field' }, el('label', {}, 'Fine-grained 唯讀 Token (apiReadOnlyToken)'), apiRoTokenField.wrapper),
    state.privateApiSyncedAt > 0
      ? el(
          'div',
          { className: 'label-small', style: { color: 'var(--status-success-text)' } },
          `上次成功拉取：${formatTimestamp(state.privateApiSyncedAt)}`
        )
      : null,
    el(
      'div',
      { className: 'row' },
      el(
        'button',
        {
          className: 'btn btn-outline',
          style: { flex: '0.42' },
          onClick: () => store.saveMasterApiReadOnlyToken(apiRoTokenField.input.value, configRepoInput.value)
        },
        '儲存設定'
      ),
      el(
        'button',
        {
          className: 'btn btn-primary',
          style: { flex: '0.58' },
          disabled: state.isSyncingPrivateApi,
          onClick: () =>
            store.syncApiConfigFromPrivateRepo({
              silent: false,
              overrideRepo: configRepoInput.value,
              overrideToken: apiRoTokenField.input.value
            })
        },
        state.isSyncingPrivateApi ? createSpinner(16) : icon('cloud_sync', 18),
        state.isSyncingPrivateApi ? '拉取中...' : '測試拉取 api_config.json'
      )
    )
  );
}

function buildMasterHubBackupRestoreCard(store) {
  return el(
    'div',
    { className: 'card' },
    el(
      'h3',
      { className: 'card-title' },
      el('span', { style: { color: 'var(--md-primary)', display: 'inline-flex' } }, icon('lock', 20)),
      '中樞與唯讀憑證備份還原 (JSON)'
    ),
    el(
      'div',
      { className: 'body-small muted' },
      '僅限主管理員操作。完整備份與還原 gistId、gistToken、configRepo 與 apiReadOnlyToken（與 Android 備份 100% 互通），方便換機或更換瀏覽器一鍵恢復。'
    ),
    el(
      'div',
      { className: 'grid-2' },
      el(
        'button',
        {
          className: 'btn btn-tonal',
          onClick: () => openExportHubCredentialsModal(store)
        },
        icon('download', 17),
        '匯出設定 (JSON)'
      ),
      el(
        'button',
        {
          className: 'btn btn-outline',
          onClick: () => openImportHubCredentialsModal(store)
        },
        icon('upload', 17),
        '匯入設定 (JSON)'
      )
    )
  );
}

function buildMasterSubAdminAssignCard(store, state) {
  const isHubReady = Boolean(state.updateConfig.gistId && state.updateConfig.gistToken);
  const emailInput = el('input', {
    className: 'input',
    type: 'email',
    placeholder: '組員 Gmail 信箱（可留空現場認領 BQRA|ANY）'
  });

  const submitBtnText = el('span', {}, '直接產生現場指派 QR 碼（免填信箱）');
  const submitBtn = el(
    'button',
    {
      className: 'btn btn-primary btn-full',
      disabled: !isHubReady || state.isGistSyncing,
      onClick: () => {
        store.assignSubAdmin(emailInput.value, false);
        emailInput.value = '';
        updateBtnState();
      }
    },
    icon('person_add', 18),
    submitBtnText
  );

  const updateBtnState = () => {
    const val = emailInput.value.trim();
    const isEmpty = !val;
    submitBtnText.textContent = isEmpty
      ? '直接產生現場指派 QR 碼（免填信箱）'
      : '指派副管理員並產生 BQRA 指派碼';
    submitBtn.disabled = !isHubReady || state.isGistSyncing || (!isEmpty && !val.includes('@'));
  };
  emailInput.addEventListener('input', updateBtnState);

  return el(
    'div',
    { className: 'card' },
    el('h3', { className: 'card-title' }, icon('person_add', 20), '副管理員指派管理（純 Gmail）'),
    el('div', { className: 'field' }, el('label', {}, '組員 Gmail 信箱（留空即產生 BQRA|ANY 一次性現場認領碼）'), emailInput),
    submitBtn
  );
}

function buildMasterMonitoringPanel(store, state) {
  const doc = state.gistState;
  const subs = Object.values(doc?.subAdmins || {}).sort((a, b) => a.email.localeCompare(b.email));
  const shares = state.allAccountShares.length > 0
    ? state.allAccountShares
    : Object.values(doc?.accountShares || {}).sort((a, b) => b.createdAt - a.createdAt);

  const card = el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el('h3', { className: 'card-title' }, icon('supervisor', 20), '副管理員與雲端分享監控面板'),
      el(
        'button',
        {
          className: 'icon-btn icon-btn-sm',
          disabled: state.isGistSyncing,
          title: '重新整理',
          onClick: () =>
            store.initOrSyncMasterGistHub(state.updateConfig.gistToken, state.updateConfig.gistId, false)
        },
        state.isGistSyncing ? createSpinner(16) : icon('refresh', 18)
      )
    )
  );

  if (!doc) {
    card.appendChild(
      el('div', { className: 'body-small muted' }, '請先初始化或點擊右上角重新整理以載入 Secret Gist 監控資料。')
    );
    return card;
  }

  // 1. Sub-Admins List
  card.appendChild(el('div', { className: 'title-small' }, `1. 副管理員清單 (${subs.length})`));
  if (subs.length === 0) {
    card.appendChild(el('div', { className: 'body-small muted' }, '尚未指派任何副管理員'));
  } else {
    for (const rec of subs) {
      card.appendChild(
        el(
          'div',
          { className: 'list-item' },
          el(
            'div',
            { className: 'row-between' },
            el(
              'div',
              { className: 'flex-1' },
              el('div', { className: 'title-small mono truncate' }, rec.email),
              el(
                'div',
                { className: 'label-small muted' },
                (rec.claimed ? '已領取' : '尚未領取') + (rec.deviceId ? ` · ${rec.deviceId.slice(0, 10)}` : '')
              )
            ),
            el(
              'div',
              { className: 'row', style: { gap: '2px' } },
              el(
                'button',
                {
                  className: 'icon-btn icon-btn-sm',
                  title: '顯示指派碼 (BQRA)',
                  onClick: () => store.showExistingSubAdminAssignQr(rec.email)
                },
                icon('qr_code', 18)
              ),
              el(
                'button',
                {
                  className: 'icon-btn icon-btn-sm',
                  title: '編輯配額',
                  onClick: () => openEditSubAdminQuotaModal(store, rec)
                },
                icon('edit', 18)
              ),
              el(
                'button',
                {
                  className: 'icon-btn icon-btn-sm icon-btn-danger',
                  title: '移除副管理員',
                  onClick: () =>
                    openConfirmModal({
                      title: '移除副管理員',
                      message: `確定要移除 ${rec.email} 的副管理員權限嗎？`,
                      confirmLabel: '移除',
                      danger: true,
                      onConfirm: () => store.removeSubAdmin(rec.email)
                    })
                },
                icon('delete', 18)
              )
            )
          ),
          el(
            'div',
            { className: 'row-wrap' },
            el(
              'button',
              {
                className: `chip ${rec.active ? 'selected' : ''}`,
                onClick: () => store.updateSubAdminRule({ ...rec, active: !rec.active })
              },
              rec.active ? icon('check', 14) : null,
              rec.active ? '狀態：啟用' : '狀態：已暫停'
            )
          )
        )
      );
    }
  }

  card.appendChild(el('div', { className: 'divider' }));

  // 2. Cloud Account Shares List (Master Admin can revoke or delete any share record)
  card.appendChild(el('div', { className: 'title-small' }, `2. 雲端帳號分享紀錄管理 (${shares.length})`));
  if (shares.length === 0) {
    card.appendChild(el('div', { className: 'body-small muted' }, '目前尚無任何雲端分享憑證紀錄'));
  } else {
    const shareWrap = el('div', { className: 'col', style: { gap: '8px' } });
    for (const share of shares.slice(0, 25)) {
      shareWrap.appendChild(renderIssuedShareRow(share, store, { showSharer: true }));
    }
    card.appendChild(shareWrap);
  }

  return card;
}

function openEditSubAdminQuotaModal(store, rec) {
  const quotaIn = el('input', { className: 'input', type: 'number', min: 1, max: 100, value: String(rec.dailyQuota) });
  const ttlIn = el('input', { className: 'input', type: 'number', min: 5, max: 86400, value: String(rec.codeTtlSeconds) });
  const maxUsesIn = el('input', { className: 'input', type: 'number', min: 1, max: 100, value: String(rec.codeMaxUses) });

  mountModal((close) =>
    el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, '編輯副管理員配額'),
      el('div', { className: 'mono small', style: { color: 'var(--md-primary)', fontWeight: '600' } }, rec.email),
      el('div', { className: 'field' }, el('label', {}, '每日可發張數上限 (dailyQuota)'), quotaIn),
      el('div', { className: 'field' }, el('label', {}, '單張有效秒數 (codeTtlSeconds)'), ttlIn),
      el('div', { className: 'field' }, el('label', {}, '單張最大人數 (codeMaxUses)'), maxUsesIn),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el('button', { className: 'btn btn-text', onClick: close }, '取消'),
        el(
          'button',
          {
            className: 'btn btn-primary',
            onClick: () => {
              store.updateSubAdminRule({
                ...rec,
                dailyQuota: Math.max(1, Math.min(100, Number.parseInt(quotaIn.value, 10) || rec.dailyQuota)),
                codeTtlSeconds: Math.max(5, Math.min(86400, Number.parseInt(ttlIn.value, 10) || rec.codeTtlSeconds)),
                codeMaxUses: Math.max(1, Math.min(100, Number.parseInt(maxUsesIn.value, 10) || rec.codeMaxUses))
              });
              close();
            }
          },
          '儲存並同步'
        )
      )
    )
  );
}

function openExportHubCredentialsModal(store) {
  const exported = store.exportHubCredentials();
  mountModal((close) =>
    el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, icon('download', 20), '匯出中樞與唯讀設定 (JSON)'),
      el(
        'div',
        { className: 'info-box danger small' },
        '安全提醒：此 JSON 包含受限 Gist Token 與私人配置庫唯讀 Token 明文，請妥善存放於私人裝置或加密空間，切勿公開傳送。'
      ),
      el('pre', { className: 'code-block', style: { maxHeight: '220px' } }, exported),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el(
          'button',
          {
            className: 'btn btn-text',
            onClick: async () => {
              await copyToClipboard(exported);
              store.showToast('已複製中樞與唯讀設定 JSON（請妥善保管）');
              close();
            }
          },
          icon('copy', 16),
          '複製設定 JSON'
        ),
        el('button', { className: 'btn btn-text', onClick: close }, '關閉'),
        el(
          'button',
          {
            className: 'btn btn-primary',
            onClick: () => {
              const blob = new Blob([exported], { type: 'application/json;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'batchqr_hub_config.json';
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              URL.revokeObjectURL(url);
              store.showToast('已匯出中樞與唯讀設定檔 (.json)');
              close();
            }
          },
          '另存 .json 檔'
        )
      )
    )
  );
}

function openImportHubCredentialsModal(store) {
  const ta = el('textarea', {
    className: 'textarea mono small',
    rows: 6,
    placeholder: '或直接貼上備份 JSON 內容（支援網頁版與 Android 匯出格式）'
  });
  const fileInput = el('input', {
    type: 'file',
    accept: '.json,application/json,text/plain',
    style: { display: 'none' }
  });

  mountModal((close) => {
    fileInput.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const text = await f.text();
      const ok = await store.importHubCredentials(text);
      if (ok) close();
    });

    const submitBtn = el(
      'button',
      {
        className: 'btn btn-primary',
        disabled: true,
        onClick: async () => {
          const ok = await store.importHubCredentials(ta.value);
          if (ok) close();
        }
      },
      '解析並還原'
    );
    ta.addEventListener('input', () => {
      submitBtn.disabled = !ta.value.trim();
    });

    return el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, icon('upload', 20), '匯入中樞與唯讀設定 (JSON)'),
      el(
        'div',
        { className: 'body-small muted' },
        '匯入後將自動還原 Secret Gist（gistId / gistToken）與私人 API 配置庫（configRepo / apiReadOnlyToken），並自動同步最新 API 端點。'
      ),
      fileInput,
      el(
        'button',
        { className: 'btn btn-outline btn-full', onClick: () => fileInput.click() },
        icon('upload', 18),
        '從檔案選擇 .json 備份檔'
      ),
      ta,
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el('button', { className: 'btn btn-text', onClick: close }, '取消'),
        submitBtn
      )
    );
  });
}

function buildReadOnlyApiConfigCard(store, state) {
  const cfg = state.apiConfig;
  const hasEndpoints = Boolean(cfg.submitUrl || cfg.loginUrl);

  return el(
    'details',
    { className: 'card' },
    el(
      'summary',
      { className: 'details-summary' },
      el(
        'div',
        { className: 'row flex-1' },
        el('span', { style: { color: 'var(--md-primary)', display: 'inline-flex' } }, icon('ethernet', 20)),
        el(
          'div',
          {},
          el('div', { className: 'title-medium' }, '私人倉庫 API 規格（純唯讀同步）'),
          el(
            'div',
            { className: 'label-small muted', style: { fontWeight: '400' } },
            hasEndpoints ? '點擊展開檢視目前同步端點（預設收合）' : '尚未同步 · 點擊展開並從私人倉庫拉取'
          )
        )
      ),
      el(
        'div',
        { className: 'row' },
        el('span', { className: `badge ${hasEndpoints ? 'badge-success' : 'badge-warning'}` }, hasEndpoints ? '已同步' : '未同步'),
        icon('expand_more', 20, 'details-chevron')
      )
    ),
    el(
      'div',
      { className: 'col', style: { marginTop: '10px', gap: '10px' } },
      el('div', { className: 'divider' }),
      el(
        'div',
        { className: 'body-small muted' },
        '為防止網頁端誤操作覆寫私人儲存庫中的正確規格，網頁版維持純唯讀設計，一律從私人倉庫 config/api_config.json 拉取最新規格。'
      ),
      el(
        'div',
        { className: 'list-item small mono' },
        el('div', {}, `來源儲存庫：${state.updateConfig.configRepo || state.privateConfigRepo || DEFAULT_PRIVATE_CONFIG_REPO}`),
        el('div', {}, `Login URL：${cfg.loginUrl || '(尚未同步)'}`),
        el('div', {}, `Login Method：${cfg.loginMethod} · ${cfg.loginContentType}`),
        el('div', {}, `Submit URL：${cfg.submitUrl || '(尚未同步)'}`),
        el('div', {}, `Submit Method：${cfg.submitMethod} · ${cfg.submitContentType}`),
        cfg.submitExtraHeaders
          ? el('div', { className: 'label-small muted' }, `Extra Headers：\n${cfg.submitExtraHeaders}`)
          : null
      ),
      el(
        'button',
        {
          className: 'btn btn-primary btn-full',
          disabled: state.isSyncingPrivateApi,
          onClick: () => store.syncApiConfigFromPrivateRepo({ silent: false })
        },
        state.isSyncingPrivateApi ? createSpinner(16) : icon('cloud_sync', 18),
        state.isSyncingPrivateApi ? '正在從私人倉庫同步...' : '立即從私人倉庫重新同步 API 規格'
      )
    )
  );
}
