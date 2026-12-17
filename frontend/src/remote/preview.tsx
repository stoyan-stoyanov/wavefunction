import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Expand, Share, X } from "lucide-react";

const PDF = lazy(() => import("../coding/pdf-viewer"));

const mime: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  gif: "image/gif",
  bmp: "image/bmp",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
};
function extension(name: string) {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

function Visual({ format, source }: { format: string; source: string }) {
  const sent = useRef(false);
  return (
    <iframe
      title="Visual preview"
      sandbox="allow-scripts"
      src="/preview.html"
      loading="lazy"
      onLoad={(event) => {
        // A sandboxed document has an opaque origin. Only send to this
        // frame on its initial load, never after a navigation.
        if (sent.current) return;
        sent.current = true;
        event.currentTarget.contentWindow?.postMessage({ format, source }, "*");
      }}
    />
  );
}

function formatFor(ext: string) {
  if (["html", "htm"].includes(ext)) return "html";
  if (["mermaid", "mmd"].includes(ext)) return "mermaid";
  if (ext === "svg") return "svg";
}

function Content({ file }: { file: File }) {
  const media = useCallback(
    (element: HTMLImageElement | HTMLMediaElement | null) => {
      if (!element) return;
      const src = URL.createObjectURL(file);
      element.src = src;
      return () => URL.revokeObjectURL(src);
    },
    [file],
  );
  const [text, setText] = useState("");
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => file.arrayBuffer(), [file]);
  const ext = extension(file.name);
  const format = formatFor(ext);
  const readable =
    file.size <= 2 * 1024 * 1024 &&
    (format ||
      /^(txt|md|csv|json|xml|log|tsx?|jsx?|css|py|yaml|yml|toml|sh|rs|go|swift|sql|diff)$/.test(ext));
  useEffect(() => {
    if (readable) {
      let disposed = false;
      void file.text().then(
        (value) => {
          if (!disposed) setText(value);
        },
        () => {
          if (!disposed) setFailed(true);
        },
      );
      return () => {
        disposed = true;
      };
    }
  }, [file, readable]);
  if (!failed) {
    if (file.type === "application/pdf")
      return (
        <Suspense fallback={<p>Opening PDF…</p>}>
          <PDF name={file.name} load={load} />
        </Suspense>
      );
    if (readable) return format ? text && <Visual format={format} source={text} /> : <pre>{text}</pre>;
    if (file.type.startsWith("image/"))
      return <img ref={media} onError={() => setFailed(true)} alt={file.name} />;
    if (file.type.startsWith("video/"))
      return <video controls ref={media} onError={() => setFailed(true)} playsInline />;
    if (file.type.startsWith("audio/")) return <audio controls ref={media} onError={() => setFailed(true)} />;
  }
  return <p>Preview unavailable. Save the original to open it on your device.</p>;
}

function download(file: File) {
  // Keep active formats like HTML and SVG out of the app's origin.
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([file], { type: "application/octet-stream" }));
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function PreviewSheet({
  name,
  original,
  thumbnail,
  failed,
  close,
}: {
  name: string;
  original?: Blob;
  thumbnail?: string;
  failed?: boolean;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [shareFailed, setShareFailed] = useState(false);
  const file = useMemo(
    () =>
      original && new File([original], name, { type: mime[extension(name)] ?? "application/octet-stream" }),
    [original, name],
  );
  useEffect(() => {
    const view = dialog.current!;
    view.showModal();
    return () => view.close();
  }, []);
  async function share() {
    if (!file) return;
    try {
      await navigator.share({ files: [file] });
    } catch (error) {
      if ((error as Error).name !== "AbortError") setShareFailed(true);
    }
  }
  return (
    <dialog className="artifact-sheet" aria-label={name} ref={dialog} onClose={close}>
      <header>
        <h2 className="truncate">{name}</h2>
        {file && navigator.canShare?.({ files: [file] }) && (
          <button className="icon-button" aria-label="Share" onClick={() => void share()}>
            <Share size={19} />
          </button>
        )}
        {file && (
          <button className="icon-button" aria-label={"Download " + name} onClick={() => download(file)}>
            <Download size={19} />
          </button>
        )}
        <button aria-label="Close preview" className="icon-button" onClick={close}>
          <X size={20} />
        </button>
      </header>
      {shareFailed && <p role="alert">Couldn’t share. Try Download instead.</p>}
      <div className="artifact-content">
        {file ? (
          <Content file={file} />
        ) : failed ? (
          <p role="alert">Couldn’t open the file. Refresh the chat and try again.</p>
        ) : (
          <>
            {thumbnail && <img alt={name} src={thumbnail} />}
            <span role="status">Loading original…</span>
          </>
        )}
      </div>
    </dialog>
  );
}

export function VisualBlock({
  code,
  language,
  isIncomplete,
}: {
  code: string;
  language: string;
  isIncomplete: boolean;
}) {
  const [open, setOpen] = useState(false);
  const format = formatFor(language);
  const name = format === "mermaid" ? "Diagram.mmd" : "Preview." + language;
  const original = useMemo(() => new Blob([code]), [code]);
  if (!format || isIncomplete)
    return (
      <pre>
        <code>{code}</code>
      </pre>
    );
  return (
    <div className="visual-block">
      <Visual key={code} format={format} source={code} />
      <button aria-label={"Expand " + name} onClick={() => setOpen(true)}>
        <Expand size={18} />
      </button>
      <details>
        <summary>View source</summary>
        <pre>
          <code>{code}</code>
        </pre>
      </details>
      {open && <PreviewSheet name={name} original={original} close={() => setOpen(false)} />}
    </div>
  );
}
