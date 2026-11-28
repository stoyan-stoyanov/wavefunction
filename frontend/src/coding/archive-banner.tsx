import { Button } from "@/components/ui/button";
import { useCoding } from "./store";

/** Above the composer of an archived chat, with the way back. */
export function ArchiveBanner({ threadId }: { threadId: string }) {
  return (
    <div className="archive-banner">
      This chat is archived.
      <Button
        size="xs"
        variant="outline"
        onClick={() =>
          void useCoding
            .getState()
            .patch(threadId, { archived: false })
            .catch(() => undefined)
        }
      >
        Restore
      </Button>
    </div>
  );
}
