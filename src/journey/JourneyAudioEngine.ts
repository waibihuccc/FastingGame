/**
 * Procedural Bio-Acoustic & Tactile Foley Engine for 《术前那一口》 (V2.0):
 *  - Zero voiceover narration (keeps reading self-paced & experimental groups clean)
 *  - Spongy-elastic Little Toast micro-hop & landing foley
 *  - Silver fork lift chime & coordinated swallow peristalsis wave
 *  - Gastric fluid slosh & upward reflux surge
 *  - Awake respiratory wind, LAR vocal cord snap & explosive double-burst cough gale
 *  - General anesthesia twilight hush & solemn low bronchial risk pulse (never a victory fanfare)
 */
export class JourneyAudioEngine {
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
    this.master.gain.value = this.muted ? 0 : 0.48;
    this.master.connect(this.ctx.destination);

    // 1. Warm internal body resonance drone
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = "sine";
    osc2.type = "triangle";
    osc1.frequency.value = 50;
    osc2.frequency.value = 100;

    this.droneFilter = this.ctx.createBiquadFilter();
    this.droneFilter.type = "lowpass";
    this.droneFilter.frequency.value = 145;

    this.droneGain = this.ctx.createGain();
    this.droneGain.gain.value = 0.08;

    osc1.connect(this.droneFilter);
    osc2.connect(this.droneFilter);
    this.droneFilter.connect(this.droneGain);
    this.droneGain.connect(this.master);
    osc1.start();
    osc2.start();

