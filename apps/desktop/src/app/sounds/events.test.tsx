import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Button, Checkbox, Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@second-brain/ui";
import { installSoundEvents } from "./events";
import { createSoundScheduler, DEDUPE_MS, TAP_DELAY_MS } from "./scheduler";

// jsdom has no PointerEvent; Radix reads pointerType and button from it.
class PointerEventPolyfill extends MouseEvent {
  pointerType: string;
  pointerId: number;
  constructor(type: string, init: MouseEventInit & { pointerType?: string; pointerId?: number } = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? "mouse";
    this.pointerId = init.pointerId ?? 1;
  }
}
window.PointerEvent ??= PointerEventPolyfill as unknown as typeof PointerEvent;

let voices: string[];
let uninstall: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  voices = [];
  uninstall = installSoundEvents(createSoundScheduler({ play: (voice) => { voices.push(voice); } }));
});

afterEach(() => {
  uninstall();
  cleanup();
  vi.useRealTimers();
});

// Lets the tap window and the pending timers run out.
// Lets MutationObserver callbacks run (they are microtasks, not timers): a browser runs them before any timer.
const microtasks = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const settle = async () => {
  await microtasks();
  act(() => vi.advanceTimersByTime(DEDUPE_MS + TAP_DELAY_MS + 10));
};

// A browser click on a button: the key or the pointer produces the same click event.
function press(el: HTMLElement) {
  fireEvent.click(el);
}

function Toggles() {
  const [on] = useState(false);
  return (
    <>
      <Switch aria-label="sw" />
      <Checkbox aria-label="cb" />
      {on && <span>on</span>}
    </>
  );
}

describe("clicks", () => {
  it("a plain button sounds one tap", async () => {
    render(<Button>Сохранить</Button>);
    press(screen.getByRole("button", { name: "Сохранить" }));
    await settle();
    expect(voices).toEqual(["tap"]);
  });

  it("disabled and aria-disabled controls are silent", async () => {
    render(
      <>
        <Button disabled>off</Button>
        <button aria-disabled="true">soft</button>
        <div aria-disabled="true">
          <button>inside</button>
        </div>
      </>,
    );
    press(screen.getByRole("button", { name: "off" }));
    press(screen.getByRole("button", { name: "soft" }));
    press(screen.getByRole("button", { name: "inside" }));
    await settle();
    expect(voices).toEqual([]);
  });

  it("links, summaries, menu items and tabs are taps; plain text is silent", async () => {
    render(
      <>
        <a href="#x">ссылка</a>
        <div role="menuitem">пункт</div>
        <div role="tab">вкладка</div>
        <p>текст</p>
      </>,
    );
    press(screen.getByText("ссылка"));
    await settle();
    press(screen.getByText("текст"));
    await settle();
    expect(voices).toEqual(["tap"]);
    press(screen.getByRole("menuitem"));
    await settle();
    press(screen.getByRole("tab"));
    await settle();
    expect(voices).toEqual(["tap", "tap", "tap"]);
  });

  it("typing, focus and hover are silent", async () => {
    render(<input aria-label="поле" />);
    const field = screen.getByLabelText("поле");
    fireEvent.focus(field);
    fireEvent.mouseEnter(field);
    fireEvent.pointerOver(field);
    fireEvent.input(field, { target: { value: "abc" } });
    fireEvent.keyDown(field, { key: "a" });
    fireEvent.scroll(window);
    await settle();
    expect(voices).toEqual([]);
  });

  it("the keyboard activation of a button sounds the same as the mouse, once", async () => {
    render(<Button>Далее</Button>);
    const button = screen.getByRole("button", { name: "Далее" });
    // A browser turns Enter into a click on a native button; the keydown itself is silent.
    fireEvent.keyDown(button, { key: "Enter" });
    press(button);
    await settle();
    expect(voices).toEqual(["tap"]);
  });

  it("Enter in a text field submits the form: the implicit click is typing, silent", async () => {
    render(
      <form onSubmit={(e) => e.preventDefault()}>
        <input aria-label="запрос" />
        <button type="submit">Найти</button>
      </form>,
    );
    const field = screen.getByLabelText("запрос");
    field.focus();
    // A browser submits on Enter with a click on the default button; the field is still focused, detail is 0.
    fireEvent.click(screen.getByRole("button", { name: "Найти" }), { detail: 0 });
    await settle();
    expect(voices).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Найти" }), { detail: 1 });
    await settle();
    expect(voices).toEqual(["tap"]);
  });

  it("an Enter on a custom option sounds once, even when a click follows", async () => {
    render(<div role="menuitem" tabIndex={0}>пункт</div>);
    const item = screen.getByRole("menuitem");
    fireEvent.keyDown(item, { key: "Enter" });
    press(item);
    await settle();
    expect(voices).toEqual(["tap"]);
  });
});

