import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, BookOpen, Pause, Play, RotateCcw, Syringe, Volume2, VolumeX, X } from "lucide-react";
import { AnatomyMiniMap } from "./journey/AnatomyMiniMap";
import { ActiveRegion, FastingJourneyWorld, isAnesthesiaPhase, JourneyPhase, WorldQTEState } from "./journey/FastingJourneyWorld";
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
        case "mouth": return attempts >= 2 ? "呛咳把你送回了口腔。走过小舌头，回到咽喉。" : "走到小舌头下方，看看里面有什么。";
        case "stomach": return attempts % 2 === 1 ? "你被挡在气道外，又随吞咽回到了胃里。" : "沿着光点，逆着吞咽的方向探索。";
        case "esophagus": return "顺着食管回到咽喉。";
        case "pharynx": return attempts >= 2 ? "向前再试一次，或进入全麻情境。" : "看声带随呼吸开合。向前靠近气道入口。";
        default: return "";
      }
    case "anesthesia_roam":
      if (region === "esophagus") return "胃液带着食物沿食管往回涌。这就是反流。";
      if (region === "pharynx") return "又到了同一个路口。";
      return "这一次，胃和食管之间的屏障变弱了。";
    case "anesthesia_slip": return "这一次，气道保护没能挡住你。";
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
  const breathCue = useRef<HTMLDivElement>(null);
  const landmark = useRef<HTMLDivElement>(null);
  const speech = useRef<HTMLDivElement>(null);
  const title = phase === "title_plate";
  const ending = phase === "bronchus_risk_end";
  const pooled = phase === "reflux_pool";
  const full = isAnesthesiaPhase(phase);
  const unlock = attempts >= 2 && phase === "awake_roam" && region === "pharynx";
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
      complete(false);
      count(0);
      teleport(null);
      setPhase("title_plate");
      setIntro(0);
      reset(n=>n+1);
      return;
    }
    const pos: [number, number, number] = target === "choice" ? [-0.2,0.42,2.25] :
      target === "slide" ? [0,-2.18,-1.65] : [-0.35,-0.48,17.6];
    teleport({nonce:Date.now(),pos,yaw:0});
    count(target === "awake" ? 0 : 2);
    setRegion(target === "choice" ? "pharynx" : target === "slide" ? "trachea" : "stomach");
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
      if (pooled && e.code === "Space") setPhase("anesthesia_slip");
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
  }, [title, ending, paused, ready, intro, unlock, phase, reading, rewind, pooled]);

  const controls = <div className="choices">
    {menu && <button className="primary" onClick={()=>showMenu(false)}><Play/>继续旅程</button>}
    {(unlock || full) && <button onClick={()=>revisit("choice")}>回到全麻前</button>}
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
      attempts={attempts} onReady={loaded} breathCue={breathCue} landmark={landmark} speech={speech} teleportTarget={teleportTarget}
      onPhaseChange={setPhase} onRegionChange={setRegion} onMiniMapUpdate={setDotPos}
      onQteUpdate={handleQteUpdate} onCoughOutcome={()=>count(n=>n+1)}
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
    {rewind && <div className="rewind"><span>回到吐司还在胃里的那一刻。</span><strong>全麻开始，气道保护减弱。</strong></div>}
    {!title && !ending && !paused && !cinema && <>
      {phase !== "fork_entry" && <AnatomyMiniMap dotPos={dotPos} isAnesthesia={full} isRiskEvent={phase === "trachea_roam"} canTeleport={false}/>}
      {hint && <div key={phase+region+attempts} className="subtitle" aria-live="polite">
        {phase==="awake_roam" && <strong>{regions[region]}</strong>}{hint}
      </div>}
      {phase === "awake_roam" && !mastered && !unlock && <div className="keys"><kbd>W A S D</kbd> 移动　 鼠标拖动环视　 空格跳跃</div>}
      {(pooled || (phase === "awake_roam" && region === "pharynx")) &&
        <div ref={breathCue} className="breath-cue" aria-label="声门随呼吸开合"><i/></div>}
      {pooled && <div className="pool-choice">
        <div role="status"><strong>已反流，尚未误吸</strong>
          <span>胃内容物停在咽喉，还没有越过声带。</span></div>
        <button onClick={()=>setPhase("anesthesia_slip")}><kbd>空格</kbd>跳入气道</button>
      </div>}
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


    {menu && <section className="finale pause">
      <div className="summary">
        <div className="eyebrow">术前那一口</div>
        <h2>旅程暂停</h2>
        <p>{pooled ? "拖动鼠标观察声带。想看误吸如何发生时，按空格跳入气道。" :
          "WASD 移动，拖动鼠标环视。空格跳跃，出现圆环时按住空格抓紧。自由探索时按 H 隐藏或恢复提示。"}</p>
        {controls}
      </div>
    </section>}
    {ending && <section className="finale risk" aria-labelledby="lesson-title">
      <div className="summary lesson">
        <div className="eyebrow">术前那一口 · 旅程结束</div>
        <h2 id="lesson-title">误吸发生在越过声带的那一刻</h2>
        <dl>
          <dt>误吸</dt><dd>刚才，吐司越过声带，进入了气管。食物可能堵塞气道，胃液也可能损伤肺组织。</dd>
          <dt>反流</dt><dd>在那之前，胃里的东西沿食管回到咽喉。停在气道入口外时，已经发生反流，但还没有误吸。</dd>
        </dl>
        <p><strong>全麻时，吞咽和咳嗽等保护反应可能减弱。</strong>喉部肌肉仍可能收缩，反应随麻醉深度和用药而变。这里演示的是保留自主呼吸的一种情况，临床上麻醉团队会监测并按需支持呼吸。</p>
        <p>遵守术前饮食指导有助于降低风险。若未按要求禁食禁饮，请如实告诉医护人员吃喝了什么、多少、什么时候。</p>
        <div className="choices">
          <button className="primary" onClick={()=>revisit("start")}>知道了！</button>
          <button onClick={()=>{master(false); revisit("awake");}}><RotateCcw/>被吃进去再玩一次</button>
        </div>
        <small className="note">跳跃和抓握是游戏动作。现实中的误吸可能在没有明显呛咳时发生。</small>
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
