import {
  APP_VERSION,
  DEFAULT_GITHUB_CLIENT_ID,
  DEFAULT_PRIVATE_CONFIG_REPO
} from '../core/constants.js';
import { copyToClipboard, createSwitch, el, isIosSafariBrowser, isRunningStandalonePwa } from './dom.js';
import { mountModal, openConfirmModal, openInlineQrScannerModal } from './modals.js';

export function renderSettingsView(store, state, { onTriggerInstall = () => {} } = {}) {
  const root = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } });
  const isMaster = store.isMasterAdmin();
  const isSub = store.isSubAdmin();

  // Cross-platform PWA Install / Add to Home Screen Card
  if (isRunningStandalonePwa()) {
    root.appendChild(
      el(
        'div',
        { className: 'info-box success small' },
        '✅ 目前已於「主畫面全螢幕獨立模式 (Standalone PWA)」運行，免重簽且永不過期。'
      )
    );
  } else {
    root.appendChild(
      el(
        'div',
        { className: 'card' },
        el(
          'div',
          { className: 'row-between' },
          el('h3', { className: 'card-title' }, '📲 安裝 App / 加入主畫面'),
          el('span', { className: 'badge badge-primary' }, isIosSafariBrowser() ? 'iOS Safari' : 'PWA')
        ),
        el(
          'div',
          { className: 'small muted' },
          isIosSafariBrowser()
            ? '將 BatchQR 加入 iPhone 主畫面即可隱藏 Safari 網址列、全螢幕獨立執行，且免重簽永不過期。'
            : '一鍵安裝至桌面，免下載 APK／免 App Store，享有全螢幕獨立視窗與離線快速啟動。'
        ),
        el(
          'button',
          {
            className: 'btn btn-primary btn-full',
            onClick: () => onTriggerInstall()
          },
          state.canNativeInstallPwa
            ? '📲 立即安裝 App / 加入主畫面'
            : isIosSafariBrowser()
              ? '🍎 查看 iOS 加入主畫面圖文教學'
              : '📲 安裝 App / 加入主畫面'
        )
      )
    );
  }

  // 0. Identity & Role Card + BQRS Sync + Factory Reset
  const roleLabel = isMaster ? '主管理員' : isSub ? '副管理員' : '組員';
  const roleBadgeClass = isMaster ? 'badge-success' : isSub ? 'badge-primary' : 'badge-muted';

  root.appendChild(
    el(
      'div',
      { className: 'card' },
      el(
        'div',
        { className: 'row-between' },
        el('h3', { className: 'card-title' }, '👤 裝置授權身分'),
        el('span', { className: `badge ${roleBadgeClass}` }, roleLabel)
      ),
      state.deviceBinding.isBound
        ? el(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
            el('div', { style: { color: '#86efac', fontWeight: '600' } }, `已綁定帳號：${state.deviceBinding.boundEmail}`),
            el('div', { className: 'small mono muted' }, `裝置指紋：${state.deviceBinding.deviceId}`),
            el(
              'div',
              { className: 'small', style: { color: state.isGistHubSynced ? '#86efac' : 'var(--text-muted)' } },
              state.isGistHubSynced
                ? '雲端狀態中樞：已同步（可直接加密分享／領取帳號）'
                : '雲端狀態中樞：尚未同步（掃描管理員 BQRS 可立即啟用分享）'
            )
          )
        : el(
            'div',
            { className: 'small muted' },
            isMaster ? `目前以主管理員身分 (@${state.adminUsername}) 免綁定使用` : '尚未完成 Google 帳號綁定'
          ),
      !isMaster
        ? el(
            'button',
            {
              className: 'btn btn-tonal btn-full',
              onClick: () =>
                openInlineQrScannerModal({
                  title: '掃描或貼上組員中樞同步碼 (BQRS)',
                  placeholder: '貼上 BQRS|<gistId>|<gistToken>|<sig>',
                  onCodeDetected: (raw) => store.processGistHubSyncQr(raw),
                  onToast: (m) => store.showToast(m)
                })
            },
            state.isGistHubSynced ? '↻ 重新掃描中樞同步碼 (BQRS)' : '📷 掃描中樞同步碼 (BQRS) 啟用雲端分享'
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
                '此操作將清除本機 Google 綁定、副管理員憑證、所有帳號設定檔、API 設定與 GitHub 主管理員憑證（固定裝置指紋將保留），確定繼續？',
              confirmLabel: '確認重設',
              danger: true,
              onConfirm: () => store.factoryReset()
            })
        },
        '登出 Google 帳號並清除資料（重設）'
      )
    )
  );

  // 1. Cloudflare Worker CORS Proxy Settings (Essential for iOS Safari)
  root.appendChild(buildCorsProxyCard(store, state));

  // 2. App Version, PWA Cache Refresh & BQRU Code Redemption
  root.appendChild(buildAppUpdateCard(store, state));

  // 3. Sub-Admin Claim or Sub-Admin Issuer Card (Strictly isolated — NO Master API settings!)
  if (!isMaster) {
    if (isSub) {
      root.appendChild(buildSubAdminIssuerCard(store, state));
    } else {
      root.appendChild(
        el(
          'div',
          { className: 'card' },
          el('h3', { className: 'card-title' }, '🪪 副管理員權限領取'),
          el(
            'div',
            { className: 'small muted' },
            '若主管理員已將您的 Gmail 指派為副管理員，或現場出示免填信箱認領碼 (BQRA|ANY)，請掃描或貼上領取。'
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
            state.isSubAdminSyncing ? '同步中...' : '📷 掃描／貼上副管理員指派碼 (BQRA)'
          )
        )
      );
    }
  }

  // 4. Master Admin Authentication Card
  root.appendChild(buildMasterAdminAuthCard(store, state));

  // 5. Master Admin-only Governance Panels (Strictly hidden from Sub-Admin & Member)
  if (isMaster) {
    root.appendChild(buildMasterGistHubCard(store, state));
    root.appendChild(buildMasterSubAdminAssignCard(store, state));
    root.appendChild(buildMasterMonitoringPanel(store, state));
    root.appendChild(buildReadOnlyApiConfigCard(store, state));
  }

  return root;
}

