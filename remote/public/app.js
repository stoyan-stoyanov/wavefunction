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
    () => finish("Remote locked", "Unlock again to continue."),
    300000,
  );
}
function finish(
  title = "Disconnected",
  body = "Check that Wavefunction is open and your browser is still paired.",
) {
  if (!active) return;
  active = false;
  clearTimeout(timer);
  socket?.close();
  lock.hidden = true;
  if (settled) settled({ error: "Disconnected" });
  gate(title, body, button("Return to Remote", reload, "primary"));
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
            name: "Paired browser",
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
async function receive(data) {
  if (!active) return;
  if (data.closed) return finish();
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
    phase = pair ? "compare" : "unlock";
    const btn = button(
      pair ? "Create passkey" : "Unlock",
      () => {
        btn.disabled = true;
        passkey(data).catch(() =>
          finish(
            "Unlock cancelled",
            "Allow your browser to use a passkey and try again.",
          ),
        );
      },
      "primary",
    );
    gate(
      pair ? "Pair this browser" : "Unlock Wavefunction",
      pair
        ? "Use a passkey to verify your identity when you connect. No Wavefunction account is needed."
        : "Verify your identity to open the chats you shared.",
      btn,
    );
  } else if (phase === "compare" && data.compare) {
    phase = "pairing";
    gate(
      "Check this code",
      "Confirm only if Wavefunction shows the same code on your computer.",
      node("p", data.compare, "output"),
    );
  } else if (phase === "pairing" && data.paired) {
    phase = "saving";
    await store({
      route: data.paired,
      pin: device.pin,
      key: await importKey(data.secret),
    });
    active = false;
    socket.close();
    gate(
      "Browser paired",
      "Bookmark this page to return from anywhere. Keep Wavefunction running on your computer.",
      button("Connect", reload, "primary"),
    );
  } else if (phase === "unlock" && data.unlocked) {
    phase = "chat";
    main.className = "";
    lock.hidden = false;
    lock.onclick = () =>
      finish("Remote locked", "Your tasks can keep running on the desktop.");
    for (const event of ["pointerdown", "keydown", "scroll"])
      window.addEventListener(event, resetTimer, { passive: true });
    resetTimer();
    workspace(main, rpc, () => active).catch(() => finish());
  } else if (phase === "chat" && settled) {
    const done = settled;
    settled = null;
    done(data);
  } else throw Error();
}
async function connect() {
  gate("Connecting…", "Opening an encrypted connection to your computer.");
  const go = new Go();
  const wasm = await WebAssembly.instantiateStreaming(
    fetch("/channel.wasm"),
    go.importObject,
  );
  go.run(wasm.instance);
  socket = new WebSocket(document.querySelector('meta[name="relay"]').content);
  socket.binaryType = "arraybuffer";
  socket.onopen = () => socket.send("join " + device.route);
  socket.onclose = () => {
    if (phase !== "saving") finish();
  };
  socket.onmessage = (event) => {
    if (event.data !== "connected") return finish();
    window.startChannel(
      device.pin,
      socket,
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
async function boot() {
  const stored = await store();
  if (invitation && !pair)
    return finish("Invalid invitation", "Scan a new QR code on the desktop.");
  if (pair) {
    device = { route: pair[1], pin: pair[2], key: await importKey(pair[3]) };
    if (stored)
      return gate(
        "Replace pairing?",
        "Pairing replaces this browser’s saved connection. You can revoke the previous device on its desktop.",
        button(
          "Continue pairing",
          () => connect().catch(() => finish()),
          "primary",
        ),
        button("Cancel", reload),
      );
    return connect();
  }
  if (stored) {
    device = stored;
    return gate(
      "Your desktop is paired",
      "Connect to view your shared chats and check on work in progress.",
      button(
        "Connect to Wavefunction",
        () => connect().catch(() => finish()),
        "primary",
      ),
      button("Forget this desktop", async () => {
        if (confirm("Forget this pairing? You’ll need to scan a new code.")) {
          await store(null);
          reload();
        }
      }),
    );
  }
  const steps = node("ol");
  for (const text of [
    "Open Wavefunction on your computer and go to Settings → Remote Control.",
    "Select the chats to share and choose Pair browser.",
    "Scan the QR code with your phone’s camera, then confirm the matching code on the desktop.",
  ])
    steps.append(node("li", text));
  gate(
    "Pair your desktop",
    "Follow your coding tasks from this browser, even when you’re away from your computer.",
    steps,
    node(
      "small",
      "Experimental · Requires a desktop build with Remote Control.",
    ),
  );
}
window.addEventListener("pagehide", () => finish());
boot().catch(() =>
  finish(
    "Couldn’t open Remote",
    "Use a current browser with passkeys and site storage enabled.",
  ),
);
