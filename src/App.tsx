import { useCallback, useEffect, useRef, useState } from 'react';
import { Engine } from './engine/Engine';
import type { HudState, Toast } from './engine/Engine';
import { Hud } from './components/Hud';
import { HelmetOverlay } from './components/HelmetOverlay';
import { StartScreen } from './components/StartScreen';

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [started, setStarted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [fatal, setFatal] = useState('');

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let eng: Engine | null = null;
    try {
      eng = new Engine(
        el,
        (s) => setHud(s),
        (t) => {
          setToasts((ts) => [...ts.slice(-3), t]);
          window.setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== t.id)), 3600);
        },
      );
      setEngine(eng);
      (window as unknown as { __engine?: Engine }).__engine = eng;
    } catch (e) {
      console.error(e);
      setFatal('Не вдалося запустити 3D (WebGL). Спробуй інший браузер або увімкни апаратне прискорення.');
    }
    return () => {
      eng?.dispose();
      setEngine(null);
    };
  }, []);

  const startMouse = useCallback(() => {
    if (!engine) return;
    engine.start('mouse');
    setStarted(true);
  }, [engine]);

  const startCamera = useCallback(async () => {
    if (!engine) return;
    setLoading(true);
    setError('');
    const ok = await engine.enableCamera(setStatus);
    setLoading(false);
    if (ok) {
      engine.start('camera');
      setStarted(true);
    } else {
      setError('Не вдалося увімкнути камеру (немає дозволу або камера зайнята). Можна грати мишкою.');
    }
  }, [engine]);

  const switchToCamera = useCallback(async () => {
    if (!engine || loading) return;
    setLoading(true);
    const ok = await engine.enableCamera(setStatus);
    setLoading(false);
    if (!ok) {
      const t: Toast = { id: Date.now(), text: '📷 Камера недоступна — граємо мишкою', kind: 'warn' };
      setToasts((ts) => [...ts, t]);
      window.setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== t.id)), 3600);
      engine.useMouse();
    }
  }, [engine, loading]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#111]">
      <div ref={containerRef} className="absolute inset-0" />
      <HelmetOverlay engine={engine} />
      {started && engine && hud && (
        <Hud hud={hud} engine={engine} toasts={toasts} onCamera={switchToCamera} cameraLoading={loading} />
      )}
      {!started && (
        <StartScreen onMouse={startMouse} onCamera={startCamera} loading={loading} status={status} error={error || fatal} ready={!!engine} />
      )}
    </div>
  );
}