function buildCorsProxyCard(store, state) {
  let lockCustom = Boolean(state.pwaSettings.lockCustomCorsProxy);
  const urlInput = el('input', {
    className: 'input mono small',
    type: 'url',
    placeholder: 'https://batchqr-proxy.mikeyuan-yt.workers.dev',
    value: state.pwaSettings.corsProxyUrl || ''
  });
  const secretInput = el('input', {
    className: 'input mono small',
    type: 'password',
    placeholder: '選填：若 Worker 有設定 PROXY_SECRET 請填入',
    value: state.pwaSettings.corsProxySecret || ''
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
      el('h3', { className: 'card-title' }, '🌐 CORS 轉發代理設定'),
      el('span', { className: `badge ${badgeClass}` }, badgeText)
    ),
    el(
      'div',
      { className: 'small muted' },
      '啟動與開啟設定頁時會自動向同網域 config.json 拉取最新代理網址；若離線則自動沿用上次快取或內建備援網址。'
    ),
    el('div', { className: 'field' }, el('label', {}, 'CORS 轉發代理網址 (Cloudflare Worker URL)'), urlInput),
    el(
      'div',
      { className: 'row-between' },
      el(
        'div',
        { className: 'flex-1' },
        el('div', { className: 'small', style: { fontWeight: '600' } }, '手動鎖定自訂代理網址'),
        el('div', { className: 'small muted' }, '開啟後將停用遠端 config.json 自動覆蓋')
      ),
      createSwitch(lockCustom, (v) => {
        lockCustom = v;
        store.updatePwaSettings(
          {
            corsProxyUrl: urlInput.value.trim(),
            lockCustomCorsProxy: lockCustom,
            corsProxySecret: secretInput.value.trim()
          },
          lockCustom ? '已鎖定自訂代理網址' : '已恢復遠端 config.json 自動同步'
        );
        if (!lockCustom) {
          store.syncRemoteCorsProxyConfig({ silent: false });
        }
      })
    ),
    el('div', { className: 'field' }, el('label', {}, '代理驗證金鑰 X-Proxy-Key（選填）'), secretInput),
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
        state.isSyncingRemoteConfig ? '同步中...' : '↻ 同步 config.json'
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
                corsProxySecret: secretInput.value.trim()
              },
              '已儲存 CORS 轉發代理設定'
            )
        },
        '儲存代理設定'
      )
    )
  );
}

