import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

// Moves focus to the screen's h1 on every route change, so keyboard and screen reader users land on the new screen.
export function useRouteFocus() {
  const ref = useRef<HTMLHeadingElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    ref.current?.focus();
  }, [pathname]);
  return ref;
}
