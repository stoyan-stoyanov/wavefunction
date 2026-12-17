import { useEffect, useRef, useState } from "react";
import { Download, Share, SquarePlus, X } from "lucide-react";
import { installMenu, inApp } from "../lib/platform";

type InstallPrompt = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

// Chromium may offer installation while the pairing screen is still open.
let offer: InstallPrompt | undefined;
let installed = false;
const standalone = window.matchMedia("(display-mode: standalone)");
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  offer = event as InstallPrompt;
});
window.addEventListener("appinstalled", () => {
  installed = true;
  offer = undefined;
});

function instructions() {
  const menu = installMenu();
  if (menu === "share")
    return (
      <>
        <li>
          Tap <Share /> <strong>Share</strong> in Safari.
        </li>
        <li>
          Choose <SquarePlus /> <strong>Add to Home Screen</strong>.
        </li>
        <li>
          Keep <strong>Open as Web App</strong> on and tap <strong>Add</strong>.
        </li>
      </>
    );
  if (menu === "android")
    return (
      <li>
        Open the browser menu and choose <strong>Add to Home screen</strong> or <strong>Install app</strong>.
      </li>
    );
  if (menu === "dock")
    return (
      <li>
        In Safari, choose <strong>File → Add to Dock</strong>, then click <strong>Add</strong>.
      </li>
    );
  return (
    <li>
      In Chrome or Edge, choose <strong>Install Wavefunction Remote</strong> from the address bar or browser
      menu.
    </li>
  );
}

export function InstallBanner() {
  const [hidden, setHidden] = useState(() => installed || inApp());
  const help = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    function hide() {
      setHidden(true);
    }
    function changed() {
      if (inApp()) hide();
    }
    window.addEventListener("appinstalled", hide);
    standalone.addEventListener("change", changed);
    return () => {
      window.removeEventListener("appinstalled", hide);
      standalone.removeEventListener("change", changed);
    };
  }, []);
  if (hidden) return null;
  async function install() {
    const prompt = offer;
    if (prompt) {
      offer = undefined;
      try {
        await prompt.prompt();
        if ((await prompt.userChoice).outcome === "accepted") setHidden(true);
        return;
      } catch {
        // A browser can withdraw its offer while the page is in the background.
      }
    }
    help.current?.showModal();
  }
  const menu = installMenu();
  const destination =
    menu === "share" || menu === "android" ? "Home Screen" : menu === "dock" ? "Dock" : "desktop";
  return (
    <div className="install-banner">
      <p className="install-title">Our native app is coming soon</p>
      <p>For now, add the web app to your {destination}.</p>
      <button className="install-action" onClick={() => void install()}>
        <Download size={17} />
        Install Wavefunction
      </button>
      <button className="icon-button" aria-label="Dismiss install banner" onClick={() => setHidden(true)}>
        <X size={16} />
      </button>
      <dialog className="install-help" ref={help} aria-labelledby="install-title">
        <button className="icon-button" aria-label="Close instructions" onClick={() => help.current?.close()}>
          <X size={18} />
        </button>
        <img width="54" height="54" alt="" src="/apple-touch-icon.png" />
        <h2 id="install-title">Install Wavefunction</h2>
        <ol>{instructions()}</ol>
        <p>If the app asks you to pair, scan a new code from Remote Control on your computer.</p>
      </dialog>
    </div>
  );
}
