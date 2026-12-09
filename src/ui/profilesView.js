import { formatTimestamp, parseShareReference } from '../core/crypto.js';
import {
  copyToClipboard,
  createSecretInput,
  createSpinner,
  createSwitch,
  el,
  formatRemainingTime
} from './dom.js';
import { icon } from './icons.js';
import { mountModal, openConfirmModal } from './modals.js';

export function renderProfilesView(store, state) {
  const root = el('div', { className: 'col', style: { gap: '8px' } });

  // 1. Request Behavior & Delay Card (Collapsible, aligned with ProfilesScreen.kt)
  root.appendChild(buildRequestBehaviorCard(store, state));

  // 2. Top Batch & JSON Controls
  root.appendChild(
    el(
      'div',
      { className: 'row' },
      el(
        'button',
        {
          className: 'btn btn-tonal flex-1',
          onClick: () => store.testAllEnabledLogins()
        },
        icon('play_arrow', 18),
        '全部測試'
      ),
      el(
        'button',
        {
          className: 'btn btn-outline',
          onClick: () => openImportDialog(store)
        },
        icon('upload', 18),
        '匯入'
      ),
      el(
        'button',
        {
          className: 'btn btn-outline',
          onClick: () => openExportDialog(store)
        },
        icon('download', 18),
        '匯出'
      )
    )
  );

  // 3. Encrypted Multi-Account Share + Add Profile Bar
  root.appendChild(
    el(
      'div',
      { className: 'grid-2' },
      el(
        'button',
        {
          className: 'btn btn-primary',
          onClick: () => {
            store.setState({ lastCreatedShare: null });
            store.refreshMyAccountShares(true);
            openEncryptedShareModal(store);
          }
        },
        icon('share', 17),
        '加密分享帳號'
      ),
      el(
        'button',
        {
          className: 'btn btn-tonal',
          onClick: () => openProfileEditorModal(store, null)
        },
        icon('add', 18),
        '新增設定檔'
      )
    )
  );

  // 4. Profiles List
  if (state.profiles.length === 0) {
    root.appendChild(
      el(
        'div',
        { className: 'empty-state' },
        icon('group', 36),
        el(
          'div',
          { className: 'body-small' },
          '尚未建立任何測試帳號設定檔\n請點擊「新增設定檔」或「匯入」JSON／加密分享連結'
        )
      )
    );
  } else {
    for (const profile of state.profiles) {
      root.appendChild(buildProfileCard(store, state, profile));
    }
  }

  return root;
}

function buildRequestBehaviorCard(store, state) {
  const cfg = state.apiConfig;
  let autoLogin = cfg.autoLoginIfNoToken;
  const delayInput = el('input', {
    className: 'input',
    type: 'number',
    min: 0,
    max: 60000,
    value: String(cfg.accountRequestDelayMs)
  });
  const timeoutInput = el('input', {
    className: 'input',
    type: 'number',
    min: 3,
    max: 120,
    value: String(cfg.timeoutSeconds)
  });

  const presetButtons = [];
  const updatePresetHighlights = () => {
    const cur = Number.parseInt(delayInput.value, 10);
    presetButtons.forEach(({ ms, btn }) => {
      const sel = cur === ms;
      btn.classList.toggle('selected', sel);
      btn.innerHTML = '';
      if (sel) btn.appendChild(icon('check', 14));
      btn.appendChild(document.createTextNode(`${ms} ms`));
    });
  };

  const presetsRow = el('div', { className: 'row-wrap' });
  [0, 300, 500, 1000].forEach((ms) => {
    const btn = el(
      'button',
      {
        type: 'button',
        className: 'chip',
        onClick: () => {
          delayInput.value = String(ms);
          updatePresetHighlights();
        }
      },
      `${ms} ms`
    );
    presetButtons.push({ ms, btn });
    presetsRow.appendChild(btn);
  });
  delayInput.addEventListener('input', updatePresetHighlights);
  updatePresetHighlights();

  const detailsEl = el(
    'details',
    { className: 'card card-compact' },
    el(
      'summary',
      { className: 'details-summary' },
      el(
        'div',
        { className: 'row flex-1' },
        el('span', { style: { color: 'var(--md-primary)', display: 'inline-flex' } }, icon('timer', 18)),
        el(
          'div',
          {},
          el('div', { className: 'title-small' }, '請求行為與延遲設定'),
          el(
            'div',
            { className: 'label-small muted', style: { fontWeight: '400' } },
            `帳號間隔：${cfg.accountRequestDelayMs} ms · 逾時：${cfg.timeoutSeconds}s`
          )
        )
      ),
      icon('expand_more', 20, 'details-chevron')
    ),
    el(
      'div',
      { className: 'col', style: { marginTop: '10px' } },
      el(
        'div',
        { className: 'row-between' },
        el(
          'div',
          { className: 'flex-1' },
          el('div', { className: 'body-small' }, '無 Token 時自動執行登入'),
          el('div', { className: 'label-small muted' }, '送出前若無快取 Token 自動呼叫 Login API')
        ),
        createSwitch(autoLogin, (v) => {
          autoLogin = v;
        })
      ),
      el(
        'div',
        { className: 'grid-2' },
        el('div', { className: 'field' }, el('label', {}, '間隔延遲 (ms)'), delayInput),
        el('div', { className: 'field' }, el('label', {}, '逾時 (秒)'), timeoutInput)
      ),
      presetsRow,
      el(
        'button',
        {
          className: 'btn btn-primary btn-full',
          onClick: () => {
            detailsEl.open = false;
            store.updateRequestBehavior({
              autoLoginIfNoToken: autoLogin,
              timeoutSeconds: Number.parseInt(timeoutInput.value, 10) || 15,
              accountRequestDelayMs: Math.max(0, Number.parseInt(delayInput.value, 10) || 0)
            });
          }
        },
        '套用並儲存'
      )
    )
  );

  return detailsEl;
}

