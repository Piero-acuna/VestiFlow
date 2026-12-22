import { useLayoutEffect, useRef } from "react";

const layers = [];
export default function useModalFocus(open, onDismiss) {
  const root = useRef(null);
  const dismiss = useRef(onDismiss);
  useLayoutEffect(() => { dismiss.current = onDismiss; });
  useLayoutEffect(() => {
    const el = root.current;
    if (!open || !el) return;
    const previous = document.activeElement;
    layers.push(el);
    const controls = () => [...el.querySelectorAll('button,a[href],input,select,textarea,[tabindex]')].filter(node =>
      node.tabIndex >= 0 && !node.matches(':disabled') &&
      !node.closest('[hidden],[inert],[aria-hidden="true"]') &&
      getComputedStyle(node).visibility !== 'hidden' && getComputedStyle(node).display !== 'none'
    );
    const onKey = event => {
      if (event.defaultPrevented || event.isComposing || layers.at(-1) !== el) return;
      if (!el.contains(event.target) && event.target !== document.body) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        dismiss.current();
      }
      if (event.key !== 'Tab') return;
      const items = controls();
      const index = items.indexOf(document.activeElement);
      if (index < 0 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
        event.preventDefault();
        (event.shiftKey ? items.at(-1) : items[0])?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    (controls()[0] || el).focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      const wasTop = layers.at(-1) === el;
      layers.splice(layers.indexOf(el), 1);
      if (wasTop && previous?.isConnected) previous.focus();
    };
  }, [open]);
  return root;
}
