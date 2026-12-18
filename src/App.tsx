import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, BookOpen, Pause, Play, RotateCcw, Syringe, Volume2, VolumeX, X } from "lucide-react";
import { AnatomyMiniMap } from "./journey/AnatomyMiniMap";
import { ActiveRegion, FastingJourneyWorld, JourneyPhase, WorldQTEState } from "./journey/FastingJourneyWorld";
import { JourneyAudioEngine } from "./journey/JourneyAudioEngine";
import { TextOnlyView } from "./journey/TextOnlyView";

const prologue = [
  "手术快开始了。",
  "护士叮嘱过他，现在不能再吃东西。",
  "可他看了看盘子里的吐司……",
  "「就吃一小口，应该没关系吧？」",
  "而你，就是这一口。"
];
const regions: Record<ActiveRegion, string> = {
  plate:"餐盘", mouth:"口腔", stomach:"胃", esophagus:"食管", pharynx:"咽喉", trachea:"气管", bronchus:"支气管"
};

function caption(phase: JourneyPhase, region: ActiveRegion, attempts: number) {
  switch (phase) {
    case "fork_entry": return "你是手术前被吃下的那一口吐司。";
    case "first_swallow_glide": return "吞咽把你送进食管，一路来到胃里。";
    case "mouth_drop_to_pharynx": return "又回到咽喉了。";
    case "awake_roam":
      switch (region) {
        case "mouth": return attempts === 2 ? "呛咳把你送回了口腔。再试一次，或按 E 进入全麻。" : "走到小舌头下方，看看里面有什么。";
        case "stomach": return attempts === 1 ? "气道关上了。你被挡住，又被吞回了胃里。" : "沿着光点，逆着吞咽的方向探索。";
        case "esophagus": return "顺着食管回到咽喉。";
        case "pharynx": return attempts === 2 ? "还想再试一次吗？" : "前方是气道入口。靠近看看。";
        default: return "";
      }
    case "anesthesia_roam":
      if (region === "esophagus") return "胃液带着食物沿食管往回涌。这就是反流。";
      if (region === "pharynx") return "又到了同一个路口。";
      return "这一次，胃和食管交界处的肌肉松弛了。";
    case "anesthesia_slip": return "全麻让保护反应减弱。这次，你没有被咳出去。";
    default: return "";
  }
}

