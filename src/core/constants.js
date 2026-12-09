export const APP_VERSION = '1.2.2';

export const BINDING_DOMAIN_SECRET = 'BatchQRClient_hmy0901_DeviceBind_2026';

export const DEFAULT_GITHUB_CLIENT_ID = 'Ov23li1wYA4i49t1zfD6';
export const DEFAULT_RELEASE_API_URL = 'https://api.github.com/repos/hmy0901/BatchQRClient/releases/latest';
export const EXPECTED_ADMIN_LOGIN = 'hmy0901';
export const GIST_STATE_FILENAME = 'batchqr_state.json';

export const CONTENT_TYPE_JSON = 'application/json';
export const CONTENT_TYPE_FORM = 'application/x-www-form-urlencoded';

export const DEFAULT_API_CONFIG = {
  loginUrl: 'https://signin.fcu.edu.tw/clockIn/ClassClockinQR.aspx',
  loginMethod: 'POST',
  loginContentType: CONTENT_TYPE_FORM,
  loginBodyTemplate: 'username={{username}}&password={{password}}&token=test&ndt=',
  loginTokenField: '',
  submitUrl: 'https://signin.fcu.edu.tw/clockIn/ClassClockinQR.aspx',
  submitMethod: 'POST',
  submitContentType: CONTENT_TYPE_FORM,
  submitAuthHeaderName: 'Authorization',
  submitAuthHeaderTemplate: 'Bearer {{token}}',
  submitExtraHeaders:
    'User-Agent: Mozilla/5.0 (Linux; Android 17; Mobile) AppleWebKit/537.36\n' +
    'X-Requested-With: com.fcuapp.app',
  submitBodyTemplate: 'username={{username}}&password={{password}}&token={{qr}}&ndt=',
  autoLoginIfNoToken: false,
  timeoutSeconds: 15,
  accountRequestDelayMs: 500
};

export const LOGIN_URL_PRESETS = [
  ['ClassClockinQR', 'https://signin.fcu.edu.tw/clockIn/ClassClockinQR.aspx'],
  ['LoginInfo (FCU)', 'https://service206-sds.fcu.edu.tw/mobileservice/LoginService.svc/LoginInfo'],
  ['ClockIn Login', 'https://signin.fcu.edu.tw/clockin/login.aspx'],
  ['GetServerToken', 'https://myfcu.fcu.edu.tw/main/S9903/S990301_api.aspx/GetServerToken'],
  ['iLearnSSO Login', 'https://service206-sds.fcu.edu.tw/iLearnSSO/api/login']
];

export const SUBMIT_URL_PRESETS = [
  ['ClassClockinQR', 'https://signin.fcu.edu.tw/clockIn/ClassClockinQR.aspx'],
  ['GetClockinTimes', 'https://signin.fcu.edu.tw/ClockIn/GetClockinTimes.aspx'],
  ['CheckDeviceLock', 'https://service206-sds.fcu.edu.tw/FCUBannerAPI/api/FCUMobile/checkClockInDeviceLock']
];

export const DEFAULT_UPDATE_CONFIG = {
  autoCheckOnLaunch: true,
  releaseApiUrl: DEFAULT_RELEASE_API_URL,
  githubToken: '',
  githubClientId: DEFAULT_GITHUB_CLIENT_ID,
  adminUsername: '',
  gistToken: '',
  gistId: '',
  tempGrantValidSeconds: 30,
  tempGrantMaxUses: 3
};

export const FALLBACK_CORS_PROXY_URL = 'https://batchqr-proxy.mikeyuan-yt.workers.dev';

export const DEFAULT_PWA_SETTINGS = {
  corsProxyUrl: FALLBACK_CORS_PROXY_URL,
  lockCustomCorsProxy: false,
  corsProxySecret: '',
  googleClientId: '',
  scanMode: 'CONFIRM' // 'DIRECT' | 'CONFIRM'
};
