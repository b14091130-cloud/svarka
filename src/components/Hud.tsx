import { useEffect, useRef, useState } from 'react';
import type { Engine, HudState, SpawnKind, Toast } from '../engine/Engine';
import { cn } from '../utils/cn';

interface Props {
  hud: HudState;
  engine: Engine;
  toasts: Toast[];
  onCamera: () => void;
  cameraLoading: boolean;
}

const SPAWN: { kind: SpawnKind; label: string; icon: string; key: string }[] = [
  { kind: 'plate', label: 'Сталева пластина', icon: '⬛', key: '1' },
  { kind: 'bar', label: 'Сталевий профіль', icon: '▬', key: '2' },
  { kind: 'strip', label: 'Сталева смуга', icon: '➖', key: '5' },
  { kind: 'plank', label: 'Дошка', icon: '🪵', key: '3' },
  { kind: 'beam', label: 'Брус', icon: '🟫', key: '4' },
];

function Btn({
  children,
  onClick,
  active,
  title,
  className,
}: {
  children: React.ReactNode;
  onClick: () => void;
  active?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={cn(
        'pointer-events-auto flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-semibold backdrop-blur-md transition',
        active
          ? 'border-orange-400/70 bg-orange-500/90 text-black shadow-lg shadow-orange-500/30'
          : 'border-white/15 bg-black/55 text-white hover:bg-black/75',
        className,
      )}
    >
      {children}
    </button>
  );
}

function Toggle({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1.5 text-sm">
      <span>{label}</span>
      <button
        onClick={() => onChange(!value)}
        className={cn('relative h-6 w-11 rounded-full transition', value ? 'bg-orange-500' : 'bg-zinc-600')}
      >
        <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all', value ? 'left-[22px]' : 'left-0.5')} />
      </button>
    </label>
  );
}

function CameraPreview({ engine, hud }: { engine: Engine; hud: HudState }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    engine.setPreviewCanvas(ref.current);
    return () => engine.setPreviewCanvas(null);
  }, [engine]);
  const bar = (side: 'L' | 'R', label: string, color: string) => {
    const h = hud.hands[side];
    const v = h.height === null ? null : Math.max(0, Math.min(1, h.height / 0.6));
    return (
      <div className="flex flex-col items-center gap-1">
        <div className="relative h-[150px] w-3 overflow-hidden rounded-full bg-white/10">
          <div className="absolute inset-x-0 bottom-0 h-[9%] bg-green-500/50" />
          {v !== null && (
            <div className="absolute inset-x-0 h-1.5 rounded-full transition-all duration-100" style={{ bottom: `calc(${v * 100}% - 3px)`, background: color }} />
          )}
        </div>
        <span className={cn('text-[10px] font-bold', h.visible ? 'text-white' : 'text-zinc-600')}>{label}</span>
      </div>
    );
  };
  return (
    <div className="pointer-events-auto flex items-end gap-2 rounded-2xl border border-white/10 bg-black/55 p-2 backdrop-blur-md">
      <div className="flex gap-1.5 pb-1" title="Висота руки над верстаком (зелена зона — торкання)">
        {bar('L', 'Л', '#38c6ff')}
        {bar('R', 'П', '#ffb020')}
      </div>
      <div>
        <canvas ref={ref} width={224} height={168} className="block h-[126px] w-[168px] rounded-lg bg-black sm:h-[168px] sm:w-[224px]" />
        <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-zinc-400">
          <span>{hud.status}</span>
          <button onClick={() => engine.calibrate()} className="rounded bg-white/10 px-1.5 py-0.5 text-white hover:bg-white/20">
            Калібр. (C)
          </button>
        </div>
      </div>
    </div>
  );
}