const App: React.FC = () => {
  const audio = useMemo(() => new JourneyAudioEngine(), []);
  const [ready, setReady] = useState(false);
  const loaded = useCallback(() => setReady(true), []);
  const [phase, setPhase] = useState<JourneyPhase>("title_plate");
  const [region, setRegion] = useState<ActiveRegion>("plate");
  const [dotPos, setDotPos] = useState<[number, number]>([22,22]);
  const [teleportTarget, teleport] = useState<{nonce:number; pos:[number,number,number]; yaw:number} | null>(null);
  const [attempts, count] = useState(0);
  const [resetNonce, reset] = useState(0);
  const [muted, mute] = useState(false);
  const [menu, showMenu] = useState(false);
  const [reading, read] = useState(false);
  const [intro, setIntro] = useState(0);
  const [rewind, setRewind] = useState(false);
  const [completed, complete] = useState(false);
  const [mastered, master] = useState(false);
  const [cinema, hide] = useState(false);
  const landmark = useRef<HTMLDivElement>(null);
  const speech = useRef<HTMLDivElement>(null);
  const title = phase === "title_plate";
  const outside = phase === "outside";
  const ending = outside || phase === "bronchus_risk_end";
  const full = ["anesthesia_roam","anesthesia_slip","trachea_roam","bronchus_risk_end"].includes(phase);
  const unlock = attempts >= 2 && phase === "awake_roam";
  const paused = menu || reading || rewind;
  const hint = caption(phase,region,attempts);

  // World-anchored QTE ring state
  const [qteMeta, setQteMeta] = useState<{
    visible: boolean;
    prompt: string;
    softMode: boolean;
  }>({ visible: false, prompt: "", softMode: false });
  const qteMetaRef = useRef(qteMeta);
  qteMetaRef.current = qteMeta;
  const qteAnchorRef = useRef<HTMLDivElement | null>(null);
  const qteRingFillRef = useRef<SVGCircleElement | null>(null);

  const handleQteUpdate = useCallback((next: WorldQTEState) => {
    if (qteAnchorRef.current && next.visible) {
      const cx = Math.min(0.84, Math.max(0.14, next.screenX));
      const cy = Math.min(0.67, Math.max(0.22, next.screenY - 0.19));
      qteAnchorRef.current.style.left = `${(cx * 100).toFixed(2)}%`;
      qteAnchorRef.current.style.top = `${(cy * 100).toFixed(2)}%`;
    }
    if (qteRingFillRef.current && next.visible) {
      const offset = 176 * (1 - Math.min(1, next.gripStrength));
      qteRingFillRef.current.style.strokeDashoffset = `${offset.toFixed(1)}`;
    }
    const cur = qteMetaRef.current;
    if (
      cur.visible !== next.visible ||
      cur.prompt !== next.prompt ||
      cur.softMode !== next.softMode
    ) {
      setQteMeta({
        visible: next.visible,
        prompt: next.prompt,
        softMode: next.softMode
      });
    }
  }, []);


  function restart() {
    audio.init();
    setIntro(0);
    showMenu(false);
    setRewind(false);
    hide(false);
    master(false);
    count(0);
    teleport(null);
    reset(n=>n+1);
    setPhase("fork_entry");
  }

  function revisit(target: "start" | "awake" | "choice" | "reflux" | "slide") {
    showMenu(false);
    hide(false);
    if (target === "start") {
      count(0);
      teleport(null);
      setPhase("title_plate");
      setIntro(0);
      reset(n=>n+1);
      return;
    }
    const pos: [number, number, number] = target === "choice" ? [0,6.71,7.25] :
      target === "slide" ? [0,-2.18,-1.65] : [-0.35,-0.48,17.6];
    teleport({nonce:Date.now(),pos,yaw:0});
    count(target === "awake" ? 0 : 2);
    setRegion(target === "choice" ? "mouth" : target === "slide" ? "trachea" : "stomach");
    setPhase(target === "reflux" ? "anesthesia_roam" : target === "slide" ? "trachea_roam" : "awake_roam");
  }

  useEffect(() => {
    if (!intro) return;
    const timeout = window.setTimeout(() => {
      if (intro === prologue.length) restart();
      else setIntro(intro+1);
    }, 2550);
    return () => clearTimeout(timeout);
  },[intro]);

  useEffect(() => {
    if (!rewind) return;
    const timeout = window.setTimeout(() => {
      revisit("reflux");
      setRewind(false);
    }, 3100);
    return () => clearTimeout(timeout);
  }, [rewind]);

  useEffect(() => {
    audio.setMuted(muted || paused);
  },[audio,muted,paused]);

  useEffect(() => {
    if (phase === "bronchus_risk_end") complete(true);
    if (phase !== "awake_roam") hide(false);
  },[phase]);

  function startIntro() {
    if (!ready) return;
    audio.init();
    setIntro(1);
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.repeat || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.code === "Escape") {
        if (reading) read(false);
        else if (intro) restart();
        else if (!title && !ending && !rewind) showMenu(v=>!v);
        return;
      }
      if (paused || ending) return;
      if (e.target instanceof HTMLButtonElement && e.code === "Enter") return;
      if (e.code === "Space") e.preventDefault();
      if (title && (e.code === "Space" || e.code === "Enter")) intro ? restart() : startIntro();
      if (e.code === "KeyE" && unlock) setRewind(true);
      if (e.code === "KeyH" && phase === "awake_roam") hide(v=>!v);
    };
    const visibility = () => {
      if (document.hidden && !title && !ending && !rewind) showMenu(true);
    };
    window.addEventListener("keydown",key);
    document.addEventListener("visibilitychange",visibility);
    return () => {
      window.removeEventListener("keydown",key);
      document.removeEventListener("visibilitychange",visibility);
    };
  }, [title, ending, paused, ready, intro, unlock, phase, reading, rewind]);

  const controls = <div className="choices">
    {menu && <button className="primary" onClick={()=>showMenu(false)}><Play/>继续旅程</button>}
    {outside && !menu && <button className="primary" onClick={restart}><RotateCcw/>再吃一口</button>}
    {(outside || completed || attempts >= 2) && <button onClick={()=>revisit("choice")}>回到全麻前</button>}
    {completed && <>
      <button onClick={()=>revisit("reflux")}>重看反流</button>
      <button onClick={()=>revisit("slide")}>气管下滑</button>
    </>}
    {(attempts > 0 || completed) && <button onClick={()=>revisit("awake")}>回到清醒时的胃</button>}
    <button onClick={()=>revisit("start")}><RotateCcw/>回到开场</button>
    <button onClick={()=>read(true)}><BookOpen/>完整科普</button>
  </div>;

  return <main className="game-viewport" data-cinema={cinema} data-phase={phase} data-region={region} data-attempts={attempts}>
    <FastingJourneyWorld phase={phase} audio={audio} resetNonce={resetNonce} paused={paused}
      attempts={attempts} onReady={loaded} landmark={landmark} speech={speech} teleportTarget={teleportTarget}
      onPhaseChange={setPhase} onRegionChange={setRegion} onMiniMapUpdate={setDotPos}
      onQteUpdate={handleQteUpdate} onCoughOutcome={dest=>count(dest === "stomach_clear" ? 1 : 2)}
      onControlsMastered={()=>master(true)} />
    <div className="film" />
    <div className="landmark" hidden ref={landmark}/>
    <div className="speech" hidden ref={speech} />
    {!paused && !ending && !cinema && <div className="minimal-top-actions">
      {!title && <button className="ghost-icon-btn" onClick={()=>showMenu(true)}><Pause size={16}/>暂停</button>}
      <button className="ghost-icon-btn icon-only" aria-label={muted?"开启声音":"静音"}
        onClick={()=>{audio.init(); mute(!muted);}}>{muted?<VolumeX size={18}/>:<Volume2 size={18}/>}</button>
    </div>}
    {title && !intro && <section className="cover">
      <div className="eyebrow">一块吐司的体内旅程</div>
      <h1>术前那一口</h1>
      <p>「就吃一小口，应该没关系吧？」</p>
      <button className="primary" onClick={startIntro} disabled={!ready}>{ready?"开始旅程":"正在准备场景"}<ArrowRight/></button>
      <small>键盘移动　·　鼠标环视　·　建议开启声音</small>
    </section>}
    {intro > 0 && <section className={'prologue beat'+intro}>
      <p key={intro}>{prologue[intro-1]}</p>
      <button onClick={restart}>跳过开场 <ArrowRight/></button>
    </section>}
    {rewind && <div className="rewind"><span>时间回到吐司还在胃里的那一刻。</span><strong>这一次，全麻开始了。</strong></div>}
    {!title && !ending && !paused && !cinema && <>
      {phase !== "fork_entry" && <AnatomyMiniMap dotPos={dotPos} isAnesthesia={full} isRiskEvent={false} canTeleport={false}/>}
      {hint && <div key={phase+region+attempts} className="subtitle" aria-live="polite">
        {phase==="awake_roam" && <strong>{regions[region]}</strong>}{hint}
      </div>}
      {phase === "awake_roam" && !mastered && <div className="keys"><kbd>W A S D</kbd> 移动　 鼠标拖动环视　 空格跳跃</div>}
      {unlock && <button className="induce" onClick={()=>setRewind(true)}><Syringe/>进入全身麻醉<kbd>E</kbd></button>}
    </>}
          {/* World-Anchored Tactile QTE Halo */}
          <div
            ref={qteAnchorRef}
            className={`world-qte-halo ${qteMeta.visible && !paused ? "is-visible" : ""} ${
              qteMeta.softMode ? "is-soft" : "is-brace"
            }`}
          >
            <div className="qte-ring-box">
              <svg viewBox="0 0 72 72" className="qte-svg">
                <circle className="qte-track" cx="36" cy="36" r="28" />
                <circle
                  ref={qteRingFillRef}
                  className="qte-fill"
                  cx="36"
                  cy="36"
                  r="28"
                  strokeDasharray="176"
                  strokeDashoffset="176"
                />
              </svg>
              <span className="qte-key-label">空格</span>
            </div>
            {qteMeta.prompt && <div className="qte-caption">{qteMeta.prompt}</div>}
          </div>


    {(ending || menu) && <section className={'finale '+(menu?'pause':outside?'escaped':'risk')}>
      <div className="summary">
        <div className="eyebrow">{menu?"术前那一口":outside?"旅程结束 · 清醒":"旅程结束 · 全身麻醉"}</div>
        <h2>{menu?"旅程暂停":outside?"你被咳出了体外。":"这一口，进了气道。"}</h2>
        {menu ? <p>WASD 移动，拖动鼠标环视。空格跳跃，出现圆环时按住空格抓紧。自由探索时按 H 隐藏或恢复提示，按 Esc 继续。</p> :
          outside ? <p>呛咳把你带出了口腔。如果这时身体已进入全麻，同一个路口会发生什么？</p> :
          <><p>胃里的东西沿食管回到咽喉，叫作<strong>反流</strong>。这一次，气道保护减弱，吐司越过声带进入气管，发生了<strong>误吸</strong>。</p>
            <p>食物可能堵塞气道，胃液也可能损伤肺组织。全麻时并不一定会发生误吸。</p>
            <p>请遵守医护团队的术前饮食指导。若未按要求禁食禁饮，请如实告知吃喝的时间、种类和分量。</p></>}
        {controls}
        {!menu && <small className="note">吐司的动作与遇到的顺序为游戏演示，实际情况因人而异。</small>}
      </div>
    </section>}
    {reading && <div className="reader"><button className="close" aria-label="返回" onClick={()=>read(false)}><X/></button>
      <TextOnlyView onBackToGame={()=>read(false)}/></div>}
  </main>;
};

const standalone = new URLSearchParams(location.search).get("mode");
export default function Entry() {
  return standalone === "text" || standalone === "text-only" ? <TextOnlyView standaloneControlMode/> : <App/>;
}
