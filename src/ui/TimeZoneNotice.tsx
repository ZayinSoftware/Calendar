import { InlineNotice } from "@ekklesia/ui";
import type { ReactElement } from "react";
import type { Church } from "../shared/api.js";

/** Said on every page while the setting names no time zone, because "today" may be off by a day. */
export function TimeZoneNotice({ church }: { readonly church: Church }): ReactElement | undefined {
  return church.timezoneKnown ? undefined : (
    <InlineNotice tone="warning" title="Check the time zone in Calendar's settings">
      It isn't one Calendar knows, so today's date may be wrong.
    </InlineNotice>
  );
}