function buildProfileCard(store, state, profile) {
  const isTesting = state.testingProfileIds.has(profile.id);
  const lastResult = state.lastLoginResults[profile.id];
  const isSharedExpired = profile.isShared && profile.shareExp > 0 && Date.now() > profile.shareExp;
  const isSharedInvalid = profile.isShared && (profile.isShareRevokedLocal || isSharedExpired);
  const hasToken = !profile.isShared && Boolean(profile.cachedToken);

  let statusBox;
  if (profile.isShared) {
    const expText =
      !profile.shareExp || profile.shareExp <= 0
        ? '無期限'
        : `有效至 ${formatTimestamp(profile.shareExp)}`;
    const statusTitle = isSharedExpired
      ? '憑證已過期（無法打卡）'
      : profile.isShareRevokedLocal
        ? '憑證已失效或被分享者撤銷（無法打卡）'
        : '雲端受控憑證（無本機密碼）';

    statusBox = el(
      'div',
      { className: `profile-status-box ${isSharedInvalid ? 'invalid' : 'shared'}` },
      el(
        'span',
        { style: { color: isSharedInvalid ? 'var(--md-error)' : 'var(--md-primary)', display: 'inline-flex' } },
        icon(isSharedInvalid ? 'block' : 'cloud', 16)
      ),
      el(
        'div',
        { className: 'flex-1' },
        el(
          'div',
          {
            className: 'small truncate',
            style: {
              fontWeight: '600',
              color: isSharedInvalid ? 'var(--md-error)' : 'var(--md-primary)'
            }
          },
          statusTitle
        ),
        el(
          'div',
          { className: 'label-small muted clamp-2' },
          `由 ${profile.sharedByEmail || '分享者'} 分享 · ${expText}`
        ),
        profile.lastTokenStatus &&
          !isSharedInvalid &&
          profile.lastTokenStatus !== '尚未驗證' &&
          profile.lastTokenStatus !== '雲端受控憑證（無本機密碼）'
          ? el('div', { className: 'label-small muted truncate' }, profile.lastTokenStatus)
          : null
      )
    );
  } else {
    statusBox = el(
      'div',
      { className: `profile-status-box ${hasToken ? 'has-token' : ''}` },
      el(
        'span',
        {
          style: {
            color: hasToken ? 'var(--status-success-text)' : 'var(--md-on-surface-variant)',
            display: 'inline-flex'
          }
        },
        icon('key', 16)
      ),
      el(
        'div',
        { className: 'flex-1' },
        el(
          'div',
          {
            className: 'small truncate',
            style: {
              fontWeight: '500',
              color: hasToken ? 'var(--status-success-text)' : 'var(--md-on-surface-variant)'
            }
          },
          profile.lastTokenStatus || '未驗證'
        ),
        hasToken
          ? el(
              'div',
              { className: 'label-small mono muted truncate' },
              `Token: ${profile.cachedToken.slice(0, 24)}${profile.cachedToken.length > 24 ? '…' : ''}`
            )
          : null
      )
    );
  }

  // Android-aligned ProfileCard layout: Header + Switch -> Status Surface -> Left(Test + View Result) / Right(Edit + Delete IconButtons)
  return el(
    'div',
    { className: 'card card-compact' },
    el(
      'div',
      { className: 'row-between' },
      el(
        'div',
        { className: 'flex-1' },
        el('div', { className: 'title-medium truncate' }, profile.label),
        el('div', { className: 'small muted mono truncate' }, `帳號：${profile.username || '(未設定)'}`)
      ),
      createSwitch(
        profile.enabled && !isSharedInvalid,
        (v) => store.toggleProfileEnabled(profile.id, v),
        isSharedInvalid
      )
    ),
    statusBox,
    el(
      'div',
      { className: 'row-between' },
      el(
        'div',
        { className: 'row' },
        el(
          'button',
          {
            className: 'btn btn-tonal btn-sm',
            disabled: isTesting || isSharedInvalid,
            onClick: () => store.testLogin(profile.id)
          },
          isTesting ? createSpinner(14) : null,
          isTesting ? '連線中...' : '測試連線'
        ),
        lastResult
          ? el(
              'button',
              {
                className: 'btn btn-text btn-sm',
                onClick: () => openLoginInspectModal(store, profile, lastResult)
              },
              '檢視結果'
            )
          : null
      ),
      el(
        'div',
        { className: 'row', style: { gap: '2px' } },
        el(
          'button',
          {
            className: 'icon-btn icon-btn-sm',
            title: '編輯',
            onClick: () => openProfileEditorModal(store, profile)
          },
          icon('edit', 19)
        ),
        el(
          'button',
          {
            className: 'icon-btn icon-btn-sm icon-btn-danger',
            title: '刪除',
            onClick: () =>
              openConfirmModal({
                title: '刪除設定檔',
                message: `確定要刪除「${profile.label}」（${profile.username}）嗎？`,
                confirmLabel: '刪除',
                danger: true,
                onConfirm: () => store.deleteProfile(profile.id)
              })
          },
          icon('delete', 19)
        )
      )
    )
  );
}

