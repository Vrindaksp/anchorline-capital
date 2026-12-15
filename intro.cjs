const fs=require('fs');
const rd=p=>fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');
let c=rd('src/app/globals.css');
c+=`
@keyframes introLine { from { transform: scaleY(0); } to { transform: scaleY(1); } }
@keyframes introDot { 0% { transform: scale(0); } 60% { transform: scale(1.5); } 100% { transform: scale(1); } }
@keyframes introRing { from { transform: scale(0.3); opacity: 0.9; } to { transform: scale(6); opacity: 0; } }
@keyframes introLetter { from { opacity: 0; transform: translateY(16px); filter: blur(8px); } to { opacity: 1; transform: none; filter: blur(0); } }
@keyframes introFade { from { opacity: 0; } to { opacity: 1; } }
`;
fs.writeFileSync('src/app/globals.css',c);

let s=rd('src/app/page.tsx');
const rep=(a,b)=>{ if(!s.includes(a)) throw new Error('missing: '+a.slice(0,70)); s=s.replace(a,()=>b); };
rep('  const [mounted, setMounted] = useState(false);','  const [mounted, setMounted] = useState(false);\n  const [intro, setIntro] = useState(true);');
rep('    setNow(new Date());\n    setMounted(true);','    if (sessionStorage.getItem("anchorline-intro") || location.hash.length > 1 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) setIntro(false);\n    setNow(new Date());\n    setMounted(true);');
rep('  if (!role) return <Cover m={m} d={data} dark={dark} setDark={setDark} goto={goto} mounted={mounted} isOpen={isOpen} lastRun={lastRun} nextRun={nextRun} />;','  if (!role) return (\n    <>\n      <Cover m={m} d={data} dark={dark} setDark={setDark} goto={goto} mounted={mounted} isOpen={isOpen} lastRun={lastRun} nextRun={nextRun} onReplay={() => setIntro(true)} />\n      {intro && <Intro onDone={() => { sessionStorage.setItem("anchorline-intro", "1"); setIntro(false); }} />}\n    </>\n  );');
rep('function Cover({ m, d, dark, setDark, goto, mounted, isOpen, lastRun, nextRun }: any) {','function Cover({ m, d, dark, setDark, goto, mounted, isOpen, lastRun, nextRun, onReplay }: any) {');
rep('Nothing here is real money or investment advice.</p>\n    </div>\n  );\n}\n\nfunction HeroDecor','Nothing here is real money or investment advice. <button onClick={onReplay} className="font-semibold text-brand hover:underline">▶ Replay intro</button></p>\n    </div>\n  );\n}\n\nfunction HeroDecor');
s+=`
function Intro({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const t1 = setTimeout(() => setLeaving(true), 3000);
    const t2 = setTimeout(onDone, 3600);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [onDone]);
  const skip = () => { setLeaving(true); setTimeout(onDone, 450); };
  const word = "ANCHORLINE".split("");
  return (
    <div role="presentation" onClick={skip} onKeyDown={skip} className="fixed inset-0 z-[100] flex cursor-pointer flex-col items-center justify-center bg-[#070816] text-white transition-all duration-500 ease-out" style={{ opacity: leaving ? 0 : 1, transform: leaving ? "scale(1.08)" : "none", background: "radial-gradient(700px 420px at 50% 45%, rgba(108,93,211,0.35), rgba(7,8,22,1) 70%)" }}>
      <div className="relative flex flex-col items-center">
        <div className="w-px origin-top bg-gradient-to-b from-transparent via-[#8E80F0] to-[#8E80F0]" style={{ height: 130, animation: "introLine .8s cubic-bezier(.3,.7,.2,1) both" }} />
        <div className="relative -mt-[5px]">
          <span className="absolute left-1/2 top-1/2 -ml-4 -mt-4 h-8 w-8 rounded-full border border-[#8E80F0]" style={{ animation: "introRing 1.2s ease-out .85s both" }} />
          <span className="absolute left-1/2 top-1/2 -ml-4 -mt-4 h-8 w-8 rounded-full border border-[#8E80F0]" style={{ animation: "introRing 1.2s ease-out 1.1s both" }} />
          <span className="block h-[10px] w-[10px] rounded-full bg-[#8E80F0]" style={{ boxShadow: "0 0 24px 6px rgba(142,128,240,.8)", animation: "introDot .5s ease-out .75s both" }} />
        </div>
        <div className="mt-8 flex text-3xl font-extrabold tracking-[0.18em] sm:text-5xl" aria-label="Anchorline Capital">
          {word.map((ch, i) => <span key={i} style={{ animation: \`introLetter .6s ease-out \${1.25 + i * 0.07}s both\` }}>{ch}</span>)}
        </div>
        <div className="mt-3 text-xs font-semibold tracking-[0.55em] text-[#8E80F0] sm:text-sm" style={{ animation: "introFade .8s ease-out 2.1s both" }}>CAPITAL</div>
        <div className="mt-6 text-xs text-slate-400" style={{ animation: "introFade .8s ease-out 2.3s both" }}>An AI that trades the news</div>
      </div>
      <div className="absolute bottom-6 text-[11px] text-slate-500">Click anywhere to skip</div>
    </div>
  );
}
`;
fs.writeFileSync('src/app/page.tsx',s);
