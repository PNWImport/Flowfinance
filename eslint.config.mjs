// Flat ESLint config for FlowFinance.
// Zones: the V2 embedded inline script (browser, classic <script>), the worker (module),
// the V3 app (browser ES modules + service worker), and Node tooling/tests.

const browserGlobals = {
  window: 'readonly', document: 'readonly', console: 'readonly',
  navigator: 'readonly', localStorage: 'readonly', sessionStorage: 'readonly',
  indexedDB: 'readonly', IDBKeyRange: 'readonly',
  Blob: 'readonly', URL: 'readonly', File: 'readonly', FileReader: 'readonly',
  fetch: 'readonly', crypto: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly',
  setInterval: 'readonly', clearInterval: 'readonly',
  requestAnimationFrame: 'readonly', cancelAnimationFrame: 'readonly',
  Image: 'readonly', alert: 'readonly', confirm: 'readonly', prompt: 'readonly',
  Intl: 'readonly', TextEncoder: 'readonly', TextDecoder: 'readonly',
  atob: 'readonly', btoa: 'readonly',
  XMLHttpRequest: 'readonly', AbortController: 'readonly',
  IntersectionObserver: 'readonly', MutationObserver: 'readonly', ResizeObserver: 'readonly',
  FormData: 'readonly', performance: 'readonly', Worker: 'readonly',
  getComputedStyle: 'readonly', matchMedia: 'readonly',
  location: 'readonly', history: 'readonly',
  SpeechRecognition: 'readonly', webkitSpeechRecognition: 'readonly',
  XLSX: 'readonly', visualViewport: 'readonly',
  // App globals exposed only via window.* assignment:
  goalTracker: 'readonly', netWorthTracker: 'readonly'
};

const workerGlobals = {
  Response: 'readonly', Request: 'readonly', Blob: 'readonly', URL: 'readonly',
  fetch: 'readonly', console: 'readonly', Date: 'readonly', JSON: 'readonly',
  Map: 'readonly', crypto: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly',
  Request: 'readonly', TextEncoder: 'readonly', TextDecoder: 'readonly', Uint8Array: 'readonly'
};

const v3Globals = {
  ...browserGlobals,
  structuredClone: 'readonly', DOMParser: 'readonly', CustomEvent: 'readonly', Event: 'readonly',
  HTMLElement: 'readonly', HTMLInputElement: 'readonly', HTMLSelectElement: 'readonly',
  HTMLFormElement: 'readonly', HTMLButtonElement: 'readonly', HTMLTextAreaElement: 'readonly',
  HTMLCanvasElement: 'readonly', HTMLDetailsElement: 'readonly', SVGElement: 'readonly',
  Option: 'readonly', Node: 'readonly', Element: 'readonly', NodeList: 'readonly', DocumentFragment: 'readonly',
  Response: 'readonly', Request: 'readonly', DecompressionStream: 'readonly', CompressionStream: 'readonly',
  Uint8Array: 'readonly', ArrayBuffer: 'readonly', DataView: 'readonly', BigInt: 'readonly',
  queueMicrotask: 'readonly', addEventListener: 'readonly', removeEventListener: 'readonly', innerWidth: 'readonly', innerHeight: 'readonly'
};

const serviceWorkerGlobals = {
  self: 'readonly', caches: 'readonly', fetch: 'readonly', crypto: 'readonly', URL: 'readonly',
  Response: 'readonly', Error: 'readonly'
};

const nodeGlobals = {
  process: 'readonly', console: 'readonly', URL: 'readonly', TextEncoder: 'readonly', TextDecoder: 'readonly',
  structuredClone: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly', Buffer: 'readonly',
  Request: 'readonly', Response: 'readonly', crypto: 'readonly',
  // Playwright callbacks execute in the page:
  document: 'readonly', window: 'readonly', navigator: 'readonly', getComputedStyle: 'readonly', innerWidth: 'readonly',
  indexedDB: 'readonly', performance: 'readonly', requestAnimationFrame: 'readonly', Event: 'readonly', location: 'readonly'
};

const sharedRules = {
  'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
  'no-undef': 'error',
  'prefer-const': 'warn',
  eqeqeq: ['warn', 'always', { null: 'ignore' }],
  'no-var': 'error',
  'no-empty': ['warn', { allowEmptyCatch: true }],
  'no-redeclare': 'warn'
};

export default [
  {
    files: ['.app-extracted.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: browserGlobals },
    rules: sharedRules
  },
  {
    files: ['worker/**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: workerGlobals },
    rules: sharedRules
  },
  {
    files: ['v3/dist/**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: v3Globals },
    rules: sharedRules
  },
  {
    files: ['v3/sw.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'script', globals: serviceWorkerGlobals },
    rules: sharedRules
  },
  {
    files: ['scripts/**/*.mjs', 'test/**/*.mjs'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: nodeGlobals },
    rules: sharedRules
  }
];
