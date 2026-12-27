import { Button, InlineNotice } from "@ekklesia/ui";
import type { ReactElement } from "react";

/** Said with what is still on screen, once asking the server for it again has failed. */
export function RetryNotice(props: {
  readonly children?: string;
  readonly onRetry: () => void;
}): ReactElement {
  return (
    <InlineNotice tone="warning">
      {props.children ?? "This may be out of date."}
      <span className="calendar-choices">
        <Button onClick={props.onRetry} size="sm">
          Try again
        </Button>
      </span>
    </InlineNotice>
  );
}