function buildAppUpdateCard(store, state) {
  const codeInput = el('input', {
    className: 'input mono small',
    placeholder: '貼上 BQRS|... 或 BQRA|... 授權碼'
  });

  return el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el('h3', { className: 'card-title' }, '🔄 快取與授權碼兌換'),
      el(
        'span',
        { className: 'badge badge-primary' },
        `Web v${APP_VERSION}${isRunningStandalonePwa() ? ' · 主畫面模式' : ''}`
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
        '↻ 重新整理快取'
      ),
      state.hasApiReadOnlyToken || store.isMasterAdmin()
        ? el(
            'button',
            {
              className: 'btn btn-tonal btn-sm',
              onClick: () => store.syncApiConfigFromPrivateRepo({ silent: false })
            },
            '☁️ 同步私人 API 規格'
          )
        : el(
            'div',
            { className: 'small muted', style: { display: 'flex', alignItems: 'center', justifyContent: 'center' } },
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
            else store.showToast('非有效的 BQRS / BQRA 授權碼格式');
          }
        },
        '兌換授權碼'
      )
    )
  );
}

function buildSubAdminIssuerCard(store, state) {
  const cred = state.subAdminCredential;
  const rule = state.subAdminRemoteRule;

  return el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el('h3', { className: 'card-title' }, '🪪 副管理員控制面板'),
      el(
        'button',
        {
          className: 'btn btn-outline btn-sm',
          disabled: state.isSubAdminSyncing,
          onClick: () => store.syncSubAdminRule(false)
        },
        state.isSubAdminSyncing ? '同步中...' : '↻ 同步狀態'
      )
    ),
    el('div', { className: 'small' }, `副管理員帳號：${cred.email}`),
    rule
      ? el(
          'div',
          { className: `info-box ${rule.active ? 'primary' : 'danger'} small` },
          el('div', {}, `狀態：${rule.active ? '啟用中' : '已遭主管理員暫停'}`)
        )
      : el('div', { className: 'small muted' }, '尚未同步遠端規則或已被移除，請點擊右上角「同步狀態」。'),
    el(
      'div',
      { className: 'small muted' },
      '提示：於「掃碼執行」頁掃描組員的 BQR1 請求碼即可核准並簽發 BQR2A 憑證（自動附帶中樞與 API 唯讀同步 Token）。'
    )
  );
}

function buildMasterAdminAuthCard(store, state) {
  const isMaster = store.isMasterAdmin();
  const clientIdInput = el('input', {
    className: 'input mono small',
    value: state.updateConfig.githubClientId || DEFAULT_GITHUB_CLIENT_ID
  });
  const patInput = el('input', {
    className: 'input mono small',
    type: 'password',
    placeholder: 'ghp_... / github_pat_...'
  });

  if (isMaster) {
    return el(
      'div',
      { className: 'card' },
      el('h3', { className: 'card-title' }, `🛡️ 已驗證主管理員：@${state.adminUsername}`),
      el(
        'div',
        { className: 'small', style: { color: '#86efac' } },
        '已解鎖 Secret Gist 狀態中樞、副管理員治理、BQRU 監控與 API 設定面板。'
      ),
      el(
        'button',
        { className: 'btn btn-outline btn-full', onClick: () => store.logoutAdmin() },
        '登出主管理員（清除憑證）'
      )
    );
  }

  return el(
    'div',
    { className: 'card' },
    el('h3', { className: 'card-title' }, '🔒 主管理員驗證（已上鎖）'),
    el(
      'div',
      { className: 'small muted' },
      'Secret Gist 狀態中樞、副管理員治理面板與 API 規格僅限主管理員 (@hmy0901) 存取。'
    ),
    el('div', { className: 'field' }, el('label', {}, 'GitHub OAuth Client ID'), clientIdInput),
    el(
      'button',
      {
        className: 'btn btn-primary btn-full',
        disabled: state.isRequestingDeviceCode || Boolean(state.activeDeviceFlow),
        onClick: () => store.startGitHubDeviceFlow(clientIdInput.value)
      },
      state.isRequestingDeviceCode ? '正在申請裝置驗證碼...' : '以 GitHub Device Flow 登入驗證'
    ),
    el(
      'details',
      { className: 'info-box' },
      el('summary', { className: 'details-summary small' }, '🔑 使用 GitHub Personal Access Token 直接驗證', el('span', {}, '▾')),
      el(
        'div',
        { style: { marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } },
        patInput,
        el(
          'button',
          {
            className: 'btn btn-tonal btn-sm',
            disabled: state.isRequestingDeviceCode,
            onClick: () => store.loginAdminWithPat(patInput.value)
          },
          '驗證 PAT 並登入'
        )
      )
    )
  );
}

