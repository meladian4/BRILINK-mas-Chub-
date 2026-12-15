import { useMemo } from 'react';
import { formatIDR, formatNumber, jakartaTodayISO } from '../lib/format';

export interface ShiftGreetingData {
  mode: 'OPEN' | 'CLOSE';
  employeeName: string;
  branchName: string;
  shiftLabel?: string;
  openingBalance?: number;
  openedTimeLabel?: string;
  txCount?: number;
  netFee?: number;
  discrepancy?: number;
}

interface ParticleSpec {
  char: string;
  color: string;
  shadow: string;
}

interface DailyTheme {
  name: string;
  icon: string;
  particles: ParticleSpec[];
}

const DAILY_THEMES: DailyTheme[] = [
  {
    name: 'Salju & Kilau',
    icon: '❄️',
    particles: [
      { char: '❄', color: '#ffffff', shadow: '0 0 6px rgba(125,211,252,0.9)' },
      { char: '✦', color: '#fde047', shadow: '0 0 6px rgba(250,204,21,0.85)' },
      { char: '•', color: '#bae6fd', shadow: '0 0 5px rgba(56,189,248,0.85)' },
    ],
  },
  {
    name: 'Bunga Sakura',
    icon: '🌸',
    particles: [
      { char: '🌸', color: '#fbcfe8', shadow: '0 0 6px rgba(244,114,182,0.8)' },
      { char: '🌺', color: '#fda4af', shadow: '0 0 6px rgba(251,113,133,0.8)' },
      { char: '✿', color: '#f9a8d4', shadow: '0 0 5px rgba(244,114,182,0.7)' },
    ],
  },
  {
    name: 'Bintang & Cahaya',
    icon: '✨',
    particles: [
      { char: '✨', color: '#fde047', shadow: '0 0 6px rgba(250,204,21,0.9)' },
      { char: '✦', color: '#ffffff', shadow: '0 0 6px rgba(255,255,255,0.85)' },
      { char: '⭐', color: '#fcd34d', shadow: '0 0 6px rgba(251,191,36,0.85)' },
    ],
  },
  {
    name: 'Daun & Kesegaran',
    icon: '🍃',
    particles: [
      { char: '🍃', color: '#6ee7b7', shadow: '0 0 6px rgba(52,211,153,0.8)' },
      { char: '🌿', color: '#a7f3d0', shadow: '0 0 6px rgba(16,185,129,0.75)' },
      { char: '✿', color: '#fde047', shadow: '0 0 5px rgba(250,204,21,0.75)' },
    ],
  },
  {
    name: 'Konfeti Perayaan',
    icon: '🎉',
    particles: [
      { char: '✦', color: '#fde047', shadow: '0 0 6px rgba(250,204,21,0.85)' },
      { char: '•', color: '#34d399', shadow: '0 0 5px rgba(52,211,153,0.8)' },
      { char: '✧', color: '#f9a8d4', shadow: '0 0 6px rgba(244,114,182,0.8)' },
      { char: '•', color: '#60a5fa', shadow: '0 0 5px rgba(96,165,250,0.85)' },
    ],
  },
  {
    name: 'Bunga Matahari',
    icon: '🌻',
    particles: [
      { char: '🌼', color: '#fef08a', shadow: '0 0 6px rgba(250,204,21,0.85)' },
      { char: '🌻', color: '#fde047', shadow: '0 0 6px rgba(234,179,8,0.85)' },
      { char: '✨', color: '#ffffff', shadow: '0 0 6px rgba(255,255,255,0.8)' },
    ],
  },
];

const OPEN_QUOTES = [
  'Bismillah, semoga shift hari ini lancar, teliti, amanah, dan penuh berkah. Jangan lupa bersyukur hari ini dan ibadahnya jangan ditinggal!',
  'Semangat bertugas! Rezeki yang berkah berawal dari kejujuran, ketelitian, dan pelayanan terbaik untuk setiap pelanggan.',
  'Awali shift dengan doa dan senyuman. Semoga setiap transaksi hari ini dimudahkan dan membawa keberkahan bagi kita semua.',
  'Selamat bekerja dengan penuh semangat! Jaga ketelitian saldo, jaga amanah outlet, dan tetap sempatkan beribadah di sela kesibukan.',
];

const CLOSE_QUOTES = [
  'Terima kasih atas kerja keras dan ketelitiannya menjaga outlet hari ini. Selamat beristirahat, jangan lupa bersyukur hari ini dan ibadahnya jangan ditinggal!',
  'Alhamdulillah satu shift lagi tuntas dengan amanah. Terima kasih sudah berjuang hari ini, selamat pulang dan berkumpul bersama keluarga!',
  'Lelahmu hari ini adalah bagian dari ikhtiar terbaikmu. Terima kasih atas dedikasinya, jangan lupa bersyukur hari ini!',
  'Terima kasih sudah menjaga kepercayaan outlet dan pelanggan hari ini. Selamat beristirahat dan semoga esok lebih berkah lagi!',
];

