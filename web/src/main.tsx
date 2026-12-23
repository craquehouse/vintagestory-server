import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/api/query-client';
import { reloadForStaleChunk } from '@/lib/stale-chunk-reload';
import App, { preloadPage } from './App.tsx';
import './styles/index.css';

window.addEventListener('vite:preloadError', () => reloadForStaleChunk());

/**
 * How long the first render waits for the page's chunk. React keeps a fallback on screen for
 * at least 300 ms, so waiting this long never shows the page later than the fallback would.
 * After it, the layout and "Loading..." show while the chunk is still on its way.
 */
const PRELOAD_WAIT_MS = 300;

function renderApp() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </StrictMode>
  );
}

// Not a top-level await: the page chunks import from this module's chunk, so they would wait
// for it while it waits for them, and every page would open at the limit.
void Promise.race([
  // A chunk that fails to load is reported by the page's error boundary, once it renders
  preloadPage(window.location.pathname).catch(() => {}),
  new Promise((resolve) => setTimeout(resolve, PRELOAD_WAIT_MS)),
]).then(renderApp);