function buildMasterGistHubCard(store, state) {
  const cfg = state.updateConfig;
  const gistTokenInput = el('input', {
    className: 'input mono small',
    type: 'password',
    placeholder: '僅具 gist 權限的 GitHub Token',
    value: cfg.gistToken || ''
  });
  const gistIdInput = el('input', {
    className: 'input mono small',
    placeholder: '留空將自動建立新的 Secret Gist，或貼上既有 Gist ID',
    value: cfg.gistId || ''
  });
  const configRepoInput = el('input', {
    className: 'input mono small',
    placeholder: DEFAULT_PRIVATE_CONFIG_REPO,
    value: cfg.configRepo || state.privateConfigRepo || DEFAULT_PRIVATE_CONFIG_REPO
  });
  const apiRoTokenInput = el('input', {
    className: 'input mono small',
    type: 'password',
    placeholder: 'github_pat_...（僅具 hmy0901/BatchQRClient Contents: Read-only 權限）',
    value: cfg.apiReadOnlyToken || ''
  });

  return el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el('h3', { className: 'card-title' }, '☁️ Secret Gist 狀態中樞與 API 唯讀下發'),
      el(
        'span',
        { className: `badge ${cfg.gistId && cfg.gistToken ? 'badge-success' : 'badge-warning'}` },
        cfg.gistId ? `${cfg.gistId.slice(0, 8)}…` : '未初始化'
      )
    ),
    el('div', { className: 'field' }, el('label', {}, '受限 Gist Token（與 Android 共用同一組）'), gistTokenInput),
    el('div', { className: 'field' }, el('label', {}, 'Secret Gist ID (batchqr_state.json)'), gistIdInput),
    el(
      'div',
      { className: 'grid-2' },
      el(
        'button',
        {
          className: 'btn btn-primary',
          disabled: state.isGistSyncing,
          onClick: () => store.initOrSyncMasterGistHub(gistTokenInput.value, gistIdInput.value, false)
        },
        state.isGistSyncing ? '同步中...' : '初始化 / 同步中樞'
      ),
      el(
        'button',
        {
          className: 'btn btn-tonal',
          disabled: !cfg.gistId || !cfg.gistToken,
          onClick: () => store.generateMemberHubSyncQr()
        },
        '產生組員同步碼 BQRS'
      )
    ),
    el('div', { className: 'divider' }),
    el(
      'div',
      { className: 'row-between' },
      el('strong', { className: 'small' }, '🔐 API 唯讀同步 Token（Single-Repo Read-only PAT）'),
      el(
        'span',
        { className: `badge ${cfg.apiReadOnlyToken ? 'badge-success' : 'badge-muted'}` },
        cfg.apiReadOnlyToken ? '已設定' : '未設定'
      )
    ),
    el(
      'div',
      { className: 'small muted' },
      '僅存於主管理員本機 localStorage，產生 BQR2 / BQR2A / BQRS 時自動夾帶下發（與 Android 版 100% 互通），供核准裝置唯讀拉取私人儲存庫 config/api_config.json。'
    ),
    el('div', { className: 'field' }, el('label', {}, '私人配置儲存庫 (owner/repo)'), configRepoInput),
    el('div', { className: 'field' }, el('label', {}, '單倉庫唯讀 Token'), apiRoTokenInput),
    el(
      'button',
      {
        className: 'btn btn-primary btn-full',
        onClick: () => store.saveMasterApiReadOnlyToken(apiRoTokenInput.value, configRepoInput.value)
      },
      '儲存 API 唯讀同步 Token'
    ),
    el('div', { className: 'divider' }),
    el('strong', { className: 'small' }, '💾 中樞與同步憑證備份（跨裝置 / 更換瀏覽器快速還原）'),
    el(
      'div',
      { className: 'grid-2' },
      el(
        'button',
        {
          className: 'btn btn-outline',
          onClick: () => openExportHubCredentialsModal(store)
        },
        '📤 匯出中樞與同步憑證'
      ),
      el(
        'button',
        {
          className: 'btn btn-tonal',
          onClick: () => openImportHubCredentialsModal(store)
        },
        '📥 匯入中樞與同步憑證'
      )
    )
  );
}

