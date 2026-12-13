import { scan, workspace } from "./workspace.js";

const invitation = location.hash;
history.replaceState(null, "", "/");
const invitationFormat =
  /^#pair=([a-f0-9]{64})\.([a-f0-9]{64})\.([a-f0-9]{64})$/;
let pair = invitationFormat.exec(invitation);
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("/sw.js").catch(() => {});
const main = document.querySelector("main");
let ui,
  idleUntil,
  guestUntil,
  heartbeat,
  ping,
  lastExchange = 0,
  reconnecting = false;
let attempt = 0;
const hex = (buffer) =>
  Array.from(new Uint8Array(buffer), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
const bytes = (str) =>
  Uint8Array.from(str.match(/../g), (x) => parseInt(x, 16));
const importKey = (str) =>
  crypto.subtle.importKey(
    "raw",
    bytes(str),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
const utf8 = (str) => new TextEncoder().encode(str);
const reload = () => location.replace("/");
let socket,
  send,
  phase,
  binding,
  device,
  timer,
  settled,
  sequence = 0;
let active = true;
let once = false;
let saved = false;

export function node(tag, text, css) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (css) el.className = css;
  return el;
}
export function button(text, action, css) {
  const b = node("button", text, css);
  b.onclick = action;
  return b;
}
function gate(title, body, ...actions) {
  main.className = "gate";
  const mark = node("img");
  mark.alt = "";
  mark.src = "mark.svg";
  main.replaceChildren(
    mark,
    node("h1", title),
    ...(body ? [node("p", body, "muted")] : []),
    ...actions,
  );
}
function store(value) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("wavefunction-remote", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("devices");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(
        "devices",
        value === undefined ? "readonly" : "readwrite",
      );
      const items = tx.objectStore("devices");
      const request =
        value === undefined
          ? items.get("desktop")
          : value === null
            ? items.delete("desktop")
            : items.put(value, "desktop");
      tx.oncomplete = () => {
        db.close();
        resolve(request.result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
function resetTimer() {
  if (!active || document.hidden) return;
  idleUntil = Date.now() + 300000;
  clearTimeout(timer);
  timer = setTimeout(expire, 300000);
}
function expire() {
  if (once) finish("Disconnected", "Scan a new code to connect again.");
  else finish("Remote locked", "Unlock again to continue.");
}

function finish(
  title = "Disconnected",
  body = "Check that Wavefunction is open and Remote Control is on.",
) {
  if (!active) return;
  active = false;
  attempt++;
  clearTimeout(timer);
  clearInterval(heartbeat);
  for (const event of ["pointerdown", "keydown", "wheel"])
    window.removeEventListener(event, resetTimer, true);
  // An explicit disconnect consumes the session, even on a healthy connection.
  const ws = socket;
  if (phase === "chat" && ws?.readyState === WebSocket.OPEN) {
    send(JSON.stringify({ op: "disconnect", id: ++sequence }));
    setTimeout(() => ws.close(), 1500);
  } else ws?.close();
  device = null;
  settled?.({ error: "Disconnected" });
  ui?.close();
  ui = null;
  gate(title, body, button("Return to Remote", reload, "primary"));
  if (saved) main.append(forgetButton());
}

function recover() {
  if (!active) return;
  if (!guestUntil || !ui) return finish();
  if (Date.now() >= Math.min(guestUntil, idleUntil)) return expire();
  attempt++;
  phase = "paused";
  socket?.close();
  ui.pause();
  // Drop any outstanding operation. Refreshing state is safe, resending a
  // message, answer, or stop after an ambiguous disconnect is not.
  settled?.();
  reconnecting = true;
  if (!document.hidden && navigator.onLine) joinRelay();
}

async function rpc(message) {
  if (ping) await ping;
  if (!active || phase !== "chat") return;
  if (settled) return { error: "Connection busy. Try again." };
  if (socket.readyState !== WebSocket.OPEN) {
    recover();
    return;
  }
  return new Promise((resolve) => {
    const deadline = setTimeout(recover, message.op === "ping" ? 4500 : 15000);
    settled = (result) => {
      clearTimeout(deadline);
      settled = null;
      lastExchange = Date.now();
      const mutation = [
        "send",
        "steer",
        "stop",
        "answer",
        "configure",
        "approve",
        "decline",
        "upload",
      ].includes(message.op);
      resolve(
        result ??
          (mutation
            ? {
                error:
                  "Connection interrupted. Check the chat before trying again.",
              }
            : undefined),
      );
    };
    send(JSON.stringify({ ...message, id: ++sequence }));
  });
}

function checkConnection() {
  if (!active || !ui || document.hidden) return;
  if (Date.now() >= idleUntil || (guestUntil && Date.now() >= guestUntil))
    return expire();
  if (phase === "paused") {
    if (navigator.onLine) joinRelay();
    return;
  }
  if (phase !== "chat") return;
  if (socket.readyState !== WebSocket.OPEN) return recover();
  if (!settled && Date.now() - lastExchange >= (guestUntil ? 3500 : 25000)) {
    ping = rpc({ op: "ping" }).finally(() => {
      ping = null;
    });
  }
}

async function credentialFor(data) {
  const common = {
    challenge: Uint8Array.fromBase64(data.challenge, { alphabet: "base64url" }),
    timeout: 60000,
  };
  const pass = data.credential
    ? await navigator.credentials.get({
        publicKey: {
          ...common,
          userVerification: "required",
          rpId: location.hostname,
          allowCredentials: [
            {
              type: "public-key",
              id: Uint8Array.fromBase64(data.credential, {
                alphabet: "base64url",
              }),
            },
          ],
        },
      })
    : await navigator.credentials.create({
        publicKey: {
          ...common,
          rp: { id: location.hostname, name: "Wavefunction Remote" },
          user: {
            id: crypto.getRandomValues(new Uint8Array(32)),
            name: "Paired device",
            displayName: "Wavefunction Remote",
          },
          authenticatorSelection: {
            userVerification: "required",
            residentKey: "discouraged",
          },
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -257 },
          ],
          attestation: "none",
        },
      });
  return pass.toJSON();
}
async function passkey(data) {
  const credential = await credentialFor(data);
  if (active) send(JSON.stringify({ credential }));
}

async function verifiedRequest(message) {
  const connection = socket;
  const result = await rpc(message);
  if (!result?.challenge || !["approve", "configure"].includes(message.op))
    return result;
  try {
    const credential = await credentialFor(result);
    if (connection !== socket || phase !== "chat")
      return { error: "Connection changed. Review the action again." };
    return rpc({ ...message, credential });
  } catch {
    return {
      error: "Verification cancelled or unavailable. No change was made.",
    };
  }
}
function forgetButton() {
  return button("Forget this desktop", async () => {
    if (confirm("Forget this pairing? You’ll need to scan a new code.")) {
      await store(null);
      reload();
    }
  });
}

function chooseAccess(data) {
  phase = "choose";
  const authenticate = () => {
    if (phase !== "choose") return;
    if (pair && saved && !confirm("Replace the saved desktop on this device?"))
      return;
    phase = pair ? "compare" : "unlock";
    passkey(data).catch(() => {
      if (!active) return;
      chooseAccess(data);
      main.append(
        node("small", "Passkey unavailable or cancelled. You can try again."),
      );
    });
    gate("Waiting for your passkey…", "Follow the prompt on this device.");
  };
  if (!pair) {
    gate(
      "Unlock Wavefunction",
      "Use your passkey to open your chats.",
      button("Unlock", authenticate, "primary"),
      forgetButton(),
    );
  } else if (data.once) {
    gate(
      "Pair this device",
      "",
      button("Remember this device", authenticate, "primary"),
      node("small", "Use a passkey next time."),
      button("Connect once", () => {
        if (phase !== "choose") return;
        phase = "compare";
        once = true;
        send(JSON.stringify({ once: true }));
        gate("Connecting…", "Look for a matching code on your computer.");
      }),
      node("small", "No passkey. Ends when you close this page."),
    );
  } else {
    // Desktops built before one-time access still require a passkey.
    gate(
      "Pair this device",
      "This desktop version requires a passkey to reconnect.",
      button("Create passkey", authenticate, "primary"),
    );
  }
}

function openChats() {
  if (!active) return;
  phase = "chat";
  sequence = 0;
  lastExchange = Date.now();
  if (reconnecting) {
    reconnecting = false;
    ui.refresh();
    return;
  }
  main.className = "";
  const exit = () =>
    finish(
      once ? "Disconnected" : "Remote locked",
      once
        ? "Scan a new code to connect again."
        : "Your tasks can keep running on the desktop.",
    );
  for (const event of ["pointerdown", "keydown", "wheel"])
    window.addEventListener(event, resetTimer, {
      passive: true,
      capture: true,
    });
  resetTimer();
  // Projects and Changes do not poll. Stay within the desktop read timeout
  // (12 s for a guest, 120 s for a saved device) without extending idle time.
  heartbeat = setInterval(checkConnection, guestUntil ? 4000 : 30000);
  ui = workspace(main, verifiedRequest, once, exit);
}

async function receive(data, ws) {
  if (ws !== socket || !active) return;
  if (data.closed) {
    socket.close();
    return finish();
  }
  if (phase === "proof") {
    const input = (role) => utf8("wavefunction/v1/" + role + "/" + binding);
    if (
      !(await crypto.subtle.verify(
        "HMAC",
        device.key,
        bytes(data.proof),
        input("desktop"),
      ))
    )
      throw Error();
    const proof = hex(
      await crypto.subtle.sign("HMAC", device.key, input("browser")),
    );
    if (ws !== socket || !active) return;
    phase = "verify";
    send(JSON.stringify({ proof }));
  } else if (
    phase === "verify" &&
    reconnecting &&
    data.resumed &&
    data.unlocked
  ) {
    openChats();
  } else if (
    phase === "verify" &&
    !reconnecting &&
    data.challenge &&
    Boolean(data.credential) !== Boolean(pair)
  ) {
    if ((data.protocol ?? 1) !== 1) {
      return finish(
        "Update required",
        "Update Wavefunction on your computer and reload this page.",
      );
    }
    chooseAccess(data);
  } else if (phase === "compare" && data.compare) {
    phase = "pairing";
    gate(
      "Check this code",
      "If the numbers match, click Codes match on your computer.",
      node("p", data.compare, "output"),
    );
  } else if (phase === "pairing" && once && data.unlocked && !data.paired) {
    if (data.resume) {
      const key = await importKey(data.secret);
      if (!active || ws !== socket) return;
      // Never pass a one-time key to store(). Reloading or closing loses it.
      device = { route: data.resume, pin: device.pin, key };
      guestUntil = Date.now() + 1800000;
    }
    openChats();
  } else if (phase === "pairing" && !once && data.paired) {
    phase = "saving";
    await store({
      route: data.paired,
      pin: device.pin,
      key: await importKey(data.secret),
    });
    saved = true;
    if (data.unlocked) {
      if (socket.readyState !== WebSocket.OPEN) return finish();
      openChats();
    } else {
      active = false;
      socket.close();
      gate(
        "Device paired",
        "Use your passkey to open your chats.",
        button("Continue", reload, "primary"),
      );
    }
  } else if (phase === "unlock" && data.unlocked) {
    openChats();
  } else if (phase === "chat" && settled) {
    const done = settled;
    settled = null;
    done(data);
  } else throw Error();
}
async function connect() {
  const status = node("p", "Connecting to your computer…", "connecting");
  status.setAttribute("role", "status");
  gate("Opening Wavefunction", "Keep the desktop app open.", status);
  const go = new Go();
  const wasm = await WebAssembly.instantiateStreaming(
    fetch("/channel.wasm"),
    go.importObject,
  );
  if (!active) return;
  go.run(wasm.instance);
  joinRelay(status);
}

function joinRelay(status) {
  const epoch = ++attempt;
  phase = "joining";
  const current = () => active && epoch === attempt;
  const deadline = Date.now() + (reconnecting ? 60000 : pair ? 95000 : 12000);
  let delay = 400;
  const timeout = setTimeout(() => {
    if (!current()) return;
    if (reconnecting && (document.hidden || !navigator.onLine))
      return recover();
    finish(
      "Couldn’t connect",
      pair
        ? "Click Add a device on your computer and scan the new code."
        : "Check that Wavefunction is open and Remote Control is on.",
    );
  }, deadline - Date.now());
  function join() {
    if (!current()) return;
    const ws = new WebSocket(
      document.querySelector('meta[name="relay"]').content,
    );
    socket = ws;
    ws.binaryType = "arraybuffer";
    let joined = false,
      waiting;
    function retry() {
      ws.onclose = ws.onmessage = null;
      ws.close();
      if (!current()) return;
      if (status) status.textContent = "Waiting for your computer…";
      if (reconnecting && (document.hidden || !navigator.onLine))
        return recover();
      setTimeout(join, delay);
      delay = Math.min(delay * 2, 3000);
    }
    ws.onopen = () => {
      if (!current()) return ws.close();
      ws.send("join " + device.route);
      waiting = setTimeout(() => {
        if (current() && !joined) retry();
      }, 3000);
    };
    ws.onclose = (event) => {
      clearTimeout(waiting);
      if (!current() || socket !== ws) return;
      if (
        (!joined && (event.code === 4404 || event.code === 1006)) ||
        (reconnecting && phase !== "chat")
      )
        return retry();
      clearTimeout(timeout);
      if (phase !== "saving") recover();
    };
    ws.onmessage = (event) => {
      clearTimeout(waiting);
      if (!current() || socket !== ws) return ws.close();
      if (event.data !== "connected") return finish();
      joined = true;
      window.startChannel(
        device.pin,
        ws,
        (write, hash) => {
          if (!current() || socket !== ws) return;
          send = write;
          binding = hash;
          phase = "proof";
        },
        (msg) => {
          if (!current() || socket !== ws) return;
          receive(JSON.parse(msg), ws)
            .then(() => {
              if (current() && (phase === "chat" || phase === "choose"))
                clearTimeout(timeout);
            })
            .catch(() => {
              if (current())
                finish(
                  "Verification failed",
                  "Check your pairing on the desktop.",
                );
            });
        },
      );
    };
  }
  join();
}

function offerScan(note) {
  const steps = node("ol");
  for (const text of [
    "Open Settings in Wavefunction.",
    "Turn on Remote Control.",
    "Choose Add a device.",
  ])
    steps.append(node("li", text));
  gate(
    "Pair a device",
    "",
    node("h2", "On your computer"),
    steps,
    button("Scan QR code", scanInvitation, "primary"),
    ...(note ? [node("small", note)] : []),
  );
}

async function scanInvitation() {
  const controller = new AbortController();
  const video = node("video");
  video.playsInline = true;
  video.muted = true;
  function cancel() {
    controller.abort();
    if (active) offerScan();
  }
  gate(
    "Scan QR code",
    "Point the camera at your computer’s code.",
    video,
    button("Cancel", cancel),
  );
  document.addEventListener("visibilitychange", cancel, { once: true });
  try {
    const text = await scan(video, controller.signal);
    if (!active || controller.signal.aborted) return;
    const prefix = location.origin + "/";
    // Never navigate to scanned URLs. Accept only this desktop invitation format.
    pair =
      text?.startsWith(prefix) &&
      invitationFormat.exec(text.slice(prefix.length));
    if (!pair) return offerScan("Use a Wavefunction code from this desktop.");
  } catch {
    if (active && !controller.signal.aborted)
      offerScan("Allow camera access on this device and try again.");
    return;
  } finally {
    document.removeEventListener("visibilitychange", cancel);
  }
  boot().catch(() =>
    finish("Couldn’t connect", "Scan a new code to try again."),
  );
}

async function boot() {
  if (invitation && !pair)
    return finish("Invalid invitation", "Scan a new QR code on the desktop.");
  // Storage is optional when connecting just once.
  const stored = pair ? await store().catch(() => null) : await store();
  saved = Boolean(stored);
  if (pair) {
    device = { route: pair[1], pin: pair[2], key: await importKey(pair[3]) };
    return connect();
  }
  if (stored) {
    device = stored;
    return connect();
  }
  offerScan();
}
function foreground() {
  if (!ui || document.hidden || !active) return;
  checkConnection();
  if (active && phase === "chat") ui.refresh();
}
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) finish();
});
window.addEventListener("pageshow", foreground);
window.addEventListener("online", foreground);
document.addEventListener("visibilitychange", foreground);
// A scanner can reuse the open tab. A fragment change alone won't run boot again.
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#pair=")) location.reload();
});
boot().catch(() =>
  finish(
    "Couldn’t open Remote",
    "Use a current browser with passkeys and site storage enabled.",
  ),
);
