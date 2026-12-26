import { useEffect, useRef } from 'react';

export type ShortcutMap = Record<string, (event: KeyboardEvent) => void>;

export interface UseKeyboardShortcutsOptions {
  enabled?: boolean;
  ignoreWhenDialogOpen?: boolean;
}

function isEditableElement(el: EventTarget | null): boolean {
  if (!el || !(el instanceof HTMLElement)) {
    return false;
  }
  const tagName = el.tagName;
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return true;
  }
  if (el.isContentEditable) {
    return true;
  }
  return Boolean(el.closest('[contenteditable="true"]'));
}

function normalizeShortcutKey(event: KeyboardEvent): string {
  if (event.code === 'Space' || event.key === ' ') {
    return 'Space';
  }
  if (event.key.length === 1) {
    return event.key.toLowerCase();
  }
  return event.key;
}

/**
 * Registers desktop keyboard shortcuts while safely yielding to form inputs,
 * textareas, contentEditable regions, modifier combos, and open dialogs.
 */
export function useKeyboardShortcuts(
  handlers: ShortcutMap,
  options: UseKeyboardShortcutsOptions = {},
): void {
  const { enabled = true, ignoreWhenDialogOpen = true } = options;
  const handlersRef = useRef<ShortcutMap>(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if (isEditableElement(event.target) || isEditableElement(document.activeElement)) {
        return;
      }

      if (
        ignoreWhenDialogOpen &&
        document.querySelector('[role="dialog"][aria-modal="true"]')
      ) {
        return;
      }

      const key = normalizeShortcutKey(event);
      const handler = handlersRef.current[key];
      if (!handler) {
        return;
      }

      event.preventDefault();
      handler(event);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, ignoreWhenDialogOpen]);
}