function buildMasterSubAdminAssignCard(store, state) {
  const isHubReady = Boolean(state.updateConfig.gistId && state.updateConfig.gistToken);
  const emailInput = el('input', {
    className: 'input',
    type: 'email',
    placeholder: '輸入組員 Gmail（留空則產生現場免填信箱 BQRA|ANY 認領碼）'
  });
  let canIssueUpdate = false;

  return el(
    'div',
    { className: 'card' },
    el('h3', { className: 'card-title' }, '➕ 指派副管理員 (BQRA / BQRA|ANY)'),
    el('div', { className: 'field' }, el('label', {}, '指定副管理員 Gmail（選填）'), emailInput),
    el(
      'div',
      { className: 'row-between' },
      el('span', { className: 'small' }, '同時開啟「發放臨時更新碼 BQRU」權限'),
      createSwitch(canIssueUpdate, (v) => {
        canIssueUpdate = v;
      })
    ),
    el(
      'button',
      {
        className: 'btn btn-primary btn-full',
        disabled: !isHubReady || state.isGistSyncing,
        onClick: () => {
          store.assignSubAdmin(emailInput.value, canIssueUpdate);
          emailInput.value = '';
        }
      },
      '產生副管理員指派 QR 碼'
    )
  );
}

function buildMasterMonitoringPanel(store, state) {
  const doc = state.gistState;
  const subs = Object.values(doc?.subAdmins || {});

  const card = el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el('h3', { className: 'card-title' }, '📊 副管理員監控面板'),
      el(
        'button',
        {
          className: 'btn btn-outline btn-sm',
          disabled: state.isGistSyncing,
          onClick: () =>
            store.initOrSyncMasterGistHub(
              state.updateConfig.gistToken,
              state.updateConfig.gistId,
              false
            )
        },
        state.isGistSyncing ? '同步中...' : '↻ 重新整理'
      )
    )
  );

  if (!doc) {
    card.appendChild(el('div', { className: 'small muted' }, '尚未載入 Secret Gist 資料，請點擊上方「初始化 / 同步中樞」。'));
    return card;
  }

  card.appendChild(
    el(
      'div',
      { className: 'info-box small' },
      `副管理員 ${subs.length} 位 · 雲端分享 ${Object.keys(doc.accountShares || {}).length} 筆`
    )
  );

  // Sub-Admins section
  card.appendChild(el('strong', { className: 'small' }, `副管理員名單 (${subs.length})`));
  if (subs.length === 0) {
    card.appendChild(el('div', { className: 'small muted' }, '目前尚無副管理員'));
  } else {
    for (const rec of subs) {
      card.appendChild(
        el(
          'div',
          { className: 'list-item' },
          el(
            'div',
            { className: 'row-between' },
            el('strong', { className: 'small mono' }, rec.email),
            el('span', { className: `badge ${rec.active ? 'badge-success' : 'badge-danger'}` }, rec.active ? '啟用中' : '已停權')
          ),
          el(
            'div',
            { className: 'small muted' },
            `今日配額 ${rec.usedToday}/${rec.dailyQuota} · ${rec.codeTtlSeconds}秒 / 上限${rec.codeMaxUses}人`
          ),
          el(
            'div',
            { className: 'row-wrap' },
            el(
              'button',
              {
                className: 'btn btn-outline btn-sm',
                onClick: () => store.updateSubAdminRule({ ...rec, active: !rec.active })
              },
              rec.active ? '停權' : '恢復'
            ),
            el(
              'button',
              {
                className: 'btn btn-tonal btn-sm',
                onClick: () => openEditSubAdminQuotaModal(store, rec)
              },
              '編輯配額'
            ),
            el(
              'button',
              {
                className: 'btn btn-outline btn-sm',
                onClick: () => store.showExistingSubAdminAssignQr(rec.email)
              },
              'QR 碼'
            ),
            el(
              'button',
              {
                className: 'btn btn-danger-outline btn-sm',
                onClick: () =>
                  openConfirmModal({
                    title: '移除副管理員',
                    message: `確定要移除 ${rec.email} 的副管理員權限嗎？`,
                    confirmLabel: '移除',
                    danger: true,
                    onConfirm: () => store.removeSubAdmin(rec.email)
                  })
              },
              '移除'
            )
          )
        )
      );
    }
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
      el('div', { className: 'mono small', style: { color: 'var(--primary)' } }, rec.email),
      el('div', { className: 'field' }, el('label', {}, '每日可發張數上限 (dailyQuota)'), quotaIn),
      el('div', { className: 'field' }, el('label', {}, '單張有效秒數 (codeTtlSeconds)'), ttlIn),
      el('div', { className: 'field' }, el('label', {}, '單張最大人數 (codeMaxUses)'), maxUsesIn),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el('button', { className: 'btn btn-outline', onClick: close }, '取消'),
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
      el('h3', { className: 'card-title' }, '📤 匯出中樞與同步憑證'),
      el(
        'div',
        { className: 'info-box warning small' },
        '此 JSON 包含 Secret Gist ID、Gist Token 與單倉庫 API 唯讀 Token（與 Android 備份格式 100% 相容），請妥善保存於個人私密備忘錄，切勿公開分享。'
      ),
      el(
        'pre',
        {
          className: 'info-box mono small',
          style: { margin: '0', maxHeight: '220px', overflow: 'auto', whiteSpace: 'pre-wrap' }
        },
        exported
      ),
      el(
        'div',
        { className: 'grid-2' },
        el(
          'button',
          {
            className: 'btn btn-tonal',
            onClick: async () => {
              await copyToClipboard(exported);
              store.showToast('已複製中樞與同步憑證 JSON');
              close();
            }
          },
          '一鍵複製 JSON'
        ),
        el(
          'button',
          {
            className: 'btn btn-primary',
            onClick: () => {
              const blob = new Blob([exported], { type: 'application/json;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'batchqr_hub_credentials.json';
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              URL.revokeObjectURL(url);
              store.showToast('已下載 batchqr_hub_credentials.json');
              close();
            }
          },
          '下載 .json 檔'
        )
      ),
      el('button', { className: 'btn btn-outline btn-full', onClick: close }, '關閉')
    )
  );
}

