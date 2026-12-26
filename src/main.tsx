import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { registerPwaServiceWorker } from './core/pwa';
import './index.css';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('OpenDict root container #root not found');
}

registerPwaServiceWorker();

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
