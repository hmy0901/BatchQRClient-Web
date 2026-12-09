import { formatTimestamp, parseShareReference } from '../core/crypto.js';
import { copyToClipboard, createSwitch, el } from './dom.js';
import { mountModal, openConfirmModal } from './modals.js';

export function renderProfilesView(store, state) {
  const root = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });

  // 1. Request Behavior & Delay Card (Collapsible)
  root.appendChild(buildRequestBehaviorCard(store, state));

  // 2. Top Action Controls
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
        '▶ 全部測試'
      ),
      el(
        'button',
        {
          className: 'btn btn-outline',
          onClick: () => openImportDialog(store)
        },
        '匯入'
      ),
      el(
        'button',
        {
          className: 'btn btn-outline',
          onClick: () => openExportDialog(store)
        },
        '匯出'
      )
    )
  );

  // 3. Encrypted Share + Add Profile Bar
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
        '🔒 加密分享帳號'
      ),
      el(
        'button',
        {
          className: 'btn btn-tonal',
          onClick: () => openProfileEditorModal(store, null)
        },
        '＋ 新增設定檔'
      )
    )
  );

  // 4. Profiles List
  if (state.profiles.length === 0) {
    root.appendChild(
      el(
        'div',
        { className: 'card', style: { textAlign: 'center', padding: '28px 16px' } },
        el('div', { className: 'muted' }, '尚未建立任何帳號設定檔，請點擊「新增設定檔」或「匯入」JSON／分享連結。')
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

  const presetsRow = el('div', { className: 'row-wrap' });
  [0, 300, 500, 1000].forEach((ms) => {
    presetsRow.appendChild(
      el(
        'button',
        {
          className: `chip ${Number(cfg.accountRequestDelayMs) === ms ? 'selected' : ''}`,
          onClick: () => {
            delayInput.value = String(ms);
          }
        },
        `${ms} ms`
      )
    );
  });

  return el(
    'details',
    { className: 'card' },
    el(
      'summary',
      { className: 'details-summary' },
      el(
        'div',
        {},
        el('div', {}, '⏱️ 請求行為與延遲設定'),
        el('div', { className: 'small muted', style: { fontWeight: '400' } }, `帳號間隔：${cfg.accountRequestDelayMs} ms · 逾時：${cfg.timeoutSeconds}s`)
      ),
      el('span', { className: 'muted' }, '▾')
    ),
    el(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '10px' } },
      el(
        'div',
        { className: 'row-between' },
        el(
          'div',
          { className: 'flex-1' },
          el('div', { className: 'small', style: { fontWeight: '600' } }, '無 Token 時自動執行登入'),
          el('div', { className: 'small muted' }, '送出前若無快取 Token 自動呼叫 Login API')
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
            store.updateRequestBehavior({
              autoLoginIfNoToken: autoLogin,
              timeoutSeconds: Number.parseInt(timeoutInput.value, 10) || 15,
              accountRequestDelayMs: Number.parseInt(delayInput.value, 10) || 0
            });
          }
        },
        '套用並儲存'
      )
    )
  );
}

