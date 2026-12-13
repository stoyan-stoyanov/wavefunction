import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Download, Monitor } from "lucide-react";
import type { Request } from "./workspace";

export type ChatFile = { id: string; name: string; size: number; web?: boolean };
type Source = { request: Request; thread: string; scope: string; file: ChatFile };
type Part = { data: string; total?: number };

function bytes(data: string) {
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}

// The desktop returns JPEG previews. Never put a link from the transcript into an image src.
function Preview({ request, thread, scope, file, live = false }: Source & { live?: boolean }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let disposed = false;
    async function read() {
      setFailed(false);
      const part = await request<Part>({
        op: "file",
        thread,
        scope,
        file: file.id,
        offset: 0,
        preview: true,
      });
      if (disposed) return;
      if (!part) return setFailed(true);
      setSrc(URL.createObjectURL(new Blob([bytes(part.data)], { type: "image/jpeg" })));
    }
    // Don't queue every attachment ahead of chat updates on the shared connection.
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        void read();
      }
    });
    observer.observe(box.current!);
    return () => {
      disposed = true;
      observer.disconnect();
    };
  }, [request, thread, scope, file.id, retry]);
  useEffect(
    () => () => {
      if (src) URL.revokeObjectURL(src);
    },
    [src],
  );
  return (
    <div className="remote-preview" ref={box}>
      {failed ? (
        <button onClick={() => setRetry((n) => n + 1)}>Reload preview</button>
      ) : src ? (
        <img src={src} decoding="async" draggable={false} alt={live ? "Computer screen" : file.name} />
      ) : (
        "Loading preview…"
      )}
    </div>
  );
}

export function Computer({ active, ...source }: Source & { active: boolean }) {
  const [override, setOverride] = useState<{ active: boolean; expanded: boolean }>();
  const expanded = override?.active === active ? override.expanded : active;
  return (
    <section className="remote-computer" data-expanded={expanded}>
      <button aria-expanded={expanded} onClick={() => setOverride({ active, expanded: !expanded })}>
        <Monitor size={18} />
        <span className="truncate">Computer Use</span>
        {active && <span className="live-dot" aria-label="Live" />}
        {expanded ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
      </button>
      {expanded && <Preview {...source} live />}
    </section>
  );
}

// Files are assembled in this tab, so keep mobile memory bounded.
const limit = 25 * 1024 * 1024;
export function Attachment(source: Source) {
  const { file, request, scope, thread } = source;
  const [status, setStatus] = useState("");
  const view = useRef<HTMLDivElement>(null);
  async function download() {
    const parts: BlobPart[] = [];
    let size = file.size,
      offset = 0;
    do {
      setStatus("Downloading…");
      const part = await request<Part>({ op: "file", thread, scope, file: file.id, offset, preview: false });
      if (!view.current) return;
      if (!part) return setStatus("Try again");
      if (file.web && !offset) size = part.total ?? -1;
      const chunk = bytes(part.data);
      if (size > limit || offset + chunk.length > size || (!chunk.length && size))
        return setStatus("Unavailable");
      parts.push(chunk);
      offset += chunk.length;
    } while (offset < size);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(parts, { type: "application/octet-stream" }));
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setStatus("");
  }
  return (
    <div className="remote-attachment" ref={view}>
      {/\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(file.name) && <Preview {...source} />}
      {file.size > limit ? (
        <p>{file.name} · Open on desktop</p>
      ) : (
        <button
          onClick={() => void download()}
          disabled={status === "Downloading…"}
          aria-label={"Download " + file.name}
        >
          <span className="truncate">{file.name}</span>
          {status || <Download size={17} />}
        </button>
      )}
    </div>
  );
}
