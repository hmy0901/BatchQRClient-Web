import { DEFAULT_GITHUB_CLIENT_ID } from '../core/constants.js';
import { startGoogleOAuthRedirect } from '../core/googleAuth.js';
import { downloadQrPng, renderQrToDataUrl } from '../core/qrTools.js';
import { copyToClipboard, createSecretInput, createSpinner, el, isIosSafariBrowser } from './dom.js';
import { icon } from './icons.js';
import { openInlineQrScannerModal } from './modals.js';

export function renderBindingView(store, state) {
  const root = el('div', { className: 'col', style: { gap: '14px', padding: '4px 4px 12px' } });

  // Hero Header (matching DeviceBindingScreen.kt)
  root.appendChild(
    el(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: '10px',
          paddingTop: '8px'
        }
      },
      el('img', {
        src: './icons/icon.svg',
        alt: 'BatchQRClient 圖示',
        style: { width: '64px', height: '64px', borderRadius: '16px', boxShadow: 'var(--elevation-2)' }
      }),
      el('h2', { style: { margin: '0', fontSize: '22px', fontWeight: '700' } }, '裝置授權綁定'),
      el(
        'div',
        { className: 'muted', style: { maxWidth: '420px' } },
        '為防止應用程式遭私自轉傳，首次使用前須綁定組員 Google 帳號並由管理員掃碼核准（固定裝置指紋雙重儲存於本機）。'
      )
    )
  );

  // Step 1: Google Account Selection / OAuth (matching DeviceBindingScreen ElevatedCard)
  const emailInput = el('input', {
    className: 'input',
    type: 'email',
    placeholder: 'name@gmail.com',
    value: state.deviceBinding.selectedEmail || ''
  });
  const googleClientIdInput = el('input', {
    className: 'input mono small',
    type: 'text',
    placeholder: '選填：Google OAuth Web Client ID (*.apps.googleusercontent.com)',
    value: state.pwaSettings.googleClientId || ''
  });

  const stepCard = el(
    'div',
    { className: 'card', style: { padding: '16px', gap: '12px' } },
    el('div', { className: 'title-small' }, '步驟 1：選取或輸入組員 Google 帳號'),
    state.deviceBinding.selectedEmail
      ? el(
          'div',
          { className: 'info-box primary', style: { borderRadius: '10px' } },
          el('div', { style: { fontWeight: '600' } }, `已選取帳號：${state.deviceBinding.selectedEmail}`),
          el('div', { className: 'label-small mono', style: { opacity: '0.88', marginTop: '2px' } }, `裝置指紋：${state.deviceBinding.deviceId}`)
        )
      : el(
          'div',
          { className: 'info-box label-small mono muted' },
          `本機裝置指紋：${state.deviceBinding.deviceId || '產生中...'}`
        ),
    el('div', { className: 'field' }, el('label', {}, '組員 Gmail 信箱'), emailInput),
    el(
      'div',
      { className: 'grid-2' },
      el(
        'button',
        {
          className: 'btn btn-primary',
          onClick: () => store.setSelectedGoogleEmail(emailInput.value)
        },
        icon('account_circle', 18),
        state.deviceBinding.selectedEmail ? '更換 Google 帳號' : '選取 Google 帳號'
      ),
      el(
        'button',
        {
          className: 'btn btn-tonal',
          onClick: () => {
            const cid = googleClientIdInput.value.trim();
            if (cid) store.updatePwaSettings({ googleClientId: cid }, null);
            try {
              startGoogleOAuthRedirect(cid || state.pwaSettings.googleClientId);
            } catch (err) {
              store.showToast(err?.message || '請先展開下方設定 Google OAuth Client ID');
            }
          }
        },
        icon('open_in_browser', 18),
        'Google OAuth'
      )
    ),
    el(
      'details',
      { className: 'info-box' },
      el(
        'summary',
        { className: 'details-summary small' },
        el('span', { className: 'row' }, icon('settings', 16), 'Google OAuth Client ID 設定（選填）'),
        icon('expand_more', 18, 'details-chevron')
      ),
      el(
        'div',
        { className: 'col', style: { marginTop: '8px' } },
        el(
          'div',
          { className: 'label-small muted' },
          '若需透過 Google OAuth 驗證登入，請填入 Google Cloud Console 的 Web Client ID（並將目前網址加入已授權重新導向 URI）。'
        ),
        googleClientIdInput,
        el(
          'button',
          {
            className: 'btn btn-outline btn-sm',
            onClick: () =>
              store.updatePwaSettings(
                { googleClientId: googleClientIdInput.value.trim() },
                '已儲存 Google OAuth Client ID'
              )
          },
          '儲存 Client ID'
        )
      )
    )
  );

  // Step 2: BQR1 QR Code + Scan/Paste BQR2 / BQRS Unlock
  if (state.deviceBinding.selectedEmail && state.bindingRequestCode) {
    const qrImg = el('img', { alt: '帳號綁定請求 QR 碼 (BQR1)' });
    renderQrToDataUrl(state.bindingRequestCode, 960).then((url) => {
      qrImg.src = url;
    });

    const openFullQr = () => {
      if (!qrImg.src) return;
      const overlay = el(
        'div',
        {
          className: 'fullscreen-qr',
          onClick: () => overlay.remove()
        },
        el('div', { className: 'qr-frame' }, el('img', { src: qrImg.src, alt: '全螢幕綁定請求 QR 碼' })),
        el('div', { style: { color: '#fff', fontWeight: '600' } }, '點擊任意處關閉全螢幕')
      );
      document.body.appendChild(overlay);
    };

    stepCard.append(
      el('div', { className: 'divider' }),
      el('div', { className: 'title-small' }, '步驟 2：請出示此 BQR1 QR 碼由管理員掃描核准（點擊可全螢幕放大）'),
      el('div', { style: { display: 'flex', justifyContent: 'center' } }, el('div', { className: 'qr-frame', onClick: openFullQr }, qrImg)),
      el(
        'div',
        { className: 'grid-2' },
        el(
          'button',
          {
            className: 'btn btn-outline btn-sm',
            onClick: async () => {
              await copyToClipboard(state.bindingRequestCode);
              store.showToast('已複製 BQR1 綁定請求碼');
            }
          },
          icon('copy', 15),
          '複製 BQR1'
        ),
        el(
          'button',
          {
            className: 'btn btn-outline btn-sm',
            onClick: async () => {
              try {
                const name = await downloadQrPng(state.bindingRequestCode, 'BQR1_BindReq');
                store.showToast(`已儲存：${name}`);
              } catch (err) {
                store.showToast(err?.message || '儲存失敗');
              }
            }
          },
          icon('download', 15),
          '儲存圖片'
        )
      ),
      el(
        'button',
        {
          className: 'btn btn-primary btn-full',
          onClick: () => {
            openInlineQrScannerModal({
              title: '掃描或貼上管理員核准碼 (BQR2 / BQRS)',
              placeholder: '貼上管理員提供的 BQR2|...、BQR2A|... 或 BQRS|... 字串',
              onCodeDetected: (raw) => store.processBindingUnlockCode(raw),
              onToast: (m) => store.showToast(m)
            });
          }
        },
        icon('qr_scanner', 18),
        '掃描／貼上管理員核准碼 (BQR2 / BQRS)'
      )
    );
  }

  root.appendChild(stepCard);

  // Master Admin quick unlock card (matching DeviceBindingScreen OutlinedButton + Web PAT fallback)
  const proxyInput = el('input', {
    className: 'input mono small',
    type: 'url',
    placeholder: 'https://batchqr-proxy.mikeyuan-yt.workers.dev',
    value: state.pwaSettings.corsProxyUrl || ''
  });
  const patSecret = createSecretInput({
    placeholder: 'ghp_... / github_pat_...（選填，免代理直接驗證 @hmy0901）'
  });

  root.appendChild(
    el(
      'div',
      { className: 'card' },
      el('h3', { className: 'card-title' }, icon('admin_panel', 20), '主管理員免綁定解鎖 (@hmy0901)'),
      el(
        'div',
        { className: 'body-small muted' },
        '支援以 GitHub OAuth Device Flow 或直接輸入 GitHub PAT 立即解鎖主管理員權限。'
      ),
      el(
        'button',
        {
          className: 'btn btn-outline btn-full',
          disabled: state.isRequestingDeviceCode,
          onClick: () => {
            if (proxyInput.value.trim() !== state.pwaSettings.corsProxyUrl) {
              store.updatePwaSettings({ corsProxyUrl: proxyInput.value.trim() }, null);
            }
            store.startGitHubDeviceFlow(state.updateConfig.githubClientId || DEFAULT_GITHUB_CLIENT_ID);
          }
        },
        state.isRequestingDeviceCode ? createSpinner(16) : icon('admin_panel', 18),
        state.isRequestingDeviceCode ? '正在申請裝置驗證碼...' : '我是管理員：以 GitHub 登入免綁定解鎖'
      ),
      el(
        'details',
        { className: 'info-box' },
        el(
          'summary',
          { className: 'details-summary small' },
          el('span', { className: 'row' }, icon('key', 16), '進階：GitHub PAT 直接驗證 / CORS 代理設定'),
          icon('expand_more', 18, 'details-chevron')
        ),
        el(
          'div',
          { className: 'col', style: { marginTop: '10px' } },
          el('div', { className: 'field' }, el('label', {}, 'CORS 轉發代理網址 (Cloudflare Worker)'), proxyInput),
          el('div', { className: 'field' }, el('label', {}, 'GitHub Personal Access Token（免代理）'), patSecret.wrapper),
          el(
            'button',
            {
              className: 'btn btn-tonal btn-sm btn-full',
              disabled: state.isRequestingDeviceCode,
              onClick: () => store.loginAdminWithPat(patSecret.input.value)
            },
            icon('verified_user', 16),
            '驗證 PAT 並解鎖主管理員'
          )
        )
      )
    )
  );

  if (isIosSafariBrowser()) {
    root.appendChild(
      el(
        'div',
        { className: 'info-box secondary small' },
        'iOS 全螢幕提示：點擊 Safari 下方「分享」→「加入主畫面」，即可全螢幕無網址列運行且免重簽永不過期。'
      )
    );
  }

  return root;
}