function openProfileEditorModal(store, initial) {
  const isShared = Boolean(initial?.isShared);
  const isSharedExpired = isShared && (initial?.shareExp || 0) > 0 && Date.now() > initial.shareExp;
  const isSharedInvalid = isShared && (Boolean(initial?.isShareRevokedLocal) || isSharedExpired);

  const labelInput = el('input', {
    className: 'input',
    placeholder: '例如：測試帳號 A',
    value: initial?.label || ''
  });
  const usernameInput = el('input', {
    className: 'input mono',
    placeholder: '學號或帳號',
    value: initial?.username || '',
    disabled: isShared,
    readOnly: isShared
  });
  const passwordField = createSecretInput({
    value: isShared ? '' : initial?.password || '',
    placeholder: '密碼（僅存於本機）',
    className: 'input'
  });
  const tokenInput = el('input', {
    className: 'input mono small',
    placeholder: '選填，測試連線將自動填入',
    value: isShared ? '' : initial?.cachedToken || ''
  });
  let enabledVal = (initial ? initial.enabled : true) && !isSharedInvalid;

  const modalTitle = !initial
    ? '新增測試設定檔'
    : isShared
      ? '檢視／編輯雲端分享憑證'
      : '編輯設定檔';

  const saveBtn = el(
    'button',
    {
      className: 'btn btn-primary',
      disabled: !(labelInput.value.trim() || usernameInput.value.trim())
    },
    '儲存'
  );
  const syncDisabled = () => {
    saveBtn.disabled = !(labelInput.value.trim() || usernameInput.value.trim());
  };
  labelInput.addEventListener('input', syncDisabled);
  usernameInput.addEventListener('input', syncDisabled);

  mountModal((close) => {
    saveBtn.addEventListener('click', () => {
      store.addOrUpdateProfile({
        id: initial?.id || null,
        label: labelInput.value,
        username: isShared ? initial.username : usernameInput.value,
        password: isShared ? '' : passwordField.input.value,
        cachedToken: isShared ? '' : tokenInput.value,
        enabled: isSharedInvalid ? false : enabledVal
      });
      close();
    });

    return el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, modalTitle),
      el('div', { className: 'field' }, el('label', {}, '標籤名稱（例如：測試帳號 A）'), labelInput),
      el(
        'div',
        { className: 'field' },
        el('label', {}, isShared ? '帳號 (username · 雲端受控唯讀)' : '帳號 (username)'),
        usernameInput
      ),
      isShared && initial
        ? el(
            'div',
            { className: `info-box ${isSharedInvalid ? 'danger' : 'primary'} col`, style: { gap: '5px' } },
            el(
              'div',
              { className: 'row', style: { fontWeight: '600' } },
              icon(isSharedInvalid ? 'block' : 'cloud', 18),
              '雲端受控憑證（無本機密碼）'
            ),
            el(
              'div',
              { className: 'small', style: { opacity: '0.88' } },
              '本機不儲存任何密碼或金鑰，打卡時即時向雲端驗證並於記憶體解密使用。'
            ),
            el('div', { className: 'divider' }),
            el('div', { className: 'small', style: { fontWeight: '600' } }, `由 ${initial.sharedByEmail || '分享者'} 分享`),
            el(
              'div',
              { className: 'label-small', style: { opacity: '0.85' } },
              `有效期限：${!initial.shareExp || initial.shareExp <= 0 ? '無期限' : formatTimestamp(initial.shareExp)}`
            ),
            isSharedInvalid
              ? el(
                  'div',
                  { className: 'label-small', style: { fontWeight: '600', color: 'var(--md-error)' } },
                  isSharedExpired ? '憑證已過期（無法打卡）' : '此憑證已被分享者撤銷或刪除，無法參與打卡。'
                )
              : null
          )
        : el(
            'div',
            { className: 'col', style: { gap: '10px' } },
            el('div', { className: 'field' }, el('label', {}, '密碼 (password)'), passwordField.wrapper),
            el('div', { className: 'field' }, el('label', {}, '快取 Token（選填）'), tokenInput)
          ),
      el(
        'div',
        { className: 'row-between' },
        el('span', { className: 'body-small' }, '啟用（參與掃碼批次請求）'),
        createSwitch(
          enabledVal,
          (v) => {
            enabledVal = v;
          },
          isSharedInvalid
        )
      ),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el('button', { className: 'btn btn-text', onClick: close }, '取消'),
        saveBtn
      )
    );
  });
}

