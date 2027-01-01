import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { CrashBoundary } from './components/CrashBoundary';
import { installGlobalCrashHandlers } from './engine/crashReporter';
import { installExternalLinkInterceptor } from './utils/openExternalUrl';

installGlobalCrashHandlers();
installExternalLinkInterceptor();

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

if (import.meta.env.PROD && !isTauri && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      // Service worker registration failed silently
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CrashBoundary>
      <App />
    </CrashBoundary>
  </StrictMode>
);
