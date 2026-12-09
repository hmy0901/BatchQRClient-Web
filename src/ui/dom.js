import { icon } from './icons.js';

/**
 * Safe, zero-dependency DOM builder helpers (never interpolates user input into innerHTML).
 */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'className') {
      node.className = v;
    } else if (k === 'style' && typeof v === 'object') {
      Object.assign(node.style, v);
    } else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === 'checked' || k === 'disabled' || k === 'value' || k === 'selected' || k === 'readOnly') {
      node[k] = v;
    } else {
      node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof Node) {
      node.appendChild(child);
    } else {
      node.appendChild(document.createTextNode(String(child)));
    }
  }
  return node;
}

export async function copyToClipboard(text) {
  const str = String(text || '');
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(str);
      return true;
    } catch {
      // Fall through to execCommand fallback for iOS standalone PWA
    }
  }
  const ta = document.createElement('textarea');
  ta.value = str;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, str.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

export function isRunningStandalonePwa() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator?.standalone === true
  );
}

export function isIosSafariBrowser() {
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return isIos && !isRunningStandalonePwa();
}

export function createSwitch(checked, onChange, disabled = false) {
  const input = el('input', {
    type: 'checkbox',
    checked,
    disabled,
    onChange: (e) => onChange(e.target.checked)
  });
  return el('label', { className: 'switch' }, input, el('span', { className: 'switch-slider' }));
}

export function createSpinner(size = 16) {
  return el('span', {
    className: 'spinner',
    style: { width: `${size}px`, height: `${size}px` },
    'aria-hidden': 'true'
  });
}

/**
 * Material 3 OutlinedTextField password/secret input with trailing Visibility/VisibilityOff toggle.
 */
export function createSecretInput({ value = '', placeholder = '', className = 'input mono small' } = {}) {
  const input = el('input', {
    className,
    type: 'password',
    placeholder,
    value
  });
  let visible = false;
  const toggleBtn = el(
    'button',
    {
      type: 'button',
      className: 'icon-btn icon-btn-sm input-trailing-btn',
      title: '切換顯示或隱藏',
      onClick: () => {
        visible = !visible;
        input.type = visible ? 'text' : 'password';
        toggleBtn.innerHTML = '';
        toggleBtn.appendChild(icon(visible ? 'visibility_off' : 'visibility', 18));
      }
    },
    icon('visibility', 18)
  );
  const wrapper = el('div', { className: 'input-wrap' }, input, toggleBtn);
  return { wrapper, input };
}

export function formatRemainingTime(expMs) {
  if (!expMs || expMs <= 0) return '無期限';
  const diffSec = Math.floor((expMs - Date.now()) / 1000);
  if (diffSec <= 0) return '已到期';
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hours > 0) return `剩餘 ${hours}時${mins}分`;
  if (mins > 0) return `剩餘 ${mins}分${secs}秒`;
  return `剩餘 ${secs}秒`;
}