function buildProfileCard(store, state, profile) {
  const isTesting = state.testingProfileIds.has(profile.id);
  const lastResult = state.lastLoginResults[profile.id];
  const isSharedExpired = profile.isShared && profile.shareExp > 0 && Date.now() > profile.shareExp;
  const isSharedInvalid = profile.isShared && (profile.isShareRevokedLocal || isSharedExpired);
  const hasToken = !profile.isShared && Boolean(profile.cachedToken);

  let statusBanner;
  if (profile.isShared) {
    const expText = !profile.shareExp || profile.shareExp <= 0
      ? '無期限'
      : `有效至 ${formatTimestamp(profile.shareExp)}`;
    const title = isSharedExpired
      ? '憑證已過期（無法打卡）'
      : profile.isShareRevokedLocal
        ? '憑證已失效或被分享者撤銷（無法打卡）'
        : '☁️ 雲端受控憑證（無本機密碼）';

    statusBanner = el(
      'div',
      { className: `info-box ${isSharedInvalid ? 'danger' : 'primary'}` },
      el('div', { className: 'small', style: { fontWeight: '700' } }, title),
      el(
        'div',
        { className: 'small', style: { opacity: '0.9' } },
        `由 ${profile.sharedByEmail || '分享者'} 分享 · ${expText}`
      ),
      profile.lastTokenStatus && !isSharedInvalid && profile.lastTokenStatus !== '雲端受控憑證（無本機密碼）'
        ? el('div', { className: 'small', style: { opacity: '0.8' } }, profile.lastTokenStatus)
        : null
    );
  } else {
    statusBanner = el(
      'div',
      { className: `info-box ${hasToken ? 'success' : ''}` },
      el(
        'div',
        { className: 'small', style: { fontWeight: '600' } },
        hasToken ? `🔑 已快取 Token (${profile.cachedToken.slice(0, 14)}…)` : `🔑 ${profile.lastTokenStatus || '未驗證'}`
      )
    );
  }

  return el(
    'div',
    { className: 'card' },
    el(
      'div',
      { className: 'row-between' },
      el(
        'div',
        { className: 'flex-1' },
        el('div', { style: { fontWeight: '700', fontSize: '15px' } }, profile.label),
        el('div', { className: 'small muted mono' }, `帳號：${profile.username || '(未設定)'}`)
      ),
      createSwitch(
        profile.enabled && !isSharedInvalid,
        (v) => store.toggleProfileEnabled(profile.id, v),
        isSharedInvalid
      )
    ),
    statusBanner,
    el(
      'div',
      { className: 'row-wrap' },
      el(
        'button',
        {
          className: 'btn btn-tonal btn-sm flex-1',
          disabled: isTesting || isSharedInvalid,
          onClick: () => store.testLogin(profile.id)
        },
        isTesting ? '測試中...' : '測試連線'
      ),
      lastResult
        ? el(
            'button',
            {
              className: 'btn btn-outline btn-sm',
              onClick: () => openLoginInspectModal(profile, lastResult)
            },
            '檢視結果'
          )
        : null,
      el(
        'button',
        {
          className: 'btn btn-outline btn-sm',
          onClick: () => openProfileEditorModal(store, profile)
        },
        '編輯'
      ),
      el(
        'button',
        {
          className: 'btn btn-danger-outline btn-sm',
          onClick: () =>
            openConfirmModal({
              title: '刪除設定檔',
              message: `確定要刪除「${profile.label}」（${profile.username}）嗎？`,
              confirmLabel: '刪除',
              danger: true,
              onConfirm: () => store.deleteProfile(profile.id)
            })
        },
        '刪除'
      )
    )
  );
}

function openProfileEditorModal(store, initial) {
  const isShared = Boolean(initial?.isShared);
  const labelInput = el('input', {
    className: 'input',
    placeholder: '例如：主帳號 / 組員 A',
    value: initial?.label || ''
  });
  const usernameInput = el('input', {
    className: 'input mono',
    placeholder: '學號或帳號',
    value: initial?.username || '',
    disabled: isShared
  });
  const passwordInput = el('input', {
    className: 'input',
    type: 'password',
    placeholder: '密碼（僅存於本機）',
    value: initial?.password || ''
  });
  const tokenInput = el('input', {
    className: 'input mono small',
    placeholder: '選填：手動快取 Token',
    value: initial?.cachedToken || ''
  });
  let enabledVal = initial ? initial.enabled : true;

  mountModal((close) =>
    el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, initial ? '編輯設定檔' : '新增設定檔'),
      isShared
        ? el(
            'div',
            { className: 'info-box primary small' },
            `此帳號為由 ${initial.sharedByEmail || '分享者'} 分享的雲端受控憑證：本機不儲存密碼，密碼欄位已隱藏並禁止修改。`
          )
        : null,
      el('div', { className: 'field' }, el('label', {}, '顯示名稱'), labelInput),
      el('div', { className: 'field' }, el('label', {}, '學號 / 帳號'), usernameInput),
      !isShared
        ? el(
            'div',
            { className: 'field' },
            el('label', {}, '密碼'),
            el(
              'div',
              { className: 'row' },
              passwordInput,
              el(
                'button',
                {
                  className: 'btn btn-outline btn-sm',
                  onClick: (e) => {
                    passwordInput.type = passwordInput.type === 'password' ? 'text' : 'password';
                    e.target.textContent = passwordInput.type === 'password' ? '顯示' : '隱藏';
                  }
                },
                '顯示'
              )
            )
          )
        : null,
      !isShared
        ? el('div', { className: 'field' }, el('label', {}, '快取 Token（選填）'), tokenInput)
        : null,
      el(
        'div',
        { className: 'row-between' },
        el('span', { className: 'small' }, '加入批次掃碼打卡'),
        createSwitch(enabledVal, (v) => {
          enabledVal = v;
        })
      ),
      el(
        'div',
        { className: 'row', style: { justifyContent: 'flex-end' } },
        el('button', { className: 'btn btn-outline', onClick: close }, '取消'),
        el(
          'button',
          {
            className: 'btn btn-primary',
            onClick: () => {
              store.addOrUpdateProfile({
                id: initial?.id || null,
                label: labelInput.value,
                username: isShared ? initial.username : usernameInput.value,
                password: isShared ? '' : passwordInput.value,
                cachedToken: isShared ? '' : tokenInput.value,
                enabled: enabledVal
              });
              close();
            }
          },
          '儲存'
        )
      )
    )
  );
}

