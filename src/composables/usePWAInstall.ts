import { ref, onMounted, onUnmounted } from 'vue';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const deferredPrompt = ref<BeforeInstallPromptEvent | null>(null);
  const isInstalled = ref(false);
  const isIOS = ref(false);
  const isNetworkOnline = ref(typeof navigator !== 'undefined' ? navigator.onLine : true);

  const onBeforeInstallPrompt = (e: Event) => {
    e.preventDefault();
    deferredPrompt.value = e as BeforeInstallPromptEvent;
  };

  const onAppInstalled = () => {
    isInstalled.value = true;
    deferredPrompt.value = null;
  };

  const onOnline = () => {
    isNetworkOnline.value = true;
  };

  const onOffline = () => {
    isNetworkOnline.value = false;
  };

  onMounted(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    isInstalled.value = standalone;

    const ua = window.navigator.userAgent.toLowerCase();
    isIOS.value = /iphone|ipad|ipod/.test(ua);

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
  });

  onUnmounted(() => {
    window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.removeEventListener('appinstalled', onAppInstalled);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
  });

  async function triggerInstall(): Promise<'installed' | 'ios' | 'manual'> {
    if (deferredPrompt.value) {
      await deferredPrompt.value.prompt();
      const { outcome } = await deferredPrompt.value.userChoice;
      if (outcome === 'accepted') {
        isInstalled.value = true;
        deferredPrompt.value = null;
        return 'installed';
      }
      return 'manual';
    }
    if (isIOS.value) {
      return 'ios';
    }
    return 'manual';
  }

  return {
    canPromptInstall: deferredPrompt,
    isInstalled,
    isIOS,
    isNetworkOnline,
    triggerInstall,
  };
}