    // 2. Continuous pink noise buffer modulated for respiratory wind & fluid ambience
    const len = this.ctx.sampleRate * 3;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.96300 * b1 + white * 0.2965164;
      b2 = 0.57000 * b2 + white * 1.0526913;
      ch[i] = (b0 + b1 + b2 + white * 0.1848) * 0.11;
    }

    const breathSrc = this.ctx.createBufferSource();
    breathSrc.buffer = buf;
    breathSrc.loop = true;

    this.breathFilter = this.ctx.createBiquadFilter();
    this.breathFilter.type = "bandpass";
    this.breathFilter.frequency.value = 400;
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
      this.master.gain.setTargetAtTime(m ? 0 : 0.48, this.ctx.currentTime, 0.06);
    }
  }

  updateFrame(
    dt: number,
    breathPhase: number,
    breathAmplitude: number,
    anesthesiaBlend: number,
    isOutsidePlate = false
  ) {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;

    if (this.breathGain && this.breathFilter) {
      const flowIntensity = isOutsidePlate ? 0.02 : Math.abs(breathPhase) * breathAmplitude;
      const freq = breathPhase > 0 ? 520 - anesthesiaBlend * 170 : 330 - anesthesiaBlend * 105;
      this.breathFilter.frequency.setTargetAtTime(Math.max(110, freq), now, 0.05);
      this.breathGain.gain.setTargetAtTime(flowIntensity * 0.16, now, 0.04);
    }

    if (this.droneFilter && this.droneGain) {
      const targetDrone = isOutsidePlate ? 0.02 : 0.10 - anesthesiaBlend * 0.035;
      this.droneFilter.frequency.setTargetAtTime(145 - anesthesiaBlend * 60, now, 0.2);
      this.droneGain.gain.setTargetAtTime(targetDrone, now, 0.2);
    }

    if (!isOutsidePlate) {
      this.bpm = 74 - anesthesiaBlend * 26;
      const interval = 60 / Math.max(42, this.bpm);
      this.heartTimer += dt;
      if (this.heartTimer >= interval) {
        this.heartTimer -= interval;
        this.triggerHeartbeat(anesthesiaBlend);
      }
    }
  }

  private triggerHeartbeat(anesthesiaBlend: number) {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const amp = 0.20 * (1 - anesthesiaBlend * 0.52);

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
    pulse(0, 66, amp);
    pulse(0.17, 54, amp * 0.65);
  }

  /** Gentle cutlery touch when fork lifts Little Toast off the porcelain plate */
  playForkLift() {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    [1320, 1980].forEach((freq, idx) => {
      if (!this.ctx || !this.master) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.04);
      g.gain.setValueAtTime(0.0001, now + idx * 0.04);
      g.gain.linearRampToValueAtTime(0.055 / (idx + 1), now + idx * 0.04 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + idx * 0.04);
      osc.stop(now + 0.48);
    });
  }

  /** Soft spongy-elastic hop or jump sound for Little Toast */
  playToastHop(bigJump = false) {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sine";
    const f0 = bigJump ? 155 : 135;
    const f1 = bigJump ? 265 : 190;
    const dur = bigJump ? 0.13 : 0.075;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + dur);
    g.gain.setValueAtTime(bigJump ? 0.13 : 0.045, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur + 0.01);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  /** Soft cushioned bounce when Little Toast lands on wet mucosa */
  playToastLand() {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.09);
    g.gain.setValueAtTime(0.10, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  /** Coordinated muscular swallow & downward peristalsis wave */
  playSwallowWave() {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(96, now);
    osc.frequency.exponentialRampToValueAtTime(44, now + 2.4);
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(240, now);
    lp.frequency.exponentialRampToValueAtTime(95, now + 2.4);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.20, now + 0.35);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.6);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 2.65);
  }

  /** Rising fluid wave during simulated gastroesophageal reflux */
  playRefluxSurge(quietAnesthesia = false) {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(52, now);
    osc.frequency.exponentialRampToValueAtTime(quietAnesthesia ? 95 : 138, now + 2.0);
    lp.type = "lowpass";
    lp.frequency.value = quietAnesthesia ? 160 : 280;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(quietAnesthesia ? 0.12 : 0.22, now + 0.6);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.3);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 2.35);
  }

  playLarSnapAndRumble() {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;

    const snapOsc = this.ctx.createOscillator();
    const snapGain = this.ctx.createGain();
    snapOsc.type = "triangle";
    snapOsc.frequency.setValueAtTime(210, now + 0.12);
    snapOsc.frequency.exponentialRampToValueAtTime(48, now + 0.24);
    snapGain.gain.setValueAtTime(0.001, now + 0.12);
    snapGain.gain.linearRampToValueAtTime(0.36, now + 0.135);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    snapOsc.connect(snapGain);
    snapGain.connect(this.master);
    snapOsc.start(now + 0.12);
    snapOsc.stop(now + 0.28);

    const rumOsc = this.ctx.createOscillator();
    const rumGain = this.ctx.createGain();
    rumOsc.type = "sawtooth";
    rumOsc.frequency.setValueAtTime(38, now + 0.2);
    rumOsc.frequency.linearRampToValueAtTime(86, now + 1.45);

    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 145;

    rumGain.gain.setValueAtTime(0.001, now + 0.2);
    rumGain.gain.linearRampToValueAtTime(0.30, now + 1.35);
    rumGain.gain.exponentialRampToValueAtTime(0.001, now + 1.55);

    rumOsc.connect(lp);
    lp.connect(rumGain);
    rumGain.connect(this.master);
    rumOsc.start(now + 0.2);
    rumOsc.stop(now + 1.6);
  }

  playMucosalGrip(softYield = false) {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(softYield ? 112 : 148, now);
    osc.frequency.exponentialRampToValueAtTime(softYield ? 64 : 225, now + 0.11);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  playExplosiveCough() {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;

    const thump = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thump.type = "sine";
    thump.frequency.setValueAtTime(155, now);
    thump.frequency.exponentialRampToValueAtTime(32, now + 0.26);
    tg.gain.setValueAtTime(0.62, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    thump.connect(tg);
    tg.connect(this.master);
    thump.start(now);
    thump.stop(now + 0.3);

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
    ng.gain.setValueAtTime(0.84, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.master);
    src.start(now);
  }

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
      g.gain.linearRampToValueAtTime(0.08, now + idx * 0.45 + 0.3);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.45 + 2.8);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + idx * 0.45);
      osc.stop(now + idx * 0.45 + 2.9);
    });
  }

  /** Subdued, solemn low resonance when entering the bronchus — communicates medical caution, NEVER celebration */
  playBronchialRiskTone() {
    if (!this.ctx || !this.master || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    [130.8, 98.0].forEach((f, idx) => {
      if (!this.ctx || !this.master) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, now + idx * 0.35);
      g.gain.setValueAtTime(0.0001, now + idx * 0.35);
      g.gain.linearRampToValueAtTime(0.11, now + idx * 0.35 + 0.25);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.35 + 2.5);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + idx * 0.35);
      osc.stop(now + idx * 0.35 + 2.6);
    });
  }

  dispose() {
    try {
      void this.ctx?.close();
    } catch {
      // ignore
    }
  }
}