function openLoginInspectModal(profile, loginResult) {
  mountModal((close) =>
    el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, `${profile.label} 連線測試結果`),
      el('div', { className: 'small' }, `狀態：${loginResult.message}`),
      el('div', { className: 'small muted' }, `耗時：${loginResult.elapsedMs} ms`),
      loginResult.extractedToken
        ? el('div', { className: 'info-box mono small' }, `Token：${loginResult.extractedToken}`)
        : null,
      el(
        'pre',
        {
          className: 'info-box mono small',
          style: { margin: '0', maxHeight: '260px', overflow: 'auto', whiteSpace: 'pre-wrap' }
        },
        loginResult.responseBody || '(空回應)'
      ),
      el('button', { className: 'btn btn-primary btn-full', onClick: close }, '關閉')
    )
  );
}

function openImportDialog(store) {
  const ta = el('textarea', {
    className: 'textarea mono small',
    rows: 5,
    placeholder: '貼上 JSON 設定、?id=SH... 分享連結、batchqr://import?id=... 或 SH... 代碼'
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

    return el(
      'div',
      { className: 'modal-card' },
      el('h3', { className: 'card-title' }, '匯入 JSON 或雲端分享連結'),
      fileInput,
      el(
        'button',
        { className: 'btn btn-tonal btn-full', onClick: () => fileInput.click() },
        '📂 從檔案選擇 .json'
      ),
      ta,
      el(
        'label',
        { className: 'row small' },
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
        el('button', { className: 'btn btn-outline', onClick: close }, '取消'),
        el(
          'button',
          {
            className: 'btn btn-primary',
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
        )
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
      el('h3', { className: 'card-title' }, '匯出 JSON 設定'),
      el('div', { className: 'small muted' }, '僅匯出自建帳號與 API 設定（受分享的雲端憑證自動排除，確保不外洩）。'),
      el(
        'pre',
        {
          className: 'info-box mono small',
          style: { margin: '0', maxHeight: '220px', overflow: 'auto', whiteSpace: 'pre-wrap' }
        },
        exported.slice(0, 1600) + (exported.length > 1600 ? `\n... (共 ${exported.length} 字元)` : '')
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
              store.showToast('已複製完整 JSON 到剪貼簿');
              close();
            }
          },
          '複製 JSON'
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
              a.download = 'batch_qr_profiles.json';
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              URL.revokeObjectURL(url);
              store.showToast('已下載 batch_qr_profiles.json');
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

/**
 * Pure Cloud-Controlled Multi-Account Share Modal (AES-256-GCM + Secret Gist)
 */
function openEncryptedShareModal(store) {
  const shareable = store.state.profiles.filter((p) => !p.isShared);
  const excludedCount = store.state.profiles.length - shareable.length;

  let selectedIds = new Set(shareable.filter((p) => p.enabled).map((p) => p.id));
  let expiryMode = 0; // 0 = countdown, 1 = specific datetime, 2 = unlimited
  let countdownMins = '5';
  let countdownSecs = '0';

  const defaultTarget = new Date(Date.now() + 3600_000);
  const pad = (n) => String(n).padStart(2, '0');
  let specificDtStr = `${defaultTarget.getFullYear()}-${pad(defaultTarget.getMonth() + 1)}-${pad(defaultTarget.getDate())}T${pad(defaultTarget.getHours())}:${pad(defaultTarget.getMinutes())}`;
  let maxUsesStr = '1';
  let targetEmailStr = '';

  const container = el('div', { className: 'modal-card', style: { maxHeight: '90dvh' } });
  let unsub = null;

  const closeModal = mountModal(
    (close) => {
      const renderInner = () => {
        const s = store.state;
        container.innerHTML = '';

        // Header
        container.appendChild(
          el(
            'div',
            { className: 'row-between' },
            el('h3', { className: 'card-title', style: { margin: 0 } }, '🔒 純雲端受控帳號分享'),
            el('button', { className: 'icon-btn', onClick: close }, '✕')
          )
        );
        container.appendChild(el('div', { className: 'divider' }));

        // 1. Multi-select own profiles
        container.appendChild(
          el(
            'div',
            { className: 'row-between' },
            el('strong', { className: 'small' }, `1. 勾選帳號（已選 ${selectedIds.size} / ${shareable.length}）`),
            el(
              'div',
              { className: 'row' },
              el(
                'button',
                {
                  className: 'btn btn-outline btn-sm',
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
                  className: 'btn btn-outline btn-sm',
                  onClick: () => {
                    selectedIds = new Set();
                    renderInner();
                  }
                },
                '清空'
              )
            )
          )
        );

        if (excludedCount > 0) {
          container.appendChild(
            el('div', { className: 'small muted' }, `已自動隱藏 ${excludedCount} 組他人分享的雲端憑證（禁止二次轉傳）。`)
          );
        }

        if (shareable.length === 0) {
          container.appendChild(el('div', { className: 'muted small' }, '本機尚無可分享的自建帳號設定檔'));
        } else {
          const listWrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } });
          for (const p of shareable) {
            const checked = selectedIds.has(p.id);
            listWrap.appendChild(
              el(
                'label',
                {
                  className: `list-item`,
                  style: {
                    flexDirection: 'row',
                    alignItems: 'center',
                    cursor: 'pointer',
                    borderColor: checked ? 'var(--primary)' : 'var(--border)'
                  }
                },
                el('input', {
                  type: 'checkbox',
                  checked,
                  onChange: (e) => {
                    if (e.target.checked) selectedIds.add(p.id);
                    else selectedIds.delete(p.id);
                    renderInner();
                  }
                }),
                el(
                  'div',
                  { className: 'flex-1' },
                  el('div', { style: { fontWeight: '600', fontSize: '14px' } }, p.label),
                  el('div', { className: 'small muted mono' }, `${p.username || '(未填)'} · 密碼不存入對方本機`)
                )
              )
            );
          }
          container.appendChild(listWrap);
        }

        container.appendChild(el('div', { className: 'divider' }));

        // 2. Expiry Mode Tabs
        container.appendChild(el('strong', { className: 'small' }, '2. 時效性設定'));
        container.appendChild(
          el(
            'div',
            { className: 'seg-tabs' },
            ...['倒數計時', '指定到期', '無期限'].map((label, idx) =>
              el(
                'button',
                {
                  className: `seg-tab ${expiryMode === idx ? 'active' : ''}`,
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
          container.appendChild(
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
          container.appendChild(
            el(
              'div',
              { className: 'row-wrap' },
              ...presets.map(([t, m, sec]) =>
                el(
                  'button',
                  {
                    className: `chip ${countdownMins === m && countdownSecs === sec ? 'selected' : ''}`,
                    onClick: () => {
                      countdownMins = m;
                      countdownSecs = sec;
                      renderInner();
                    }
                  },
                  t
                )
              )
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
          container.appendChild(el('div', { className: 'field' }, el('label', {}, '指定到期日時'), dtIn));
        } else {
          container.appendChild(
            el(
              'div',
              { className: 'info-box primary small' },
              '無期限模式：憑證不會自動過期，僅受最大領取人數限制，您隨時可在下方一鍵作廢或徹底刪除使對方立即失效。'
            )
          );
        }

        // 3. Max Uses & Optional Target Gmail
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

        container.appendChild(
          el(
            'div',
            { className: 'grid-2' },
            el('div', { className: 'field' }, el('label', {}, '最大可匯入人數'), maxIn),
            el('div', { className: 'field' }, el('label', {}, '限定接收者 Gmail'), targetIn)
          )
        );

        // Create Button
        container.appendChild(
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
            s.isCreatingAccountShare
              ? '正在 AES-256-GCM 加密並託管至雲端...'
              : `☁️ 產生無金鑰短連結（${selectedIds.size} 組帳號）`
          )
        );

        // Newly Created Share Result Box
        if (s.lastCreatedShare) {
          const c = s.lastCreatedShare;
          container.appendChild(
            el(
              'div',
              { className: 'info-box success', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
              el('strong', {}, `✅ 已建立純雲端分享憑證 (${c.shareId})`),
              el(
                'div',
                { className: 'small' },
                `包含 ${c.accountCount} 組帳號 · 有效期限：${formatTimestamp(c.exp)} · 上限 ${c.maxUses} 人（連結不含金鑰）`
              ),
              el(
                'pre',
                {
                  className: 'mono small',
                  style: {
                    margin: 0,
                    background: 'rgba(15,23,42,0.5)',
                    padding: '8px',
                    borderRadius: '8px',
                    whiteSpace: 'pre-wrap'
                  }
                },
                c.shareMessage
              ),
              el(
                'div',
                { className: 'row-wrap' },
                el(
                  'button',
                  {
                    className: 'btn btn-primary btn-sm flex-1',
                    onClick: async () => {
                      await copyToClipboard(c.shareMessage);
                      store.showToast('已複製分享文案與無金鑰短連結');
                    }
                  },
                  '複製完整文案'
                ),
                el(
                  'button',
                  {
                    className: 'btn btn-tonal btn-sm flex-1',
                    onClick: async () => {
                      await copyToClipboard(c.pwaLink);
                      store.showToast('已複製 PWA ?id= 短連結');
                    }
                  },
                  '複製 ?id= 短連結'
                ),
                navigator.share
                  ? el(
                      'button',
                      {
                        className: 'btn btn-outline btn-sm',
                        onClick: () =>
                          navigator.share({ title: 'BatchQRClient 帳號分享', text: c.shareMessage }).catch(() => {})
                      },
                      '系統分享'
                    )
                  : null
              )
            )
          );
        }

        container.appendChild(el('div', { className: 'divider' }));

        // 4. My Issued Shares List
        container.appendChild(
          el(
            'div',
            { className: 'row-between' },
            el('strong', { className: 'small' }, `我發出的分享憑證 (${s.myAccountShares.length})`),
            el(
              'button',
              {
                className: 'btn btn-outline btn-sm',
                disabled: s.isSyncingMyShares,
                onClick: () => store.refreshMyAccountShares(false)
              },
              s.isSyncingMyShares ? '同步中...' : '↻ 重新整理'
            )
          )
        );

        if (s.myAccountShares.length === 0) {
          container.appendChild(el('div', { className: 'small muted' }, '目前尚無雲端分享憑證紀錄'));
        } else {
          for (const share of s.myAccountShares.slice(0, 25)) {
            const now = Date.now();
            const isUnlimited = !share.exp || share.exp <= 0;
            const isExpired = !isUnlimited && now > share.exp;
            const full = share.claimedBy.length >= share.maxUses;
            const statusBadge = share.revoked
              ? ['已作廢', 'badge-danger']
              : isExpired
                ? ['已過期', 'badge-muted']
                : full
                  ? ['已領滿(使用中)', 'badge-primary']
                  : ['有效中', 'badge-success'];

            container.appendChild(
              el(
                'div',
                { className: 'list-item' },
                el(
                  'div',
                  { className: 'row-between' },
                  el('span', { className: 'mono', style: { fontWeight: '700', fontSize: '13px' } }, `${share.shareId} · ${share.accountCount} 組帳號`),
                  el('span', { className: `badge ${statusBadge[1]}` }, statusBadge[0])
                ),
                el(
                  'div',
                  { className: 'small muted' },
                  isUnlimited ? '有效期限：無期限' : `到期：${formatTimestamp(share.exp)}`
                ),
                share.targetEmail
                  ? el('div', { className: 'small', style: { color: 'var(--primary)' } }, `限定接收者：${share.targetEmail}`)
                  : null,
                el(
                  'div',
                  { className: 'row-between' },
                  el(
                    'div',
                    { className: 'small muted flex-1' },
                    `已領取 ${share.claimedBy.length}/${share.maxUses}${share.claimedBy.length ? ` (${share.claimedBy.join(', ')})` : ''}`
                  ),
                  el(
                    'div',
                    { className: 'row' },
                    !share.revoked && !isExpired
                      ? el(
                          'button',
                          {
                            className: 'btn btn-danger btn-sm',
                            onClick: () =>
                              openConfirmModal({
                                title: '確認立即作廢憑證？',
                                message: `作廢後憑證 ${share.shareId} 將立即失效，接收者在下次打卡時也將立刻無法使用。`,
                                confirmLabel: '立即作廢',
                                danger: true,
                                onConfirm: () => store.revokeAccountShare(share.shareId)
                              })
                          },
                          '作廢'
                        )
                      : null,
                    el(
                      'button',
                      {
                        className: 'btn btn-danger-outline btn-sm',
                        onClick: () =>
                          openConfirmModal({
                            title: '確認徹底刪除雲端憑證？',
                            message: `確定要從 Secret Gist 徹底刪除 ${share.shareId} 嗎？刪除後密文與金鑰將完全移除且無法還原。`,
                            confirmLabel: '徹底刪除',
                            danger: true,
                            onConfirm: () => store.deleteAccountShare(share.shareId)
                          })
                      },
                      '徹底刪除'
                    )
                  )
                )
              )
            );
          }
        }
      };

      renderInner();
      unsub = store.subscribe(renderInner);
      return container;
    },
    {
      onClose: () => {
        if (unsub) unsub();
      }
    }
  );

  return closeModal;
}
