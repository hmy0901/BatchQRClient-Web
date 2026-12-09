import { decodeQrFromImageFile, LiveQrScanner } from '../core/qrTools.js';
import { copyToClipboard, createSpinner, el } from './dom.js';
import { icon } from './icons.js';
import { mountModal } from './modals.js';

let activeMainScanner = null;

export function stopMainScanCamera() {
  if (activeMainScanner) {
    activeMainScanner.stop();
    activeMainScanner = null;
  }
}

export function renderScanView(store, state) {
  stopMainScanCamera();

  const root = el('div', { className: 'col', style: { gap: '8px' } });
  const enabledCount = state.profiles.filter((p) => p.enabled).length;
  const totalCount = state.profiles.length;

  // Warning if CORS proxy is not set yet
  if (!state.pwaSettings.corsProxyUrl) {
    root.appendChild(
      el(
        'div',
        { className: 'info-box warning row-between' },
        el(
          'div',
          { className: 'small flex-1' },
          '尚未設定「CORS 轉發代理網址」，跨網域批次打卡需先於設定頁確認 Cloudflare Worker 網址。'
        ),
        el(
          'button',
          {
            className: 'btn btn-outline btn-xs',
            onClick: () => store.setActiveTab('settings')
          },
          '前往設定'
        )
      )
    );
  }

  // 1. Camera Preview Box (matching CameraPreviewBox.kt & ScanScreen.kt)
  const cameraBox = el('div', { className: 'camera-box' });

  if (state.isCameraActive) {
    const videoEl = el('video', { className: 'camera-video', playsinline: true, muted: true });
    let currentZoom = store.getInitialZoomRatio();
    let torchEnabled = false;
    let zoomSliderEl = null;

    const statusPill = el(
      'button',
      {
        type: 'button',
        className: 'camera-pill camera-pill-active',
        title: '點擊重設為 1.0x',
        onClick: () => {
          currentZoom = 1.0;
          statusPill.textContent = '掃描中 · 1.0x (點此重設)';
          if (zoomSliderEl) zoomSliderEl.value = String(zoomSliderEl.min || 1);
          activeMainScanner?.setZoom(1.0);
          store.onCameraZoomCommitted(1.0);
        }
      },
      '鏡頭啟動中...'
    );

    const closeCamBtn = el(
      'button',
      {
        type: 'button',
        className: 'tonal-icon-btn',
        title: '關閉鏡頭',
        onClick: () => {
          stopMainScanCamera();
          store.setState({ isCameraActive: false });
        }
      },
      icon('videocam_off', 20)
    );

    const torchBtn = el(
      'button',
      {
        type: 'button',
        className: 'tonal-icon-btn',
        title: '切換手電筒',
        style: { display: 'none' },
        onClick: async () => {
          const next = !torchEnabled;
          const ok = await activeMainScanner?.setTorch(next);
          if (ok) {
            torchEnabled = next;
            torchBtn.classList.toggle('active', torchEnabled);
            torchBtn.innerHTML = '';
            torchBtn.appendChild(icon(torchEnabled ? 'flash_on' : 'flash_off', 20));
          } else {
            store.showToast('目前裝置或瀏覽器不支援手電筒控制');
          }
        }
      },
      icon('flash_off', 20)
    );

    const rightControls = el('div', { className: 'row' }, closeCamBtn, torchBtn);
    const zoomPill = el('div', { className: 'camera-zoom-pill', style: { display: 'none' } });

    cameraBox.append(
      videoEl,
      el('div', { className: 'camera-reticle' }),
      el('div', { className: 'camera-overlay-top' }, statusPill, rightControls),
      zoomPill
    );

    activeMainScanner = new LiveQrScanner(videoEl, {
      onDetected: (raw) => {
        store.onCameraZoomCommitted(currentZoom);
        stopMainScanCamera();
        store.onQrDetected(raw);
      }
    });

    activeMainScanner
      .start()
      .then(async () => {
        // Torch capability check
        if (activeMainScanner?.getTorchCapability()) {
          torchBtn.style.display = 'inline-flex';
        }

        // Zoom capabilities & initial zoom restoration (matching CameraPreviewBox.kt)
        const caps = activeMainScanner?.getZoomCapabilities();
        if (caps && caps.max > caps.min) {
          const maxAllowed = Math.max(caps.min, Math.min(caps.max * 0.85, 5.0));
          const initial = Math.min(maxAllowed, Math.max(caps.min, currentZoom));
          currentZoom = initial;
          await activeMainScanner.setZoom(initial);
          statusPill.textContent = `掃描中 · ${initial.toFixed(1)}x (點此重設)`;

          zoomSliderEl = el('input', {
            type: 'range',
            min: caps.min,
            max: maxAllowed,
            step: caps.step || 0.1,
            value: initial,
            className: 'camera-zoom-range',
            onInput: (e) => {
              const v = Number(e.target.value);
              currentZoom = v;
              statusPill.textContent = `掃描中 · ${v.toFixed(1)}x (點此重設)`;
              activeMainScanner?.setZoom(v);
            },
            onChange: (e) => {
              store.onCameraZoomCommitted(Number(e.target.value));
            }
          });

          zoomPill.style.display = 'flex';
          zoomPill.append(
            el('span', {}, `${caps.min.toFixed(1)}x`),
            zoomSliderEl,
            el('span', {}, `${maxAllowed.toFixed(1)}x`)
          );
        } else {
          statusPill.textContent = '掃描中 · 1.0x';
        }
      })
      .catch((err) => {
        statusPill.className = 'camera-pill';
        statusPill.textContent = err?.message || '相機啟動失敗';
        store.showToast(err?.message || '無法開啟相機，請檢查瀏覽器相機權限');
      });
  } else {
    cameraBox.append(
      el('div', { className: 'camera-overlay-top' }, el('div', { className: 'camera-pill' }, '鏡頭已關閉')),
      el(
        'button',
        {
          className: 'btn btn-primary',
          onClick: () => store.setState({ isCameraActive: true })
        },
        icon('camera', 18),
        '啟動鏡頭掃描'
      )
    );
  }

  root.appendChild(cameraBox);

  // 2. Mode Toggle (M3 FilterChips) + Enabled Profiles Summary Pill (matching ScanScreen.kt)
  const isDirect = state.pwaSettings.scanMode === 'DIRECT';
  root.appendChild(
    el(
      'div',
      { className: 'row-between' },
      el(
        'div',
        { className: 'row' },
        el(
          'button',
          {
            className: `chip ${isDirect ? 'selected' : ''}`,
            onClick: () => store.setScanMode('DIRECT')
          },
          isDirect ? icon('check', 15) : null,
          '直接送出'
        ),
        el(
          'button',
          {
            className: `chip ${!isDirect ? 'selected' : ''}`,
            onClick: () => store.setScanMode('CONFIRM')
          },
          !isDirect ? icon('check', 15) : null,
          '確認後送出'
        )
      ),
      el(
        'span',
        { className: `badge badge-pill ${enabledCount > 0 ? 'badge-primary' : 'badge-danger'}` },
        `已啟用 ${enabledCount} / ${totalCount}`
      )
    )
  );

  // 3. Gallery + Manual Input + Clear actions (matching ScanScreen.kt)
  const galleryInput = el('input', {
    type: 'file',
    accept: 'image/*',
    style: { display: 'none' },
    onChange: async (e) => {
      const file = e.target.files?.[0];
      galleryInput.value = '';
      if (!file) return;
      try {
        const decoded = await decodeQrFromImageFile(file);
        await store.onQrDetected(decoded);
      } catch (err) {
        store.showToast(err?.message || '相簿圖片 QR 辨識失敗');
      }
    }
  });

  root.appendChild(galleryInput);
  root.appendChild(
    el(
      'div',
      { className: 'row' },
      el(
        'button',
        { className: 'btn btn-tonal flex-1', onClick: () => galleryInput.click() },
        icon('photo_library', 18),
        '相簿解析'
      ),
      el(
        'button',
        {
          className: 'btn btn-tonal flex-1',
          onClick: () => openManualQrModal(store, state.lastQrContent)
        },
        icon('edit_note', 18),
        '手動輸入'
      ),
      el(
        'button',
        {
          className: 'btn btn-outline',
          style: { padding: '8px 12px' },
          title: '清空結果',
          onClick: () => store.clearResults()
        },
        icon('clear_all', 18)
      )
    )
  );

  // 4. Last QR Banner (matching ScanScreen.kt SurfaceVariant rounded-12)
  if (state.lastQrContent) {
    root.appendChild(
      el(
        'div',
        { className: 'info-box row-between', style: { borderRadius: '12px', padding: '8px 12px' } },
        el(
          'div',
          { className: 'flex-1' },
          el('div', { className: 'label-small muted' }, '目前 QR 字串'),
          el('div', { className: 'mono small clamp-2' }, state.lastQrContent)
        ),
        el(
          'button',
          {
            className: 'btn btn-text btn-sm',
            disabled: state.isBatchRunning,
            onClick: () => store.executeBatchSubmit(state.lastQrContent)
          },
          icon('refresh', 16),
          '重送'
        )
      )
    );
  }

  // 5. LinearProgressIndicator while batch running
  if (state.isBatchRunning) {
    root.appendChild(
      el('div', { className: 'progress-bar' }, el('div', { className: 'progress-bar-indeterminate' }))
    );
  }

  // 6. Real-time Execution Results (matching ExecutionResultCard in ScanScreen.kt)
  if (state.executionResults.length === 0) {
    root.appendChild(
      el(
        'div',
        { className: 'empty-state' },
        icon('qr_scanner', 36),
        el(
          'div',
          { className: 'body-small' },
          '掃描 QR Code、選擇相簿圖片或手動輸入後\n將對所有已啟用的設定檔發送獨立無痕批次請求'
        )
      )
    );
  } else {
    for (const res of state.executionResults) {
      const isInFlight = res.status === 'LOGGING_IN' || res.status === 'SUBMITTING';
      const badgeClass =
        res.status === 'SUCCESS'
          ? 'badge-solid-success'
          : res.status === 'ERROR'
            ? 'badge-solid-error'
            : isInFlight
              ? 'badge-solid-progress'
              : 'badge-solid-pending';

      const statusText =
        res.status === 'PENDING'
          ? '等待中'
          : res.status === 'LOGGING_IN'
            ? '自動登入中'
            : res.status === 'SUBMITTING'
              ? '請求中'
              : res.status === 'SUCCESS'
                ? `HTTP ${res.httpCode || 200}`
                : res.httpCode
                  ? `HTTP ${res.httpCode}`
                  : '錯誤';

      const hasDistinctSummary = Boolean(res.summaryText && res.summaryText !== res.responseBody);
      const preview =
        (res.errorMessage && !res.summaryText && !res.responseBody ? res.errorMessage : '') ||
        res.summaryText ||
        res.responseBody ||
        (res.status === 'LOGGING_IN'
          ? '正在取得驗證 Token...'
          : res.status === 'SUBMITTING'
            ? '正在送出 QR 請求...'
            : '排隊中...');

      root.appendChild(
        el(
          'div',
          {
            className: 'card card-compact card-clickable',
            onClick: () => openExecutionDetailModal(store, res)
          },
          el(
            'div',
            { className: 'row-between' },
            el(
              'div',
              { className: 'flex-1' },
              el('div', { className: 'title-small truncate' }, res.profileLabel),
              res.username ? el('div', { className: 'label-small muted mono' }, res.username) : null
            ),
            el(
              'div',
              { className: 'row' },
              isInFlight
                ? createSpinner(16)
                : res.elapsedMs > 0
                  ? el('span', { className: 'small mono muted' }, `${res.elapsedMs} ms`)
                  : null,
              el('span', { className: `badge ${badgeClass}` }, statusText)
            )
          ),
          el(
            'div',
            {
              className: hasDistinctSummary ? 'body-small clamp-3' : 'small mono muted clamp-3',
              style: { whiteSpace: 'pre-line' }
            },
            preview
          )
        )
      );
    }
  }

  return root;
}

