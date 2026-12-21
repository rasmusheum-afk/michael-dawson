// The app frame. Phase 3 builds the Project Browser, the Deck and the Desk here.
import type { ReactNode } from "react";

export interface AppProps {
  /** A plain message when the browser cannot run the app, otherwise null. */
  unsupported: string | null;
  /** Whether the page is cross-origin isolated, so shared memory is available. */
  isolated: boolean;
  /** Which build is running, shown so the owner can tell versions apart. */
  build?: string;
  children?: ReactNode;
}

export function App({ unsupported, isolated, build, children }: AppProps) {
  if (unsupported) {
    return <main role="alert" style={{ padding: 32, maxWidth: 520 }}>{unsupported}</main>;
  }
  return (
    <main style={{ padding: 32 }}>
      <h1 style={{ margin: 0, fontWeight: 600 }}>Michael Dawson</h1>
      <p style={{ color: "var(--md-text-dim)" }} data-testid="isolation">
        {isolated ? "Shared memory is on." : "Shared memory is off; using message transfer."}
      </p>
      {build ? <p style={{ color: "var(--md-text-dim)", fontSize: "calc(12px * var(--md-type, 1))" }} data-testid="build">Build {build}</p> : null}
      {children}
    </main>
  );
}
