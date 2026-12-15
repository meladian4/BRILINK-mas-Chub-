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
  'Hari baru, semangat baru! Semoga setiap langkah kerja hari ini dicatat sebagai kebaikan dan pembuka pintu rezeki.',
  'Bismillah untuk tugas hari ini. Fokus pada ketelitian, ramah pada setiap pelanggan, dan jangan lupa tersenyum.',
  'Semoga hari ini diberikan kesehatan, kelancaran, dan ketenangan hati dalam melayani setiap transaksi.',
  'Mulai dengan niat yang baik dan hati yang ikhlas. Kerja jujur dan teliti selalu membawa hasil yang menenangkan.',
  'Selamat bertugas! Semoga segala urusan di outlet hari ini dimudahkan dan dijauhkan dari salah hitung.',
  'Jangan lupa bersyukur atas nikmat sehat dan kesempatan bekerja hari ini. Mari berikan pelayanan terbaik!',
  'Bismillah, tetap tenang walau antrean ramai. Ketelitian nomor satu, keramahan selalu nomor satu juga.',
  'Semoga shift hari ini berjalan mulus dari awal sampai serah terima nanti. Tetap semangat dan jaga ibadah!',
  'Rezeki tidak akan tertukar. Tugas kita adalah bekerja sebaik mungkin dengan jujur, rapi, dan penuh tanggung jawab.',
  'Selamat pagi/siang! Semoga energi positif selalu menemani setiap transaksi yang kamu kerjakan hari ini.',
  'Awali dengan syukur, jalani dengan sabar, dan akhiri dengan lega. Semangat menjaga amanah outlet hari ini!',
  'Setiap pelayanan tulus yang kamu berikan sangat berarti bagi pelanggan dan kemajuan cabang kita. Semangat bertugas!',
  'Bismillah, semoga hari ini penuh keberkahan, pelanggan ramai dan lancar, serta saldo selalu pas sampai akhir shift.',
  'Tetap jaga fokus dan jangan terburu-buru saat menginput nominal. Teliti sedikit lebih lama jauh lebih baik!',
  'Selamat bekerja! Ingat untuk selalu minum air putih, jaga kesehatan, dan jangan pernah tinggalkan kewajiban ibadah.',
  'Semoga hari ini menjadi hari yang produktif, tenang, dan membawa banyak kebaikan untukmu dan keluarga.',
  'Niatkan kerja hari ini sebagai ibadah. InsyaAllah setiap lelahnya akan berbuah berkah yang berlipat.',
  'Semangat! Kamu adalah garda terdepan kepercayaan pelanggan di cabang ini. Lakukan yang terbaik hari ini.',
  'Bismillah, semoga pikiran jernih dan hati lapang sepanjang shift hari ini. Selamat bertugas!',
  'Kesuksesan besar selalu dimulai dari kedisiplinan pada hal-hal kecil. Tetap rapi dan teliti ya!',
  'Hari ini adalah kesempatan baru untuk memberi manfaat bagi banyak orang lewat pelayanan yang cepat dan ramah.',
  'Jangan lupa berdoa sebelum memulai transaksi pertama. Semoga seluruh aktivitas shift ini dalam lindungan-Nya.',
  'Semangat bertugas! Hadapi setiap pelanggan dengan senyum tulus, karena senyummu adalah wajah terbaik outlet kita.',
  'Semoga hari ini dimudahkan segala transaksi, dijauhkan dari kendala teknis, dan selalu diberi ketenangan.',
  'Kerja keras yang disertai doa dan rasa syukur adalah kombinasi terbaik. Selamat menjalankan shift hari ini!',
  'Bismillah, mari jalani shift ini dengan penuh tanggung jawab, kejujuran, dan semangat kebersamaan!',
];