function getDaySeed(isoDate: string): number {
  const parts = isoDate.split('-').map((n) => Number.parseInt(n, 10) || 0);
  return parts[0] * 366 + parts[1] * 31 + parts[2];
}

export function ShiftGreetingModal({
  data,
  onClose,
}: {
  data: ShiftGreetingData | null;
  onClose: () => void;
}) {
  const todayIso = jakartaTodayISO();
  const daySeed = getDaySeed(todayIso);
  const theme = DAILY_THEMES[daySeed % DAILY_THEMES.length];

  const quote = useMemo(() => {
    if (!data) return '';
    const list = data.mode === 'OPEN' ? OPEN_QUOTES : CLOSE_QUOTES;
    return list[daySeed % list.length];
  }, [data, daySeed]);

  const particleItems = useMemo(() => {
    return Array.from({ length: 30 }, (_, i) => {
      const spec = theme.particles[i % theme.particles.length];
      return {
        key: i,
        char: spec.char,
        color: spec.color,
        shadow: spec.shadow,
        left: `${(i * 17 + 4) % 97}%`,
        fontSize: `${12 + (i % 7) * 2}px`,
        duration: `${4.2 + (i % 5) * 0.85}s`,
        delay: `${-(i * 0.45)}s`,
      };
    });
  }, [theme]);

  if (!data) return null;

  const isOpen = data.mode === 'OPEN';

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[110] flex items-center justify-center overflow-hidden bg-slate-900/80 p-4 backdrop-blur-xs"
    >
      {/* Daily Falling Theme Particles */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {particleItems.map((p) => (
          <span
            key={p.key}
            className="shift-particle"
            style={{
              left: p.left,
              fontSize: p.fontSize,
              color: p.color,
              textShadow: p.shadow,
              animationDuration: p.duration,
              animationDelay: p.delay,
            }}
          >
            {p.char}
          </span>
        ))}
      </div>

      <div
        className={`shift-card-pop relative z-10 w-full max-w-sm space-y-4 rounded-2xl border bg-white p-6 text-center shadow-2xl ${
          isOpen ? 'border-blue-200' : 'border-emerald-200'
        }`}
      >
        <div
          className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl text-3xl ${
            isOpen ? 'bg-blue-50' : 'bg-emerald-50'
          }`}
        >
          {isOpen ? theme.icon : '🎁'}
        </div>

        <div className="space-y-1.5">
          <div
            className={`inline-block rounded-full px-3 py-0.5 text-[11px] font-bold ${
              isOpen
                ? 'bg-blue-50 text-[#2563EB]'
                : data.discrepancy === 0
                  ? 'bg-emerald-50 text-[#16A34A]'
                  : 'bg-amber-50 text-amber-700'
            }`}
          >
            {isOpen
              ? `${data.branchName}${data.shiftLabel ? ` • ${data.shiftLabel}` : ''}`
              : data.discrepancy === 0
                ? `${data.branchName} • Saldo Balance Rp0`
                : `${data.branchName} • Shift Selesai`}
          </div>

          <h2 className="text-lg font-extrabold text-[#102A56]">
            {isOpen
              ? `Selamat Bertugas, ${data.employeeName}!`
              : `Terima Kasih, ${data.employeeName}!`}
          </h2>

          <p className="text-xs leading-relaxed text-slate-600">
            &ldquo;{quote}&rdquo;
          </p>
        </div>

        {isOpen ? (
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#F3F6FA] p-3 text-xs">
            <div>
              <div className="text-[11px] text-slate-500">Jam Buka</div>
              <div className="mt-0.5 font-bold text-[#102A56]">
                {data.openedTimeLabel || 'Baru saja'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Modal Awal</div>
              <div className="mt-0.5 font-extrabold tabular-nums text-[#2563EB]">
                {formatIDR(data.openingBalance || 0)}
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#F3F6FA] p-3 text-xs">
            <div>
              <div className="text-[11px] text-slate-500">Transaksi BRILink</div>
              <div className="mt-0.5 font-extrabold tabular-nums text-[#102A56]">
                {formatNumber(data.txCount || 0)} trx
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Fee Bersih Shift</div>
              <div className="mt-0.5 font-extrabold tabular-nums text-[#16A34A]">
                +{formatIDR(data.netFee || 0)}
              </div>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className={`w-full rounded-xl py-2.5 text-sm font-bold text-white transition ${
            isOpen
              ? 'bg-[#2563EB] hover:bg-[#1D4ED8]'
              : 'bg-[#16A34A] hover:bg-[#15803D]'
          }`}
        >
          {isOpen ? 'Siap Bertugas! 🚀' : 'Selesai & Tutup 🤲'}
        </button>
      </div>
    </div>
  );
}
