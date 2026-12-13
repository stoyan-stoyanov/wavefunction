import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Expand, Monitor } from "lucide-react";
import { PreviewSheet } from "./preview";
import type { Request } from "./workspace";

export type ChatFile = { id: string; name: string; size: number; web?: boolean };
type Source = { request: Request; thread: string; scope: string; file: ChatFile };
type Part = { data: string; total?: number };

function bytes(data: string) {
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}

// Only request thumbnails in sight. Keep the last frame while its replacement
// loads, including when Computer Use changes between a pill and a live view.
function useThumbnail({ request, thread, scope, file }: Source, enabled: boolean) {
  const box = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled || !box.current) return;
    let disposed = false;
    async function read() {
      const part = await request<Part>({
        op: "file",
        thread,
        scope,
        file: file.id,
        offset: 0,
        preview: true,
      });
      if (disposed) return;
      setFailed(!part);
      if (part) setSrc(URL.createObjectURL(new Blob([bytes(part.data)], { type: "image/jpeg" })));
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        observer.disconnect();
        void read();
      }
    });
    observer.observe(box.current);
    return () => {
      disposed = true;
      observer.disconnect();
    };
  }, [request, thread, scope, file.id, retry, enabled]);
  useEffect(
    () => () => {
      if (src) URL.revokeObjectURL(src);
    },
    [src],
  );
  return { box, src, failed, reload: () => setRetry((n) => n + 1) };
}

export function Computer({ active, ...source }: Source & { active: boolean }) {
  const [override, setOverride] = useState<{ active: boolean; expanded: boolean }>();
  const expanded = override?.active === active ? override.expanded : active;
  const { box, src, failed, reload } = useThumbnail(source, true);
  return (
    <div ref={box} className="remote-computer" data-expanded={expanded}>
      <button aria-expanded={expanded} onClick={() => setOverride({ active, expanded: !expanded })}>
        {!expanded && src ? (
          <img alt="" className="frame-icon" draggable={false} src={src} />
        ) : (
          <Monitor size={18} />
        )}
        <span className="truncate">Computer Use</span>
        {active && <span className="live-dot" aria-label="Live" />}
        {expanded ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
      </button>
      {expanded && (
        <div className="remote-preview">
          {failed ? (
            <button onClick={reload}>Reload preview</button>
          ) : src ? (
            <img src={src} decoding="async" draggable={false} alt="Computer screen" />
          ) : (
            "Loading preview…"
          )}
        </div>
      )}
    </div>
  );
}

const limit = 25 * 1024 * 1024;
type Originals = Map<string, Blob>;
function remember(cache: Originals, key: string, original: Blob) {
  cache.delete(key);
  cache.set(key, original);
  let size = 0;
  for (const blob of cache.values()) size += blob.size;
  for (const [id, blob] of cache) {
    if (size <= 48 * 1024 * 1024 && cache.size <= 6) break;
    size -= blob.size;
    cache.delete(id);
  }
}
async function readOriginal({ thread, scope, file, request }: Source, signal: AbortSignal) {
  const parts: BlobPart[] = [];
  let size = file.size,
    offset = 0;
  do {
    const part = await request<Part>({ op: "file", thread, scope, file: file.id, offset, preview: false });
    if (!part || signal.aborted) return;
    if (file.web && !offset) size = part.total ?? -1;
    const chunk = bytes(part.data);
    if (
      !Number.isSafeInteger(size) ||
      size > limit ||
      offset + chunk.length > size ||
      (!chunk.length && size)
    )
      return;
    parts.push(chunk);
    offset += chunk.length;
  } while (offset < size);
  return new Blob(parts);
}

type AttachmentProps = Source & { cache: Originals };
function Original({
  cache,
  file,
  request,
  thread,
  scope,
  thumbnail,
  close,
}: AttachmentProps & { thumbnail: string; close: () => void }) {
  const { id, name, size, web } = file;
  const key = scope + "/" + id;
  const [original, setOriginal] = useState(() => cache.get(key));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (original) {
      remember(cache, key, original);
      return;
    }
    const controller = new AbortController();
    void readOriginal({ request, thread, scope, file: { id, name, size, web } }, controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        if (blob) setOriginal(blob);
        else setFailed(true);
      },
    );
    return () => controller.abort();
  }, [cache, key, scope, thread, id, name, size, web, request, original]);
  return (
    <PreviewSheet name={file.name} original={original} failed={failed} thumbnail={thumbnail} close={close} />
  );
}

export function Attachment(props: AttachmentProps) {
  const { file } = props;
  const [open, setOpen] = useState(false);
  const { box, src } = useThumbnail(props, /\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(file.name));
  return (
    <div className="remote-attachment" ref={box}>
      {file.size > limit ? (
        <>
          {src && <img src={src} alt={file.name} />}
          <p>{file.name} · Open on desktop</p>
        </>
      ) : (
        <button aria-label={"Preview " + file.name} onClick={() => setOpen(true)}>
          {src && (
            <span className="remote-preview">
              <img src={src} alt="" decoding="async" draggable={false} />
            </span>
          )}
          <span className="artifact-label">
            <span className="truncate">{file.name}</span>
            <Expand size={16} />
          </span>
        </button>
      )}
      {open && <Original {...props} thumbnail={src} close={() => setOpen(false)} />}
    </div>
  );
}
