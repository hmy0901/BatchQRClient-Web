import { el, copyToClipboard } from './dom.js';
import { icon } from './icons.js';
import {
  decodeQrFromImageFile,
  downloadQrPng,
  LiveQrScanner,
  renderQrToDataUrl
} from '../core/qrTools.js';

/**
 * Opens a modal overlay attached to document.body and returns a close() function.
 */
export function mountModal(buildContent, { onClose } = {}) {
  const backdrop = el('div', { className: 'modal-backdrop' });
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    if (onClose) onClose();
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  const card = buildContent(close);
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);
  return close;
}

export function openConfirmModal({ title, message, confirmLabel = '確認', danger = false, onConfirm }) {
  return mountModal((close) =>
    el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, title),
      el('div', { className: 'muted body-small' }, message),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end', marginTop: '4px' } },
        el('button', { className: 'btn btn-text', onClick: close }, '取消'),
        el(
          'button',
          {
            className: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
            onClick: () => {
              close();
              onConfirm();
            }
          },
          confirmLabel
        )
      )
    )
  );
}

/**
 * High-contrast Enlarged QR Modal with Fullscreen zoom, PNG export, Copy, and optional live countdown.
 * Aligned with Android EnlargedQrModalDialog.
 */
export function openEnlargedQrModal({
  title,
  subtitle,
  qrContent,
  copyLabel = '複製代碼',
  copyValue,
  saveFilePrefix = 'BatchQR',
  expiresAtMs = null,
  onToast = () => {},
  onDismiss = () => {}
}) {
  let timerId = null;
  let fullscreenEl = null;

  const qrImg = el('img', { alt: title });
  const qrFrame = el(
    'div',
    {
      className: 'qr-frame',
      title: '點擊全螢幕放大',
      onClick: () => openFullscreen()
    },
    qrImg
  );

  const countdownBadge = expiresAtMs
    ? el(
        'div',
        { className: 'badge badge-warning mono', style: { alignSelf: 'center', fontSize: '13px', padding: '5px 12px' } },
        '計算倒數中...'
      )
    : null;

  renderQrToDataUrl(qrContent, 960).then((url) => {
    qrImg.src = url;
  });

  const openFullscreen = () => {
    if (fullscreenEl || !qrImg.src) return;
    const bigImg = el('img', { src: qrImg.src, alt: title });
    fullscreenEl = el(
      'div',
      {
        className: 'fullscreen-qr',
        onClick: () => {
          fullscreenEl?.remove();
          fullscreenEl = null;
        }
      },
      el('div', { className: 'qr-frame' }, bigImg),
      el('div', { style: { color: '#fff', fontSize: '14px', fontWeight: '600' } }, '點擊任意處關閉全螢幕')
    );
    document.body.appendChild(fullscreenEl);
  };

  const cleanup = () => {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
    if (fullscreenEl) {
      fullscreenEl.remove();
      fullscreenEl = null;
    }
    onDismiss();
  };

  const close = mountModal(
    (doClose) => {
      if (expiresAtMs && countdownBadge) {
        const updateCountdown = () => {
          const left = Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000));
          const mins = String(Math.floor(left / 60)).padStart(2, '0');
          const secs = String(left % 60).padStart(2, '0');
          countdownBadge.textContent = `剩餘有效時間：${mins}:${secs}（${left} 秒）`;
          if (left <= 0) {
            doClose();
            onToast('授權碼已到期自動關閉');
          }
        };
        updateCountdown();
        timerId = setInterval(updateCountdown, 500);
      }

      return el(
        'div',
        { className: 'modal-card', style: { alignItems: 'center' } },
        el('h3', { className: 'card-title', style: { width: '100%' } }, icon('qr_code', 20), title),
        subtitle ? el('div', { className: 'muted body-small', style: { width: '100%' } }, subtitle) : null,
        countdownBadge,
        qrFrame,
        el('div', { className: 'small muted' }, '點擊 QR 碼可全螢幕高對比放大'),
        el(
          'div',
          { className: 'grid-2', style: { width: '100%' } },
          el(
            'button',
            {
              className: 'btn btn-outline',
              onClick: async () => {
                const ok = await copyToClipboard(copyValue || qrContent);
                onToast(ok ? `已${copyLabel}` : '複製失敗，請手動選取');
              }
            },
            icon('copy', 16),
            copyLabel
          ),
          el(
            'button',
            {
              className: 'btn btn-tonal',
              onClick: async () => {
                try {
                  const file = await downloadQrPng(qrContent, saveFilePrefix);
                  onToast(`已儲存高解析 PNG：${file}`);
                } catch (err) {
                  onToast(err?.message || '儲存 PNG 失敗');
                }
              }
            },
            icon('download', 16),
            '儲存圖片'
          )
        ),
        el('button', { className: 'btn btn-primary btn-full', onClick: doClose }, '完成')
      );
    },
    { onClose: cleanup }
  );

  return close;
}

/**
 * Inline QR Scanner Modal supporting:
 * 1) Live HTML5 rear camera scan
 * 2) Gallery photo QR image upload
 * 3) Manual paste of BQR2 / BQR2A / BQRS / BQRA code
 */