function openLoginInspectModal(store, profile, loginResult) {
  const headersEntries = Object.entries(loginResult.responseHeaders || {});
  const headersText = headersEntries.map(([k, v]) => `${k}: ${v}`).join('\n');
  const fullBody = loginResult.responseBody || '(空回應)';

  mountModal((close) =>
    el(
      'div',
      { className: 'modal-card' },
      el(
        'div',
        { className: 'row-between' },
        el('h3', { className: 'card-title truncate flex-1' }, `${profile.label} 連線測試結果`),
        el(
          'span',
          { className: `badge ${loginResult.success ? 'badge-solid-success' : 'badge-solid-error'}` },
          loginResult.httpCode ? `HTTP ${loginResult.httpCode}` : loginResult.success ? '成功' : '失敗'
        )
      ),
      el('div', { className: 'body-small' }, `狀態：${loginResult.message}`),
      el('div', { className: 'small muted mono' }, `耗時：${loginResult.elapsedMs} ms`),
      loginResult.extractedToken
        ? el('div', { className: 'info-box secondary mono small' }, `快取 Token：${loginResult.extractedToken}`)
        : null,
      el('div', { className: 'divider' }),
      headersText
        ? el(
            'div',
            { className: 'col', style: { gap: '4px' } },
            el('div', { className: 'label-small muted' }, '回應 Headers'),
            el('pre', { className: 'code-block', style: { maxHeight: '110px' } }, headersText)
          )
        : null,
      el('div', { className: 'label-small muted' }, '完整回應內容'),
      el('pre', { className: 'code-block', style: { maxHeight: '220px' } }, fullBody),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el(
          'button',
          {
            className: 'btn btn-text',
            onClick: async () => {
              await copyToClipboard(fullBody);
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

function openImportDialog(store) {
  const ta = el('textarea', {
    className: 'textarea mono small',
    rows: 5,
    placeholder: '貼上 JSON、?id=SH...、batchqr://import?id=... 或分享代碼 (SH...)'
  });
  let replaceExisting = false;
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
      close();
      if (parseShareReference(text)) {
        store.importAccountShareFromText(text);
      } else {
        store.importConfigJson(text, replaceExisting);
      }
    });

    const submitBtn = el(
      'button',
      {
        className: 'btn btn-primary',
        disabled: true,
        onClick: () => {
          const raw = ta.value.trim();
          if (!raw) return;
          close();
          if (parseShareReference(raw)) {
            store.importAccountShareFromText(raw);
          } else {
            store.importConfigJson(raw, replaceExisting);
          }
        }
      },
      '解析並匯入'
    );
    ta.addEventListener('input', () => {
      submitBtn.disabled = !ta.value.trim();
    });

    return el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, icon('upload', 20), '匯入 JSON 設定或加密分享連結'),
      fileInput,
      el(
        'button',
        { className: 'btn btn-outline btn-full', onClick: () => fileInput.click() },
        icon('upload', 18),
        '從檔案選擇 .json'
      ),
      el('div', { className: 'field' }, el('label', {}, '貼上 JSON、分享連結或代碼 (SH...)'), ta),
      el(
        'label',
        { className: 'checkbox-row' },
        el('input', {
          type: 'checkbox',
          onChange: (e) => {
            replaceExisting = e.target.checked;
          }
        }),
        '覆蓋現有設定檔列表（僅 JSON 有效）'
      ),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el('button', { className: 'btn btn-text', onClick: close }, '取消'),
        submitBtn
      )
    );
  });
}

