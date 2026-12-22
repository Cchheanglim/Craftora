import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";
import "./ContextMenu.css";

/** `items`: a sub-menu that opens beside it (pointing at it, or Right arrow), instead of `onClick`. */
/** `shortcut`: its key, at the right; `current`: the one in use (a tool flyout's shown tool); `picture`: a small one instead of an icon. */
export type MenuItem =
  | { label: string; icon?: IconName; onClick?: () => void; danger?: boolean; items?: MenuItem[]; shortcut?: string; current?: boolean; picture?: string }
  | "sep";

/** A menu that just opened, moved up and left by as much as it would run out of the window (a ref callback). */
export function keepInside(el: HTMLElement | null) {
  if (!el) return;
  // Measured where it opened (React may call this twice) and without its pop-in, which shrinks it for a moment (it
  // still plays after; once it's over it's left alone, or it would play again).
  const popping = el.getAnimations().length > 0;
  el.style.translate = "";
  if (popping) el.style.animation = "none";
  const r = el.getBoundingClientRect();
  if (popping) el.style.animation = "";
  const dx = Math.max(8 - r.left, Math.min(0, window.innerWidth - 8 - r.right));
  const dy = Math.max(8 - r.top, Math.min(0, window.innerHeight - 8 - r.bottom));
  el.style.translate = `${Math.round(dx)}px ${Math.round(dy)}px`;
}

/**
 * A right-click menu at (x, y), like the timeline's clip menu: arrows move through it, Escape or a click anywhere
 * else closes it, and picking an item closes it first. `inside`: the open window it belongs to (a modal <dialog> sits
 * above the page, so a menu on the page would be hidden under it).
 */
export function ContextMenu({ x, y, label, items, onClose, inside }: { x: number; y: number; label: string; items: MenuItem[]; onClose: () => void; inside?: Element | null }) {
  const menu = useRef<HTMLDivElement>(null);
  // Only when it opens: done on every redraw (many a second while a video plays), it blinked and the highlight kept
  // jumping back to the first item.
  useLayoutEffect(() => {
    keepInside(menu.current);
    menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [x, y]);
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
        style={{ left: x, top: y }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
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
        {item.label}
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
