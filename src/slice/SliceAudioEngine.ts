/**
 * Synchronized Procedural Bio-Acoustic Engine for the Laryngopharynx Vertical Slice:
 *  - Phase-locked respiratory airflow (inhale/exhale synced with vocal cord abduction)
 *  - Sensory gasp cut-off + subglottic intrathoracic pressure rumble
 *  - Glottic plosive burst + supersonic cough gale
 *  - Tactile QTE mucosal grip feedback
 *  - Anesthesia dusk low-pass attenuation & hollow tracheal pipe resonance
 */
export class SliceAudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private breathGain: GainNode | null = null;
  private breathFilter: BiquadFilterNode | null = null;
  private droneGain: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;

  private initialized = false;
  private muted = false;
  private heartTimer = 0;
  private bpm = 74;

  init() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === "suspended") {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.52;
    this.master.connect(this.ctx.destination);

    // 1. Deep warm internal tissue resonance drone
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = "sine";
    osc2.type = "triangle";
    osc1.frequency.value = 52;
    osc2.frequency.value = 104;

    this.droneFilter = this.ctx.createBiquadFilter();
    this.droneFilter.type = "lowpass";
    this.droneFilter.frequency.value = 150;

    this.droneGain = this.ctx.createGain();
    this.droneGain.gain.value = 0.11;

    osc1.connect(this.droneFilter);
    osc2.connect(this.droneFilter);
    this.droneFilter.connect(this.droneGain);
    this.droneGain.connect(this.master);
    osc1.start();
    osc2.start();

    // 2. Continuous loopable pink-like noise source modulated for real-time respiratory wind!
    const len = this.ctx.sampleRate * 3;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.96300 * b1 + white * 0.2965164;
      b2 = 0.57000 * b2 + white * 1.0526913;
      ch[i] = (b0 + b1 + b2 + white * 0.1848) * 0.12;
    }

    const breathSrc = this.ctx.createBufferSource();
    breathSrc.buffer = buf;
    breathSrc.loop = true;

    this.breathFilter = this.ctx.createBiquadFilter();
    this.breathFilter.type = "bandpass";
    this.breathFilter.frequency.value = 420;
    this.breathFilter.Q.value = 1.6;

    this.breathGain = this.ctx.createGain();
    this.breathGain.gain.value = 0.0;

    breathSrc.connect(this.breathFilter);
    this.breathFilter.connect(this.breathGain);
    this.breathGain.connect(this.master);
    breathSrc.start();

    this.initialized = true;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.52, this.ctx.currentTime, 0.06);
    }
  }

  /**
   * Called every frame to keep breathing airflow & heartbeat locked 1:1 with visual vocal cord motion.
   * @param breathPhase -1..+1 (+1 peak inhale, -1 peak exhale)
   * @param breathAmplitude 0..1 (1 = normal awake breathing, 0 = breath held during LAR, 0.15 = shallow anesthesia)
   * @param anesthesiaBlend 0..1
   */
  updateFrame(dt: number, breathPhase: number, breathAmplitude: number, anesthesiaBlend: number) {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;

    // Modulate breath airflow sound smoothly
    if (this.breathGain && this.breathFilter) {
      const flowIntensity = Math.abs(breathPhase) * breathAmplitude;
      const freq = breathPhase > 0 ? 540 - anesthesiaBlend * 180 : 340 - anesthesiaBlend * 110;
      this.breathFilter.frequency.setTargetAtTime(Math.max(120, freq), now, 0.05);
      this.breathGain.gain.setTargetAtTime(flowIntensity * 0.18, now, 0.04);
    }

    if (this.droneFilter && this.droneGain) {
      this.droneFilter.frequency.setTargetAtTime(150 - anesthesiaBlend * 65, now, 0.2);
      this.droneGain.gain.setTargetAtTime(0.11 - anesthesiaBlend * 0.04, now, 0.2);
    }

    this.bpm = 74 - anesthesiaBlend * 26;
    const interval = 60 / Math.max(40, this.bpm);
    this.heartTimer += dt;
    if (this.heartTimer >= interval) {
      this.heartTimer -= interval;
      this.triggerHeartbeat(anesthesiaBlend);
    }
  }

  private triggerHeartbeat(anesthesiaBlend: number) {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const amp = 0.24 * (1 - anesthesiaBlend * 0.55);

    const pulse = (delay: number, startFreq: number, peak: number) => {
      if (!this.ctx || !this.master) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(startFreq, now + delay);
      osc.frequency.exponentialRampToValueAtTime(26, now + delay + 0.14);
      g.gain.setValueAtTime(0.0001, now + delay);
      g.gain.linearRampToValueAtTime(peak, now + delay + 0.022);
      g.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.18);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + delay);
      osc.stop(now + delay + 0.2);
    };
    pulse(0, 68, amp);
    pulse(0.17, 56, amp * 0.65);
  }

  /** Sensory trigger + LAR Vocal Cord Snap Closure + Subglottic Compression Rumble */
  playLarSnapAndRumble() {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;

    // Tactile fleshy glottic snap
    const snapOsc = this.ctx.createOscillator();
    const snapGain = this.ctx.createGain();
    snapOsc.type = "triangle";
    snapOsc.frequency.setValueAtTime(210, now + 0.12);
    snapOsc.frequency.exponentialRampToValueAtTime(48, now + 0.24);
    snapGain.gain.setValueAtTime(0.001, now + 0.12);
    snapGain.gain.linearRampToValueAtTime(0.38, now + 0.135);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    snapOsc.connect(snapGain);
    snapGain.connect(this.master);
    snapOsc.start(now + 0.12);
    snapOsc.stop(now + 0.28);

    // Subglottic pressure build-up tremor (0.2s -> 1.4s)
    const rumOsc = this.ctx.createOscillator();
    const rumGain = this.ctx.createGain();
    rumOsc.type = "sawtooth";
    rumOsc.frequency.setValueAtTime(38, now + 0.2);
    rumOsc.frequency.linearRampToValueAtTime(86, now + 1.45);

    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 145;

    rumGain.gain.setValueAtTime(0.001, now + 0.2);
    rumGain.gain.linearRampToValueAtTime(0.32, now + 1.35);
    rumGain.gain.exponentialRampToValueAtTime(0.001, now + 1.55);

    rumOsc.connect(lp);
    lp.connect(rumGain);
    rumGain.connect(this.master);
    rumOsc.start(now + 0.2);
    rumOsc.stop(now + 1.6);
  }

  /** Tactile wet mucosal squish when player presses Space during QTE */
  playMucosalGrip(softYield = false) {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(softYield ? 115 : 145, now);
    osc.frequency.exponentialRampToValueAtTime(softYield ? 68 : 220, now + 0.11);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  /** Supersonic Explosive Cough Gale */
  playExplosiveCough() {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;

    // 1. Subglottic valve release plosive thump
    const thump = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thump.type = "sine";
    thump.frequency.setValueAtTime(155, now);
    thump.frequency.exponentialRampToValueAtTime(32, now + 0.26);
    tg.gain.setValueAtTime(0.65, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    thump.connect(tg);
    tg.connect(this.master);
    thump.start(now);
    thump.stop(now + 0.3);

    // 2. High-velocity turbulent air column (double cough burst!)
    const dur = 1.15;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / this.ctx.sampleRate;
      const env1 = Math.exp(-t * 4.5);
      const env2 = t > 0.34 ? Math.exp(-(t - 0.34) * 5.5) * 0.65 : 0;
      d[i] = (Math.random() * 2 - 1) * (env1 + env2);
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(880, now);
    bp.frequency.exponentialRampToValueAtTime(280, now + dur);
    bp.Q.value = 0.9;

    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.88, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.master);
    src.start(now);
  }

  /** Hushed descending harmonic wash as general anesthesia takes effect */
  playAnesthesiaDusk() {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    [329.6, 261.6, 196.0, 146.8].forEach((f, idx) => {
      if (!this.ctx || !this.master) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, now + idx * 0.45);
      g.gain.setValueAtTime(0.0001, now + idx * 0.45);
      g.gain.linearRampToValueAtTime(0.09, now + idx * 0.45 + 0.3);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.45 + 2.8);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + idx * 0.45);
      osc.stop(now + idx * 0.45 + 2.9);
    });
  }

  /** Deep hollow resonance upon crossing the slack vocal cords into the Tracheal Cathedral */
  playTrachealPlunge() {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 2.8);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 3.1);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 3.2);
  }

  dispose() {
    try {
      void this.ctx?.close();
    } catch {
      // ignore
    }
  }
}
