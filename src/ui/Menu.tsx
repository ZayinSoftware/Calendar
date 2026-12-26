import { IconButton } from "@ekklesia/ui";
import { EllipsisVertical } from "lucide-react";
import { type KeyboardEvent, type ReactElement, useEffect, useRef, useState } from "react";

export interface MenuItem {
  readonly label: string;
  readonly onSelect: () => void;
}

const itemsOf = (list: HTMLElement | null): HTMLElement[] => [
  ...(list?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []),
];

/**
 * The less common actions, behind ⋮. A menu button in the WAI-ARIA pattern: opening it moves to the first
 * action, the arrow keys move between them, and Escape closes it and returns to the button.
 */
export function Menu(props: {
  readonly disabled?: boolean;
  readonly items: readonly MenuItem[];
  readonly size?: "md" | "sm";
}): ReactElement | undefined {
  const [isOpen, setIsOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    itemsOf(list.current)[0]?.focus();
    const onPointerDown = (press: PointerEvent) => {
      if (wrapper.current !== null && !press.composedPath().includes(wrapper.current)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [isOpen]);

  const close = () => {
    setIsOpen(false);
    button.current?.focus();
  };

  const onKeyDown = (press: KeyboardEvent) => {
    const items = itemsOf(list.current);
    const at = items.indexOf(press.target as HTMLElement);
    const next = {
      ArrowDown: (at + 1) % items.length,
      ArrowUp: (at - 1 + items.length) % items.length,
      End: items.length - 1,
      Home: 0,
    }[press.key];
    if (next !== undefined) {
      press.preventDefault();
      items[next]?.focus();
    } else if (press.key === "Escape") {
      press.stopPropagation();
      close();
    } else if (press.key === "Tab") {
      setIsOpen(false);
    }
  };

  if (props.items.length === 0) {
    return undefined;
  }
  return (
    <div className="calendar-menu" ref={wrapper}>
      <IconButton
        aria-expanded={isOpen}
        aria-haspopup="menu"
        disabled={props.disabled}
        label="More"
        onClick={() => setIsOpen(!isOpen)}
        ref={button}
        size={props.size ?? "md"}
        variant="quiet"
      >
        <EllipsisVertical aria-hidden="true" size={props.size === "sm" ? 16 : 20} />
      </IconButton>
      {isOpen ? (
        <div
          aria-label="More"
          className="calendar-menu__list"
          onKeyDown={onKeyDown}
          ref={list}
          role="menu"
        >
          {props.items.map((item) => (
            <button
              className="calendar-menu__item ek-focusable"
              key={item.label}
              onClick={() => {
                close();
                item.onSelect();
              }}
              role="menuitem"
              tabIndex={-1}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : undefined}
    </div>
  );
}
