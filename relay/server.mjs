// One process owns the live routes. No storage, HTTP proxying or message logging.
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";

export function relay(origin, { maxConnections = 48, render = false } = {}) {
  const waiting = new Map();
  const sources = new Map();
  const server = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") return res.end("ok");
    res.writeHead(404).end();
  });
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 32768,
    perMessageDeflate: false,
  });
  // Hold a short-lived quota for disconnected clients too. No identifiers
  // leave the process. A rotating source cannot grow this table unboundedly.
  const cleanup = setInterval(() => {
    for (const [ip, source] of sources) {
      if (!source.live && source.reset <= Date.now()) sources.delete(ip);
    }
  }, 30000).unref();
  server.once("close", () => clearInterval(cleanup));
  server.on("upgrade", (req, socket, head) => {
    if (
      req.url !== "/v1" ||
      sockets.clients.size >= 512 ||
      (req.headers.origin !== undefined && req.headers.origin !== origin)
    ) {
      return socket.destroy();
    }
    // Only the hosted service sits behind Render ingress. Never take the
    // caller-supplied first address of a forwarded chain.
    const forwarded = render && req.headers["x-forwarded-for"]?.split(",").at(-1)?.trim();
    const ip = forwarded && isIP(forwarded) ? forwarded : socket.remoteAddress;
    const source = sources.get(ip) ?? { live: 0, attempts: 0, reset: 0 };
    if (!sources.has(ip) && sources.size >= 4096) return socket.destroy();
    if (source.reset <= Date.now()) {
      source.reset = Date.now() + 60000;
      source.attempts = 0;
    }
    if (source.live >= maxConnections || ++source.attempts > 120) {
      return socket.end("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
    }
    sources.set(ip, source);
    source.live++;
    socket.once("close", () => source.live--);
    sockets.handleUpgrade(req, socket, head, (ws) => {
      let route, peer;
      let budget = 1024 * 1024,
        last = Date.now();
      let alive = true;
      const deadline = setTimeout(() => ws.terminate(), 8000);
      const ping = setInterval(() => {
        if (!alive) return ws.terminate();
        alive = false;
        ws.ping();
      }, 30000);
      ws.on("pong", () => {
        alive = true;
      });
      ws.on("error", () => ws.terminate());
      ws.once("close", () => {
        clearTimeout(deadline);
        clearInterval(ping);
        if (route && waiting.get(route)?.ws === ws) waiting.delete(route);
        peer?.close(4000);
      });
      ws.on("message", (data, binary) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (peer) {
          const now = Date.now();
          budget =
            Math.min(1024 * 1024, budget + (now - last) * 256) -
            data.length -
            256;
          last = now;
          if (
            !binary ||
            !data.length ||
            budget < 0 ||
            peer.readyState !== WebSocket.OPEN ||
            peer.bufferedAmount > 512 * 1024
          )
            return ws.close(1008);
          return peer.send(data, { binary: true });
        }
        if (route || binary || data.length > 80) return ws.close(1008);
        const parts = /^(listen|join) ([a-f0-9]{64})$/.exec(data.toString());
        if (!parts) return ws.close(1008);
        clearTimeout(deadline);
        if (parts[1] === "listen" && !req.headers.origin) {
          // A browser only gets the hash. Knowing a route cannot reserve it.
          route = createHash("sha256").update(parts[2]).digest("hex");
          if (waiting.has(route)) return ws.close(4409);
          waiting.set(route, {
            ws,
            connect(other) {
              peer = other;
            },
          });
          return ws.send("ready");
        }
        if (parts[1] !== "join" || req.headers.origin !== origin)
          return ws.close(1008);
        const owner = waiting.get(parts[2]);
        if (owner?.ws.readyState !== WebSocket.OPEN) return ws.close(4404);
        waiting.delete(parts[2]);
        peer = owner.ws;
        owner.connect(ws);
        peer.send("connected");
        ws.send("connected");
      });
    });
  });
  return server;
}

if (pathToFileURL(process.argv[1]).href === import.meta.url) {
  const origin = new URL(process.env.REMOTE_ORIGIN);
  if (origin.protocol !== "https:" && origin.hostname !== "localhost")
    throw Error("HTTPS required");
  relay(origin.origin, { render: process.env.RENDER === "true" }).listen(
    Number(process.env.PORT || 10000),
    process.env.HOST || "0.0.0.0",
  );
}
