import { decodeQrFromImageFile, LiveQrScanner } from '../core/qrTools.js';
import { copyToClipboard, el } from './dom.js';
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

  const root = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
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
          '尚未設定「CORS 轉發代理網址」，iOS Safari 跨域打卡需先於設定頁填入 Cloudflare Worker 網址。'
        ),
        el(
          'button',
          {
            className: 'btn btn-outline btn-sm',
            onClick: () => store.setActiveTab('settings')
          },
          '前往設定'
        )
      )
    );
  }

  // Camera Preview Box
  const cameraBox = el('div', { className: 'camera-box' });
  const zoomRow = el('div', { className: 'row', style: { display: 'none', padding: '0 4px' } });

  if (state.isCameraActive) {
    const videoEl = el('video', { className: 'camera-video', playsinline: true, muted: true });
    const statusPill = el('div', { className: 'camera-pill' }, '鏡頭啟動中...');
    const closeCamBtn = el(
      'button',
      {
        className: 'camera-pill',
        style: { cursor: 'pointer' },
        onClick: () => {
          stopMainScanCamera();
          store.setState({ isCameraActive: false });
        }
      },
      '✕ 關閉鏡頭'
    );

    cameraBox.append(
      videoEl,
      el('div', { className: 'camera-reticle' }),
      el('div', { className: 'camera-overlay-top' }, statusPill, closeCamBtn)
    );

    activeMainScanner = new LiveQrScanner(videoEl, {
      onDetected: (raw) => {
        stopMainScanCamera();
        store.onQrDetected(raw);
      }
    });

    activeMainScanner
      .start()
      .then(() => {
        statusPill.textContent = '掃描中（支援活動 QR 與 BQR* 碼）';
        const caps = activeMainScanner?.getZoomCapabilities();
        if (caps && caps.max > caps.min) {
          zoomRow.style.display = 'flex';
          const zoomLabel = el('span', { className: 'small mono muted', style: { minWidth: '42px' } }, '1.0x');
          const slider = el('input', {
            type: 'range',
            min: caps.min,
            max: Math.min(caps.max, 5),
            step: caps.step || 0.1,
            value: caps.min,
            className: 'flex-1',
            onInput: (e) => {
              const v = Number(e.target.value);
              zoomLabel.textContent = `${v.toFixed(1)}x`;
              activeMainScanner?.setZoom(v);
            }
          });
          zoomRow.append(el('span', { className: 'small muted' }, '變焦'), slider, zoomLabel);
        }
      })
      .catch((err) => {
        statusPill.textContent = err?.message || '相機啟動失敗';
        store.showToast(err?.message || '無法開啟相機，請檢查 Safari 相機權限');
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
        '📷 啟動鏡頭掃描'
      )
    );
  }

  root.appendChild(cameraBox);
  root.appendChild(zoomRow);

  // Mode toggle + Enabled count badge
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
            className: `chip ${state.pwaSettings.scanMode === 'DIRECT' ? 'selected' : ''}`,
            onClick: () => store.setScanMode('DIRECT')
          },
          '直接送出'
        ),
        el(
          'button',
          {
            className: `chip ${state.pwaSettings.scanMode === 'CONFIRM' ? 'selected' : ''}`,
            onClick: () => store.setScanMode('CONFIRM')
          },
          '確認後送出'
        )
      ),
      el(
        'span',
        { className: `badge ${enabledCount > 0 ? 'badge-primary' : 'badge-danger'}` },
        `已啟用 ${enabledCount} / ${totalCount}`
      )
    )
  );

  // Gallery Image Picker + Manual Input + Clear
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
        '🖼️ 相簿解析'
      ),
      el(
        'button',
        {
          className: 'btn btn-tonal flex-1',
          onClick: () => openManualQrModal(store, state.lastQrContent)
        },
        '⌨️ 手動輸入'
      ),
      el(
        'button',
        {
          className: 'btn btn-outline',
          title: '清空結果',
          onClick: () => store.clearResults()
        },
        '清空'
      )
    )
  );

  // Last QR Banner
  if (state.lastQrContent) {
    root.appendChild(
      el(
        'div',
        { className: 'info-box row-between' },
        el(
          'div',
          { className: 'flex-1' },
          el('div', { className: 'small muted' }, '目前 QR 字串'),
          el(
            'div',
            {
              className: 'mono small',
              style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
            },
            state.lastQrContent
          )
        ),
        el(
          'button',
          {
            className: 'btn btn-tonal btn-sm',
            disabled: state.isBatchRunning,
            onClick: () => store.executeBatchSubmit(state.lastQrContent)
          },
          '↻ 重送'
        )
      )
    );
  }

  if (state.isBatchRunning) {
    root.appendChild(
      el('div', { className: 'progress-bar' }, el('div', { className: 'progress-bar-indeterminate' }))
    );
  }

  // Execution Results List
  if (state.executionResults.length === 0) {
    root.appendChild(
      el(
        'div',
        { className: 'card', style: { textAlign: 'center', padding: '28px 16px' } },
        el(
          'div',
          { className: 'muted' },
          '掃描活動 QR Code、從相簿選取圖片或手動輸入後，將自動向雲端驗證受控憑證（記憶體解密、用後即清）並批次送出所有已啟用帳號。'
        )
      )
    );
  } else {
    for (const res of state.executionResults) {
      const badgeClass =
        res.status === 'SUCCESS'
          ? 'badge-success'
          : res.status === 'ERROR'
            ? 'badge-danger'
            : res.status === 'LOGGING_IN' || res.status === 'SUBMITTING'
              ? 'badge-primary'
              : 'badge-muted';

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

      const preview =
        res.summaryText ||
        res.responseBody ||
        res.errorMessage ||
        (res.status === 'LOGGING_IN'
          ? '正在取得驗證 Token...'
          : res.status === 'SUBMITTING'
            ? '正在送出 QR 請求...'
            : '排隊中...');

      root.appendChild(
        el(
          'div',
          {
            className: 'card',
            style: { cursor: 'pointer', gap: '6px' },
            onClick: () => openExecutionDetailModal(store, res)
          },
          el(
            'div',
            { className: 'row-between' },
            el(
              'div',
              { className: 'flex-1' },
              el('div', { style: { fontWeight: '700' } }, res.profileLabel),
              res.username ? el('div', { className: 'small muted mono' }, res.username) : null
            ),
            el(
              'div',
              { className: 'row' },
              res.elapsedMs > 0 ? el('span', { className: 'small mono muted' }, `${res.elapsedMs} ms`) : null,
              el('span', { className: `badge ${badgeClass}` }, statusText)
            )
          ),
          el('div', { className: 'small', style: { whiteSpace: 'pre-line' } }, preview.slice(0, 260))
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
    placeholder: '輸入活動 QR 字串，或貼上 BQR1 / BQR2 / BQRS / BQRA / BQRU / SH... 授權碼',
    value: initialValue || ''
  });

  mountModal((close) =>
    el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, '手動輸入 QR 字串或授權碼'),
      ta,
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el('button', { className: 'btn btn-outline', onClick: close }, '取消'),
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

function openExecutionDetailModal(store, detail) {
  const fullText = detail.responseBody || detail.errorMessage || '(空回應)';
  mountModal((close) =>
    el(
      'div',
      { className: 'modal-card' },
      el(
        'h3',
        { className: 'card-title' },
        `${detail.profileLabel} (${detail.httpCode ? `HTTP ${detail.httpCode}` : detail.status})`
      ),
      el(
        'div',
        { className: 'small muted' },
        `帳號：${detail.username || '(未填)'} · 耗時：${detail.elapsedMs} ms${detail.usedAutoLogin ? ' · 已自動登入' : ''}`
      ),
      detail.summaryText
        ? el(
            'div',
            { className: 'info-box primary' },
            el('div', { className: 'small', style: { opacity: '0.8' } }, '萃取結果摘要'),
            el('div', { style: { fontWeight: '600', whiteSpace: 'pre-line' } }, detail.summaryText)
          )
        : null,
      el('div', { className: 'small muted' }, '完整回應內容'),
      el(
        'pre',
        {
          className: 'info-box mono small',
          style: { margin: '0', maxHeight: '260px', overflow: 'auto', whiteSpace: 'pre-wrap' }
        },
        fullText
      ),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el(
          'button',
          {
            className: 'btn btn-tonal',
            onClick: async () => {
              await copyToClipboard(fullText);
              store.showToast('已複製完整回應內容');
            }
          },
          '複製回應'
        ),
        el('button', { className: 'btn btn-primary', onClick: close }, '關閉')
      )
    )
  );
}
