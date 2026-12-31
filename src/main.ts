import { createApp } from 'vue';
import { registerSW } from 'virtual:pwa-register';
import './style.css';
import App from './App.vue';

let lastSwCheck = 0;
registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, r) {
    if (!r) return;
    lastSwCheck = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - lastSwCheck > 10 * 60 * 1000) {
        lastSwCheck = Date.now();
        r.update().catch(() => {});
      }
    });
  },
});

createApp(App).mount('#app');
