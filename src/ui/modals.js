import { el, copyToClipboard } from './dom.js';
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
      el('div', { className: 'muted' }, message),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end', marginTop: '4px' } },
        el('button', { className: 'btn btn-outline', onClick: close }, '取消'),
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
    ? el('div', { className: 'badge badge-warning', style: { alignSelf: 'center', fontSize: '13px', padding: '5px 12px' } }, '計算倒數中...')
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
          countdownBadge.textContent = `剩餘有效時間：${left} 秒`;
          if (left <= 0) {
            doClose();
            onToast('臨時更新授權已到期自動關閉');
          }
        };
        updateCountdown();
        timerId = setInterval(updateCountdown, 500);
      }

      return el(
        'div',
        { className: 'modal-card', style: { alignItems: 'center' } },
        el('h3', { className: 'card-title', style: { width: '100%' } }, title),
        subtitle ? el('div', { className: 'muted', style: { width: '100%' } }, subtitle) : null,
        countdownBadge,
        qrFrame,
        el('div', { className: 'small muted' }, '點擊 QR 碼可全螢幕高對比放大'),
        el(
          'div',
          { className: 'grid-2', style: { width: '100%' } },
          el(
            'button',
            {
              className: 'btn btn-tonal',
              onClick: async () => {
                const ok = await copyToClipboard(copyValue || qrContent);
                onToast(ok ? `已${copyLabel}` : '複製失敗，請手動選取');
              }
            },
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
            '儲存 PNG 圖片'
          )
        ),
        el('button', { className: 'btn btn-primary btn-full', onClick: doClose }, '關閉')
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
 * 3) Manual paste of BQR* code
 */
export function openInlineQrScannerModal({
  title = '掃描或貼上授權碼',
  placeholder = '貼上 BQR2 / BQR2A / BQRS / BQRA / BQRU 代碼...',
  onCodeDetected,
  onToast = () => {}
}) {
  let scanner = null;
  const videoEl = el('video', { className: 'camera-video', playsinline: true, muted: true });
  const statusEl = el('div', { className: 'camera-pill' }, '正在啟動相機...');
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
          statusEl.textContent = err?.message || '相機啟動失敗，請使用相簿或貼上';
        });

      return el(
        'div',
        { className: 'modal-card' },
        el('h3', { className: 'card-title' }, title),
        el(
          'div',
          { className: 'camera-box', style: { height: '215px' } },
          videoEl,
          el('div', { className: 'camera-reticle', style: { width: '140px', height: '140px' } }),
          el('div', { className: 'camera-overlay-top' }, statusEl)
        ),
        fileInput,
        el(
          'button',
          {
            className: 'btn btn-tonal btn-full',
            onClick: () => fileInput.click()
          },
          '從相簿選取 QR 碼圖片辨識'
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
          el('button', { className: 'btn btn-outline', onClick: close }, '取消'),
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