export function openInlineQrScannerModal({
  title = '掃描或貼上授權碼',
  placeholder = '貼上 BQR2 / BQR2A / BQRS / BQRA 代碼...',
  onCodeDetected,
  onToast = () => {}
}) {
  let scanner = null;
  const videoEl = el('video', { className: 'camera-video', playsinline: true, muted: true });
  const statusEl = el('div', { className: 'camera-pill camera-pill-active' }, '正在啟動相機...');
  const pasteInput = el('textarea', {
    className: 'textarea mono',
    rows: 3,
    placeholder
  });
  const fileInput = el('input', {
    type: 'file',
    accept: 'image/*',
    style: { display: 'none' }
  });

  const stopScanner = () => {
    if (scanner) {
      scanner.stop();
      scanner = null;
    }
  };

  return mountModal(
    (close) => {
      const handleRaw = async (raw) => {
        const clean = String(raw || '').trim();
        if (!clean) return;
        const accepted = await onCodeDetected(clean);
        if (accepted) {
          stopScanner();
          close();
        }
      };

      fileInput.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        fileInput.value = '';
        if (!file) return;
        try {
          const decoded = await decodeQrFromImageFile(file);
          await handleRaw(decoded);
        } catch (err) {
          onToast(err?.message || '相簿圖片 QR 辨識失敗');
        }
      });

      scanner = new LiveQrScanner(videoEl, {
        onDetected: (raw) => {
          handleRaw(raw);
        }
      });

      scanner
        .start()
        .then(() => {
          statusEl.textContent = '請將鏡頭對準 QR 碼';
        })
        .catch((err) => {
          statusEl.className = 'camera-pill';
          statusEl.textContent = err?.message || '相機啟動失敗，請改用相簿或貼上';
        });

      return el(
        'div',
        { className: 'modal-card' },
        el('h3', { className: 'card-title' }, icon('qr_scanner', 20), title),
        el(
          'div',
          { className: 'camera-box', style: { height: '210px' } },
          videoEl,
          el('div', { className: 'camera-reticle', style: { width: '130px', height: '130px' } }),
          el('div', { className: 'camera-overlay-top' }, statusEl)
        ),
        fileInput,
        el(
          'button',
          {
            className: 'btn btn-outline btn-full',
            onClick: () => fileInput.click()
          },
          icon('photo_library', 18),
          '從相簿選擇 QR 圖片'
        ),
        el('div', { className: 'divider' }),
        el(
          'div',
          { className: 'field' },
          el('label', {}, '或直接貼上文字授權碼'),
          pasteInput
        ),
        el(
          'div',
          { className: 'row', style: { justifyContent: 'flex-end' } },
          el('button', { className: 'btn btn-text', onClick: close }, '取消'),
          el(
            'button',
            {
              className: 'btn btn-primary',
              onClick: () => handleRaw(pasteInput.value)
            },
            '送出驗證'
          )
        )
      );
    },
    { onClose: stopScanner }
  );
}

/**
 * Cross-platform PWA Install Guide & Trigger Modal
 */
export function openPwaInstallGuideModal({
  isIos = false,
  hasDeferredPrompt = false,
  onTriggerNativeInstall = async () => false,
  onToast = () => {}
} = {}) {
  return mountModal((close) => {
    const stepsContent = isIos
      ? el(
          'div',
          { className: 'col' },
          el(
            'div',
            { className: 'info-box primary small' },
            '因 iOS 系統安全限制，Safari 不允許網頁自動彈出加入主畫面視窗，請依以下 3 步驟即可如原生 App 般全螢幕永久運行（免重簽、永不過期）：'
          ),
          el(
            'div',
            { className: 'list-item' },
            el('div', { className: 'title-small' }, '步驟 1：點擊 Safari 下方「分享」按鈕'),
            el('div', { className: 'small muted' }, '請確認您正使用 iPhone 內建的 Safari 瀏覽器開啟本頁，點擊底部工具列中間的分享圖示。')
          ),
          el(
            'div',
            { className: 'list-item' },
            el('div', { className: 'title-small' }, '步驟 2：點選「加入主畫面」'),
            el('div', { className: 'small muted' }, '在分享選單中往下滑，找到並點擊「加入主畫面 (Add to Home Screen)」。')
          ),
          el(
            'div',
            { className: 'list-item' },
            el('div', { className: 'title-small' }, '步驟 3：點擊右上角「新增」'),
            el('div', { className: 'small muted' }, '回到 iPhone 桌面點擊「BatchQR」圖示啟動，即享全螢幕無網址列體驗。')
          )
        )
      : el(
          'div',
          { className: 'col' },
          hasDeferredPrompt
            ? el(
                'div',
                { className: 'info-box success small' },
                '您的瀏覽器支援一鍵原生安裝！點擊下方按鈕即可立刻喚起系統「安裝應用程式」對話框，將 BatchQR 加入桌面。'
              )
            : el(
                'div',
                { className: 'info-box primary small' },
                '請點擊瀏覽器右上角選單（⋮）→ 選擇「安裝應用程式」或「加到主畫面」即可像原生 App 般全螢幕執行。'
              ),
          hasDeferredPrompt
            ? el(
                'button',
                {
                  className: 'btn btn-primary btn-full',
                  onClick: async () => {
                    const accepted = await onTriggerNativeInstall();
                    if (accepted) {
                      close();
                    } else {
                      onToast('已取消安裝，隨時可由頂部或設定頁再次安裝');
                    }
                  }
                },
                icon('install_mobile', 18),
                '立即安裝到主畫面'
              )
            : null
        );

    return el(
      'div',
      { className: 'modal-card' },
      el(
        'div',
        { className: 'row-between' },
        el(
          'h3',
          { className: 'card-title' },
          icon('install_mobile', 20),
          isIos ? 'iOS Safari 加入主畫面教學' : '安裝 App / 加入主畫面'
        ),
        el('button', { className: 'icon-btn icon-btn-sm', onClick: close, title: '關閉' }, icon('close', 18))
      ),
      stepsContent,
      el('button', { className: 'btn btn-outline btn-full', onClick: close }, '我知道了')
    );
  });
}
