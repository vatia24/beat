const last = new Map<string, number>()
export function reportFault(kind: 'clientError' | 'playerError') {
  const now = Date.now()
  if (now - (last.get(kind) ?? 0) < 60000) return
  last.set(kind, now)
  void fetch('/api/event?kind=' + kind, {
    method: 'POST',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    keepalive: true,
  }).catch(() => {})
}
export function setup() {
  window.addEventListener('error', () => reportFault('clientError'))
  window.addEventListener('unhandledrejection', () => reportFault('clientError'))
  if ('serviceWorker' in navigator && window.isSecureContext)
    void navigator.serviceWorker.register('/sw.js').catch(() => {})
}