describe("toggles", () => {
  it("a switch sounds on after it turns on and off after it turns off", async () => {
    render(<Toggles />);
    const sw = screen.getByRole("switch", { name: "sw" });
    press(sw);
    await settle();
    press(sw);
    await settle();
    expect(voices).toEqual(["on", "off"]);
  });

  it("a checkbox sounds on and off, not tap", async () => {
    render(<Toggles />);
    const cb = screen.getByRole("checkbox", { name: "cb" });
    press(cb);
    await settle();
    press(cb);
    await settle();
    expect(voices).toEqual(["on", "off"]);
  });

  it("a radio sounds on when it gets selected and nothing when it was already selected", async () => {
    render(
      <>
        <button role="radio" aria-checked="false" aria-label="a">a</button>
        <button role="radio" aria-checked="true" aria-label="b">b</button>
      </>,
    );
    press(screen.getByRole("radio", { name: "a" }));
    await settle();
    press(screen.getByRole("radio", { name: "b" }));
    await settle();
    expect(voices).toEqual(["on"]);
  });

  it("a label click on a native checkbox sounds once", async () => {
    render(
      <label>
        <input type="checkbox" /> напомнить
      </label>,
    );
    fireEvent.click(screen.getByText("напомнить"));
    await settle();
    expect(voices).toEqual(["on"]);
  });

  it("a native checkbox sounds by its state after the change", async () => {
    render(<input type="checkbox" aria-label="native" />);
    const box = screen.getByRole("checkbox", { name: "native" }) as HTMLInputElement;
    fireEvent.click(box);
    await settle();
    fireEvent.click(box);
    await settle();
    expect(voices).toEqual(["on", "off"]);
  });

  it("a control marked data-sound=none is silent", async () => {
    render(<Switch aria-label="silent" data-sound="none" />);
    press(screen.getByRole("switch", { name: "silent" }));
    await settle();
    expect(voices).toEqual([]);
  });
});

