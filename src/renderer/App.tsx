import { useEffect, useState } from 'react';
import type { AppConfig } from '../shared/types';
import BoxWindow from './components/BoxWindow';
import SettingsWindow from './components/SettingsWindow';
import QuickSearchWindow from './components/QuickSearchWindow';
import WelcomeWindow from './components/WelcomeWindow';
import PreviewWindow from './components/PreviewWindow';
import DragGhostWindow from './components/DragGhostWindow';

function parseRoute(
  hash: string
): { page: 'box' | 'settings' | 'search' | 'welcome' | 'preview' | 'drag-ghost'; boxId?: string } {
  const cleaned = hash.replace(/^#/, '');
  if (cleaned.startsWith('/drag-ghost')) {
    return { page: 'drag-ghost' };
  }
  if (cleaned.startsWith('/preview')) {
    return { page: 'preview' };
  }
  if (cleaned.startsWith('/box/')) {
    return { page: 'box', boxId: cleaned.slice('/box/'.length) };
  }
  if (cleaned.startsWith('/search')) {
    return { page: 'search' };
  }
  if (cleaned.startsWith('/welcome')) {
    return { page: 'welcome' };
  }
  return { page: 'settings' };
}

export default function App() {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  const [config, setConfig] = useState<AppConfig | null>(null);

  useEffect(() => {
    const onHashChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onHashChange);

    void window.deskApi.getConfig().then(setConfig);
    const unsub = window.deskApi.onConfigUpdated((nextCfg) => {
      setConfig(nextCfg);
    });

    return () => {
      window.removeEventListener('hashchange', onHashChange);
      unsub();
    };
  }, []);

  useEffect(() => {
    if (!config) return;
    const { appearance } = config;
    const root = document.documentElement;
    root.setAttribute('data-preset', appearance.preset);
    root.style.setProperty('--user-opacity', String(appearance.opacity));
    root.style.setProperty('--glass-specular-opacity', String(appearance.specular));
    root.style.setProperty('--glass-radius', `${appearance.cornerRadius}px`);
  }, [config]);

  return (
    <>
      {/* Apple Liquid Glass 折射透镜滤镜引擎 */}
      <svg width="0" height="0" style={{ position: 'absolute', pointerEvents: 'none' }} aria-hidden="true">
        <defs>
          <filter id="apple-liquid-lens" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.014 0.018"
              numOctaves="2"
              seed="12"
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="10"
              xChannelSelector="R"
              yChannelSelector="G"
              result="refracted"
            />
            <feGaussianBlur in="refracted" stdDeviation="0.35" />
          </filter>
        </defs>
      </svg>

      {!config ? (
        <div className="lg-window-frame">
          <div className="lg-glass" style={{ alignItems: 'center', justifyContent: 'center', fontSize: 12 }}>
            正在准备 Liquid Glass...
          </div>
        </div>
      ) : route.page === 'box' && route.boxId ? (
        <BoxWindow config={config} boxId={route.boxId} />
      ) : route.page === 'search' ? (
        <QuickSearchWindow config={config} />
      ) : route.page === 'welcome' ? (
        <WelcomeWindow config={config} />
      ) : route.page === 'preview' ? (
        <PreviewWindow />
      ) : route.page === 'drag-ghost' ? (
        <DragGhostWindow />
      ) : (
        <SettingsWindow config={config} />
      )}
    </>
  );
}
