import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ChevronRight, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { FASTING_SCIENCE_CONTENT } from "./content/fastingScience";
import { AnatomyMiniMap, RevisitTarget } from "./journey/AnatomyMiniMap";
import {
  ActiveRegion,
  CoughDestination,
  FastingJourneyWorld,
  JourneyPhase,
  WorldQTEState
} from "./journey/FastingJourneyWorld";
import { JourneyAudioEngine } from "./journey/JourneyAudioEngine";
import { TextOnlyView } from "./journey/TextOnlyView";

function isCinematicPhase(phase: JourneyPhase): boolean {
  return (
    phase === "fork_entry" ||
    phase === "first_swallow_glide" ||
    phase === "mouth_drop_to_pharynx" ||
    phase === "awake_lar" ||
    phase === "awake_cough" ||
    phase === "anesthesia_slip"
  );
}

export const App: React.FC = () => {
  const urlParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const standaloneTextControl =
    urlParams.get("mode") === "text" || urlParams.get("mode") === "text-only";

  const audio = useMemo(() => new JourneyAudioEngine(), []);

  const [viewMode, setViewMode] = useState<"game" | "text">(
    standaloneTextControl ? "text" : "game"
  );
  const [phase, setPhase] = useState<JourneyPhase>("title_plate");
  const [region, setRegion] = useState<ActiveRegion>("plate");
  const [dotPos, setDotPos] = useState<[number, number]>([22, 22]);
  const [teleportTarget, setTeleportTarget] = useState<{
    nonce: number;
    pos: [number, number, number];
    yaw?: number;
  } | null>(null);

  const [pharynxVisited, setPharynxVisited] = useState(false);
  const [coughExperienced, setCoughExperienced] = useState(false);
  const [lastCoughOutcome, setLastCoughOutcome] = useState<CoughDestination | null>(null);
  const [storyCompleted, setStoryCompleted] = useState(false);
  const [maxUnlocked, setMaxUnlocked] = useState<number>(-1);

  const [controlsMastered, setControlsMastered] = useState(false);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [pureCinema, setPureCinema] = useState(false);
  const [muted, setMuted] = useState(false);
  const [resetNonce, setResetNonce] = useState(0);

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

  const readingScrollRef = useRef<HTMLDivElement | null>(null);
  const latestSectionRef = useRef<HTMLElement | null>(null);

  // Evolve unlocked science paragraphs cleanly based on lived milestones
  useEffect(() => {
    let target = -1;
    if (storyCompleted || phase === "bronchus_risk_end") {
      target = 5;
    } else if (phase === "trachea_roam") {
      target = 3;
    } else if (coughExperienced) {
      target = 2;
    } else if (pharynxVisited) {
      target = 1;
    } else if (phase === "awake_roam" || phase === "first_swallow_glide") {
      target = 0;
    }
    if (phase === "bronchus_risk_end") {
      setStoryCompleted(true);
    }
    setMaxUnlocked((prev) => Math.max(prev, target));
  }, [coughExperienced, pharynxVisited, phase, storyCompleted]);

  useEffect(() => {
    if (isCinematicPhase(phase) || panelCollapsed) return;
    const timer = window.setTimeout(() => {
      if (latestSectionRef.current && readingScrollRef.current) {
        latestSectionRef.current.scrollIntoView({
          behavior: "smooth",
          block: maxUnlocked >= 5 ? "start" : "nearest"
        });
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [maxUnlocked, panelCollapsed, phase]);

  const handleQteUpdate = useCallback((next: WorldQTEState) => {
    if (qteAnchorRef.current && next.visible) {
      const cx = Math.min(0.84, Math.max(0.14, next.screenX));
      const cy = Math.min(0.84, Math.max(0.16, next.screenY));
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

  const handleFirstPharynxArrival = useCallback(() => {
    setPharynxVisited(true);
  }, []);

  const handleCoughOutcome = useCallback((outcome: CoughDestination) => {
    setCoughExperienced(true);
    setLastCoughOutcome(outcome);
  }, []);

  const handleRegionChange = useCallback((nextRegion: ActiveRegion) => {
    setRegion(nextRegion);
    if (nextRegion === "pharynx") {
      // Clear "coughed back to stomach/mouth" banner once player physically walks back into the Pharynx Hall!
      setLastCoughOutcome((prev) => (prev === "pharynx_grip" ? prev : null));
    }
  }, []);

  const startJourney = useCallback(() => {
    audio.init();
    setPhase("fork_entry");
  }, [audio]);

  const restartFullStory = useCallback(() => {
    audio.init();
    setStoryCompleted(false);
    setPharynxVisited(false);
    setCoughExperienced(false);
    setLastCoughOutcome(null);
    setMaxUnlocked(-1);
    setControlsMastered(false);
    setPanelCollapsed(false);
    setResetNonce((n) => n + 1);
    setPhase("fork_entry");
  }, [audio]);

  const handleTeleport = useCallback(
    (target: RevisitTarget) => {
      audio.init();
      const nonce = Date.now();
      if (target === "mouth") {
        setPhase("awake_roam");
        setTeleportTarget({ nonce, pos: [0.0, 6.72, 8.35], yaw: 0 });
      } else if (target === "stomach") {
        setPhase("awake_roam");
        setTeleportTarget({ nonce, pos: [-0.35, -0.72, 17.6], yaw: 0 });
      } else if (target === "pharynx_awake") {
        setPhase("awake_roam");
        setTeleportTarget({ nonce, pos: [-0.25, 0.45, 2.35], yaw: 0 });
      } else if (target === "pharynx_anesth") {
        setPhase("anesthesia_roam");
        setTeleportTarget({ nonce, pos: [-0.25, 0.45, 2.35], yaw: 0 });
      } else if (target === "trachea") {
        setPhase("trachea_roam");
        setTeleportTarget({ nonce, pos: [0.0, -5.85, -5.15], yaw: 0 });
      }
    },
    [audio]
  );

  const toggleMute = useCallback(() => {
    audio.init();
    setMuted((prev) => {
      const next = !prev;
      audio.setMuted(next);
      return next;
    });
  }, [audio]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (viewMode !== "game") return;
      if (e.code === "KeyH") {
        setPureCinema((v) => !v);
        return;
      }
      if (phase === "title_plate" && (e.code === "Enter" || e.code === "Space")) {
        e.preventDefault();
        startJourney();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phase, startJourney, viewMode]);

  if (viewMode === "text") {
    return (
      <TextOnlyView
        standaloneControlMode={standaloneTextControl}
        onBackToGame={() => setViewMode("game")}
      />
    );
  }

  const isAnesthesiaState =
    phase === "anesthesia_roam" ||
    phase === "anesthesia_slip" ||
    phase === "trachea_roam" ||
    phase === "bronchus_risk_end";

  const showInGameHud = phase !== "title_plate" && !pureCinema;
  const showReadingColumn = showInGameHud && maxUnlocked >= 0;
  const cinematicDim = isCinematicPhase(phase);
  const visibleSections = FASTING_SCIENCE_CONTENT.sections.slice(0, Math.max(0, maxUnlocked));

  // Context-aware single-sentence plain-Chinese guidance across the physically connected 4-chamber world
  let promptText: string | null = null;
  if (phase === "awake_roam") {
    if (region === "mouth") {
      promptText =
        lastCoughOutcome === "mouth_cough"
          ? "没抓稳，强劲的呛咳气流顺着上方洞口把你咳回了口腔！向前走过小舌头就能重新落回咽喉大厅"
          : "你在口腔的舌头上。四处看看，向深处的小舌头拱门走去";
    } else if (region === "stomach") {
      promptText =
        lastCoughOutcome === "stomach_clear"
          ? "没抓稳，呛咳配合保护性吞咽把你顺着食管清回了胃里！向前顺着水平食管就能走回咽喉大厅"
          : "人体处于卧躺状态。向前顺着水平的食管通道横着走出去，看看通向哪里";
    } else if (region === "esophagus") {
      promptText = "正在穿过水平的食管走廊——前方连通咽喉大厅，转身可随时走回胃里";
    } else if (region === "pharynx") {
      if (!coughExperienced) {
        promptText = "进入了咽喉大厅（抬头可见通往口腔的洞口，身后食管连着胃）。向前靠近气道入口试试";
      } else if (lastCoughOutcome === "pharynx_grip") {
        promptText = "你抓稳了侧壁留在了咽喉大厅！（不抓稳会被咳回胃或口腔，可继续尝试或转身回胃看看）";
      } else {
        promptText = "回到了咽喉大厅。你可以继续体验清醒气道保护，或读完右侧说明后进入麻醉阶段";
      }
    }
  } else if (phase === "anesthesia_roam") {
    if (region === "stomach" || region === "esophagus") {
      promptText = "身体已进入全身麻醉。顺着水平的食管走廊走向前方的咽喉大厅看看";
    } else if (region === "mouth") {
      promptText = "身体已进入全身麻醉。向前走过小舌头落入咽喉大厅看看";
    } else {
      promptText = "身体已进入全身麻醉。再次走向前方的气道入口看看";
    }
  } else if (phase === "trachea_roam") {
    promptText = "这次没有呛咳阻拦，你滑进了气管。可回头看上方的声带，或顺着气管继续往前走";
  } else if (phase === "bronchus_risk_end") {
    promptText = "你已滑入右侧支气管（误吸风险发生）。可阅读右侧完整说明，或点击左上角小图重返各处自由走动";
  }

  return (
    <div className="game-viewport">
      <FastingJourneyWorld
        phase={phase}
        audio={audio}
        resetNonce={resetNonce}
        teleportTarget={teleportTarget}
        onPhaseChange={setPhase}
        onRegionChange={handleRegionChange}
        onMiniMapUpdate={setDotPos}
        onQteUpdate={handleQteUpdate}
        onFirstPharynxArrival={handleFirstPharynxArrival}
        onCoughOutcome={handleCoughOutcome}
        onControlsMastered={() => setControlsMastered(true)}
      />

      {pureCinema ? (
        <button
          type="button"
          className="pure-cinema-restore"
          onClick={() => setPureCinema(false)}
          title="恢复显示 (H)"
          aria-label="恢复显示"
        />
      ) : (
        <>
          <div className="minimal-top-actions">
            {phase !== "title_plate" && maxUnlocked >= 0 && (
              <button
                type="button"
                className="ghost-icon-btn"
                onClick={() => setPanelCollapsed((c) => !c)}
                title={panelCollapsed ? "展开科普说明" : "收起科普说明"}
              >
                <BookOpen size={15} />
                <span>{panelCollapsed ? "科普说明" : "收起文字"}</span>
              </button>
            )}
            <button
              type="button"
              className="ghost-icon-btn icon-only"
              onClick={toggleMute}
              title={muted ? "开启声音" : "静音"}
              aria-label={muted ? "开启声音" : "静音"}
            >
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
          </div>

          {phase === "title_plate" && (
            <div className="title-overlay">
              <div className="title-kicker">术前禁食医学科普互动游戏</div>
              <h1 className="title-heading">术前那一口</h1>
              <p className="title-premise">
                你将化身盘子里这一小块手术前吃下的吐司，进入卧躺人体内部真实连通的器官空间，亲历<strong>清醒状态</strong>与<strong>全身麻醉</strong>下的两次咽喉相遇。
              </p>
              <div className="title-cta-row">
                <button type="button" className="start-journey-btn" onClick={startJourney}>
                  开始旅程
                </button>
              </div>
            </div>
          )}

          {/* Top-Left Horizontal Lying-Down Body Map with Pharynx Small Room Circle */}
          {showInGameHud && phase !== "fork_entry" && (
            <AnatomyMiniMap
              dotPos={dotPos}
              isAnesthesia={isAnesthesiaState}
              isRiskEvent={phase === "bronchus_risk_end"}
              canTeleport={storyCompleted}
              onTeleport={handleTeleport}
            />
          )}

          {/* World-Anchored Tactile QTE Halo */}
          <div
            ref={qteAnchorRef}
            className={`world-qte-halo ${qteMeta.visible ? "is-visible" : ""} ${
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

          {/* Single-Sentence Action Prompt + Inline Anesthesia Trigger + Auto-Fading Controls */}
          {showInGameHud && promptText && (
            <div className={`bottom-guidance ${panelCollapsed ? "is-centered" : "with-panel"}`}>
              <div className="guidance-line">
                <span>{promptText}</span>
                {phase === "awake_roam" && coughExperienced && (
                  <button
                    type="button"
                    className="inline-continue-btn"
                    onClick={() => {
                      audio.init();
                      setPhase("anesthesia_roam");
                    }}
                  >
                    <span>进入全身麻醉阶段</span>
                    <ChevronRight size={14} />
                  </button>
                )}
              </div>

              <div className={`controls-fade-line ${controlsMastered ? "is-faded" : ""}`}>
                WASD 移动 · 空格 跳跃 · 拖动画面 观察
              </div>
            </div>
          )}

          {/* Right Clean Floating Science Reading Column */}
          {showReadingColumn && !panelCollapsed && (
            <aside
              className={`science-reading-float ${cinematicDim ? "is-dimmed" : ""}`}
              aria-label="医学科普说明"
            >
              <div className="science-scroll-inner" ref={readingScrollRef}>
                <div className="science-doc-title">{FASTING_SCIENCE_CONTENT.title}</div>

                <section
                  className={`science-block ${maxUnlocked === 0 ? "is-current" : "is-past"}`}
                  ref={maxUnlocked === 0 ? latestSectionRef : null}
                >
                  <h3>{FASTING_SCIENCE_CONTENT.intro.heading}</h3>
                  {FASTING_SCIENCE_CONTENT.intro.paragraphs.map((p, idx) => (
                    <p key={idx}>{p}</p>
                  ))}
                </section>

                {visibleSections.map((sec, sIdx) => {
                  const isLatest =
                    sIdx === visibleSections.length - 1 ||
                    (maxUnlocked === 5 && sec.order >= 4);
                  const attachScrollRef =
                    (maxUnlocked < 5 && sIdx === visibleSections.length - 1) ||
                    (maxUnlocked === 5 && sec.order === 4);

                  return (
                    <section
                      key={sec.id}
                      className={`science-block ${isLatest ? "is-current" : "is-past"}`}
                      ref={attachScrollRef ? latestSectionRef : null}
                    >
                      <h3>{sec.heading}</h3>
                      {sec.paragraphs.map((p, idx) => (
                        <p key={idx}>{p}</p>
                      ))}
                    </section>
                  );
                })}

                {maxUnlocked >= 5 && (
                  <div className="science-end-footer">
                    <p className="science-boundary">{FASTING_SCIENCE_CONTENT.boundaryNote}</p>
                    <div className="science-end-links">
                      <button type="button" className="quiet-action-btn" onClick={restartFullStory}>
                        <RotateCcw size={13} />
                        <span>重新体验</span>
                      </button>
                      <button
                        type="button"
                        className="quiet-action-btn"
                        onClick={() => setViewMode("text")}
                      >
                        <BookOpen size={13} />
                        <span>纯文字阅读版</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </aside>
          )}
        </>
      )}
    </div>
  );
};

export default App;
