import { useState, useEffect } from 'react';
import { useNavigate, Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Eye, EyeOff, Zap, Shield, Lock, User, AlertCircle, Wrench, Cpu, Gauge, HardHat, BarChart3, ArrowRight, Sun } from 'lucide-react';
import { DEPT_NAME, COMPANY_NAME, COMPANY_LOC } from '../config/dept';

// Login: bright "sunrise over a smart solar-glass plant" illustration (original SVG, animated) + clean sign-in card.

const QUOTES = [
  { text: 'An ounce of prevention is worth a pound of cure.', author: 'Benjamin Franklin' },
  { text: 'Maintenance is not a cost — it is an investment in reliability.', author: '' },
  { text: 'Safety is not a gadget but a state of mind.', author: '' },
  { text: 'Quality means doing it right when no one is looking.', author: 'Henry Ford' },
  { text: 'Excellence is never an accident — it is the result of high intention and skilful execution.', author: 'Aristotle' },
];
const AREAS: [typeof Zap, string][] = [[Zap, 'Electrical'], [Gauge, 'Instrumentation'], [Cpu, 'Automation'], [Wrench, 'Maintenance'], [HardHat, 'Safety'], [BarChart3, 'Analytics']];

// ── Hero illustration: sunrise, glass factory, solar field, wind turbines, power lines with flowing energy, live HUD cards ──
function Hero() {
  const panels = Array.from({ length: 3 }, (_, r) => Array.from({ length: 6 - r }, (_, c) => ({ r, c })));
  const turbine = (x: number, y: number, s: number, dur: string) => (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-3 0 L3 0 L1.6 -120 L-1.6 -120 Z" fill="#E2E8F0"/>
      <g transform="translate(0 -120)">
        <g>
          <animateTransform attributeName="transform" type="rotate" from="0" to="360" dur={dur} repeatCount="indefinite"/>
          {[0, 120, 240].map(a => <path key={a} transform={`rotate(${a})`} d="M0 0 C 6 -18, 5 -46, 0 -62 C -3 -46, -4 -18, 0 0 Z" fill="#F8FAFC"/>)}
        </g>
        <circle r="4.5" fill="#CBD5E1"/>
      </g>
    </g>
  );
  return (
    <svg viewBox="0 0 800 520" style={{ width: '100%', height: '100%', display: 'block' }} preserveAspectRatio="xMidYMax slice" role="img" aria-label="Sunrise over a smart solar glass plant">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3B82F6"/><stop offset=".55" stopColor="#7DD3FC"/><stop offset=".78" stopColor="#FDE68A"/></linearGradient>
        <radialGradient id="sunGlow" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#FEF3C7" stopOpacity=".95"/><stop offset=".35" stopColor="#FCD34D" stopOpacity=".55"/><stop offset="1" stopColor="#FB923C" stopOpacity="0"/></radialGradient>
        <linearGradient id="hill1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1D4ED8"/><stop offset="1" stopColor="#1E3A8A"/></linearGradient>
        <linearGradient id="ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0F2A6B"/><stop offset="1" stopColor="#0B1B47"/></linearGradient>
        <linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#BAE6FD"/><stop offset=".5" stopColor="#38BDF8"/><stop offset="1" stopColor="#0EA5E9"/></linearGradient>
        <linearGradient id="panel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#1E40AF"/><stop offset="1" stopColor="#172554"/></linearGradient>
        <linearGradient id="shine" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0"/><stop offset=".5" stopColor="#fff" stopOpacity=".55"/><stop offset="1" stopColor="#fff" stopOpacity="0"/>
          <animate attributeName="x1" values="-1;1.2" dur="4.5s" repeatCount="indefinite"/><animate attributeName="x2" values="0;2.2" dur="4.5s" repeatCount="indefinite"/>
        </linearGradient>
        <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="6" stdDeviation="8" floodColor="#0F172A" floodOpacity=".25"/></filter>
      </defs>

      <rect width="800" height="520" fill="url(#sky)"/>
      {/* sun */}
      <circle cx="560" cy="300" r="190" fill="url(#sunGlow)"><animate attributeName="r" values="180;200;180" dur="6s" repeatCount="indefinite"/></circle>
      <circle cx="560" cy="300" r="58" fill="#FEF3C7"/>
      {Array.from({ length: 12 }, (_, i) => <line key={i} x1="560" y1="300" x2={560 + Math.cos(i * Math.PI / 6) * 135} y2={300 + Math.sin(i * Math.PI / 6) * 135} stroke="#FEF9C3" strokeOpacity=".28" strokeWidth="3" strokeLinecap="round"/>)}
      {/* light clouds */}
      <g fill="#fff" opacity=".55"><ellipse cx="160" cy="110" rx="70" ry="14"><animate attributeName="cx" values="140;190;140" dur="18s" repeatCount="indefinite"/></ellipse><ellipse cx="660" cy="90" rx="55" ry="11"><animate attributeName="cx" values="680;630;680" dur="22s" repeatCount="indefinite"/></ellipse></g>

      {/* hills */}
      <path d="M0 330 C 120 290, 230 300, 330 322 C 430 344, 520 300, 640 306 C 720 310, 770 320, 800 316 L800 520 L0 520 Z" fill="url(#hill1)" opacity=".85"/>
      {/* wind turbines */}
      {turbine(640, 322, .62, '7s')}{turbine(700, 318, .5, '5.5s')}{turbine(745, 320, .42, '6.5s')}

      {/* transmission tower + lines with flowing energy */}
      <g stroke="#E0F2FE" strokeWidth="1.6" fill="none" opacity=".9">
        <path d="M86 340 L104 200 L122 340 M92 300 L116 300 M96 268 L112 268 M100 236 L108 236 M88 214 L120 214 M92 300 L112 268 M116 300 L96 268"/>
      </g>
      <path id="wire1" d="M104 214 C 220 250, 300 246, 420 228 C 520 214, 600 230, 800 226" stroke="#E0F2FE" strokeOpacity=".7" strokeWidth="1.2" fill="none"/>
      <path id="wire2" d="M0 236 C 40 230, 70 222, 104 214" stroke="#E0F2FE" strokeOpacity=".7" strokeWidth="1.2" fill="none"/>
      {[0, 1.3, 2.6].map(d => <circle key={d} r="3.2" fill="#FDE047"><animateMotion dur="4s" begin={`${d}s`} repeatCount="indefinite"><mpath href="#wire1"/></animateMotion></circle>)}

      {/* glass factory */}
      <g filter="url(#soft)">
        <rect x="190" y="250" width="240" height="100" rx="6" fill="#E2E8F0"/>
        <rect x="200" y="260" width="220" height="62" rx="3" fill="url(#glass)"/>
        {Array.from({ length: 10 }, (_, i) => <line key={i} x1={200 + i * 22} y1="260" x2={200 + i * 22} y2="322" stroke="#E0F2FE" strokeOpacity=".7"/>)}
        <line x1="200" y1="291" x2="420" y2="291" stroke="#E0F2FE" strokeOpacity=".7"/>
        <rect x="200" y="260" width="220" height="62" fill="url(#shine)"/>
        <rect x="230" y="200" width="70" height="52" rx="4" fill="#F1F5F9"/>
        <rect x="238" y="208" width="54" height="34" rx="2" fill="url(#glass)"/>
        <rect x="320" y="222" width="36" height="30" rx="3" fill="#F8FAFC"/>
        <rect x="340" y="160" width="12" height="64" rx="2" fill="#F8FAFC"/>
        <circle cx="346" cy="156" r="5" fill="#22C55E"><animate attributeName="opacity" values="1;.3;1" dur="1.6s" repeatCount="indefinite"/></circle>
        <rect x="232" y="330" width="36" height="20" fill="#94A3B8"/><rect x="370" y="330" width="36" height="20" fill="#94A3B8"/>
      </g>

      {/* ground + solar field */}
      <path d="M0 360 C 200 345, 600 345, 800 362 L800 520 L0 520 Z" fill="url(#ground)"/>
      {panels.map(row => row.map(({ r, c }) => {
        const w = 92 + r * 18, gap = 10 + r * 4, y = 380 + r * 44, x0 = 400 - ((6 - r) * (w + gap)) / 2 + 40;
        const x = x0 + c * (w + gap);
        return (
          <g key={`${r}-${c}`}>
            <path d={`M${x + 10} ${y} L${x + w} ${y} L${x + w - 8} ${y + 30 + r * 4} L${x} ${y + 30 + r * 4} Z`} fill="url(#panel)" stroke="#60A5FA" strokeOpacity=".6"/>
            <path d={`M${x + 10} ${y} L${x + w} ${y} L${x + w - 8} ${y + 30 + r * 4} L${x} ${y + 30 + r * 4} Z`} fill="url(#shine)" opacity=".8"/>
            {[1, 2, 3].map(k => <line key={k} x1={x + 10 - (k * 10) / 4 + (w - 10) * 0} y1={y + (k * (30 + r * 4)) / 4} x2={x + w - (k * 8) / 4} y2={y + (k * (30 + r * 4)) / 4} stroke="#93C5FD" strokeOpacity=".35"/>)}
            <line x1={x + w / 2} y1={y + 30 + r * 4} x2={x + w / 2} y2={y + 40 + r * 4} stroke="#475569" strokeWidth="2"/>
          </g>
        );
      }))}

      {/* live HUD cards */}
      <g filter="url(#soft)" fontFamily="Inter, Arial, sans-serif">
        <g transform="translate(40 140)">
          <animateTransform attributeName="transform" type="translate" values="40 140;40 132;40 140" dur="5s" repeatCount="indefinite"/>
          <rect width="150" height="58" rx="12" fill="#fff" fillOpacity=".92"/>
          <circle cx="22" cy="29" r="12" fill="#DCFCE7"/><path d="M16 29 l4 4 l8 -9" stroke="#16A34A" strokeWidth="2.6" fill="none" strokeLinecap="round"/>
          <text x="42" y="25" fontSize="10" fill="#64748B">Plant uptime</text><text x="42" y="43" fontSize="16" fontWeight="800" fill="#0F172A">99.2%</text>
        </g>
        <g transform="translate(610 96)">
          <animateTransform attributeName="transform" type="translate" values="610 96;610 104;610 96" dur="6s" repeatCount="indefinite"/>
          <rect width="160" height="58" rx="12" fill="#fff" fillOpacity=".92"/>
          <circle cx="22" cy="29" r="12" fill="#FEF3C7"/><path d="M23 19 l-6 11 h6 l-2 9 l7 -12 h-6 z" fill="#F59E0B"/>
          <text x="42" y="25" fontSize="10" fill="#64748B">Solar energy today</text><text x="42" y="43" fontSize="16" fontWeight="800" fill="#0F172A">+12.4%</text>
        </g>
        <g transform="translate(430 150)">
          <animateTransform attributeName="transform" type="translate" values="430 150;430 142;430 150" dur="4.5s" repeatCount="indefinite"/>
          <rect width="136" height="50" rx="12" fill="#fff" fillOpacity=".92"/>
          <text x="14" y="21" fontSize="10" fill="#64748B">PM completed</text>
          <rect x="14" y="30" width="108" height="7" rx="3.5" fill="#E2E8F0"/>
          <rect x="14" y="30" width="96" height="7" rx="3.5" fill="#3B82F6"><animate attributeName="width" values="20;96;96" dur="5s" repeatCount="indefinite"/></rect>
        </g>
      </g>
    </svg>
  );
}