function openExportDialog(store) {
  const exported = store.exportConfigJson();
  mountModal((close) =>
    el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, icon('download', 20), '匯出 JSON 設定'),
      el('div', { className: 'body-small muted' }, '包含所有自建設定檔與目前設定（受分享的雲端憑證將自動排除），可另存檔案或複製文字：'),
      el(
        'pre',
        { className: 'code-block', style: { maxHeight: '220px' } },
        exported.slice(0, 1500) + (exported.length > 1500 ? `\n... (共 ${exported.length} 字元)` : '')
      ),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el(
          'button',
          {
            className: 'btn btn-text',
            onClick: async () => {
              await copyToClipboard(exported);
              store.showToast('已複製完整 JSON 到剪貼簿');
              close();
            }
          },
          icon('copy', 16),
          '複製'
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
              a.download = 'batch_qr_profiles.json';
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              URL.revokeObjectURL(url);
              store.showToast('已匯出 batch_qr_profiles.json');
              close();
            }
          },
          '另存 JSON 檔'
        )
      )
    )
  );
}

/**
 * Reusable Cloud Issued Share Row (used in EncryptedAccountShareModal, Master Monitoring Panel, and Sub-Admin Panel).
 * Matches Android MyIssuedShareRow in ProfilesScreen.kt.
 */
export function renderIssuedShareRow(share, store, { showSharer = false } = {}) {
  const now = Date.now();
  const isUnlimited = !share.exp || share.exp <= 0;
  const isExpired = !isUnlimited && now > share.exp;
  const remainingUses = Math.max(0, share.maxUses - (share.claimedBy?.length || 0));

  const [statusLabel, badgeClass] = share.revoked
    ? ['已作廢', 'badge-solid-error']
    : isExpired
      ? ['已過期', 'badge-solid-pending']
      : remainingUses === 0
        ? ['已領滿(使用中)', 'badge-solid-progress']
        : ['有效中', 'badge-solid-success'];

  const expiryLine = isUnlimited
    ? '有效期限：無期限（可隨時手動作廢或刪除）'
    : !share.revoked && !isExpired && share.exp > now
      ? `${formatRemainingTime(share.exp)} · 到期 ${formatTimestamp(share.exp)}`
      : `到期：${formatTimestamp(share.exp)}`;

  return el(
    'div',
    { className: 'list-item' },
    el(
      'div',
      { className: 'row-between' },
      el('span', { className: 'mono title-small' }, `${share.shareId} · ${share.accountCount} 組帳號`),
      el('span', { className: `badge ${badgeClass}` }, statusLabel)
    ),
    showSharer && share.sharedByEmail
      ? el('div', { className: 'label-small muted' }, `分享者：${share.sharedByEmail}`)
      : null,
    el('div', { className: 'label-small muted' }, expiryLine),
    share.targetEmail
      ? el('div', { className: 'label-small', style: { color: 'var(--md-primary)' } }, `限定接收者：${share.targetEmail}`)
      : null,
    el(
      'div',
      { className: 'row-between' },
      el(
        'div',
        { className: 'label-small muted flex-1 clamp-2' },
        `已領取 ${share.claimedBy.length}/${share.maxUses}${share.claimedBy.length ? ` (${share.claimedBy.join(', ')})` : ''}`
      ),
      el(
        'div',
        { className: 'row', style: { gap: '4px' } },
        !share.revoked && !isExpired
          ? el(
              'button',
              {
                className: 'btn btn-danger btn-xs',
                onClick: () =>
                  openConfirmModal({
                    title: '確認立即作廢憑證？',
                    message: `作廢後憑證 ${share.shareId} 將立即失效，已匯入此憑證的接收者在下次打卡時也將立刻無法使用。`,
                    confirmLabel: '立即作廢',
                    danger: true,
                    onConfirm: () => store.revokeAccountShare(share.shareId)
                  })
              },
              icon('block', 13),
              '作廢'
            )
          : null,
        el(
          'button',
          {
            className: 'icon-btn icon-btn-sm icon-btn-danger',
            title: '徹底刪除',
            onClick: () =>
              openConfirmModal({
                title: '確認徹底刪除雲端憑證？',
                message: `確定要從雲端 Gist 徹底刪除 ${share.shareId} 嗎？刪除後密文與金鑰將完全移除，接收者將立刻失去打卡權限且無法還原。`,
                confirmLabel: '徹底刪除',
                danger: true,
                onConfirm: () => store.deleteAccountShare(share.shareId)
              })
          },
          icon('delete', 18)
        )
      )
    )
  );
}

