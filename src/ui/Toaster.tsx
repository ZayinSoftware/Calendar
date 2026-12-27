import { Button, Toast } from "@ekklesia/ui";
import { type ReactElement, useEffect, useState } from "react";

/** One thing that just happened, and the way to take it back when there is one. */
export interface Notice {
  readonly title: string;
  readonly isProblem?: boolean;
  readonly undo?: () => void;
}

const SHOWN_MS = 4_000;
/** Long enough to read it, find the button, and get there with the keyboard. */
const UNDO_MS = 15_000;

/**
 * Says what just happened, over the page. The shared toasts carry no button, so an Undo needs this one.
 * It waits while it is pointed at or focused, and a problem stays until it is dismissed.
 */
export function Toaster(props: {
  readonly notice: Notice | undefined;
  readonly onDone: () => void;
}): ReactElement {
  const { notice, onDone } = props;
  const [isHeld, setIsHeld] = useState(false);

  useEffect(() => {
    if (notice === undefined) {
      setIsHeld(false);
    } else if (!isHeld && notice.isProblem !== true) {
      const timer = setTimeout(onDone, notice.undo === undefined ? SHOWN_MS : UNDO_MS);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [isHeld, notice, onDone]);

  return (
    <section
      aria-label="Notifications"
      className="ek-toast-region"
      onBlur={() => setIsHeld(false)}
      onFocus={() => setIsHeld(true)}
      onMouseEnter={() => setIsHeld(true)}
      onMouseLeave={() => setIsHeld(false)}
    >
      <div className="ek-toast-region__list" role="status">
        {notice === undefined ? undefined : (
          <Toast
            announce={false}
            onDismiss={onDone}
            title={notice.title}
            tone={notice.isProblem === true ? "danger" : "success"}
          >
            {notice.undo === undefined ? undefined : (
              <Button
                onClick={() => {
                  onDone();
                  notice.undo?.();
                }}
                size="sm"
              >
                Undo
              </Button>
            )}
          </Toast>
        )}
      </div>
    </section>
  );
}