function openManualQrModal(store, initialValue) {
  const ta = el('textarea', {
    className: 'textarea mono',
    rows: 4,
    placeholder: '輸入要送出的 QR 字串，或貼上 BQR1 / BQR2 / BQRS / BQRA / SH... 授權碼',
    value: initialValue || ''
  });

  mountModal((close) =>
    el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, icon('edit_note', 20), '手動輸入 QR 字串'),
      el('div', { className: 'field' }, el('label', {}, '輸入要測試送出的字串'), ta),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el('button', { className: 'btn btn-text', onClick: close }, '取消'),
        el(
          'button',
          {
            className: 'btn btn-primary',
            onClick: () => {
              const val = ta.value;
              close();
              store.submitManualQr(val);
            }
          },
          '送出'
        )
      )
    )
  );
}

function formatHeadersBlock(headersObj) {
  if (!headersObj || typeof headersObj !== 'object') return '';
  const entries = Object.entries(headersObj);
  if (entries.length === 0) return '';
  return entries.map(([k, v]) => `${k}: ${v}`).join('\n');
}

function openExecutionDetailModal(store, detail) {
  const fullText = detail.responseBody || detail.errorMessage || '(空回應)';
  const headersText = formatHeadersBlock(detail.responseHeaders);
  const badgeClass =
    detail.status === 'SUCCESS'
      ? 'badge-solid-success'
      : detail.status === 'ERROR'
        ? 'badge-solid-error'
        : 'badge-solid-progress';

  mountModal((close) =>
    el(
      'div',
      { className: 'modal-card' },
      el(
        'div',
        { className: 'row-between' },
        el('h3', { className: 'card-title truncate flex-1' }, detail.profileLabel),
        el('span', { className: `badge ${badgeClass}` }, detail.httpCode ? `HTTP ${detail.httpCode}` : detail.status)
      ),
      el(
        'div',
        { className: 'small muted' },
        `帳號：${detail.username || '(未填)'} · 耗時：${detail.elapsedMs} ms${detail.usedAutoLogin ? ' · 已自動登入' : ''}`
      ),
      detail.finalUrl
        ? el('div', { className: 'label-small mono muted truncate' }, `目標：${detail.finalUrl}`)
        : null,
      detail.summaryText && detail.summaryText !== detail.responseBody
        ? el(
            'div',
            { className: 'info-box secondary' },
            el('div', { className: 'label-small', style: { opacity: '0.85' } }, '萃取結果摘要'),
            el('div', { className: 'body-small', style: { fontWeight: '600', whiteSpace: 'pre-line', marginTop: '2px' } }, detail.summaryText)
          )
        : null,
      el('div', { className: 'divider' }),
      el(
        'div',
        { className: 'row-between' },
        el('span', { className: 'label-small muted' }, '回應 Headers'),
        headersText
          ? el(
              'button',
              {
                className: 'btn btn-text btn-xs',
                onClick: async () => {
                  await copyToClipboard(headersText);
                  store.showToast('已複製回應 Headers');
                }
              },
              icon('copy', 14),
              '複製 Headers'
            )
          : null
      ),
      el(
        'pre',
        { className: 'code-block', style: { maxHeight: '130px' } },
        headersText || '(無回應 Headers)'
      ),
      el('div', { className: 'label-small muted' }, '完整回應內容'),
      el('pre', { className: 'code-block', style: { maxHeight: '220px' } }, fullText),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el(
          'button',
          {
            className: 'btn btn-text',
            onClick: async () => {
              await copyToClipboard(fullText);
              store.showToast('已複製回應內容');
            }
          },
          icon('copy', 16),
          '複製'
        ),
        el('button', { className: 'btn btn-primary', onClick: close }, '關閉')
      )
    )
  );
}
