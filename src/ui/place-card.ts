/** The part of a `DOMRect` that placing needs. */
export interface Box {
  readonly bottom: number;
  readonly height: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly width: number;
}

const GAP = 8;

const within = (value: number, least: number, most: number): number =>
  Math.max(least, Math.min(value, most));

/**
 * Where an event's card opens, inside the month's frame: beside the event, on the side with room for
 * it, or below when an event is so wide that neither side has any. It stays in the frame and, when it
 * can, in the part of it that is on screen.
 */
export function placeCard(
  event: Box,
  card: Pick<Box, "height" | "width">,
  frame: Box,
  windowHeight: number,
): { readonly left: number; readonly top: number } {
  const right = event.right + GAP;
  const left = event.left - GAP - card.width;
  const isBeside = right + card.width <= frame.right || left >= frame.left;
  const wantedLeft = right + card.width <= frame.right ? right : left;
  const wantedTop = isBeside ? event.top - GAP : event.bottom + GAP;

  const highest = Math.max(frame.top, GAP);
  const lowest = Math.max(highest, Math.min(frame.bottom, windowHeight - GAP) - card.height);
  return {
    left:
      (isBeside ? wantedLeft : within(event.left, frame.left, frame.right - card.width)) -
      frame.left,
    top: within(wantedTop, highest, lowest) - frame.top,
  };
}