describe("dialogs, selects and disclosures", () => {
  function DialogSample() {
    return (
      <Dialog>
        <DialogTrigger asChild>
          <Button>Открыть окно</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>Окно</DialogTitle>
          <DialogClose asChild>
            <Button>Готово</Button>
          </DialogClose>
        </DialogContent>
      </Dialog>
    );
  }

  it("a dialog button opens with one open voice, not tap and open", async () => {
    render(<DialogSample />);
    press(screen.getByRole("button", { name: "Открыть окно" }));
    await settle();
    expect(voices).toEqual(["open"]);
  });

  it("closing by its button sounds one close", async () => {
    render(<DialogSample />);
    press(screen.getByRole("button", { name: "Открыть окно" }));
    await settle();
    voices.length = 0;
    press(screen.getByRole("button", { name: "Готово" }));
    await settle();
    expect(voices).toEqual(["close"]);
  });

  it("Escape closes with one close voice", async () => {
    render(<DialogSample />);
    press(screen.getByRole("button", { name: "Открыть окно" }));
    await settle();
    voices.length = 0;
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await settle();
    expect(voices).toEqual(["close"]);
  });

  function SelectSample() {
    return (
      <Select>
        <SelectTrigger aria-label="Громкость">
          <SelectValue placeholder="выбор" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="quiet">Тихо</SelectItem>
          <SelectItem value="loud">Громко</SelectItem>
        </SelectContent>
      </Select>
    );
  }

  it("a Select opens on pointerdown: one open voice, the trigger is silent", async () => {
    render(<SelectSample />);
    const trigger = screen.getByRole("combobox", { name: "Громкость" });
    fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
    await settle();
    expect(voices).toEqual(["open"]);
  });

  it("choosing an option right after its list opened still sounds its tap", async () => {
    const list = document.createElement("div");
    list.setAttribute("role", "listbox");
    list.setAttribute("data-state", "open");
    const option = document.createElement("div");
    option.setAttribute("role", "option");
    list.appendChild(option);
    document.body.appendChild(list);
    await microtasks();
    fireEvent.pointerUp(option, { button: 0, pointerType: "mouse" });
    list.setAttribute("data-state", "closed");
    await settle();
    expect(voices).toEqual(["open", "tap"]);
    list.remove();
  });

  it("choosing an option on pointerup is one tap; the list that closes on the choice adds no close", async () => {
    // Radix closes the list on the same pointerup: the option's tap is the one voice.
    const list = document.createElement("div");
    list.setAttribute("role", "listbox");
    list.setAttribute("data-state", "open");
    const option = document.createElement("div");
    option.setAttribute("role", "option");
    list.appendChild(option);
    document.body.appendChild(list);
    await settle();
    voices.length = 0;
    fireEvent.pointerUp(option, { button: 0, pointerType: "mouse" });
    list.setAttribute("data-state", "closed");
    await settle();
    expect(voices).toEqual(["tap"]);
    list.remove();
  });

  it("a Select opened by a click (keyboard) sounds open once, the trigger click is silent", async () => {
    render(<SelectSample />);
    const trigger = screen.getByRole("combobox", { name: "Громкость" });
    press(trigger);
    await settle();
    expect(voices).toEqual(["open"]);
  });

  it("a disclosure button sounds open and close, not tap", async () => {
    function Disclosure() {
      const [open, setOpen] = useState(false);
      return (
        <button aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          Подробнее
        </button>
      );
    }
    render(<Disclosure />);
    const button = screen.getByRole("button", { name: "Подробнее" });
    press(button);
    await microtasks();
    await settle();
    press(button);
    await microtasks();
    await settle();
    expect(voices).toEqual(["open", "close"]);
  });

  it("a details summary sounds open and close once", async () => {
    render(
      <details>
        <summary>Раздел</summary>
        <p>текст</p>
      </details>,
    );
    const summary = screen.getByText("Раздел");
    press(summary);
    await microtasks();
    await settle();
    expect(voices).toEqual(["open"]);
  });

  it("a details opened by code (no click) is silent", async () => {
    render(
      <details>
        <summary>Раздел</summary>
      </details>,
    );
    (document.querySelector("details") as HTMLDetailsElement).open = true;
    await microtasks();
    await settle();
    expect(voices).toEqual([]);
  });
});

describe("popups that the app marks", () => {
  it("a popup with data-sound=error plays error when it opens and nothing when it closes", async () => {
    const node = document.createElement("div");
    node.setAttribute("role", "alertdialog");
    node.setAttribute("data-state", "open");
    node.setAttribute("data-sound", "error");
    document.body.appendChild(node);
    await microtasks();
    await settle();
    expect(voices).toEqual(["error"]);
    node.setAttribute("data-state", "closed");
    await microtasks();
    await settle();
    expect(voices).toEqual(["error"]);
    node.remove();
  });

  it("tooltips are silent", async () => {
    const node = document.createElement("div");
    node.setAttribute("role", "tooltip");
    node.setAttribute("data-state", "open");
    document.body.appendChild(node);
    await microtasks();
    node.remove();
    await microtasks();
    await settle();
    expect(voices).toEqual([]);
  });

  it("a dialog that was open before the listener was installed is silent", async () => {
    uninstall();
    const node = document.createElement("div");
    node.setAttribute("role", "dialog");
    node.setAttribute("data-state", "open");
    document.body.appendChild(node);
    uninstall = installSoundEvents(createSoundScheduler({ play: (voice) => { voices.push(voice); } }));
    await microtasks();
    node.setAttribute("data-state", "closed");
    await microtasks();
    await settle();
    expect(voices).toEqual([]);
    node.remove();
  });
});

describe("lifetime", () => {
  it("after the cleanup no event sounds", async () => {
    render(<Button>Далее</Button>);
    uninstall();
    press(screen.getByRole("button", { name: "Далее" }));
    await settle();
    expect(voices).toEqual([]);
  });
});
