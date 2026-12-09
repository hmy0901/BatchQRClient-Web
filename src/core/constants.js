export const APP_VERSION = '1.2.5';

export const BINDING_DOMAIN_SECRET = 'BatchQRClient_hmy0901_DeviceBind_2026';

export const DEFAULT_GITHUB_CLIENT_ID = 'Ov23li1wYA4i49t1zfD6';
export const DEFAULT_RELEASE_API_URL = 'https://api.github.com/repos/hmy0901/BatchQRClient/releases/latest';
export const DEFAULT_PRIVATE_CONFIG_REPO = 'hmy0901/BatchQRClient';
export const DEFAULT_PRIVATE_CONFIG_PATH = 'config/api_config.json';
export const PRIVATE_API_CONFIG_CONTENTS_URL =
  'https://api.github.com/repos/hmy0901/BatchQRClient/contents/config/api_config.json';
export const EXPECTED_ADMIN_LOGIN = 'hmy0901';
export const GIST_STATE_FILENAME = 'batchqr_state.json';

export const CONTENT_TYPE_JSON = 'application/json';
export const CONTENT_TYPE_FORM = 'application/x-www-form-urlencoded';

/**
 * Public codebase intentionally ships with empty endpoint defaults.
 * Actual API endpoints & templates are synced from the private Secret Gist State Hub
 * after device binding or configured by the Master Admin.
 */
export const DEFAULT_API_CONFIG = {
  loginUrl: '',
  loginMethod: 'POST',
  loginContentType: CONTENT_TYPE_FORM,
  loginBodyTemplate: '',
  loginTokenField: '',
  submitUrl: '',
  submitMethod: 'POST',
  submitContentType: CONTENT_TYPE_FORM,
  submitAuthHeaderName: 'Authorization',
  submitAuthHeaderTemplate: 'Bearer {{token}}',
  submitExtraHeaders: '',
  submitBodyTemplate: '',
  autoLoginIfNoToken: false,
  timeoutSeconds: 15,
  accountRequestDelayMs: 500
};

export const LOGIN_URL_PRESETS = [];
export const SUBMIT_URL_PRESETS = [];

export const DEFAULT_UPDATE_CONFIG = {
  autoCheckOnLaunch: true,
  releaseApiUrl: DEFAULT_RELEASE_API_URL,
  githubToken: '',
  githubClientId: DEFAULT_GITHUB_CLIENT_ID,
  adminUsername: '',
  gistToken: '',
  gistId: '',
  configRepo: DEFAULT_PRIVATE_CONFIG_REPO,
  apiReadOnlyToken: '',
  tempGrantValidSeconds: 30,
  tempGrantMaxUses: 3
};

export const FALLBACK_CORS_PROXY_URL = 'https://batchqr-proxy.mikeyuan-yt.workers.dev';

export const DEFAULT_PWA_SETTINGS = {
  corsProxyUrl: FALLBACK_CORS_PROXY_URL,
  lockCustomCorsProxy: false,
  corsProxySecret: '',
  googleClientId: '',
  scanMode: 'CONFIRM', // 'DIRECT' | 'CONFIRM'
  zoomStartupMode: 'REMEMBER_LAST', // 'REMEMBER_LAST' | 'FIXED_CUSTOM'
  lastZoomRatio: 1.0,
  defaultZoomRatio: 1.0
};