const CLOSE_QUOTES = [
  'Terima kasih atas kerja keras dan ketelitiannya menjaga outlet hari ini. Selamat beristirahat, jangan lupa bersyukur hari ini dan ibadahnya jangan ditinggal!',
  'Alhamdulillah satu shift lagi tuntas dengan amanah. Terima kasih sudah berjuang hari ini, selamat pulang dan berkumpul bersama keluarga!',
  'Lelahmu hari ini adalah bagian dari ikhtiar terbaikmu. Terima kasih atas dedikasinya, jangan lupa bersyukur hari ini!',
  'Terima kasih sudah menjaga kepercayaan outlet dan pelanggan hari ini. Selamat beristirahat dan semoga esok lebih berkah lagi!',
  'Kerja bagus hari ini! Setiap transaksi yang kamu selesaikan dengan teliti sangat membantu kemajuan cabang kita.',
  'Alhamdulillah shift selesai dengan baik. Semoga lelahmu hari ini menjadi berkah dan pembuka rezeki yang luas.',
  'Terima kasih sudah melayani pelanggan dengan ramah dan sabar sepanjang shift. Saatnya istirahat dan isi ulang energi!',
  'Satu hari penuh tanggung jawab sudah kamu lewati dengan baik. Jangan lupa bersyukur dan tetap jaga ibadahnya ya!',
  'Terima kasih atas kejujuran dan kedisiplinannya hari ini. Hati-hati di jalan pulang dan selamat beristirahat.',
  'Hebat! Tidak mudah menjaga fokus sepanjang shift, dan kamu sudah melakukannya dengan sangat baik hari ini.',
  'Alhamdulillah, tutup shift tuntas! Semoga pulang nanti disambut suasana hangat dan istirahat yang nyenyak.',
  'Terima kasih sudah menjadi bagian penting dari tim cabang ini. Dedikasimu hari ini sangat kami hargai!',
  'Setiap tetes keringat kerja halal insyaAllah bernilai ibadah. Selamat beristirahat dan jangan lupa berdoa malam ini.',
  'Shift hari ini selesai! Lepaskan penatmu, syukuri pencapaian hari ini, dan nikmati waktu berkualitas bersama orang tersayang.',
  'Terima kasih sudah menjaga kerapian laporan dan keamanan kas hari ini. Selamat beristirahat!',
  'Alhamdulillah, satu amanah lagi selesai ditunaikan. Semoga esok kita kembali bertemu dalam keadaan sehat dan penuh semangat.',
  'Kamu sudah berusaha maksimal hari ini. Terima kasih banyak, sekarang waktunya memberi tubuhmu hak untuk beristirahat.',
  'Terima kasih atas ketekunan dan kesabaranmu menghadapi berbagai transaksi hari ini. Semoga berkah selalu menyertaimu!',
  'Selamat menyelesaikan shift! Jangan lupa mengucap syukur atas kelancaran hari ini dan tetap jaga shalat tepat waktu.',
  'Kinerja yang luar biasa hari ini! Semoga setiap kebaikan yang kamu tebar di outlet kembali berlipat ganda untukmu.',
  'Alhamdulillah shift beres dengan rapi. Hati-hati di perjalanan pulang, salam hangat untuk keluarga di rumah!',
  'Terima kasih sudah bekerja sepenuh hati hari ini. Istirahatlah yang cukup agar esok kembali bugar dan ceria.',
  'Tidak ada usaha yang sia-sia. Terima kasih sudah menjaga nama baik cabang ini dengan pelayanan terbaikmu.',
  'Shift selesai dengan penuh tanggung jawab! Jangan lupa bersyukur hari ini atas nikmat sehat, rezeki, dan keselamatan.',
  'Terima kasih banyak atas kontribusimu hari ini. Semoga malam ini penuh ketenangan dan istirahat yang berkualitas.',
  'Alhamdulillah semua proses tutup shift selesai. Tetap semangat, tetap rendah hati, dan jaga selalu ibadahnya!',
  'Hari yang padat sudah terlewati dengan baik berkat kerja kerasmu. Selamat beristirahat dan sampai jumpa di shift berikutnya!',
  'Terima kasih sudah menjadi admin yang teliti dan dapat diandalkan. Semoga rezekimu selalu lancar dan berkah!',
  'Apresiasi setinggi-tingginya untuk tanggung jawabmu hari ini. Selamat pulang, jangan lupa bersyukur dan berdoa!',
  'Alhamdulillah, tugas hari ini tuntas! Semoga keberkahan, kesehatan, dan kebahagiaan selalu mengiringi langkahmu.',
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
