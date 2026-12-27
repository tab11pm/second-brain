import { useLayoutEffect, useRef, type ComponentType, type HTMLAttributes } from "react";
import { cn } from "../lib/utils";
// @ts-expect-error vendored SL UI source has no types
import SlDetails from "../sl/matte-details-display/Component.jsx";

type VendoredProps = HTMLAttributes<HTMLDivElement> & {
  callbacks?: Record<string, (detail: unknown) => void>;
  onReady?: (controller: unknown) => void;
};
const Vendored = SlDetails as ComponentType<VendoredProps>;

export type DetailsRow = { label: string; value: string; pill?: boolean; href?: string };

export type DetailsCardProps = {
  title: string;
  rows: DetailsRow[];
  extraRows?: DetailsRow[];
  moreLabel: string;
  lessLabel: string;
  shownText: string;
  hiddenText: string;
  onLink?: (href: string) => void;
  className?: string;
};

// The vendored widget renders a fixed English demo inside its open shadow root, so the
// text is replaced through DOM APIs after each mount and each prop change.
// The shadow root persists across remounts but the widget's .dd-demo is fresh after each mount,
// so per-mount state is keyed on .dd-demo; the click listener is added once per root.
const listening = new WeakSet<ShadowRoot>();
// Rows are rebuilt only when they change: replacing a focused link would drop focus on every poll.
const rendered = new WeakMap<Element, string>();

function shadowOf(wrap: HTMLElement | null): ShadowRoot | null {
  return wrap?.querySelector("[data-sl-react] > div")?.shadowRoot ?? null;
}

function toRow({ label, value, pill, href }: DetailsRow): HTMLElement {
  const row = document.createElement("div");
  const dt = document.createElement("dt");
  dt.textContent = label;
  const dd = document.createElement("dd");
  if (href) {
    const a = document.createElement("a");
    a.className = "dd-pill";
    a.href = href;
    a.textContent = value;
    dd.append(a);
  } else if (pill) {
    const span = document.createElement("span");
    span.className = "dd-pill";
    span.textContent = value;
    dd.append(span);
  } else {
    dd.textContent = value;
  }
  row.append(dt, dd);
  return row;
}

function syncToggle(root: ShadowRoot, p: DetailsCardProps) {
  const expanded = root.querySelector<HTMLElement>(".dd-demo")?.dataset.expanded === "true";
  const label = root.querySelector<HTMLButtonElement>('button[data-action="toggle"]')?.firstChild;
  if (label) label.textContent = expanded ? p.lessLabel : p.moreLabel;
  return expanded;
}

export function DetailsCard(props: DetailsCardProps) {
  const { className } = props;
  const wrap = useRef<HTMLDivElement>(null);
  const latest = useRef<DetailsCardProps>(props);

  const apply = () => {
    const root = shadowOf(wrap.current);
    const demo = root?.querySelector<HTMLElement>(".dd-demo");
    if (!root || !demo) return;
    const p = latest.current;
    // A remount resets the template and removes this style, so it is checked on every apply.
    if (!root.querySelector("style[data-sb-tokens]")) {
      const style = document.createElement("style");
      style.dataset.sbTokens = "";
      style.textContent =
        ".dd-demo{width:100%;--dd-ink:var(--card);--dd-hover:var(--muted);--dd-edge:var(--border);--dd-text:var(--foreground);--dd-muted:var(--muted-foreground);--dd-accent:var(--link);--dd-focus:var(--ring)}" +
        ".dd-scene{height:auto;display:block}.dd-card{height:100%;box-sizing:border-box;border-color:var(--border)}" +
        // The vendored button has a hardcoded grey fill; the wrapper binds it to the kit tokens.
        ".dd-demo .dd-button{background:var(--secondary);color:var(--foreground)}.dd-demo .dd-button:hover{background:var(--accent)}";
      root.append(style);
    }
    if (!listening.has(root)) {
      listening.add(root);
      // One delegated listener per mount; it reads the latest onLink through the ref.
      root.addEventListener("click", (e) => {
        const a = (e.target as Element).closest?.("a[href]");
        if (!a || !root.contains(a)) return;
        e.preventDefault();
        latest.current.onLink?.(a.getAttribute("href") ?? "");
      });
    }
    root.querySelector("section[aria-label]")?.setAttribute("aria-label", p.title);
    const h3 = root.querySelector("h3");
    if (h3) h3.textContent = p.title;
    const key = JSON.stringify([p.rows, p.extraRows ?? []]);
    if (rendered.get(demo) !== key) {
      rendered.set(demo, key);
      root.querySelector("dl.dd-details:not(.dd-details--extra)")?.replaceChildren(...p.rows.map(toRow));
      root.querySelector("dl.dd-details--extra")?.replaceChildren(...(p.extraRows ?? []).map(toRow));
    }
    const hasExtra = (p.extraRows ?? []).length > 0;
    root.querySelector(".dd-collapse")?.toggleAttribute("hidden", !hasExtra);
    root.querySelector(".dd-bottom")?.toggleAttribute("hidden", !hasExtra);
    const caption = root.querySelector<HTMLElement>(".dd-caption");
    if (caption) caption.hidden = true;
    syncToggle(root, p);
  };

  // Mount runs in the child's effect, so the first layout pass finds no shadow root; onReady covers that.
  useLayoutEffect(() => {
    latest.current = props;
    apply();
  });

  return (
    <div
      ref={wrap}
      className={cn(
        "h-full [&>[data-sl-react]]:h-full [&>[data-sl-react]>div]:h-full",
        className,
      )}
    >
      <Vendored
        className="h-full"
        onReady={apply}
        callbacks={{
          onChange: () => {
            const root = shadowOf(wrap.current);
            if (!root || !root.querySelector(".dd-demo")) return;
            const p = latest.current;
            const expanded = syncToggle(root, p);
            const live = root.querySelector("[data-live]");
            if (live) live.textContent = expanded ? p.shownText : p.hiddenText;
          },
        }}
      />
    </div>
  );
}
