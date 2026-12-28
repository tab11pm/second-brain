import { VOICES, type VoiceName } from "./voices";
import type { SoundScheduler } from "./scheduler";

// One user action gives one voice: a click, a release or a key press may produce several signals (the click and
// the dialog it opens, a label and its input). The scheduler keeps the more specific one.
// A details summary click is followed by its toggle event within a task; a later toggle was not clicked.
const SUMMARY_WINDOW_MS = 500;

const TAP_TARGET = "button, a[href], summary, [role=button], [role=link], [role=option], [role=menuitem], [role=tab]";
const TOGGLE_TARGET = "[role=switch], [role=checkbox], [role=radio], input[type=checkbox], input[type=radio]";
const POPUP = '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]';
const NATIVE_ACTIVATABLE = "button, a, summary, input, select, textarea";
const KEYED_TARGET = "[role=option], [role=menuitem], [role=tab], [role=button]";

// Escape: a `data-sound="<voice>"` attribute on a dialog replaces its open sound (the core stopped dialog is
// `error`); `data-sound="none"` on a control silences its click (the sounds switch plays its own voice).
function isVoiceName(value: string | null): value is VoiceName {
  return value !== null && Object.hasOwn(VOICES, value);
}

function elementOf(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target;
  return target instanceof Node ? target.parentElement : null;
}

function isSilenced(el: Element): boolean {
  return (
    el.matches(":disabled") ||
    el.closest('[aria-disabled="true"]') !== null ||
    el.getAttribute("aria-hidden") === "true" ||
    el.getAttribute("data-sound") === "none" ||
    // The Select trigger opens its list on pointerdown: the open voice is the sound.
    el.getAttribute("role") === "combobox"
  );
}

// Enter in a text field submits its form: the synthetic click on the submit button is typing, not a tap.
function isImplicitSubmit(e: Event): boolean {
  const field = document.activeElement;
  const textField =
    field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && !/^(button|checkbox|radio|submit|reset|file|range|color)$/.test(field.type));
  return e instanceof MouseEvent && e.detail === 0 && textField;
}

function popupsIn(node: Node): Element[] {
  if (!(node instanceof Element)) return [];
  return [...(node.matches(POPUP) ? [node] : []), ...node.querySelectorAll(POPUP)];
}

// Listens to the whole document once: every screen and every plugin page is covered without wiring.
// Returns the function that removes everything (called on unmount).
export function installSoundEvents(sched: SoundScheduler, root: Document = document): () => void {
  const openPopups = new WeakSet<Element>();
  let summaryClickAt = -Infinity;

  const onClick = (e: Event) => {
    const el = elementOf(e.target)?.closest<HTMLElement>(`${TAP_TARGET}, ${TOGGLE_TARGET}`);
    if (!el || isSilenced(el) || isImplicitSubmit(e)) return;
    // Native checkboxes and radios are handled by their change event: a label click clicks its input once.
    if (el instanceof HTMLInputElement) return;
    const role = el.getAttribute("role");
    // Read before React updates the control: the click is the change, so the state is inverted.
    if (role === "switch" || role === "checkbox") {
      sched.play(el.getAttribute("aria-checked") === "true" ? "off" : "on");
      return;
    }
    if (role === "radio") {
      if (el.getAttribute("aria-checked") !== "true") sched.play("on");
      return;
    }
    if (el.matches("summary")) summaryClickAt = Date.now();
    sched.tap();
  };

  // Select chooses on pointerup, with no click on the option.
  const onPointerUp = (e: Event) => {
    const option = elementOf(e.target)?.closest<HTMLElement>('[role="option"]');
    if (!option || isSilenced(option)) return;
    sched.pick();
    sched.tap(true);
  };

  // Enter and Space on a custom option, menu item, tab or button: the same as a click on a native button.
  const onKeyDown = (e: Event) => {
    const key = (e as KeyboardEvent).key;
    if (key !== "Enter" && key !== " ") return;
    const el = elementOf(e.target)?.closest<HTMLElement>(KEYED_TARGET);
    if (!el || el.matches(NATIVE_ACTIVATABLE) || isSilenced(el)) return;
    if (el.getAttribute("role") === "option") {
      sched.pick();
      sched.tap(true);
      return;
    }
    sched.tap();
  };

  const onChange = (e: Event) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || (input.type !== "checkbox" && input.type !== "radio")) return;
    if (input.disabled || input.getAttribute("aria-hidden") === "true" || input.dataset.sound === "none") return;
    if (input.type === "radio" && !input.checked) return;
    sched.play(input.checked ? "on" : "off");
  };

  const onToggle = (e: Event) => {
    const details = e.target;
    if (!(details instanceof HTMLDetailsElement) || Date.now() - summaryClickAt > SUMMARY_WINDOW_MS) return;
    sched.play(details.open ? "open" : "close");
  };

  const openPopup = (el: Element) => {
    if (openPopups.has(el)) return;
    openPopups.add(el);
    const override = el.getAttribute("data-sound");
    sched.play(isVoiceName(override) ? override : "open");
  };

  const closePopup = (el: Element) => {
    // A dialog with its own voice (the core stopped one) stays silent when it closes.
    if (el.getAttribute("data-sound") === null) sched.play("close");
  };

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "childList") {
        for (const node of record.removedNodes) {
          for (const popup of popupsIn(node)) if (openPopups.delete(popup)) closePopup(popup);
        }
        for (const node of record.addedNodes) {
          for (const popup of popupsIn(node)) if (popup.getAttribute("data-state") === "open") openPopup(popup);
        }
      } else if (record.attributeName === "data-state") {
        const target = record.target as Element;
        if (!target.matches(POPUP)) continue;
        if (target.getAttribute("data-state") === "open") openPopup(target);
        else if (openPopups.delete(target)) closePopup(target);
      } else if (record.attributeName === "aria-expanded") {
        // Radix triggers, disclosure buttons: the change of the attribute is the open or the close.
        const was = record.oldValue === "true";
        const now = (record.target as Element).getAttribute("aria-expanded") === "true";
        if (was !== now) sched.play(now ? "open" : "close");
      }
    }
  });

  const listeners: [string, (e: Event) => void][] = [
    ["click", onClick],
    ["pointerup", onPointerUp],
    ["keydown", onKeyDown],
    ["change", onChange],
    ["toggle", onToggle],
  ];
  // Capture: the handlers read the control before React changes it, and win over a dialog's own handlers.
  for (const [type, fn] of listeners) root.addEventListener(type, fn, true);
  observer.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["data-state", "aria-expanded"],
    attributeOldValue: true,
  });

  return () => {
    for (const [type, fn] of listeners) root.removeEventListener(type, fn, true);
    observer.disconnect();
    sched.cancel();
  };
}
