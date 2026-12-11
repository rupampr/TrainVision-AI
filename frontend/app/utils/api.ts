// API and WebSocket connection utilities with Next.js proxy and loopback fallback

export async function fetchBackend(path: string, options?: RequestInit): Promise<Response> {
  const configuredUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "");
  if (configuredUrl) {
    return fetch(`${configuredUrl}${path}`, options);
  }

  // 1. Try same-origin Next.js reverse proxy (/api/backend/...)
  try {
    const res = await fetch(`/api/backend${path}`, options);
    if (res.status !== 404) {
      return res;
    }
  } catch {
    // Proxy not available or failed, fallback to direct below
  }

  // 2. Direct backend fallback
  const host = typeof window !== "undefined" && window.location.hostname === "localhost"
    ? "localhost"
    : "127.0.0.1";
  return fetch(`http://${host}:8000${path}`, options);
}

export function getWebSocketUrl(path: string = "/ws"): string {
  const configuredWs = process.env.NEXT_PUBLIC_WS_URL?.replace(/\/+$/, "");
  if (configuredWs) {
    return `${configuredWs}${path}`;
  }
  const host = typeof window !== "undefined" && window.location.hostname === "localhost"
    ? "localhost"
    : "127.0.0.1";
  return `ws://${host}:8000${path}`;
}
