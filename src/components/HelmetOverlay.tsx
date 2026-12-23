import { useEffect, useRef } from 'react';
import type { Engine } from '../engine/Engine';

/** Welding helmet frame, green lens tint and arc flash – animated every frame without React re-renders. */
export function HelmetOverlay({ engine }: { engine: Engine | null }) {
  const frame = useRef<HTMLDivElement>(null);
  const tint = useRef<HTMLDivElement>(null);
  const flash = useRef<HTMLDivElement>(null);
  const shade = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!engine) return;
    let raf = 0;
    let pos = 0;
    let last = performance.now();
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const o = engine.getOverlay();
      pos += ((o.helmet ? 1 : 0) - pos) * (1 - Math.exp(-11 * dt));
      if (frame.current) {
        frame.current.style.transform = `translateY(${(1 - pos) * -108}%)`;
        frame.current.style.opacity = String(Math.min(1, pos * 1.6));
      }
      if (tint.current) tint.current.style.opacity = String(pos * (0.55 + o.helmetDark * 0.4));
      if (flash.current) flash.current.style.opacity = String(o.flash * (0.32 + Math.random() * 0.28));
      if (shade.current) {
        shade.current.textContent = o.helmet ? (o.helmetDark > 0.5 ? 'SHADE 11 • ДУГА' : 'SHADE 4 • ГОТОВО') : '';
        shade.current.style.color = o.helmetDark > 0.5 ? '#9be37a' : '#71717a';
      }
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [engine]);

  return (
    // NOTE: no z-index here – a stacking context would isolate mix-blend-mode from the WebGL canvas below
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      <div ref={tint} className="absolute inset-0" style={{ background: '#86b85e', mixBlendMode: 'multiply', opacity: 0 }} />
      <div
        ref={flash}
        className="absolute inset-0"
        style={{
          background: 'radial-gradient(circle at 50% 62%, #ffffff 0%, #e4eeff 35%, #a9c2ff 100%)',
          mixBlendMode: 'screen',
          opacity: 0,
        }}
      />
      <div ref={frame} className="absolute inset-0" style={{ transform: 'translateY(-108%)', opacity: 0 }}>
        <div
          className="absolute"
          style={{
            left: '4.5%',
            right: '4.5%',
            top: '6%',
            bottom: '8%',
            borderRadius: '40px',
            boxShadow: '0 0 0 220vmax rgba(16,17,19,0.96), inset 0 0 70px 24px rgba(0,0,0,0.8)',
          }}
        />
        <div className="absolute left-1/2 top-[1.6%] h-2 w-40 -translate-x-1/2 rounded-full bg-zinc-700/80" />
        <div ref={shade} className="absolute bottom-[2.6%] left-1/2 -translate-x-1/2 font-mono text-[11px] tracking-[0.3em]" />
      </div>
    </div>
  );
}
