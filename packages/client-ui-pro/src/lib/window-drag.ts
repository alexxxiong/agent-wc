import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const INTERACTIVE_DRAG_EXCLUDE_SELECTOR =
  'button, input, textarea, a, select, option, label, [role="button"], [role="menuitem"], [contenteditable="true"], [data-no-drag]';

export type DragMouseEventLike = {
  button: number;
  detail?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  defaultPrevented?: boolean;
  target: EventTarget | null;
  preventDefault?: () => void;
};

export type WindowDragActions = {
  isDesktop?: boolean;
  startDragging: () => Promise<void> | void;
  toggleMaximize: () => Promise<void> | void;
};

type ElementLike = {
  closest?: (selector: string) => unknown;
  parentElement?: ElementLike | null;
};

/**
 * Returns true if the mousedown target is inside an interactive control (button, input, link, etc.)
 * that must handle clicks/focus normally instead of initiating a native window drag.
 */
export function isInteractiveDragTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  let el: ElementLike | null = target as ElementLike;
  if (typeof el.closest !== "function" && el.parentElement) {
    el = el.parentElement;
  }
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(el.closest(INTERACTIVE_DRAG_EXCLUDE_SELECTOR));
}

/**
 * Unified macOS Overlay titlebar mouse-down guard:
 * - Ignores non-left clicks, modified clicks, already-prevented events, and interactive child controls.
 * - On single-click (`detail === 1` or unspecified): calls `startDragging()`.
 * - On double-click (`detail === 2`): calls `toggleMaximize()`.
 */
export function handleWindowDragMouseDown(event: DragMouseEventLike, actions: WindowDragActions): "drag" | "maximize" | "ignored" {
  if (actions.isDesktop === false) return "ignored";
  if (event.defaultPrevented) return "ignored";
  if (event.button !== 0) return "ignored";
  if (event.ctrlKey || event.metaKey || event.altKey) return "ignored";
  if (isInteractiveDragTarget(event.target)) return "ignored";

  const detail = event.detail ?? 1;
  if (detail === 2) {
    event.preventDefault?.();
    void Promise.resolve(actions.toggleMaximize()).catch(() => {});
    return "maximize";
  }
  if (detail === 1) {
    event.preventDefault?.();
    void Promise.resolve(actions.startDragging()).catch(() => {});
    return "drag";
  }
  return "ignored";
}

/** React `onMouseDown` handler bound to the current Tauri window. */
export function onWindowDragMouseDown(event: DragMouseEventLike): void {
  handleWindowDragMouseDown(event, {
    isDesktop: isTauri(),
    startDragging: () => getCurrentWindow().startDragging(),
    toggleMaximize: () => getCurrentWindow().toggleMaximize(),
  });
}

/** Props spread onto every top 52px titlebar container for reliable native macOS dragging. */
export const dragRegionProps = {
  "data-tauri-drag-region": "",
  onMouseDown: onWindowDragMouseDown,
} as const;
