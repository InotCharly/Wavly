import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

registerSW({
  immediate: true,
  onRegisterError() {
    // Silent recovery if browser disables service workers in restricted embeds
  },
});

createRoot(document.getElementById('root')!).render(<App />);
