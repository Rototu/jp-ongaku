import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Where a tapped word's detail card is rendered.
 *
 * Inline under the lyric line on desktop, the same detail moves into a bottom
 * sheet on a phone. The detail is a portal rather than shared state because it
 * is still the line's own node — pushing it into a host's state means every
 * render of the line sets that state, and the host re-rendering the line sets it
 * again. With no target in context it renders inline, exactly as before.
 */
export const DetailHostContext = createContext<HTMLElement | null>(null);

export function DetailHostProvider({
  target,
  children,
}: {
  target: HTMLElement | null;
  children: ReactNode;
}) {
  return (
    <DetailHostContext.Provider value={target}>
      {children}
    </DetailHostContext.Provider>
  );
}

export function WordDetail({ children }: { children: ReactNode }) {
  const target = useContext(DetailHostContext);
  if (!target) return <>{children}</>;
  return createPortal(children, target);
}
