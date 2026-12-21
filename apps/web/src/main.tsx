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
  if ('caches' in window) {
    caches.delete('workspace-scripts').catch(() => {});
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
