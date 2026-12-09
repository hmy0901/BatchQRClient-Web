import { DEFAULT_GITHUB_CLIENT_ID } from '../core/constants.js';
import { startGoogleOAuthRedirect } from '../core/googleAuth.js';
import { downloadQrPng, renderQrToDataUrl } from '../core/qrTools.js';
import { copyToClipboard, el, isIosSafariBrowser } from './dom.js';
import { openInlineQrScannerModal } from './modals.js';

export function renderBindingView(store, state) {
  const root = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } });

  if (isIosSafariBrowser()) {
    root.appendChild(
      el(
        'div',
        { className: 'info-box primary' },
        el('strong', {}, 'iOS 全螢幕體驗提示：'),
        ' 點擊 Safari 下方「分享」圖示 →「加入主畫面」，即可如原生 App 般全螢幕無網址列運行，且永不過期免重簽。'
      )
    );
  }

  // Header card
  root.appendChild(
    el(
      'div',
      { className: 'card', style: { alignItems: 'center', textAlign: 'center' } },
      el('div', { style: { fontSize: '34px' } }, '🔐'),
      el('h2', { style: { margin: '0', fontSize: '20px' } }, '裝置授權綁定'),
      el(
        'div',
        { className: 'muted' },
        '首次使用前須綁定組員 Google 帳號並由主／副管理員掃描 BQR1 核准（固定 deviceId 雙重儲存於 localStorage + IndexedDB）。'
      ),
      el(
        'div',
        { className: 'info-box mono small', style: { width: '100%' } },
        `本機固定裝置指紋 (deviceId)：${state.deviceBinding.deviceId || '產生中...'}`
      )
    )
  );

  // Step 1: Google Account Selection / OAuth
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

  const step1Card = el(
    'div',
    { className: 'card' },
    el('h3', { className: 'card-title' }, '步驟 1：綁定組員 Google 帳號'),
    state.deviceBinding.selectedEmail
      ? el(
          'div',
          { className: 'info-box primary' },
          el('div', { style: { fontWeight: '700' } }, `已選取帳號：${state.deviceBinding.selectedEmail}`),
          el('div', { className: 'mono small', style: { opacity: '0.85' } }, `deviceId：${state.deviceBinding.deviceId}`)
        )
      : null,
    el(
      'div',
      { className: 'field' },
      el('label', {}, '組員 Gmail 信箱'),
      emailInput
    ),
    el(
      'div',
      { className: 'grid-2' },
      el(
        'button',
        {
          className: 'btn btn-primary',
          onClick: () => store.setSelectedGoogleEmail(emailInput.value)
        },
        state.deviceBinding.selectedEmail ? '更新 Gmail 帳號' : '確認使用此 Gmail'
      ),
      el(
        'button',
        {
          className: 'btn btn-tonal',
          onClick: () => {
            const cid = googleClientIdInput.value.trim();
            if (cid) {
              store.updatePwaSettings({ googleClientId: cid }, null);
            }
            try {
              startGoogleOAuthRedirect(cid || state.pwaSettings.googleClientId);
            } catch (err) {
              store.showToast(err?.message || '請先展開下方設定 Google OAuth Client ID');
            }
          }
        },
        'Google OAuth 登入'
      )
    ),
    el(
      'details',
      { className: 'info-box' },
      el('summary', { className: 'details-summary small' }, '⚙️ Google OAuth Client ID 設定（選填）', el('span', {}, '▾')),
      el(
        'div',
        { style: { marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } },
        el(
          'div',
          { className: 'small muted' },
          '若需強制透過 Google OAuth 驗證登入，請填入 Google Cloud Console 的 Web Client ID（並將目前網址加入已授權重新導向 URI）。'
        ),
        googleClientIdInput,
        el(
          'button',
          {
            className: 'btn btn-outline btn-sm',
            onClick: () => store.updatePwaSettings({ googleClientId: googleClientIdInput.value.trim() }, '已儲存 Google OAuth Client ID')
          },
          '儲存 Client ID'
        )
      )
    )
  );
  root.appendChild(step1Card);

  // Step 2: BQR1 QR Code + Scan/Paste BQR2 Approval
  if (state.deviceBinding.selectedEmail && state.bindingRequestCode) {
    const qrImg = el('img', { alt: 'BQR1 裝置綁定請求 QR 碼' });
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
        el('div', { className: 'qr-frame' }, el('img', { src: qrImg.src, alt: 'BQR1 全螢幕' })),
        el('div', { style: { color: '#fff', fontWeight: '600' } }, '點擊任意處關閉全螢幕')
      );
      document.body.appendChild(overlay);
    };

    root.appendChild(
      el(
        'div',
        { className: 'card', style: { alignItems: 'center' } },
        el('h3', { className: 'card-title', style: { width: '100%' } }, '步驟 2：出示 BQR1 給管理員掃描核准'),
        el('div', { className: 'qr-frame', onClick: openFullQr }, qrImg),
        el('div', { className: 'small muted' }, '點擊 QR 碼可全螢幕高對比放大'),
        el(
          'div',
          { className: 'grid-2', style: { width: '100%' } },
          el(
            'button',
            {
              className: 'btn btn-outline btn-sm',
              onClick: async () => {
                await copyToClipboard(state.bindingRequestCode);
                store.showToast('已複製 BQR1 綁定請求碼');
              }
            },
            '複製 BQR1 文字碼'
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
            '儲存 BQR1 圖片'
          )
        ),
        el(
          'button',
          {
            className: 'btn btn-primary btn-full',
            onClick: () => {
              openInlineQrScannerModal({
                title: '掃描或貼上管理員核准碼 (BQR2 / BQR2A)',
                placeholder: '貼上管理員提供的 BQR2|... 或 BQR2A|... 字串',
                onCodeDetected: (raw) => store.processScannedBindingApprovalQr(raw),
                onToast: (m) => store.showToast(m)
              });
            }
          },
          '📷 掃描／匯入／貼上管理員核准碼 (BQR2)'
        )
      )
    );
  }

  // Master Admin quick unlock section
  const proxyInput = el('input', {
    className: 'input mono small',
    type: 'url',
    placeholder: 'https://your-worker.workers.dev（選填，啟用 GitHub Device Flow 與跨域打卡）',
    value: state.pwaSettings.corsProxyUrl || ''
  });
  const patInput = el('input', {
    className: 'input mono small',
    type: 'password',
    placeholder: 'ghp_... / github_pat_...（選填，免代理直接驗證 @hmy0901）'
  });

  root.appendChild(
    el(
      'div',
      { className: 'card' },
      el('h3', { className: 'card-title' }, '🛡️ 主管理員免綁定解鎖 (@hmy0901)'),
      el(
        'div',
        { className: 'small muted' },
        '支援 GitHub OAuth Device Flow（需先設定下方 CORS 轉發代理）或直接輸入 GitHub PAT 立即解鎖主管理員權限。'
      ),
      el(
        'div',
        { className: 'field' },
        el('label', {}, 'CORS 轉發代理網址（Cloudflare Worker）'),
        proxyInput
      ),
      el(
        'button',
        {
          className: 'btn btn-tonal btn-full',
          disabled: state.isRequestingDeviceCode,
          onClick: () => {
            if (proxyInput.value.trim() !== state.pwaSettings.corsProxyUrl) {
              store.updatePwaSettings({ corsProxyUrl: proxyInput.value.trim() }, null);
            }
            store.startGitHubDeviceFlow(state.updateConfig.githubClientId || DEFAULT_GITHUB_CLIENT_ID);
          }
        },
        state.isRequestingDeviceCode ? '正在申請 GitHub Device Flow 驗證碼...' : '以 GitHub Device Flow 登入驗證'
      ),
      el(
        'details',
        { className: 'info-box' },
        el('summary', { className: 'details-summary small' }, '🔑 或使用 GitHub PAT 直接驗證（免 CORS 代理）', el('span', {}, '▾')),
        el(
          'div',
          { style: { marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } },
          patInput,
          el(
            'button',
            {
              className: 'btn btn-primary btn-sm',
              disabled: state.isRequestingDeviceCode,
              onClick: () => store.loginAdminWithPat(patInput.value)
            },
            '驗證 PAT 並解鎖主管理員'
          )
        )
      )
    )
  );

  return root;
}
