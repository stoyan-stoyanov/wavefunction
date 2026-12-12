import { workspace } from "./workspace.js";

const invitation = location.hash;
history.replaceState(null, "", "/");
const pair = /^#pair=([a-f0-9]{64})\.([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(
  invitation,
);
const main = document.querySelector("main");
const lock = document.querySelector("#lock");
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
    node("p", body, "muted"),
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
  clearTimeout(timer);
  timer = setTimeout(
    () =>
      once
        ? finish("Disconnected", "Scan a new code to connect again.")
        : finish("Remote locked", "Unlock again to continue."),
    300000,
  );
}
function finish(
  title = "Disconnected",
  body = "Check that Wavefunction is open and Remote Control is on.",
) {
  if (!active) return;
  active = false;
  clearTimeout(timer);
  // Clear the screen immediately. Give the encrypted close notice time to
  // reach the desktop even when the proxy delays WebSocket close frames.
  if (phase === "chat" && socket?.readyState === WebSocket.OPEN) {
    send(JSON.stringify({ op: "disconnect", id: ++sequence }));
    setTimeout(() => socket.close(), 1500);
  } else socket?.close();
  lock.hidden = true;
  if (settled) settled({ error: "Disconnected" });
  gate(title, body, button("Return to Remote", reload, "primary"));
  if (saved) main.append(forgetButton());
}

function rpc(message) {
  return new Promise((resolve, reject) => {
    if (!active || settled || socket.readyState !== 1)
      return reject(Error("Connection busy"));
    const deadline = setTimeout(() => finish(), 15000);
    settled = (result) => {
      clearTimeout(deadline);
      resolve(result);
    };
    send(JSON.stringify({ ...message, id: ++sequence }));
  });
}
async function passkey(data) {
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
  if (active) send(JSON.stringify({ credential: pass.toJSON() }));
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
      "Choose how you want to connect.",
      button("Remember this device", authenticate, "primary"),
      node("small", "Create a passkey to reconnect later without scanning."),
      button("Connect once", () => {
        if (phase !== "choose") return;
        phase = "compare";
        once = true;
        send(JSON.stringify({ once: true }));
        gate("Connecting…", "Look for a matching code on your computer.");
      }),
      node("small", "No passkey. Closing this page ends the session."),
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
  main.className = "";
  lock.hidden = false;
  lock.textContent = once ? "Disconnect" : "Lock";
  lock.onclick = () =>
    finish(
      once ? "Disconnected" : "Remote locked",
      once
        ? "Scan a new code to connect again."
        : "Your tasks can keep running on the desktop.",
    );
  for (const event of ["pointerdown", "keydown", "scroll"])
    window.addEventListener(event, resetTimer, { passive: true });
  resetTimer();
  workspace(main, rpc, () => active).catch(() => finish());
}

async function receive(data) {
  if (data.closed) {
    socket.close();
    return finish();
  }
  if (!active) return;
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
    phase = "verify";
    send(JSON.stringify({ proof }));
  } else if (
    phase === "verify" &&
    data.challenge &&
    Boolean(data.credential) !== Boolean(pair)
  ) {
    chooseAccess(data);
  } else if (phase === "compare" && data.compare) {
    phase = "pairing";
    gate(
      "Check this code",
      "If the numbers match, click Codes match on your computer.",
      node("p", data.compare, "output"),
    );
  } else if (phase === "pairing" && once && data.unlocked && !data.paired) {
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
  // The QR is available before a cold relay has registered the listener.
  // Retry the rendezvous only. Never replay an authenticated action.
  const deadline = Date.now() + (pair ? 95000 : 12000);
  let delay = 500;
  const timeout = setTimeout(
    () =>
      finish(
        "Couldn’t connect",
        pair
          ? "Click Add a device on your computer and scan the new code."
          : "Check that Wavefunction is open and Remote Control is on.",
      ),
    deadline - Date.now(),
  );
  function join() {
    if (!active) return;
    const ws = new WebSocket(
      document.querySelector('meta[name="relay"]').content,
    );
    socket = ws;
    ws.binaryType = "arraybuffer";
    let joined = false,
      waiting;
    function retry() {
      // Proxies can delay a missing-listener close when the desktop is
      // reopening its route after Lock. Only retry before a peer is matched.
      ws.onclose = ws.onmessage = null;
      ws.close();
      status.textContent = "Waiting for your computer…";
      setTimeout(join, delay);
      delay = Math.min(delay * 2, 3000);
    }
    ws.onopen = () => {
      ws.send("join " + device.route);
      waiting = setTimeout(() => {
        if (active && !joined && Date.now() < deadline) retry();
      }, 3000);
    };
    ws.onclose = (event) => {
      clearTimeout(waiting);
      if (!active) return;
      if (
        !joined &&
        (event.code === 4404 || event.code === 1006) &&
        Date.now() < deadline
      )
        return retry();
      clearTimeout(timeout);
      if (phase !== "saving") finish();
    };
    ws.onmessage = (event) => {
      clearTimeout(waiting);
      if (event.data !== "connected") return finish();
      joined = true;
      clearTimeout(timeout);
      window.startChannel(
        device.pin,
        ws,
        (write, hash) => {
          send = write;
          binding = hash;
          phase = "proof";
        },
        (msg) => {
          receive(JSON.parse(msg)).catch(() =>
            finish("Verification failed", "Check your pairing on the desktop."),
          );
        },
      );
    };
  }
  join();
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
  const steps = node("ol");
  for (const text of [
    "Open Wavefunction on your computer and go to Settings → Remote Control.",
    "Turn on Remote Control and click Add a device.",
    "Scan with your phone, choose Connect once or Remember this device, then confirm the matching code on your computer.",
  ])
    steps.append(node("li", text));
  gate(
    "Pair a device",
    "Open your Wavefunction chats on this device.",
    steps,
    node(
      "small",
      "Experimental · Requires a desktop build with Remote Control.",
    ),
  );
}
window.addEventListener("pagehide", () => finish());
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
