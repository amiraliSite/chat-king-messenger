import { ref, onMounted, onUnmounted } from 'vue';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __ckInstallPrompt?: BeforeInstallPromptEvent | null;
    __ckAppInstalled?: boolean;
  }
}

export type InstallTriggerResult = 'installed' | 'dismissed' | 'ios' | 'inapp' | 'manual';

export function usePWAInstall() {
  const deferredPrompt = ref<BeforeInstallPromptEvent | null>(
    typeof window !== 'undefined' ? window.__ckInstallPrompt ?? null : null
  );
  const isInstalled = ref(
    typeof window !== 'undefined' ? !!window.__ckAppInstalled : false
  );
  const isIOS = ref(false);
  const isInAppBrowser = ref(false);
  const isNetworkOnline = ref(typeof navigator !== 'undefined' ? navigator.onLine : true);

  let standaloneMql: MediaQueryList | null = null;

  const syncFromWindow = () => {
    if (window.__ckAppInstalled) {
      isInstalled.value = true;
      deferredPrompt.value = null;
      return;
    }
    if (window.__ckInstallPrompt) {
      deferredPrompt.value = window.__ckInstallPrompt;
    }
  };

  const onBeforeInstallPrompt = (e: Event) => {
    e.preventDefault();
    const promptEvt = e as BeforeInstallPromptEvent;
    window.__ckInstallPrompt = promptEvt;
    deferredPrompt.value = promptEvt;
  };

  const onAppInstalled = () => {
    window.__ckAppInstalled = true;
    window.__ckInstallPrompt = null;
    isInstalled.value = true;
    deferredPrompt.value = null;
  };

  const onStandaloneChange = (ev: MediaQueryListEvent) => {
    if (ev.matches) {
      isInstalled.value = true;
      deferredPrompt.value = null;
    }
  };

  const onOnline = () => {
    isNetworkOnline.value = true;
  };

  const onOffline = () => {
    isNetworkOnline.value = false;
  };

  onMounted(() => {
    standaloneMql = window.matchMedia('(display-mode: standalone)');
    const standalone =
      standaloneMql.matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
      !!window.__ckAppInstalled;
    isInstalled.value = standalone;

    const ua = window.navigator.userAgent.toLowerCase();
    isIOS.value = /iphone|ipad|ipod/.test(ua);
    isInAppBrowser.value =
      /telegram|instagram|fban|fbav|fb_iab|whatsapp|line\/|micromessenger|snapchat|; wv\)/.test(ua);

    syncFromWindow();

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    window.addEventListener('ck-install-ready', syncFromWindow);
    window.addEventListener('ck-install-done', onAppInstalled);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    standaloneMql.addEventListener?.('change', onStandaloneChange);
  });

  onUnmounted(() => {
    window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.removeEventListener('appinstalled', onAppInstalled);
    window.removeEventListener('ck-install-ready', syncFromWindow);
    window.removeEventListener('ck-install-done', onAppInstalled);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    standaloneMql?.removeEventListener?.('change', onStandaloneChange);
  });

  async function triggerInstall(): Promise<InstallTriggerResult> {
    const promptEvt = deferredPrompt.value || window.__ckInstallPrompt || null;
    if (promptEvt) {
      // Clear immediately since browsers allow calling prompt() only once per event
      deferredPrompt.value = null;
      window.__ckInstallPrompt = null;
      try {
        await promptEvt.prompt();
        const { outcome } = await promptEvt.userChoice;
        if (outcome === 'accepted') {
          window.__ckAppInstalled = true;
          isInstalled.value = true;
          return 'installed';
        }
        return 'dismissed';
      } catch {
        // Fall through to helpful fallback only if browser rejected prompt()
      }
    }
    if (isIOS.value) {
      return 'ios';
    }
    if (isInAppBrowser.value) {
      return 'inapp';
    }
    return 'manual';
  }

  return {
    canPromptInstall: deferredPrompt,
    isInstalled,
    isIOS,
    isInAppBrowser,
    isNetworkOnline,
    triggerInstall,
  };
}
