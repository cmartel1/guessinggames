(() => {
  const PROBE_MS = 800;
  const RETRY_MS = 400;
  const RETRY_COUNT = 12;
  let resolvedOrigin = null;

  function pageHost() {
    return location.hostname || "localhost";
  }

  function isLoopbackHost(host) {
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  }

  function candidates() {
    const list = [];
    if (location.protocol === "http:" || location.protocol === "https:") {
      list.push(location.origin);
    }
    const host = pageHost();
    for (const port of [3000, 3001, 3002]) {
      list.push(`http://${host}:${port}`);
      // Phones must keep talking to the Mac they opened. Loopback on a phone is the phone itself.
      if (isLoopbackHost(host)) {
        if (host !== "127.0.0.1") list.push(`http://127.0.0.1:${port}`);
        if (host !== "localhost") list.push(`http://localhost:${port}`);
      }
    }
    return [...new Set(list)];
  }

  function isOurServer(data) {
    return Boolean(data && typeof data.joinUrl === "string" && data.joinUrl.includes("play.html"));
  }

  async function probe(origin) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PROBE_MS);
    try {
      const res = await fetch(`${origin}/api/info`, {
        signal: ctrl.signal,
        cache: "no-store",
      });
      if (!res.ok) return null;
      const data = await res.json();
      return isOurServer(data) ? origin : null;
    } catch (_error) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Could not load the game server script."));
      document.head.appendChild(script);
    });
  }

  async function useOrigin(origin) {
    resolvedOrigin = origin;
    if (typeof io !== "function") {
      await loadScript(`${origin}/socket.io/socket.io.js`);
    }
    return origin;
  }

  async function discover() {
    if (location.protocol === "http:" || location.protocol === "https:") {
      const sameOrigin = await probe(location.origin);
      if (sameOrigin) return useOrigin(sameOrigin);
    }
    for (let attempt = 0; attempt < RETRY_COUNT; attempt += 1) {
      const found = await Promise.all(candidates().map(probe));
      const origin = found.find(Boolean) || null;
      if (origin) return useOrigin(origin);
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
    resolvedOrigin = null;
    return null;
  }

  let ready = discover();

  function rediscover() {
    ready = discover();
    return ready;
  }

  function gameOrigin() {
    return resolvedOrigin;
  }

  function gameUrl(path) {
    return resolvedOrigin ? `${resolvedOrigin}${path}` : path;
  }

  window.GuessingGamesLive = {
    get ready() {
      return ready;
    },
    rediscover,
    gameOrigin,
    gameUrl,
  };
})();
