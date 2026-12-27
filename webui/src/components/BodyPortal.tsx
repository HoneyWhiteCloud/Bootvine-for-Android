import { type ComponentChildren, render } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

export interface BodyPortalProps {
  children: ComponentChildren;
}

export function BodyPortal({ children }: BodyPortalProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (typeof document === "undefined" || !document.body) return;
    const host = document.createElement("div");
    host.style.display = "contents";
    document.body.appendChild(host);
    hostRef.current = host;
    return () => {
      render(null, host);
      host.remove();
      hostRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (hostRef.current) {
      render(children, hostRef.current);
    }
  }, [children]);

  return null;
}
