import { useMemo } from "react";
import { ShownImages } from "./file-links";
import { CodingMarkdown } from "./markdown";
import type { runTranscript } from "./run-transcript";

/** A reply in a turn. Below its text, it doesn't show again the images the turn's image tools
 * already showed, such as one it links by name. */
export function RunReply({
  turn,
  text,
  streaming,
}: {
  turn: ReturnType<typeof runTranscript>;
  text: string;
  streaming: boolean;
}) {
  const paths = turn
    .flatMap((item) => (item.kind === "images" ? item.images : []))
    .flatMap((image) => ("path" in image ? [image.path] : []))
    .join("\n");
  // Kept stable while the turn streams, so only a new image updates the reply's previews.
  const shown = useMemo(() => (paths ? paths.split("\n") : []), [paths]);
  return (
    <ShownImages.Provider value={shown}>
      <CodingMarkdown streaming={streaming}>{text}</CodingMarkdown>
    </ShownImages.Provider>
  );
}