function openImportHubCredentialsModal(store) {
  const ta = el('textarea', {
    className: 'textarea mono small',
    rows: 6,
    placeholder: '貼上由網頁版或 Android 版匯出的中樞與同步憑證 JSON...'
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

    return el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, '📥 匯入中樞與同步憑證'),
      el('div', { className: 'small muted' }, '匯入後將自動還原 Gist ID、Gist Token 與 API 唯讀 Token，並立即同步狀態中樞與私人儲存庫 api_config.json。'),
      fileInput,
      el(
        'button',
        { className: 'btn btn-tonal btn-full', onClick: () => fileInput.click() },
        '📂 從檔案選擇 .json'
      ),
      ta,
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el('button', { className: 'btn btn-outline', onClick: close }, '取消'),
        el(
          'button',
          {
            className: 'btn btn-primary',
            onClick: async () => {
              const ok = await store.importHubCredentials(ta.value);
              if (ok) close();
            }
          },
          '匯入並立即同步'
        )
      )
    );
  });
}

function buildReadOnlyApiConfigCard(store, state) {
  const cfg = state.apiConfig;
  const hasEndpoints = Boolean(cfg.submitUrl || cfg.loginUrl);

  return el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el('h3', { className: 'card-title' }, '🔒 私人倉庫 API 規格（純唯讀同步）'),
      el(
        'span',
        { className: `badge ${hasEndpoints ? 'badge-success' : 'badge-warning'}` },
        hasEndpoints ? '已同步' : '尚未同步'
      )
    ),
    el(
      'div',
      { className: 'small muted' },
      '為防止網頁端誤操作覆寫私人儲存庫中的正確規格，網頁版已停用寫入功能，一律僅從私人倉庫唯讀拉取 config/api_config.json。'
    ),
    el(
      'div',
      { className: 'list-item small mono' },
      el('div', {}, `來源儲存庫：${state.updateConfig.configRepo || state.privateConfigRepo || DEFAULT_PRIVATE_CONFIG_REPO}`),
      el('div', {}, `Login URL：${cfg.loginUrl || '(尚未同步)'}`),
      el('div', {}, `Submit URL：${cfg.submitUrl || '(尚未同步)'}`),
      el('div', {}, `Method / Type：${cfg.submitMethod} · ${cfg.submitContentType}`)
    ),
    el(
      'button',
      {
        className: 'btn btn-primary btn-full',
        disabled: state.isSyncingPrivateApi,
        onClick: () => store.syncApiConfigFromPrivateRepo({ silent: false })
      },
      state.isSyncingPrivateApi ? '正在從私人倉庫同步...' : '↻ 立即從私人倉庫重新同步 API 規格'
    )
  );
}
