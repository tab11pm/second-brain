import { useEffect, useId, useRef, useState, type FormEvent, type CSSProperties } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { ArrowRight, Search } from "lucide-react";
import { Button, Logo } from "@second-brain/ui";
import { ru } from "../i18n/ru";
import { parseSearchParams, toSearchParams } from "../screens/Search/search-params";

// Right padding keeps the content clear of the system window buttons (Electron titleBarOverlay).
const WINDOW_BUTTONS_GAP: CSSProperties = {
  paddingRight: "calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 12px)",
};

// `search={false}` renders no router or core hooks, so it works outside the router (HostStopped, boot views).
export function TitleBar({ search = true }: { search?: boolean }) {
  return (
    <header
      className="app-drag flex h-12 shrink-0 items-center gap-3 pl-4"
      style={WINDOW_BUTTONS_GAP}
    >
      <div className="flex w-[216px] shrink-0 items-center gap-2.5 text-[15px] font-bold tracking-tight max-[1179px]:w-auto">
        <Logo size={22} />
        <span>{ru["shell.app"]!}</span>
      </div>
      <div className="flex min-w-0 flex-1 justify-center">{search && <GlobalSearch />}</div>
    </header>
  );
}

// The draft follows the URL `q` while on /search; anywhere else it keeps what was typed.
// `shownQ` is the query the box last showed on /search (null once the user has left /search),
// so a /search without q keeps the draft after a visit elsewhere, but a query dropped by a navigation clears it.
function GlobalSearch() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [sp] = useSearchParams();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const onSearch = pathname === "/search";
  const routeQ = onSearch ? parseSearchParams(sp).q : null;
  const [draft, setDraft] = useState(routeQ ?? "");
  const [shownQ, setShownQ] = useState<string | null>(routeQ);
  if (!onSearch && shownQ !== null) setShownQ(null);
  if (onSearch && routeQ !== shownQ) {
    setShownQ(routeQ);
    if (routeQ) setDraft(routeQ);
    else if (shownQ) setDraft("");
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // On /search the filters stay; the cursor and the open record belong to the old result.
    const next =
      pathname === "/search"
        ? { ...parseSearchParams(sp), q: draft, cursor: null, id: null }
        : { ...parseSearchParams(new URLSearchParams()), q: draft };
    navigate({ pathname: "/search", search: toSearchParams(next).toString() });
  };

  return (
    <form
      role="search"
      aria-label={ru["search.form"]!}
      onSubmit={submit}
      className="app-no-drag flex h-8 w-full max-w-[560px] items-center gap-2 rounded-[12px] border border-control-border bg-card pr-1 pl-2.5 focus-within:ring-2 focus-within:ring-ring"
    >
      <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <label htmlFor={inputId} className="sr-only">
        {ru["search.query"]!}
      </label>
      <input
        id={inputId}
        ref={inputRef}
        type="search"
        value={draft}
        placeholder={ru["search.placeholder"]!}
        onChange={(e) => setDraft(e.target.value)}
        className="app-no-drag min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
      <kbd aria-hidden="true" className="font-mono text-xs text-muted-foreground">
        {ru["search.shortcut"]!}
      </kbd>
      <Button type="submit" variant="ghost" size="icon" aria-label={ru["search.submit"]!} className="app-no-drag size-6">
        <ArrowRight aria-hidden="true" className="size-4" />
      </Button>
    </form>
  );
}
