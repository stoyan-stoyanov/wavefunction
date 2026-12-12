import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { once } from "node:events";
import { WebSocket } from "ws";
import { relay } from "./server.mjs";

test("a source has a bounded share of relay capacity and close releases its slot", async (t) => {
  const origin = "https://browser.example";
  const server = relay(origin, { maxConnections: 1 }).listen(0, "127.0.0.1");
  const sockets = [];
  t.after(() => {
    for (const socket of sockets) socket.terminate();
    server.close();
  });
  await once(server, "listening");
  function connect() {
    const ws = new WebSocket("ws://127.0.0.1:" + server.address().port + "/v1");
    sockets.push(ws);
    return ws;
  }
  const first = connect();
  await once(first, "open");
  const next = connect();
  await assert.rejects(once(next, "open"), /429/);
  first.close();
  await once(first, "close");
  await once(connect(), "open");
});

test("only a matching browser gets the stream and reconnects require a fresh listener", async (t) => {
  const origin = "https://browser.example";
  const server = relay(origin).listen(0, "127.0.0.1");
  const sockets = [];
  t.after(() => {
    for (const ws of sockets) ws.terminate();
    server.close();
  });
  await once(server, "listening");
  const url = "ws://127.0.0.1:" + server.address().port + "/v1";
  function client(options) {
    const ws = new WebSocket(url, options);
    sockets.push(ws);
    return ws;
  }
  await once(client({ origin: "https://elsewhere.example" }), "error");
  const key = randomBytes(32).toString("hex");
  const route = createHash("sha256").update(key).digest("hex");
  const desktop = client();
  await once(desktop, "open");
  desktop.send("listen " + key);
  assert.equal(String((await once(desktop, "message"))[0]), "ready");
  const other = client({ origin });
  await once(other, "open");
  other.send("join " + key);
  assert.equal((await once(other, "close"))[0], 4404);
  const browser = client({ origin });
  await once(browser, "open");
  const joined = Promise.all([
    once(desktop, "message"),
    once(browser, "message"),
  ]);
  browser.send("join " + route);
  await joined;
  const payload = randomBytes(16384);
  browser.send(payload);
  assert.deepEqual((await once(desktop, "message"))[0], payload);
  desktop.send(payload);
  assert.deepEqual((await once(browser, "message"))[0], payload);
  browser.send("no plaintext");
  assert.equal((await once(desktop, "close"))[0], 4000);
});
