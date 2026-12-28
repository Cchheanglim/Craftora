import { useLayoutEffect, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";
import "./ContextMenu.css";

/** `items`: a sub-menu that opens beside it (pointing at it, or Right arrow), instead of `onClick`. */
/** `shortcut`: its key, at the right; `current`: the one in use (a tool flyout's shown tool); `picture`: a small one instead of an icon. */
export type MenuItem =
  | { label: string; icon?: IconName; onClick?: () => void; danger?: boolean; items?: MenuItem[]; shortcut?: string; current?: boolean; picture?: string }
  | "sep";

/**
 * A menu that just opened, moved up and left by as much as it would run out of the window (a ref callback). `at`: where on
 * screen it should be, for one in a window with see-through glass: that places and cuts it by its own edges, not the
 * screen's, so it's kept inside `area`, that window.
 */
export function keepInside(el: HTMLElement | null, at?: { x: number; y: number }, area?: Element | null) {
  if (!el) return;
  // Measured where it opened (React may call this twice) and without its pop-in, which shrinks it for a moment (it
  // still plays after; once it's over it's left alone, or it would play again).
  const popping = el.getAnimations().length > 0;
  el.style.translate = "";
  if (popping) el.style.animation = "none";
  const r = el.getBoundingClientRect();
  if (popping) el.style.animation = "";
  const { x, y } = at ?? { x: r.left, y: r.top };
  const edge = area?.getBoundingClientRect() ?? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const dx = Math.max(edge.left + 8, Math.min(x, edge.right - 8 - r.width)) - r.left;
  const dy = Math.max(edge.top + 8, Math.min(y, edge.bottom - 8 - r.height)) - r.top;
  el.style.translate = `${Math.round(dx)}px ${Math.round(dy)}px`;
}

/**
 * What had the keyboard before a menu opened gets it back when it closes, unless what was picked took it (Rename's field). Not a
 * button the mouse pressed: Space would press it again instead of playing.
 */
export function useFocusBack(menu: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = menu.current;
    const before = document.querySelector<HTMLElement>(":focus-visible");
    return () => {
      if (before?.isConnected && el?.contains(document.activeElement)) before.focus({ preventScroll: true });
    };
  }, [menu]);
}

/**
 * A right-click menu at (x, y), like the timeline's clip menu: arrows move through it, Escape or a click anywhere
 * else closes it, and picking an item closes it first. `inside`: the open window it belongs to (a modal <dialog> sits
 * above the page, so a menu on the page would be hidden under it).
 */
export function ContextMenu({ x, y, label, items, onClose, inside }: { x: number; y: number; label: string; items: MenuItem[]; onClose: () => void; inside?: Element | null }) {
  const menu = useRef<HTMLDivElement>(null);
  useFocusBack(menu);
  // Only when it opens: done on every redraw (many a second while a video plays), it blinked and the highlight kept
  // jumping back to the first item.
  useLayoutEffect(() => {
    keepInside(menu.current, { x, y }, inside);
    menu.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, [x, y, inside]);
  return createPortal(
    <>
      <div
        className="ctx-menu__catcher"
        onPointerDown={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        ref={menu}
        className="ctx-menu"
        role="menu"
        aria-label={label}
        // From the corner, then moved (`keepInside`): further out it made the window it's in scroll, and measure wrong.
        style={{ left: 0, top: 0 }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            // Or the window it's in closes too.
            e.preventDefault();
            onClose();
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const menu = (e.target as HTMLElement).closest(".ctx-menu") ?? e.currentTarget;
            const buttons = [...menu.querySelectorAll<HTMLButtonElement>(":scope > button, :scope > .ctx-menu__sub > button")];
            const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
            buttons[(i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
          }
        }}
      >
        <MenuItems items={items} onClose={onClose} />
      </div>
    </>,
    inside ?? document.body,
  );
}

function MenuItems({ items, onClose }: { items: MenuItem[]; onClose: () => void }) {
  return items.map((item, i) =>
    item === "sep" ? (
      <hr key={i} />
    ) : item.items ? (
      <span key={item.label} className="ctx-menu__sub" onPointerEnter={(e) => flipIfOutside(e.currentTarget)}>
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "Enter") {
              e.preventDefault();
              flipIfOutside(e.currentTarget.parentElement!);
              e.currentTarget.nextElementSibling?.querySelector<HTMLButtonElement>("button")?.focus();
            }
          }}
        >
          {item.icon && <Icon name={item.icon} size={13} />}
          {item.label}
          <Icon name="chevronRight" size={12} className="ctx-menu__more" />
        </button>
        <div
          className="ctx-menu ctx-menu--sub"
          role="menu"
          aria-label={item.label}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              e.stopPropagation();
              e.currentTarget.previousElementSibling instanceof HTMLElement && e.currentTarget.previousElementSibling.focus();
            }
          }}
        >
          <MenuItems items={item.items} onClose={onClose} />
        </div>
      </span>
    ) : (
      <button
        key={i}
        type="button"
        role="menuitem"
        className={item.danger ? "is-danger" : item.current ? "is-current" : undefined}
        onClick={() => {
          onClose();
          item.onClick?.();
        }}
      >
        {item.picture ? <img className="ctx-menu__pic" src={item.picture} alt="" /> : item.icon && <Icon name={item.icon} size={13} />}
        <span className="ctx-menu__label">{item.label}</span>
        {item.shortcut && <kbd className="ctx-menu__key">{item.shortcut}</kbd>}
      </button>
    ),
  );
}

/** A sub-menu opens on the left instead when the right side has no room for it. */
function flipIfOutside(sub: HTMLElement) {
  const width = sub.querySelector<HTMLElement>(".ctx-menu--sub")?.offsetWidth || 200;
  sub.classList.toggle("is-left", sub.getBoundingClientRect().right + width + 8 > window.innerWidth);
}
