import { createApp } from 'vue';
import { registerSW } from 'virtual:pwa-register';
import './style.css';
import App from './App.vue';

registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, r) {
    if (!r) return;
    r.update().catch(() => {});
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        r.update().catch(() => {});
      }
    });
  },
});

createApp(App).mount('#app');
