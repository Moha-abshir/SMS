import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { tryRecoverChunkError } from './lib/lazyWithRetry';
import './index.css';

window.addEventListener('vite:preloadError', (event) => {
  if (tryRecoverChunkError()) {
    event.preventDefault();
  }
});

// Drop deprecated runtime script cache that could store SPA-fallback HTML under /assets/.
if ('caches' in window) {
  caches.delete('workspace-scripts').catch(() => {});
}

// Clean up any stale service worker registered previously in dev mode.
if (import.meta.env.DEV && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => {
      registrations.forEach((registration) => {
        void registration.unregister();
      });
    })
    .catch(() => {});
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