export function Hud({ hud, engine, toasts, onCamera, cameraLoading }: Props) {
  const [menu, setMenu] = useState<'none' | 'spawn' | 'settings'>('none');
  const [help, setHelp] = useState(true);
  const isCam = hud.mode === 'camera';
  const R = hud.hands.R;
  const L = hud.hands.L;
  const toolInHand = R.heldTool ?? L.heldTool;

  useEffect(() => {
    const t = setTimeout(() => setHelp(false), 14000);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="pointer-events-none absolute inset-0 z-20 select-none text-white">
      {/* top-left status */}
      <div className="absolute left-3 top-3 flex max-w-[46vw] flex-col gap-2 sm:left-4 sm:top-4">
        <div className="rounded-2xl border border-white/10 bg-black/55 px-4 py-3 backdrop-blur-md">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-orange-300">
            <span className={cn('h-2 w-2 rounded-full', hud.arcOn ? 'animate-ping bg-sky-300' : 'bg-orange-400')} />
            Майстерня
          </div>
          <div className="mt-1 text-xs text-zinc-300">{isCam ? '📷 ' : '🖱️ '}{hud.status}</div>
          <div className="mt-2 space-y-0.5 text-sm">
            {isCam && (
              <div className={cn(L.visible ? 'text-white' : 'text-zinc-500')}>
                🤚 Ліва: <span className="font-semibold text-sky-300">{L.held ?? (L.visible ? '—' : 'не видно')}</span>
              </div>
            )}
            <div className={cn(R.visible ? 'text-white' : 'text-zinc-500')}>
              ✋ {isCam ? 'Права' : 'Рука'}: <span className="font-semibold text-amber-300">{R.held ?? (R.visible ? '—' : isCam ? 'не видно' : '—')}</span>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-zinc-400">
            <span>Шов: <b className="text-zinc-200">{hud.weldCm.toFixed(1)} см</b></span>
            <span>З’єднань: <b className="text-zinc-200">{hud.joins}</b></span>
            <span>Розрізів: <b className="text-zinc-200">{hud.cuts}</b></span>
          </div>
        </div>
      {/* help card – under the status panel, over the (decorative) pegboard */}
      {help && (
        <div className="pointer-events-auto max-h-[calc(100vh-300px)] w-[268px] overflow-y-auto rounded-2xl border border-white/10 bg-black/70 px-3.5 py-3 text-[13px] leading-snug backdrop-blur-md">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-widest text-orange-300">Як грати</span>
            <button onClick={() => setHelp(false)} className="text-zinc-400 hover:text-white">
              ✕
            </button>
          </div>
          {isCam ? (
            <ul className="space-y-1.5 text-zinc-200">
              <li>✋ Долоня до камери — бачиш свої руки</li>
              <li>🤏 Наведи руку на предмет і <b>зведи пальці</b> (щипок/кулак) — взяти. Розкрий долоню на пів секунди — покласти</li>
              <li>↕️ Ближче до екрана — рука <b>нижче</b> до верстака</li>
              <li>🔄 Нахил кисті — поворот предмета</li>
              <li>🔥 Пальник до металу — дуга. Веди вздовж стику двох деталей — вони зварюються</li>
              <li>🪚 Пилку на дошку і рухай рукою туди-сюди (у будь-який бік)</li>
              <li>⚙️ Болгарку на метал — тримай</li>
              <li>🎥 V — вигляд як на фото / ближче</li>
              <li className="text-zinc-400">Пробіл — працювати, якщо глибина погано ловиться</li>
            </ul>
          ) : (
            <ul className="space-y-1.5 text-zinc-200">
              <li>🖱️ <b>ЛКМ</b> — взяти / покласти</li>
              <li>🔥 <b>ПКМ</b> або <b>Пробіл</b> (тримати) — працювати інструментом</li>
              <li>🎡 Колесо, Q / E — повернути</li>
              <li>📐 R / F — поставити деталь на ребро</li>
              <li>🛡️ M — маска • 1–5 — нові деталі</li>
              <li>🎥 V — вигляд як на фото / ближче</li>
              <li className="text-zinc-400">Поклади дві пластини впритул і проведи пальником по стику — вони зваряться.</li>
            </ul>
          )}
        </div>
      )}

      </div>

      {/* top-right controls */}
      <div className="absolute right-3 top-3 flex max-w-[52vw] flex-col items-end gap-2 sm:right-4 sm:top-4">
        <div className="flex flex-wrap justify-end gap-2">
          <Btn active={hud.helmet} onClick={() => engine.toggleHelmet()} title="Зварювальна маска (M)">
            🛡️ Маска <kbd className="hidden rounded bg-black/20 px-1 text-[10px] sm:inline">M</kbd>
          </Btn>
          <Btn active={menu === 'spawn'} onClick={() => setMenu(menu === 'spawn' ? 'none' : 'spawn')}>
            ➕ Деталі
          </Btn>
          <Btn active={hud.view === 'photo'} onClick={() => engine.toggleView()} title="Вигляд: як на фото / ближче до верстака (V)">
            🎥 <span className="hidden sm:inline">{hud.view === 'photo' ? 'Ближче' : 'Як на фото'}</span>
          </Btn>
          <Btn onClick={() => engine.resetScene()} title="Повернути все як було">
            ♻️ <span className="hidden sm:inline">Скинути</span>
          </Btn>
          {isCam ? (
            <Btn onClick={() => engine.useMouse()} title="Перейти на мишку">
              🖱️ <span className="hidden sm:inline">Мишка</span>
            </Btn>
          ) : (
            <Btn onClick={onCamera} title="Керування руками через камеру">
              {cameraLoading ? '⏳' : '📷'} <span className="hidden sm:inline">Камера</span>
            </Btn>
          )}
          <Btn active={menu === 'settings'} onClick={() => setMenu(menu === 'settings' ? 'none' : 'settings')} title="Налаштування">
            ⚙️
          </Btn>
          <Btn active={help} onClick={() => setHelp(!help)} title="Підказки">
            ❓
          </Btn>
        </div>

        {menu === 'spawn' && (
          <div className="pointer-events-auto w-60 rounded-2xl border border-white/10 bg-black/75 p-2 backdrop-blur-md">
            {SPAWN.map((s) => (
              <button
                key={s.kind}
                onClick={() => engine.spawn(s.kind)}
                className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-white/10"
              >
                <span className="w-5 text-center">{s.icon}</span>
                <span className="flex-1">{s.label}</span>
                <kbd className="rounded bg-white/10 px-1.5 text-[10px] text-zinc-400">{s.key}</kbd>
              </button>
            ))}
          </div>
        )}

        {menu === 'settings' && (
          <div className="pointer-events-auto w-72 rounded-2xl border border-white/10 bg-black/80 p-4 backdrop-blur-md">
            <div className="text-xs font-bold uppercase tracking-widest text-orange-300">Налаштування</div>
            <div className="mt-3">
              <div className="flex justify-between text-sm">
                <span>Сила струму</span>
                <b className="text-amber-300">{Math.round(hud.amps)} A</b>
              </div>
              <input
                type="range"
                min={60}
                max={200}
                step={5}
                value={hud.amps}
                onChange={(e) => engine.setAmps(Number(e.target.value))}
                className="mt-1 w-full accent-orange-500"
              />
              <div className="text-[11px] text-zinc-500">Більше струму — ширший шов і більше іскор</div>
            </div>
            <div className="mt-2 border-t border-white/10 pt-2">
              <Toggle label="Авто-маска з пальником" value={hud.autoHelmet} onChange={(v) => engine.setAutoHelmet(v)} />
              <Toggle label="Висока якість графіки" value={hud.quality === 'high'} onChange={(v) => engine.setQuality(v ? 'high' : 'low')} />
              <Toggle label="Звук" value={!hud.muted} onChange={(v) => engine.setMuted(!v)} />
            </div>
            {isCam && (
              <div className="mt-2 border-t border-white/10 pt-2">
                <div className="flex justify-between text-sm">
                  <span>Хід руки до екрана</span>
                  <b className="text-amber-300">{Math.round(hud.depthRange * 100)} см</b>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={0.45}
                  step={0.01}
                  value={hud.depthRange}
                  onChange={(e) => engine.setDepthRange(Number(e.target.value))}
                  className="mt-1 w-full accent-orange-500"
                />
                <Toggle label="Інвертувати глибину" value={hud.invertDepth} onChange={(v) => engine.setInvertDepth(v)} />
                <button
                  onClick={() => engine.calibrate()}
                  className="mt-1 w-full rounded-lg bg-white/10 py-2 text-sm font-semibold hover:bg-white/20"
                >
                  🎯 Калібрувати глибину (C)
                </button>
                <div className="mt-1 text-[11px] text-zinc-500">Тримай руку розслаблено перед камерою й натисни — це буде «рука над верстаком».</div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* toasts */}
      <div className="absolute left-1/2 top-3 flex -translate-x-1/2 flex-col items-center gap-2 sm:top-4">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cn(
              'animate-[toastIn_0.25s_ease-out] whitespace-nowrap rounded-full border px-4 py-2 text-sm font-semibold shadow-xl backdrop-blur-md',
              t.kind === 'good' && 'border-green-400/40 bg-green-900/70 text-green-100',
              t.kind === 'warn' && 'border-amber-400/50 bg-amber-900/75 text-amber-100',
              t.kind === 'info' && 'border-white/15 bg-black/70 text-white',
            )}
          >
            {t.text}
          </div>
        ))}
      </div>

      {/* bottom center: meters + hint */}
      <div className="absolute bottom-4 left-1/2 flex w-[min(92vw,640px)] -translate-x-1/2 flex-col items-center gap-2">
        {hud.arcOn && (
          <div className="rounded-2xl border border-sky-300/30 bg-black/65 px-4 py-2 backdrop-blur-md">
            <div className="flex items-center justify-between gap-6 text-sm">
              <span className="font-black tracking-wider text-sky-200">⚡ ДУГА</span>
              <span className="font-mono text-amber-300">{Math.round(hud.amps)} A</span>
            </div>
            <div className="mt-1.5 flex h-2.5 w-64 gap-1">
              <div className={cn('flex-1 rounded-l-full', hud.speed === 'slow' ? 'bg-sky-400' : 'bg-sky-900/50')} />
              <div className={cn('flex-1', hud.speed === 'good' ? 'bg-green-400' : 'bg-green-900/50')} />
              <div className={cn('flex-1 rounded-r-full', hud.speed === 'fast' ? 'bg-red-400' : 'bg-red-900/50')} />
            </div>
            <div className="mt-0.5 flex justify-between text-[10px] text-zinc-400">
              <span>повільно</span>
              <span>темп</span>
              <span>швидко</span>
            </div>
          </div>
        )}
        {hud.cut && (
          <div className="w-64 rounded-2xl border border-amber-300/30 bg-black/65 px-4 py-2 backdrop-blur-md">
            <div className="flex justify-between text-sm">
              <span className="font-bold">{hud.cut.tool === 'Розпил' ? '🪚' : '⚙️'} {hud.cut.tool}</span>
              <span className="font-mono text-amber-300">{Math.round(hud.cut.progress * 100)}%</span>
            </div>
            <div className="mt-1.5 h-2.5 rounded-full bg-white/10">
              <div className="h-2.5 rounded-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all" style={{ width: `${hud.cut.progress * 100}%` }} />
            </div>
          </div>
        )}
        {hud.hint && (
          <div className="max-w-full rounded-full border border-white/10 bg-black/65 px-5 py-2.5 text-center text-sm font-medium shadow-xl backdrop-blur-md sm:text-base">
            {hud.hint}
          </div>
        )}
      </div>

      {/* bottom-right: camera preview or use button */}
      <div className="absolute bottom-24 right-3 flex flex-col items-end gap-2 sm:bottom-4 sm:right-4">
        {isCam && <CameraPreview engine={engine} hud={hud} />}
        {!isCam && toolInHand && toolInHand !== 'hammer' && (
          <button
            onPointerDown={(e) => {
              e.preventDefault();
              engine.setUse(true);
            }}
            onPointerUp={() => engine.setUse(false)}
            onPointerLeave={() => engine.setUse(false)}
            onPointerCancel={() => engine.setUse(false)}
            className="pointer-events-auto h-20 w-20 rounded-full border-4 border-orange-300/60 bg-gradient-to-br from-orange-500 to-red-600 text-3xl shadow-2xl shadow-orange-600/40 active:scale-95 sm:hidden"
          >
            {toolInHand === 'torch' ? '🔥' : toolInHand === 'saw' ? '🪚' : '⚙️'}
          </button>
        )}
      </div>
    </div>
  );
}