// ── Future-of-maintenance illustrations (original SVG, animated) ──
const RobotArm = () => (
  <svg viewBox="0 0 120 100" width="100%" height="100%" aria-hidden="true">
    <defs><linearGradient id="ra" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#60A5FA"/><stop offset="1" stopColor="#2563EB"/></linearGradient></defs>
    <rect x="18" y="84" width="44" height="9" rx="3" fill="#334155"/><rect x="28" y="74" width="24" height="12" rx="3" fill="#475569"/>
    <g transform="translate(40 74)">
      <g><animateTransform attributeName="transform" type="rotate" values="-8;10;-8" dur="4s" repeatCount="indefinite"/>
        <rect x="-6" y="-40" width="12" height="42" rx="6" fill="url(#ra)"/><circle r="8" fill="#1E40AF"/>
        <g transform="translate(0 -38)">
          <g><animateTransform attributeName="transform" type="rotate" values="55;25;55" dur="4s" repeatCount="indefinite"/>
            <circle r="7" fill="#1E40AF"/><rect x="-5" y="-4" width="40" height="10" rx="5" fill="url(#ra)"/>
            <g transform="translate(38 1)"><circle r="5" fill="#F59E0B"/><path d="M3 -6 l9 -3 M3 6 l9 3" stroke="#64748B" strokeWidth="3" strokeLinecap="round"/></g>
          </g>
        </g>
      </g>
    </g>
    <circle cx="96" cy="78" r="9" fill="#FDE68A"><animate attributeName="r" values="8;10;8" dur="2s" repeatCount="indefinite"/></circle>
    <rect x="86" y="86" width="22" height="6" rx="2" fill="#CBD5E1"/>
  </svg>
);
const AiChip = () => (
  <svg viewBox="0 0 120 100" width="100%" height="100%" aria-hidden="true">
    <defs><linearGradient id="ai" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#A78BFA"/><stop offset="1" stopColor="#6D28D9"/></linearGradient></defs>
    {[20, 34, 48, 62, 76].map(y => <g key={y}><line x1="22" y1={y} x2="38" y2={y} stroke="#C4B5FD" strokeWidth="2"/><line x1="82" y1={y} x2="98" y2={y} stroke="#C4B5FD" strokeWidth="2"/></g>)}
    {[44, 54, 64, 74].map(x => <g key={x}><line x1={x} y1="4" x2={x} y2="14" stroke="#C4B5FD" strokeWidth="2"/><line x1={x} y1="82" x2={x} y2="94" stroke="#C4B5FD" strokeWidth="2"/></g>)}
    <rect x="36" y="12" width="48" height="72" rx="10" fill="url(#ai)"/>
    <text x="60" y="54" textAnchor="middle" fontSize="20" fontWeight="900" fill="#fff" fontFamily="Inter, Arial">AI</text>
    <path d="M44 66 l8 -6 l6 4 l8 -10 l10 6" stroke="#FDE68A" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeDasharray="60" strokeDashoffset="60"><animate attributeName="stroke-dashoffset" values="60;0;0" dur="3s" repeatCount="indefinite"/></path>
    {[[22, 20], [98, 48], [64, 94]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3.5" fill="#FDE047"><animate attributeName="opacity" values="0;1;0" dur="1.8s" begin={`${i * .6}s`} repeatCount="indefinite"/></circle>)}
  </svg>
);
const Drone = () => (
  <svg viewBox="0 0 120 100" width="100%" height="100%" aria-hidden="true">
    <g><animateTransform attributeName="transform" type="translate" values="0 0;0 -5;0 0" dur="2.4s" repeatCount="indefinite"/>
      <path d="M60 46 L42 74 L78 74 Z" fill="#22D3EE" opacity=".25"><animate attributeName="opacity" values=".12;.35;.12" dur="2s" repeatCount="indefinite"/></path>
      <line x1="30" y1="30" x2="90" y2="30" stroke="#334155" strokeWidth="4" strokeLinecap="round"/>
      {[30, 90].map(x => <g key={x}><rect x={x - 3} y="22" width="6" height="8" fill="#334155"/>
        <ellipse cx={x} cy="20" rx="16" ry="3" fill="#94A3B8"><animate attributeName="rx" values="16;4;16" dur=".25s" repeatCount="indefinite"/></ellipse></g>)}
      <rect x="46" y="28" width="28" height="16" rx="7" fill="#0EA5E9"/><circle cx="60" cy="46" r="4" fill="#0F172A"/><circle cx="60" cy="46" r="1.6" fill="#22D3EE"/>
    </g>
    <rect x="36" y="76" width="48" height="16" rx="3" fill="#CBD5E1"/>{[42, 52, 62, 72].map(x => <rect key={x} x={x} y="80" width="6" height="8" rx="1" fill="#94A3B8"/>)}
    <circle cx="66" cy="84" r="3" fill="#EF4444"><animate attributeName="opacity" values="1;.2;1" dur="1s" repeatCount="indefinite"/></circle>
  </svg>
);
const IotWave = () => (
  <svg viewBox="0 0 120 100" width="100%" height="100%" aria-hidden="true">
    <rect x="10" y="16" width="100" height="62" rx="10" fill="#0F172A"/>
    {[30, 47, 64].map(y => <line key={y} x1="18" y1={y} x2="102" y2={y} stroke="#1E293B"/>)}
    <path d="M18 47 Q 24 30 30 47 T 42 47 T 54 47 Q 58 22 62 47 T 74 47 T 86 47 T 102 47" stroke="#22C55E" strokeWidth="2.4" fill="none" strokeDasharray="160" strokeDashoffset="160">
      <animate attributeName="stroke-dashoffset" values="160;0" dur="2.4s" repeatCount="indefinite"/></path>
    <circle cx="96" cy="24" r="3" fill="#22C55E"><animate attributeName="opacity" values="1;.2;1" dur="1.2s" repeatCount="indefinite"/></circle>
    <text x="18" y="27" fontSize="7" fill="#94A3B8" fontFamily="Inter, Arial">VIBRATION · MOTOR 3</text>
    <rect x="44" y="82" width="32" height="12" rx="6" fill="#DCFCE7"/><text x="60" y="91" textAnchor="middle" fontSize="7.5" fontWeight="800" fill="#15803D" fontFamily="Inter, Arial">HEALTHY</text>
  </svg>
);
const FUTURE: [() => JSX.Element, string, string, string][] = [
  [RobotArm, 'Robotics & automation', 'Machines do the heavy work, we do the smart work', '#2563EB'],
  [AiChip, 'AI predictive maintenance', 'Fix it before it fails', '#7C3AED'],
  [Drone, 'Drone inspection', 'Safe checks at height, in minutes', '#0891B2'],
  [IotWave, 'IoT condition monitoring', 'Every motor talks to us', '#16A34A'],
];

export default function Login() {
  const { login, isAuthenticated, loading } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [quoteIdx, setQuoteIdx] = useState(0);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const id = setInterval(() => { setVisible(false); setTimeout(() => { setQuoteIdx(i => (i + 1) % QUOTES.length); setVisible(true); }, 380); }, 6000);
    return () => clearInterval(id);
  }, []);

  if (isAuthenticated) return <Navigate to="/dashboard" replace />;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSubmitting(true);
    const result = await login(email, password);
    if (result === true) navigate('/dashboard');
    else setError(result);
    setSubmitting(false);
  };
  const q = QUOTES[quoteIdx];
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <>
      <style>{`
        .lg-wrap { min-height: 100vh; display: flex; background: #F1F5F9; font-family: Inter, system-ui, sans-serif; }
        .lg-hero { flex: 1 1 58%; position: relative; overflow: hidden; display: flex; flex-direction: column; min-height: 100vh;
          background: linear-gradient(180deg, #1E3A8A 0%, #2B5FD9 30%, #3B82F6 46%, #3B82F6 100%); }
        .lg-art { position: absolute; left: 0; right: 0; bottom: 0; height: 58%; -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 14%); mask-image: linear-gradient(to bottom, transparent 0, #000 14%); }
        .lg-copy { position: relative; z-index: 2; padding: 40px 48px 0; color: #fff; }
        .lg-side { flex: 0 0 42%; display: flex; align-items: center; justify-content: center; padding: 32px 24px;
          background: radial-gradient(circle at 85% 8%, #DBEAFE 0, transparent 42%), radial-gradient(circle at 10% 95%, #FEF3C7 0, transparent 42%), linear-gradient(180deg, #EFF6FF 0%, #F8FAFC 55%, #FFFBEB 100%); }
        .lg-col { width: 100%; max-width: 520px; display: flex; flex-direction: column; align-items: center; gap: 18px; }
        .lg-brand { width: 100%; max-width: 440px; display: flex; flex-direction: column; align-items: center; gap: 10px; animation: lg-up .5s ease both; }
        .lg-logo { width: 100%; box-sizing: border-box; display: flex; justify-content: center; background: #fff; border-radius: 18px; padding: 14px 22px; box-shadow: 0 12px 30px -12px rgba(15,23,42,.18), 0 0 0 1px rgba(226,232,240,.8); }
        .lg-portal { text-align: center; line-height: 1.35; }
        .lg-portal-name { display: inline-flex; align-items: center; gap: 6px; font-size: 15px; font-weight: 800; color: #1E3A8A; letter-spacing: .2px; }
        .lg-portal-co { font-size: 12px; color: #64748B; margin-top: 2px; }
        .lg-logo img { height: 86px; max-width: 100%; display: block; }
        .lg-future { width: 100%; }
        .lg-future-head { text-align: center; font-size: 12.5px; color: #475569; margin-bottom: 10px; }
        .lg-future-head span { font-weight: 800; background: linear-gradient(90deg,#2563EB,#7C3AED,#0891B2); -webkit-background-clip: text; background-clip: text; color: transparent; }
        .lg-tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
        .lg-tile { background: #fff; border-radius: 14px; padding: 10px 10px 12px; text-align: center; box-shadow: 0 8px 22px -14px rgba(15,23,42,.25), 0 0 0 1px rgba(226,232,240,.8); animation: lg-up .6s ease both; transition: transform .2s; }
        .lg-tile:hover { transform: translateY(-3px); }
        .lg-tile-art { height: 78px; border-radius: 10px; margin-bottom: 8px; padding: 4px; }
        .lg-card { width: 100%; max-width: 440px; background: #fff; border-radius: 22px; padding: 34px 34px 26px; box-shadow: 0 20px 50px -12px rgba(15,23,42,.18), 0 0 0 1px rgba(226,232,240,.8); animation: lg-up .6s ease both; }
        .lg-input { width: 100%; box-sizing: border-box; padding: 12px 40px 12px 40px; font-size: 14px; border: 1.5px solid #E2E8F0; border-radius: 12px; background: #F8FAFC; color: #0F172A; outline: none; transition: border-color .2s, box-shadow .2s, background .2s; }
        .lg-input:focus { border-color: #3B82F6; background: #fff; box-shadow: 0 0 0 4px rgba(59,130,246,.15); }
        .lg-btn { width: 100%; display: flex; align-items: center; justify-content: center; gap: 8px; padding: 13px 18px; border: none; border-radius: 12px; cursor: pointer; font-size: 15px; font-weight: 700; color: #fff;
          background: linear-gradient(90deg, #2563EB, #0EA5E9, #2563EB); background-size: 200% 100%; animation: lg-flow 6s linear infinite; box-shadow: 0 10px 24px -8px rgba(37,99,235,.55); transition: transform .15s; }
        .lg-btn:hover { transform: translateY(-1px); } .lg-btn:disabled { opacity: .7; cursor: default; transform: none; }
        .lg-pill { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; color: #fff; background: rgba(255,255,255,.16); border: 1px solid rgba(255,255,255,.28); backdrop-filter: blur(6px); }
        @keyframes lg-up { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
        @keyframes lg-flow { from { background-position: 0% 0; } to { background-position: 200% 0; } }
        @media (min-width: 901px) and (max-height: 880px) {
          .lg-side { padding: 16px 24px; } .lg-col { gap: 12px; }
          .lg-logo { padding: 6px 18px; } .lg-logo img { height: 56px; } .lg-brand { gap: 6px; }
          .lg-card { padding: 24px 28px 18px; } .lg-card form { gap: 12px !important; }
          .lg-tile-art { height: 50px; margin-bottom: 5px; } .lg-tile { padding: 7px 8px 8px; } .lg-col { gap: 10px; } .lg-future-head { margin-bottom: 6px; }
        }
        @media (max-width: 900px) {
          .lg-wrap { flex-direction: column; }
          .lg-hero { min-height: 400px; flex: 0 0 auto; } .lg-art { height: 50%; }
          .lg-copy { padding: 24px 20px 0; } .lg-copy h1 { font-size: 26px !important; } .lg-hide-sm { display: none !important; }
          .lg-side { flex: 1 0 auto; padding: 20px 16px 32px; margin-top: -40px; background: transparent; position: relative; z-index: 3; }
          .lg-logo img { height: 60px; } .lg-tiles { grid-template-columns: repeat(2, 1fr); }
        }
      `}</style>

      <div className="lg-wrap">
        {/* LEFT — sunrise over the plant */}
        <div className="lg-hero">
          <div className="lg-art"><Hero/></div>
          <div className="lg-copy">
            <div className="lg-pill" style={{ marginBottom: 14, marginTop: 8 }}><Sun size={13}/> Powering clean energy with solar glass</div>
            <h1 style={{ fontSize: 40, lineHeight: 1.12, fontWeight: 900, margin: '0 0 12px', letterSpacing: -.5, textShadow: '0 2px 14px rgba(15,23,42,.25)', maxWidth: 560 }}>
              Smart maintenance for a <span style={{ background: 'linear-gradient(90deg,#FDE68A,#FDBA74)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>brighter, safer</span> plant.
            </h1>
            <p className="lg-hide-sm" style={{ fontSize: 15, lineHeight: 1.6, opacity: .92, margin: '0 0 18px', maxWidth: 520 }}>
              Jobs, tools, spares, PPE, attendance and audits — one place for the {DEPT_NAME} team to plan, act and improve every day.
            </p>
            <div className="lg-hide-sm" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', maxWidth: 560 }}>
              {AREAS.map(([I, t]) => <span key={t} className="lg-pill"><I size={12}/> {t}</span>)}
            </div>
          </div>
          <div className="lg-hide-sm" style={{ position: 'relative', zIndex: 2, marginTop: 'auto', padding: '0 48px 28px' }}>
            <div style={{ maxWidth: 520, padding: '12px 16px', borderRadius: 14, background: 'rgba(15,23,42,.38)', border: '1px solid rgba(255,255,255,.18)', backdropFilter: 'blur(8px)', color: '#fff', transition: 'opacity .38s', opacity: visible ? 1 : 0 }}>
              <div style={{ fontSize: 13, fontStyle: 'italic', lineHeight: 1.5 }}>“{q.text}”</div>
              {q.author && <div style={{ fontSize: 11, opacity: .75, marginTop: 4 }}>— {q.author}</div>}
            </div>
          </div>
        </div>

        {/* RIGHT — sign in */}
        <div className="lg-side">
          <div className="lg-col">
          <div className="lg-brand">
            <div className="lg-logo"><img src="/logo.svg" alt={COMPANY_NAME}/></div>
            <div className="lg-portal">
              <div className="lg-portal-name"><Zap size={13} fill="#F59E0B" color="#F59E0B"/> {DEPT_NAME} Maintenance Portal</div>
              <div className="lg-portal-co">{COMPANY_NAME} · {COMPANY_LOC}</div>
            </div>
          </div>
          <div className="lg-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 22 }}>
              <div style={{ width: 44, height: 44, borderRadius: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg,#2563EB,#0EA5E9)', boxShadow: '0 8px 18px -6px rgba(37,99,235,.6)' }}><Zap size={22} color="#FDE047" fill="#FDE047"/></div>
              <div><div style={{ fontSize: 22, fontWeight: 900, color: '#0F172A', letterSpacing: -.3 }}>{greet} 👋</div><div style={{ fontSize: 13, color: '#64748B' }}>Sign in to continue to the portal</div></div>
            </div>

            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label htmlFor="lg-id" style={{ fontSize: 12, color: '#334155', display: 'block', marginBottom: 6, fontWeight: 700 }}>Login ID or Email</label>
                <div style={{ position: 'relative' }}>
                  <User size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }}/>
                  <input id="lg-id" type="text" value={email} onChange={e => setEmail(e.target.value.trim())} className="lg-input" placeholder="e.g. gt-74 or your email" required autoComplete="username" autoCapitalize="none" autoFocus/>
                </div>
              </div>
              <div>
                <label htmlFor="lg-pw" style={{ fontSize: 12, color: '#334155', display: 'block', marginBottom: 6, fontWeight: 700 }}>Password</label>
                <div style={{ position: 'relative' }}>
                  <Lock size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }}/>
                  <input id="lg-pw" type={showPass ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} className="lg-input" placeholder="Enter your password" required autoComplete="current-password"/>
                  <button type="button" onClick={() => setShowPass(s => !s)} aria-label={showPass ? 'Hide password' : 'Show password'} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#64748B', cursor: 'pointer', padding: 6 }}>
                    {showPass ? <EyeOff size={16}/> : <Eye size={16}/>}
                  </button>
                </div>
              </div>
              {error && (
                <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 10 }}>
                  <AlertCircle size={15} style={{ color: '#DC2626', flexShrink: 0 }}/><span style={{ fontSize: 13, color: '#B91C1C' }}>{error}</span>
                </div>
              )}
              <button type="submit" disabled={submitting || loading} className="lg-btn" style={{ marginTop: 4 }}>
                {submitting ? 'Signing in…' : <>Sign in <ArrowRight size={17}/></>}
              </button>
            </form>

            <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid #F1F5F9', display: 'flex', gap: 14, justifyContent: 'center', flexWrap: 'wrap' }}>
              {[[Shield, 'Role-based access'], [Zap, 'Real-time alerts'], [Lock, 'Secure session']].map(([I, t]: any) => (
                <div key={t} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: '#64748B' }}><I size={12} color="#2563EB"/> {t}</div>
              ))}
            </div>
            <div style={{ textAlign: 'center', marginTop: 12, fontSize: 11, color: '#94A3B8' }}>No login yet? Ask your Manager / Deputy Manager. · Session ends after 5 minutes of inactivity.</div>
          </div>
          <div className="lg-future">
            <div className="lg-future-head"><span>The future of maintenance is here</span> — ready for it? 🚀</div>
            <div className="lg-tiles">
              {FUTURE.map(([Art, t, sub, c], i) => (
                <div key={t} className="lg-tile" style={{ animationDelay: `${.15 + i * .1}s` }}>
                  <div className="lg-tile-art" style={{ background: `linear-gradient(160deg, ${c}14, ${c}05)` }}><Art/></div>
                  <div style={{ fontSize: 12, fontWeight: 800, color: '#0F172A', lineHeight: 1.25 }}>{t}</div>
                  <div style={{ fontSize: 10.5, color: '#64748B', lineHeight: 1.3, marginTop: 2 }}>{sub}</div>
                </div>
              ))}
            </div>
          </div>
          </div>
        </div>
      </div>
    </>
  );
}
