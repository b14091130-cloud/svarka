interface Props {
  onMouse: () => void;
  onCamera: () => void;
  loading: boolean;
  status: string;
  error: string;
  ready: boolean;
}

const features = [
  ['🔥', 'Вари сталь MIG-пальником', 'шов розжарюється, світиться й намертво з’єднує деталі'],
  ['🪚', 'Пиляй дошки ножівкою', 'рухами вперед-назад, з тирсою та звуком'],
  ['⚙️', 'Ріж метал болгаркою', 'сноп іскор, диск крутиться, деталь розпадається'],
  ['✋', 'Руками через вебкамеру', 'як у VR: щипок — взяв, розтиснув — поклав'],
];

export function StartScreen({ onMouse, onCamera, loading, status, error, ready }: Props) {
  return (
    <div className="absolute inset-0 z-30 flex overflow-y-auto bg-gradient-to-r from-black/90 via-black/60 to-black/0">
      <div className="my-auto w-full max-w-xl px-6 py-8 text-white sm:px-12">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.3em] text-orange-400">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-orange-400" />
          Гаражна майстерня • 3D
        </div>
        <h1 className="mt-3 text-5xl font-black leading-[0.95] sm:text-6xl">
          Симулятор
          <br />
          <span className="bg-gradient-to-r from-orange-400 via-amber-300 to-yellow-200 bg-clip-text text-transparent">зварника</span>
        </h1>
        <p className="mt-4 max-w-md text-[15px] text-zinc-300">
          Той самий верстак: перфопанель з інструментами, сині ящички, полиця з LED-підсвіткою і сині двері з наліпками. Бери
          інструменти своїми руками через камеру.
        </p>

        <ul className="mt-5 grid gap-2">
          {features.map(([icon, title, sub]) => (
            <li key={title} className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 backdrop-blur-sm">
              <span className="text-xl leading-6">{icon}</span>
              <span>
                <span className="font-semibold text-white">{title}</span>
                <span className="block text-sm text-zinc-400">{sub}</span>
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <button
            onClick={onCamera}
            disabled={loading || !ready}
            className="group relative overflow-hidden rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-6 py-4 text-left font-bold text-black shadow-lg shadow-orange-500/30 transition hover:brightness-110 disabled:opacity-60"
          >
            <span className="text-lg">📷 Грати руками</span>
            <span className="block text-xs font-medium text-black/70">через вебкамеру (рекомендовано)</span>
          </button>
          <button
            onClick={onMouse}
            disabled={loading || !ready}
            className="rounded-xl border border-white/20 bg-white/10 px-6 py-4 text-left font-bold text-white transition hover:bg-white/20 disabled:opacity-60"
          >
            <span className="text-lg">🖱️ Грати мишкою</span>
            <span className="block text-xs font-medium text-zinc-400">без камери</span>
          </button>
        </div>

        {loading && (
          <div className="mt-4 flex items-center gap-3 text-amber-200">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-amber-200 border-t-transparent" />
            {status || 'Завантаження…'}
          </div>
        )}
        {error && <div className="mt-4 rounded-lg border border-red-500/40 bg-red-950/60 px-3 py-2 text-sm text-red-200">{error}</div>}

        <p className="mt-5 max-w-md text-xs leading-relaxed text-zinc-500">
          🔒 Відео обробляється тільки у твоєму браузері (MediaPipe) і нікуди не надсилається. Порада: добре світло, рука на відстані
          40–70 см від камери, долоня до екрана. Тягнешся до екрана — рука опускається до верстака.
        </p>
      </div>
    </div>
  );
}
