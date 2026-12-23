/**
 * Pages that load on demand and can also be loaded before they are rendered.
 *
 * `React.lazy` suspends on its first render even when its chunk is already there. React then
 * commits the fallback, and keeps any fallback on screen for at least 300 ms, so a page that
 * was ready in 100 ms showed up after 400 to 900 ms (Story 36.1, Epic 36 ADR-1). A page made
 * here renders at once when its chunk has been preloaded, and suspends like `React.lazy` when
 * it has not.
 */

import { lazy, useState, type ComponentType } from 'react';

export interface LazyPage {
  (): React.JSX.Element;
  /** Load the page's chunk, so that its first render does not suspend. */
  preload: () => Promise<unknown>;
}

/** Makes the pages of one chunk: preloading one of them makes all of them ready. */
export function pageChunk<M>(
  load: () => Promise<M>
): (pick: (module: M) => ComponentType) => LazyPage {
  let loaded: M | undefined;
  const preload = async () => (loaded = await load());

  return (pick) => {
    const Suspending = lazy(async () => ({ default: pick(await preload()) }));

    function Page() {
      // Chosen once per mount: another component type later would remount the page
      const [Component] = useState<ComponentType>(() =>
        loaded === undefined ? Suspending : pick(loaded)
      );
      return <Component />;
    }
    return Object.assign(Page, { preload });
  };
}
