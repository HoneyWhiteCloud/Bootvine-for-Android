import { type ComponentChildren, render } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

export interface BodyPortalProps {
  children: ComponentChildren;
}

export function BodyPortal({ children }: BodyPortalProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const childrenRef = useRef<ComponentChildren>(children);
  childrenRef.current = children;

  useLayoutEffect(() => {
    if (typeof document === "undefined" || !document.body) return;
    const host = document.createElement("div");
    host.style.display = "contents";
    document.body.appendChild(host);
    hostRef.current = host;
    render(childrenRef.current, host);
    return () => {
      render(null, host);
      host.remove();
      hostRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (hostRef.current) {
      render(children, hostRef.current);
    }
  }, [children]);

  return null;
}
