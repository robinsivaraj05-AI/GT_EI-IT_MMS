import { useState, useEffect } from 'react';
import { useNavigate, Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Eye, EyeOff, Zap, Shield, Lock, User, AlertCircle, Wrench, Cpu, Gauge, HardHat, BarChart3, ArrowRight, Sun, CheckCircle2 } from 'lucide-react';
import { DEPT_NAME, COMPANY_NAME, COMPANY_LOC } from '../config/dept';

// Login: full-page photo (glass factory, solar panels, green campus — /login-bg.jpg) with headline + live cards on the left,
// brand, sign-in card and future-of-maintenance tiles on the right.

const QUOTES = [
  { text: 'An ounce of prevention is worth a pound of cure.', author: 'Benjamin Franklin' },
  { text: 'Maintenance is not a cost — it is an investment in reliability.', author: '' },
  { text: 'Safety is not a gadget but a state of mind.', author: '' },
  { text: 'Quality means doing it right when no one is looking.', author: 'Henry Ford' },
  { text: 'Excellence is never an accident — it is the result of high intention and skilful execution.', author: 'Aristotle' },
];
const AREAS: [typeof Zap, string][] = [[Zap, 'Electrical'], [Gauge, 'Instrumentation'], [Cpu, 'Automation'], [Wrench, 'Maintenance'], [HardHat, 'Safety'], [BarChart3, 'Analytics']];

