import { ThemeProvider } from '@mastra/playground-ui/components/ThemeProvider';
import { TooltipProvider } from '@mastra/playground-ui/components/Tooltip';
import { takeToken } from '@goalkeeper/sdk/web';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { Shell } from './Shell.tsx';
import './styles.css';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
// The dev server may hand over a token (vet's harness does); a built page never does.
takeToken(import.meta.env.DEV ? import.meta.env.VITE_GOALKEEPER_DEV_TOKEN : undefined);
if (import.meta.env.DEV) {
  // vet waits for this before touching the page, and reads what the page has loaded.
  Object.assign(window, {
    __vet: {
      state: () => Object.fromEntries(queryClient.getQueryCache().getAll().map(q => [String(q.queryKey[0]), q.state.data])),
    },
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider defaultTheme="system" storageKey="goalkeeper.theme">
      <TooltipProvider delayDuration={0}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <Shell />
          </BrowserRouter>
        </QueryClientProvider>
      </TooltipProvider>
    </ThemeProvider>
  </StrictMode>,
);
