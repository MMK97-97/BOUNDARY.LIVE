// Dedicated background heartbeat worker for active broadcasts.
// Web Workers avoid hidden-tab setInterval throttling so WebSocket keep-alives
// continue firing reliably while the studio window or app is minimized.
let timer = null;
self.onmessage = event => {
  const msg = event?.data || {};
  if (msg.type === 'start') {
    clearInterval(timer);
    const intervalMs = Math.max(1000, Math.min(15000, Number(msg.intervalMs) || 4000));
    timer = setInterval(() => {
      self.postMessage({ type: 'tick', at: Date.now() });
    }, intervalMs);
  } else if (msg.type === 'stop') {
    clearInterval(timer);
    timer = null;
  }
};