// ── Animated layer on top of the photo (same 1536×864 frame as the photo, so it lines up at any screen size):
// sun, sunbeams onto the solar panels, light sweep on the panels, energy flowing from the panels into the plant, wind turbines.
function PhotoFx() {
  const turbine = (x: number, y: number, h: number, dur: string) => (
    <g transform={`translate(${x} ${y})`} opacity=".92">
      <path d={`M-2.2 0 L2.2 0 L1.2 ${-h} L-1.2 ${-h} Z`} fill="#F8FAFC"/>
      <g transform={`translate(0 ${-h})`}>
        <g><animateTransform attributeName="transform" type="rotate" from="0" to="360" dur={dur} repeatCount="indefinite"/>
          {[0, 120, 240].map(a => <path key={a} transform={`rotate(${a})`} d={`M0 0 C 4 ${-h * .14}, 3.5 ${-h * .36}, 0 ${-h * .48} C -2 ${-h * .36}, -3 ${-h * .14}, 0 0 Z`} fill="#fff"/>)}
        </g>
        <circle r="3" fill="#E2E8F0"/>
      </g>
    </g>
  );
  const flow = 'M 330 712 C 420 690, 470 680, 520 668 S 600 650, 640 640';
  const flow2 = 'M 640 640 C 760 630, 860 640, 980 650 S 1180 640, 1290 600';
  return (
    <svg className="lg-fx" viewBox="0 0 1536 864" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <radialGradient id="fxSun" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#FFFBEB" stopOpacity="1"/><stop offset=".18" stopColor="#FEF3C7" stopOpacity=".95"/><stop offset=".42" stopColor="#FDE68A" stopOpacity=".45"/><stop offset="1" stopColor="#FDE68A" stopOpacity="0"/></radialGradient>
        <linearGradient id="fxBeam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FEF9C3" stopOpacity=".55"/><stop offset="1" stopColor="#FEF9C3" stopOpacity="0"/></linearGradient>
        <linearGradient id="fxSweep" x1="0" y1="0" x2="1" y2=".3">
          <stop offset="0" stopColor="#fff" stopOpacity="0"/><stop offset=".5" stopColor="#fff" stopOpacity=".75"/><stop offset="1" stopColor="#fff" stopOpacity="0"/>
        </linearGradient>
        <clipPath id="fxPanels"><path d="M0 664 L390 682 L652 752 L180 820 L0 836 Z"/></clipPath>
        <filter id="fxGlow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
      </defs>
      {/* sun + slowly turning rays */}
      <circle cx="770" cy="130" r="230" fill="url(#fxSun)"><animate attributeName="r" values="215;245;215" dur="6s" repeatCount="indefinite"/></circle>
      <g transform="translate(770 130)" opacity=".32">
        <g><animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="60s" repeatCount="indefinite"/>
          {Array.from({ length: 16 }, (_, i) => <path key={i} transform={`rotate(${i * 22.5})`} d="M -3.5 -66 L 0 -150 L 3.5 -66 Z" fill="#FEF9C3"/>)}
        </g>
      </g>
      <circle cx="770" cy="130" r="54" fill="#FFFBEB"/>
      {/* sunbeams falling on the solar panels */}
      {[[0, 1], [1, 1.3], [2, .8]].map(([k, o]) => (
        <path key={k} d={`M ${748 + k * 18} 160 L ${80 + k * 150} 700 L ${200 + k * 150} 760 Z`} fill="url(#fxBeam)" opacity={.35 * o}>
          <animate attributeName="opacity" values={`${.15 * o};${.45 * o};${.15 * o}`} dur={`${4 + k}s`} repeatCount="indefinite"/>
        </path>
      ))}
      {/* light sweep across the panels */}
      <g clipPath="url(#fxPanels)">
        <rect x="-300" y="640" width="260" height="220" fill="url(#fxSweep)" transform="skewX(-25)">
          <animate attributeName="x" values="-300;900" dur="4.5s" repeatCount="indefinite"/>
        </rect>
      </g>
      {/* solar power → plant → grid */}
      <path d={flow} stroke="#FDE047" strokeOpacity=".55" strokeWidth="2.5" fill="none" strokeDasharray="4 8"/>
      <path d={flow2} stroke="#FDE047" strokeOpacity=".35" strokeWidth="2" fill="none" strokeDasharray="4 10"/>
      {[0, .7, 1.4].map(d => <circle key={d} r="5.5" fill="#FDE047" filter="url(#fxGlow)"><animateMotion dur="2.1s" begin={`${d}s`} repeatCount="indefinite" path={flow}/></circle>)}
      {[0, 1.2, 2.4].map(d => <circle key={d} r="4" fill="#FEF08A" filter="url(#fxGlow)"><animateMotion dur="3.6s" begin={`${d}s`} repeatCount="indefinite" path={flow2}/></circle>)}
      <circle cx="640" cy="640" r="9" fill="none" stroke="#FDE047" strokeWidth="2.5"><animate attributeName="r" values="6;18;6" dur="2.1s" repeatCount="indefinite"/><animate attributeName="opacity" values="1;0;1" dur="2.1s" repeatCount="indefinite"/></circle>
      <g transform="translate(370 726)">
        <rect x="-4" y="-17" width="168" height="26" rx="13" fill="#0F172A" fillOpacity=".55"/>
        <text x="80" y="1" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="#FEF9C3" fontFamily="Inter, Arial, sans-serif">☀ Solar power → plant ⚡</text>
      </g>
      {/* company name on the factory's white fascia, in the building's cladding colour and perspective */}
      <defs>
        <linearGradient id="fxClad" x1="0" y1="0" x2="1" y2=".25"><stop offset="0" stopColor="#EDF0F7"/><stop offset=".5" stopColor="#F0F1F5"/><stop offset=".85" stopColor="#ECECF1"/><stop offset="1" stopColor="#DCE1E8"/></linearGradient>
      </defs>
      <path d="M 301 452 L 640 536 L 640 552 L 301 486 Z" fill="url(#fxClad)"/>
      <path d="M 301 486 L 640 552" stroke="#AAB8C5" strokeWidth="1.2" opacity=".7"/>
      <path d="M 301 452 L 640 536" stroke="#F8FAFC" strokeWidth="1" opacity=".8"/>
      <g transform="translate(316 458) skewY(13)" style={{ mixBlendMode: 'multiply' }} opacity=".95">
        <image href="/logo-building.svg" x="0" y="0" width="150" height="30" preserveAspectRatio="xMinYMid meet"/>
      </g>
      {/* wind turbines on the horizon */}
      {turbine(838, 586, 118, '6s')}{turbine(896, 590, 96, '4.8s')}{turbine(948, 596, 78, '5.6s')}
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
        .lg-wrap { min-height: 100vh; display: flex; position: relative; font-family: Inter, system-ui, sans-serif; background: #3B82F6 url(/login-bg.jpg) center / cover no-repeat; }
        .lg-wrap::before { content: ''; position: absolute; inset: 0; pointer-events: none; z-index: 1;
          background: linear-gradient(90deg, rgba(23,64,175,.78) 0%, rgba(29,78,216,.55) 32%, rgba(37,99,235,.18) 52%, rgba(255,255,255,0) 62%, rgba(255,255,255,.18) 100%); }
        .lg-fx { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 0; }
        .lg-hero { flex: 1 1 58%; position: relative; z-index: 2; display: flex; flex-direction: column; min-height: 100vh; }
        .lg-copy { position: relative; z-index: 2; padding: 44px 56px 0; color: #fff; }
        .lg-live { display: flex; gap: 14px; flex-wrap: wrap; padding: 26px 56px 0; position: relative; z-index: 2; }
        .lg-livecard { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-radius: 16px; background: rgba(255,255,255,.9); backdrop-filter: blur(10px);
          box-shadow: 0 14px 30px -14px rgba(15,23,42,.45); color: #0F172A; animation: lg-float 5s ease-in-out infinite; }
        .lg-side { flex: 0 0 42%; position: relative; z-index: 2; display: flex; align-items: center; justify-content: center; padding: 32px 24px; }
        .lg-col { width: 100%; max-width: 520px; display: flex; flex-direction: column; align-items: center; gap: 18px; }
        .lg-brand { width: 100%; max-width: 440px; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; gap: 0; background: #fff; border-radius: 20px; overflow: hidden; box-shadow: 0 20px 50px -14px rgba(15,23,42,.22), 0 0 0 1px rgba(226,232,240,.8); animation: lg-up .5s ease both; }
        .lg-logo { width: 100%; box-sizing: border-box; display: flex; justify-content: center; padding: 16px 26px 10px; }
        .lg-portal { text-align: center; line-height: 1.35; }
        .lg-portal { width: 100%; box-sizing: border-box; padding: 9px 16px 12px; border-top: 1px solid #EEF2F7; background: linear-gradient(180deg, #F8FAFF, #fff); }
        .lg-portal-name { display: inline-flex; align-items: center; gap: 6px; font-size: 15px; font-weight: 800; color: #1E3A8A; letter-spacing: .2px; }
        .lg-portal-co { font-size: 10.6px; color: #64748B; margin-top: 2px; white-space: nowrap; letter-spacing: -.05px; }
        .lg-logo img { height: 86px; max-width: 100%; display: block; }
        .lg-future { width: 100%; }
        .lg-future-head { text-align: center; font-size: 12.5px; color: #334155; margin: 0 auto 10px; width: fit-content; padding: 4px 14px; border-radius: 999px; background: rgba(255,255,255,.85); backdrop-filter: blur(6px); }
        .lg-future-head span { font-weight: 800; background: linear-gradient(90deg,#2563EB,#7C3AED,#0891B2); -webkit-background-clip: text; background-clip: text; color: transparent; }
        .lg-tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
        .lg-tile { background: rgba(255,255,255,.95); backdrop-filter: blur(6px); border-radius: 14px; padding: 10px 10px 12px; text-align: center; box-shadow: 0 8px 22px -14px rgba(15,23,42,.25), 0 0 0 1px rgba(226,232,240,.8); animation: lg-up .6s ease both; transition: transform .2s; }
        .lg-tile:hover { transform: translateY(-3px); }
        .lg-tile-art { height: 78px; border-radius: 10px; margin-bottom: 8px; padding: 4px; }
        .lg-card { width: 100%; max-width: 440px; background: #fff; border-radius: 22px; padding: 34px 34px 26px; box-shadow: 0 20px 50px -12px rgba(15,23,42,.18), 0 0 0 1px rgba(226,232,240,.8); animation: lg-up .6s ease both; }
        .lg-input { width: 100%; box-sizing: border-box; padding: 12px 40px 12px 40px; font-size: 14px; border: 1.5px solid #E2E8F0; border-radius: 12px; background: #F8FAFC; color: #0F172A; outline: none; transition: border-color .2s, box-shadow .2s, background .2s; }
        .lg-input:focus { border-color: #3B82F6; background: #fff; box-shadow: 0 0 0 4px rgba(59,130,246,.15); }
        .lg-btn { width: 100%; display: flex; align-items: center; justify-content: center; gap: 8px; padding: 13px 18px; border: none; border-radius: 12px; cursor: pointer; font-size: 15px; font-weight: 700; color: #fff;
          background: linear-gradient(90deg, #2563EB, #0EA5E9, #2563EB); background-size: 200% 100%; animation: lg-flow 6s linear infinite; box-shadow: 0 10px 24px -8px rgba(37,99,235,.55); transition: transform .15s; }
        .lg-btn:hover { transform: translateY(-1px); } .lg-btn:disabled { opacity: .7; cursor: default; transform: none; }
        .lg-pill { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; color: #fff; background: rgba(255,255,255,.16); border: 1px solid rgba(255,255,255,.28); backdrop-filter: blur(6px); }
        @keyframes lg-float { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
        @keyframes lg-up { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
        @keyframes lg-flow { from { background-position: 0% 0; } to { background-position: 200% 0; } }
        @media (min-width: 901px) and (max-height: 980px) {
          .lg-side { padding: 16px 24px; } .lg-col { gap: 12px; }
          .lg-logo { padding: 10px 18px 6px; } .lg-logo img { height: 64px; } .lg-portal { padding: 7px 14px 9px; } .lg-copy { padding-top: 30px; } .lg-live { padding-top: 16px; }
          .lg-card { padding: 24px 28px 18px; } .lg-card form { gap: 12px !important; }
          .lg-tile-art { height: 50px; margin-bottom: 5px; } .lg-tile { padding: 7px 8px 8px; } .lg-col { gap: 10px; } .lg-future-head { margin-bottom: 6px; }
        }
        @media (min-width: 901px) and (max-height: 800px) {
          .lg-logo img { height: 50px; } .lg-logo { padding: 8px 16px 4px; } .lg-portal { padding: 5px 12px 7px; }
          .lg-card { padding: 20px 26px 14px; } .lg-card > div:first-child { margin-bottom: 14px !important; }
          .lg-tile-art { height: 42px; } .lg-tile-sub { display: none; }
        }
        @media (max-width: 900px) {
          .lg-wrap { flex-direction: column; }
          .lg-wrap { background: #F1F5F9; overflow-x: hidden; }
          .lg-wrap::before { display: none; } .lg-fx { display: none; }
          .lg-hero { min-height: 340px; flex: 0 0 auto; background: linear-gradient(180deg, rgba(23,64,175,.72) 0%, rgba(29,78,216,.3) 55%, rgba(241,245,249,0) 80%, #F1F5F9 100%), url(/login-bg-sm.jpg) 30% center / cover no-repeat; }
          .lg-portal-co { white-space: normal; }
          .lg-copy { padding: 24px 20px 0; } .lg-copy h1 { font-size: 26px !important; } .lg-hide-sm { display: none !important; }
          .lg-side { flex: 1 0 auto; padding: 0 16px 32px; margin-top: -70px; position: relative; z-index: 3; }
          .lg-logo img { height: 60px; } .lg-tiles { grid-template-columns: repeat(2, 1fr); }
        }
      `}</style>

      <div className="lg-wrap">
        <PhotoFx/>
        {/* LEFT — sunrise over the plant */}
        <div className="lg-hero">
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
          <div className="lg-live lg-hide-sm">
            <div className="lg-livecard"><span style={{ width: 34, height: 34, borderRadius: 10, background: '#DCFCE7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><CheckCircle2 size={20} color="#16A34A"/></span>
              <div><div style={{ fontSize: 11, color: '#64748B' }}>Plant uptime</div><div style={{ fontSize: 19, fontWeight: 900 }}>99.2%</div></div></div>
            <div className="lg-livecard" style={{ animationDelay: '.8s', minWidth: 170 }}><span style={{ width: 34, height: 34, borderRadius: 10, background: '#DBEAFE', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><BarChart3 size={18} color="#2563EB"/></span>
              <div style={{ flex: 1 }}><div style={{ fontSize: 11, color: '#64748B' }}>PM completed</div><div style={{ height: 7, borderRadius: 4, background: '#E2E8F0', marginTop: 6, overflow: 'hidden' }}><div style={{ height: '100%', width: '88%', borderRadius: 4, background: 'linear-gradient(90deg,#2563EB,#0EA5E9)' }}/></div></div></div>
            <div className="lg-livecard" style={{ animationDelay: '1.6s' }}><span style={{ width: 34, height: 34, borderRadius: 10, background: '#FEF3C7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Zap size={18} color="#F59E0B" fill="#F59E0B"/></span>
              <div><div style={{ fontSize: 11, color: '#64748B' }}>Solar energy today</div><div style={{ fontSize: 19, fontWeight: 900 }}>+12.4% <span style={{ fontSize: 12, color: '#16A34A' }}>▲</span></div></div></div>
          </div>
          <div className="lg-hide-sm" style={{ position: 'relative', zIndex: 2, marginTop: 'auto', padding: '0 56px 28px' }}>
            <div style={{ maxWidth: 520, padding: '12px 16px', borderRadius: 14, background: 'rgba(15,23,42,.45)', border: '1px solid rgba(255,255,255,.18)', backdropFilter: 'blur(8px)', color: '#fff', transition: 'opacity .38s', opacity: visible ? 1 : 0 }}>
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
                  <div className="lg-tile-sub" style={{ fontSize: 10.5, color: '#64748B', lineHeight: 1.3, marginTop: 2 }}>{sub}</div>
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