/**
 * Pure Cloud-Controlled Multi-Account Share Modal (AES-256-GCM + Secret Gist)
 * Aligned with Android EncryptedAccountShareDialog in ProfilesScreen.kt.
 */
function openEncryptedShareModal(store) {
  const shareable = store.state.profiles.filter((p) => !p.isShared);
  const excludedCount = store.state.profiles.length - shareable.length;

  let selectedIds = new Set(shareable.filter((p) => p.enabled).map((p) => p.id));
  let expiryMode = 0; // 0 = 倒數計時, 1 = 指定到期, 2 = 無期限
  let countdownMins = '5';
  let countdownSecs = '0';

  const defaultTarget = new Date(Date.now() + 3600_000);
  const pad = (n) => String(n).padStart(2, '0');
  let specificDtStr = `${defaultTarget.getFullYear()}-${pad(defaultTarget.getMonth() + 1)}-${pad(defaultTarget.getDate())}T${pad(defaultTarget.getHours())}:${pad(defaultTarget.getMinutes())}`;
  let maxUsesStr = '1';
  let targetEmailStr = '';
  let shareScope = 'mine'; // 'mine' | 'all' (for Master/Sub-Admin)

  const sheet = el('div', { className: 'modal-card modal-sheet' });
  let unsub = null;

  const closeModal = mountModal(
    (close) => {
      const renderInner = () => {
        const s = store.state;
        const canManageAll = store.isMasterAdmin() || store.isSubAdmin();
        const visibleShares = shareScope === 'all' && canManageAll ? s.allAccountShares : s.myAccountShares;

        sheet.innerHTML = '';

        // Header
        sheet.appendChild(
          el(
            'div',
            { className: 'modal-sheet-header' },
            el(
              'div',
              { className: 'row' },
              el('span', { style: { color: 'var(--md-primary)', display: 'inline-flex' } }, icon('lock', 20)),
              el('h3', { className: 'card-title' }, '選擇要分享的帳號（純雲端憑證）')
            ),
            el('button', { className: 'icon-btn icon-btn-sm', onClick: close, title: '關閉' }, icon('close', 20))
          )
        );

        const body = el('div', { className: 'modal-sheet-body' });

        // Section 1: Multi-select own profiles
        body.appendChild(
          el(
            'div',
            { className: 'row-between' },
            el('div', { className: 'title-small' }, `1. 勾選帳號（已選 ${selectedIds.size} / ${shareable.length}）`),
            el(
              'div',
              { className: 'row', style: { gap: '2px' } },
              el(
                'button',
                {
                  className: 'btn btn-text btn-xs',
                  onClick: () => {
                    selectedIds = new Set(shareable.map((p) => p.id));
                    renderInner();
                  }
                },
                '全選'
              ),
              el(
                'button',
                {
                  className: 'btn btn-text btn-xs',
                  onClick: () => {
                    selectedIds = new Set();
                    renderInner();
                  }
                },
                '取消全選'
              )
            )
          )
        );

        if (excludedCount > 0) {
          body.appendChild(
            el('div', { className: 'label-small muted' }, `已自動隱藏 ${excludedCount} 組他人分享的雲端憑證（禁止二次轉分享）。`)
          );
        }

        if (shareable.length === 0) {
          body.appendChild(el('div', { className: 'body-small muted' }, '本機尚無可分享的自建帳號設定檔'));
        } else {
          const listWrap = el('div', { className: 'col', style: { gap: '6px' } });
          for (const p of shareable) {
            const checked = selectedIds.has(p.id);
            listWrap.appendChild(
              el(
                'label',
                {
                  className: `list-item ${checked ? 'list-item-selected' : ''}`,
                  style: { flexDirection: 'row', alignItems: 'center', cursor: 'pointer', gap: '10px' }
                },
                el('input', {
                  type: 'checkbox',
                  checked,
                  style: { width: '18px', height: '18px', accentColor: 'var(--md-primary)' },
                  onChange: (e) => {
                    if (e.target.checked) selectedIds.add(p.id);
                    else selectedIds.delete(p.id);
                    renderInner();
                  }
                }),
                el(
                  'div',
                  { className: 'flex-1' },
                  el('div', { className: 'title-small truncate' }, p.label),
                  el('div', { className: 'label-small muted mono' }, `學號 / 帳號：${p.username || '(未填)'} · 密碼不存入對方本機`)
                )
              )
            );
          }
          body.appendChild(listWrap);
        }

        body.appendChild(el('div', { className: 'divider' }));

        // Section 2: Expiry Mode M3 TabRow (Countdown / Specific DateTime / Unlimited)
        body.appendChild(el('div', { className: 'title-small' }, '2. 時效性設定'));
        body.appendChild(
          el(
            'div',
            { className: 'm3-tabs' },
            ...['倒數計時', '指定到期', '無期限'].map((label, idx) =>
              el(
                'button',
                {
                  className: `m3-tab ${expiryMode === idx ? 'active' : ''}`,
                  onClick: () => {
                    expiryMode = idx;
                    renderInner();
                  }
                },
                label
              )
            )
          )
        );

        if (expiryMode === 0) {
          const minIn = el('input', {
            className: 'input',
            type: 'number',
            min: 0,
            value: countdownMins,
            onInput: (e) => {
              countdownMins = e.target.value;
            }
          });
          const secIn = el('input', {
            className: 'input',
            type: 'number',
            min: 0,
            value: countdownSecs,
            onInput: (e) => {
              countdownSecs = e.target.value;
            }
          });
          body.appendChild(
            el(
              'div',
              { className: 'grid-2' },
              el('div', { className: 'field' }, el('label', {}, '分鐘'), minIn),
              el('div', { className: 'field' }, el('label', {}, '秒數'), secIn)
            )
          );
          const presets = [
            ['60秒', '1', '0'],
            ['5分鐘', '5', '0'],
            ['1小時', '60', '0'],
            ['24小時', '1440', '0']
          ];
          body.appendChild(
            el(
              'div',
              { className: 'row-wrap' },
              ...presets.map(([t, m, sec]) => {
                const sel = countdownMins === m && countdownSecs === sec;
                return el(
                  'button',
                  {
                    className: `chip ${sel ? 'selected' : ''}`,
                    onClick: () => {
                      countdownMins = m;
                      countdownSecs = sec;
                      renderInner();
                    }
                  },
                  sel ? icon('check', 14) : null,
                  t
                );
              })
            )
          );
        } else if (expiryMode === 1) {
          const dtIn = el('input', {
            className: 'input',
            type: 'datetime-local',
            value: specificDtStr,
            onChange: (e) => {
              specificDtStr = e.target.value;
            }
          });
          body.appendChild(el('div', { className: 'field' }, el('label', {}, '指定到期時間'), dtIn));
        } else {
          body.appendChild(
            el(
              'div',
              { className: 'info-box secondary small' },
              '無期限模式：此雲端憑證不會自動過期，僅受最大可匯入人數上限控制，您隨時可在下方列表手動作廢或徹底刪除使對方立即失效。'
            )
          );
        }

        // Section 3: Max Uses & Optional Target Gmail
        const maxIn = el('input', {
          className: 'input',
          type: 'number',
          min: 1,
          max: 100,
          value: maxUsesStr,
          onInput: (e) => {
            maxUsesStr = e.target.value;
          }
        });
        const targetIn = el('input', {
          className: 'input',
          type: 'email',
          placeholder: '選填：限定接收者 Gmail',
          value: targetEmailStr,
          onInput: (e) => {
            targetEmailStr = e.target.value;
          }
        });

        body.appendChild(
          el(
            'div',
            { className: 'grid-2' },
            el('div', { className: 'field' }, el('label', {}, '最大可匯入人數'), maxIn),
            el('div', { className: 'field' }, el('label', {}, '限定接收者 Gmail（選填）'), targetIn)
          )
        );

        // Create Share Button
        body.appendChild(
          el(
            'button',
            {
              className: 'btn btn-primary btn-full',
              disabled: selectedIds.size === 0 || s.isCreatingAccountShare,
              onClick: () => {
                let expMs = 0;
                if (expiryMode === 0) {
                  const m = Math.max(0, Number.parseInt(countdownMins, 10) || 0);
                  const sec = Math.max(0, Number.parseInt(countdownSecs, 10) || 0);
                  expMs = Date.now() + (m * 60 + sec) * 1000;
                } else if (expiryMode === 1) {
                  expMs = new Date(specificDtStr).getTime() || 0;
                }
                store.createEncryptedAccountShare({
                  selectedProfileIds: Array.from(selectedIds),
                  expTimestampMs: expMs,
                  maxUses: Number.parseInt(maxUsesStr, 10) || 1,
                  targetEmailInput: targetEmailStr
                });
              }
            },
            s.isCreatingAccountShare ? createSpinner(16) : icon('cloud', 18),
            s.isCreatingAccountShare
              ? '正在加密並託管至雲端憑證...'
              : `產生純雲端分享短連結（${selectedIds.size} 組帳號）`
          )
        );

        // Newly Created Share Result Box
        if (s.lastCreatedShare) {
          const c = s.lastCreatedShare;
          body.appendChild(
            el(
              'div',
              { className: 'card card-compact', style: { background: 'var(--md-surface-variant)' } },
              el(
                'div',
                { className: 'title-small', style: { color: 'var(--status-success-text)' } },
                `已建立純雲端分享憑證 (${c.shareId})`
              ),
              el(
                'div',
                { className: 'label-small muted' },
                `包含 ${c.accountCount} 組帳號 · 有效期限：${formatTimestamp(c.exp)} · 上限 ${c.maxUses} 人（連結不含金鑰）`
              ),
              el('pre', { className: 'code-block', style: { maxHeight: '150px' } }, c.shareMessage),
              el(
                'div',
                { className: 'row-wrap' },
                el(
                  'button',
                  {
                    className: 'btn btn-tonal btn-sm flex-1',
                    onClick: async () => {
                      await copyToClipboard(c.shareMessage);
                      store.showToast('已複製分享文案與短連結');
                    }
                  },
                  icon('copy', 15),
                  '複製文案'
                ),
                el(
                  'button',
                  {
                    className: 'btn btn-outline btn-sm flex-1',
                    onClick: async () => {
                      await copyToClipboard(c.pwaLink);
                      store.showToast('已複製 Web ?id= 短連結');
                    }
                  },
                  '複製短連結'
                ),
                el(
                  'button',
                  {
                    className: 'btn btn-outline btn-sm',
                    onClick: async () => {
                      await copyToClipboard(c.customLink);
                      store.showToast(`已複製 ${c.customLink}`);
                    }
                  },
                  'Android 連結'
                ),
                navigator.share
                  ? el(
                      'button',
                      {
                        className: 'icon-btn icon-btn-sm',
                        title: '系統分享',
                        onClick: () =>
                          navigator.share({ title: 'BatchQRClient 帳號分享', text: c.shareMessage }).catch(() => {})
                      },
                      icon('share', 18)
                    )
                  : null
              )
            )
          );
        }

        body.appendChild(el('div', { className: 'divider' }));

        // Section 4: Issued Shares List (with Master/Sub-Admin all-shares management toggle)
        body.appendChild(
          el(
            'div',
            { className: 'row-between' },
            el(
              'div',
              { className: 'title-small' },
              shareScope === 'all' && canManageAll
                ? `全部雲端分享憑證 (${s.allAccountShares.length})`
                : `我發出的分享憑證 (${s.myAccountShares.length})`
            ),
            el(
              'button',
              {
                className: 'icon-btn icon-btn-sm',
                disabled: s.isSyncingMyShares,
                title: '重新整理',
                onClick: () => store.refreshMyAccountShares(false)
              },
              s.isSyncingMyShares ? createSpinner(16) : icon('refresh', 18)
            )
          )
        );

        if (canManageAll) {
          body.appendChild(
            el(
              'div',
              { className: 'row' },
              el(
                'button',
                {
                  className: `chip ${shareScope === 'mine' ? 'selected' : ''}`,
                  onClick: () => {
                    shareScope = 'mine';
                    renderInner();
                  }
                },
                shareScope === 'mine' ? icon('check', 14) : null,
                `我發出的 (${s.myAccountShares.length})`
              ),
              el(
                'button',
                {
                  className: `chip ${shareScope === 'all' ? 'selected' : ''}`,
                  onClick: () => {
                    shareScope = 'all';
                    renderInner();
                  }
                },
                shareScope === 'all' ? icon('check', 14) : null,
                `全部管理 (${s.allAccountShares.length})`
              )
            )
          );
        }

        if (visibleShares.length === 0) {
          body.appendChild(el('div', { className: 'body-small muted' }, '目前尚無雲端分享憑證紀錄'));
        } else {
          const sharesList = el('div', { className: 'col', style: { gap: '8px' } });
          for (const share of visibleShares.slice(0, 25)) {
            sharesList.appendChild(
              renderIssuedShareRow(share, store, { showSharer: shareScope === 'all' && canManageAll })
            );
          }
          body.appendChild(sharesList);
        }

        sheet.appendChild(body);
      };

      renderInner();
      unsub = store.subscribe(renderInner);
      return sheet;
    },
    {
      onClose: () => {
        if (unsub) unsub();
      }
    }
  );

  return closeModal;
}
