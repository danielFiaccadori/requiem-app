import { useState, useEffect, useRef, useCallback } from "react";
import * as Tone from "tone";

export interface SequenceNote {
  pitch: number;
  startTime: number;
  endTime: number;
  velocity?: number;
}

export interface SequenceChord {
  chord: string;
  startTime: number;
  endTime: number;
  velocity?: number;
}

export interface PianoSequence {
  notes?: SequenceNote[];
  progression?: SequenceChord[];
}

export interface LiveMeter {
  numerator: number;
  denominator: number;
}

export interface StringEngineApi {
  playMIDINote: (midi: number, duration?: number, velocity?: number, delay?: number) => void;
  playChord: (chordName: string, duration?: number, velocity?: number) => void;
  playSequence: (seq: PianoSequence) => Promise<void>;
  stopAll: (immediate?: boolean) => void;
  isReady: boolean;

  setTrackVolume: (trackIndex: number, vol: number) => void;
  setTrackMute: (trackIndex: number, muted: boolean) => void;

  // Acompanhamento ao vivo (nao afeta a tela de edicao)
  /** Inicia/transiciona o acorde ao vivo (pad etereo sustentado + arpejo ou acordes batidos). */
  playLiveNotes: (midis: number[], velocity: number, overlap?: number, nextMidis?: number[], meter?: LiveMeter, arpeggioEnabled?: boolean) => void;
  /** Atualiza em tempo real a velocidade (ms por passo), dinamica, espera, compasso e modo de arpejo. */
  setLiveArpeggioParams: (stepMs: number, velocity?: number, isWaiting?: boolean, meter?: LiveMeter, arpeggioEnabled?: boolean) => void;
  /** Libera todas as notas ao vivo com fade-out curto. */
  releaseLive: (fadeSec?: number) => void;
  /** Ajusta o ganho geral ao vivo (0-1.2) conforme a dinamica do cantor. */
  setLiveDynamics: (gain: number) => void;
  /** Toca um arpejo de piano ao vivo cancelando o anterior (sem sobreposicao). Tempos em segundos. */
  playLiveArpeggio: (notes: { midi: number; offset: number; duration: number; velocity: number }[]) => void;
}

const PIANO_PEDAL_SUSTAIN_RELEASE = 2.4;
const PAD_BASE_VOLUME_DB = -14;

/**
 * Retorna true para formulas de compasso compostas (ex: 6/8, 9/8, 12/8, 6/4, 9/4, 12/4),
 * diferenciando de compassos simples como 2/4, 3/4, 4/4 e 3/8.
 */
export function isCompoundMeter(meter?: LiveMeter | null): boolean {
  if (!meter || !meter.numerator) return false;
  return meter.numerator >= 6 && meter.numerator % 3 === 0;
}

// Pesos metricos para compassos compostos: binario (6), ternario (9) e quaternario (12)
const COMPOUND_ACCENTS_6 = [1.0, 0.65, 0.72, 0.86, 0.70, 0.62];
const COMPOUND_ACCENTS_9 = [1.0, 0.64, 0.70, 0.84, 0.64, 0.68, 0.78, 0.62, 0.58];
const COMPOUND_ACCENTS_12 = [1.0, 0.64, 0.70, 0.78, 0.62, 0.66, 0.88, 0.64, 0.70, 0.74, 0.60, 0.58];

export function getCompoundStepAccents(numerator: number): number[] {
  if (numerator === 6) return COMPOUND_ACCENTS_6;
  if (numerator === 9) return COMPOUND_ACCENTS_9;
  if (numerator === 12) return COMPOUND_ACCENTS_12;
  const groups = Math.max(2, Math.round(numerator / 3));
  const accents: number[] = [];
  for (let g = 0; g < groups; g++) {
    const beatAccent = g === 0 ? 1.0 : g % 2 === 0 ? 0.86 : 0.76;
    accents.push(beatAccent, 0.63, 0.68);
  }
  return accents;
}

const SIMPLE_ARP_ACCENTS_4 = [1.0, 0.65, 0.82, 0.62];
const SIMPLE_ARP_ACCENTS_6 = [1.0, 0.64, 0.82, 0.62, 0.78, 0.60];
const SIMPLE_ARP_ACCENTS_8 = [1.0, 0.64, 0.78, 0.62, 0.88, 0.64, 0.74, 0.60];

export function getArpSubdivisions(meter: LiveMeter): number {
  if (isCompoundMeter(meter)) {
    return meter.numerator >= 6 && meter.numerator % 3 === 0 ? meter.numerator : 6;
  }
  const num = Math.max(1, meter.numerator || 4);
  return meter.denominator === 4 ? num * 2 : num;
}

export function getArpStepAccents(meter: LiveMeter): number[] {
  if (isCompoundMeter(meter)) {
    return getCompoundStepAccents(getArpSubdivisions(meter));
  }
  const subdivisions = getArpSubdivisions(meter);
  if (subdivisions === 4) return SIMPLE_ARP_ACCENTS_4;
  if (subdivisions === 6) return SIMPLE_ARP_ACCENTS_6;
  if (subdivisions === 8) return SIMPLE_ARP_ACCENTS_8;
  return Array.from({ length: subdivisions }, (_, i) => {
    if (i === 0) return 1.0;
    const isBeat = meter.denominator === 4 ? i % 2 === 0 : true;
    return isBeat ? 0.78 : 0.62;
  });
}

/**
 * Curva de intensidade decrescente para acordes batidos em compassos simples
 * (ex: em 4/4 -> 1: F, 2: mF, 3: mP, 4: P).
 */
export function getSimpleBeatAccents(beatsPerBar: number): number[] {
  if (beatsPerBar <= 1) return [1.0];
  if (beatsPerBar === 2) return [1.0, 0.55];
  if (beatsPerBar === 3) return [1.0, 0.68, 0.42];
  if (beatsPerBar === 4) return [1.0, 0.78, 0.58, 0.40];
  return Array.from({ length: beatsPerBar }, (_, i) =>
    Number((1.0 - (0.6 * i) / (beatsPerBar - 1)).toFixed(2))
  );
}

export interface ArpStep {
  midi: number;
  /** Multiplicador expressivo do tempo desse passo (rubato interno do pianista) */
  timingMult: number;
  /** Multiplicador de intensidade desse passo */
  velMult: number;
  /** Se true, funciona como nota-ponte suave */
  isBridge?: boolean;
}

/**
 * Extrai as vozes consonantes do acorde e monta um ciclo improvisado ajustado ao
 * tipo de compasso composto: binario (6), ternario (9) ou quaternario (12).
 */
export function buildCompoundArpCycle(
  sortedMidis: number[],
  cycleIndex: number,
  nextSortedMidis: number[],
  subdivisions: number = 6
): ArpStep[] {
  if (sortedMidis.length === 0) return [];
  const bass = sortedMidis[0];
  const tenorBass = bass + 12 <= 60 ? bass + 12 : bass;
  const rh = sortedMidis.slice(1);

  const m1 = rh[0] ?? bass + 12;
  const m2 = rh[1] ?? (m1 + 4);
  const top = rh[2] ?? (m1 + 12);

  // Extensao aguda consonante (oitava acima da 3a ou 5a, limitada a A5 = MIDI 81)
  const highCand1 = m1 + 12 <= 81 ? m1 + 12 : top;
  const highCand2 = m2 + 12 <= 81 ? m2 + 12 : highCand1;

  // Nota-ponte suave rumo ao proximo acorde (se conhecido) para o ultimo passo de ciclos de espera
  let bridgeNote: number | null = null;
  if (cycleIndex >= 1 && nextSortedMidis.length > 0) {
    const nextTarget = nextSortedMidis[1] ?? nextSortedMidis[0] + 12;
    const candidates = [m1, m2, top, highCand1];
    let bestDiff = Infinity;
    for (const c of candidates) {
      const diff = Math.abs(c - nextTarget);
      if (diff > 0 && diff < bestDiff) {
        bestDiff = diff;
        bridgeNote = c;
      }
    }
  }

  const variant = cycleIndex === 0 ? 0 : 1 + ((cycleIndex - 1) % 4);
  const targetLen = subdivisions >= 2 ? subdivisions : 6;

  let notes: number[];
  let timingPattern: number[];

  if (targetLen === 9) {
    // Ternario composto (9/8, 9/4): 3 pulsos de 3 subdivisoes (3 + 3 + 3)
    switch (variant) {
      case 0:
        notes = [bass, m1, m2, top, m2, m1, top, m2, m1];
        timingPattern = [1.05, 0.96, 0.98, 1.04, 0.96, 0.98, 1.03, 0.98, 1.0];
        break;
      case 1:
        notes = [bass, m1, m2, top, highCand1, top, m2, m1, bridgeNote ?? m2];
        timingPattern = [1.06, 0.94, 0.97, 1.08, 1.06, 0.94, 1.02, 0.96, 0.97];
        break;
      case 2:
        notes = [tenorBass, m1, top, m2, highCand2, top, m1, m2, bridgeNote ?? m1];
        timingPattern = [1.1, 0.93, 0.95, 1.06, 0.95, 0.97, 1.04, 0.96, 0.98];
        break;
      case 3:
        notes = [bass, m2, top, highCand1, top, m2, highCand1, m2, m1];
        timingPattern = [1.07, 0.95, 0.96, 1.08, 0.95, 0.97, 1.05, 0.96, 0.98];
        break;
      default:
        notes = [tenorBass, m2, m1, top, highCand1, m2, top, m2, bridgeNote ?? m1];
        timingPattern = [1.08, 0.94, 0.96, 1.06, 0.96, 0.98, 1.04, 0.96, 0.98];
        break;
    }
  } else if (targetLen === 12) {
    // Quaternario composto (12/8, 12/4): 4 pulsos de 3 subdivisoes (3 + 3 + 3 + 3)
    switch (variant) {
      case 0:
        notes = [bass, m1, m2, top, m2, m1, tenorBass, m1, m2, top, m2, m1];
        timingPattern = [1.04, 0.96, 0.98, 1.02, 0.96, 0.98, 1.04, 0.96, 0.98, 1.02, 0.98, 1.0];
        break;
      case 1:
        notes = [bass, m1, m2, top, highCand1, top, m2, top, highCand2, top, m2, bridgeNote ?? m1];
        timingPattern = [1.06, 0.94, 0.97, 1.04, 1.06, 0.95, 1.03, 0.95, 1.04, 1.0, 0.96, 0.98];
        break;
      case 2:
        notes = [tenorBass, m1, top, m2, highCand1, top, bass, m1, m2, highCand2, top, bridgeNote ?? m2];
        timingPattern = [1.08, 0.94, 0.96, 1.04, 0.96, 0.98, 1.06, 0.94, 0.97, 1.04, 0.96, 0.98];
        break;
      case 3:
        notes = [bass, m2, top, highCand1, top, m2, m1, m2, top, highCand1, m2, bridgeNote ?? m1];
        timingPattern = [1.06, 0.95, 0.97, 1.06, 0.95, 0.97, 1.04, 0.96, 0.98, 1.04, 0.96, 0.98];
        break;
      default:
        notes = [tenorBass, m2, m1, top, highCand1, highCand2, top, m2, m1, top, m2, bridgeNote ?? m1];
        timingPattern = [1.08, 0.94, 0.96, 1.04, 0.96, 0.98, 1.05, 0.95, 0.97, 1.03, 0.96, 0.98];
        break;
    }
  } else if (targetLen === 4) {
    // Binario simples subdividido (2/4 -> 4 colcheias: 2 + 2)
    switch (variant) {
      case 0:
        notes = [bass, m1, m2, m1];
        timingPattern = [1.05, 0.96, 1.02, 0.97];
        break;
      case 1:
        notes = [bass, m2, top, bridgeNote ?? m1];
        timingPattern = [1.06, 0.95, 1.03, 0.96];
        break;
      case 2:
        notes = [tenorBass, m1, top, bridgeNote ?? m2];
        timingPattern = [1.08, 0.94, 1.02, 0.96];
        break;
      case 3:
        notes = [bass, top, m2, m1];
        timingPattern = [1.06, 0.95, 1.02, 0.97];
        break;
      default:
        notes = [tenorBass, m2, highCand1, bridgeNote ?? m1];
        timingPattern = [1.08, 0.94, 1.02, 0.96];
        break;
    }
  } else if (targetLen === 8) {
    // Quaternario simples subdividido (4/4 -> 8 colcheias: 2 + 2 + 2 + 2)
    switch (variant) {
      case 0:
        notes = [bass, m1, m2, top, tenorBass, m2, top, m1];
        timingPattern = [1.04, 0.96, 1.01, 0.97, 1.03, 0.96, 1.01, 0.98];
        break;
      case 1:
        notes = [bass, m1, m2, top, highCand1, top, m2, bridgeNote ?? m1];
        timingPattern = [1.06, 0.95, 1.02, 0.97, 1.04, 0.96, 1.0, 0.97];
        break;
      case 2:
        notes = [tenorBass, m1, m2, top, bass, m2, highCand2, bridgeNote ?? m1];
        timingPattern = [1.08, 0.94, 1.02, 0.96, 1.05, 0.95, 1.02, 0.96];
        break;
      case 3:
        notes = [bass, m2, top, m1, highCand1, top, m2, m1];
        timingPattern = [1.06, 0.95, 1.02, 0.97, 1.04, 0.96, 1.01, 0.97];
        break;
      default:
        notes = [tenorBass, m2, m1, top, highCand1, m2, top, bridgeNote ?? m1];
        timingPattern = [1.07, 0.95, 1.01, 0.97, 1.04, 0.96, 1.01, 0.97];
        break;
    }
  } else {
    // Binario composto (6/8, 6/4), ternario simples subdividido (3/4 -> 6) e fallback
    switch (variant) {
      case 0:
        notes = [bass, m1, m2, top, m2, m1];
        timingPattern = [1.04, 0.96, 0.98, 1.04, 0.98, 1.0];
        break;
      case 1:
        notes = [bass, m2, top, highCand1, top, bridgeNote ?? m2];
        timingPattern = [1.06, 0.94, 0.96, 1.12, 0.95, 0.97];
        break;
      case 2:
        notes = [tenorBass, m1, top, m2, highCand2, bridgeNote ?? m1];
        timingPattern = [1.14, 0.92, 0.94, 1.08, 0.95, 0.97];
        break;
      case 3:
        notes = [bass, top, m2, highCand1, m2, m1];
        timingPattern = [1.08, 0.94, 1.16, 0.92, 0.94, 0.96];
        break;
      default:
        notes = [tenorBass, m2, m1, highCand1, top, bridgeNote ?? m2];
        timingPattern = [1.1, 0.94, 0.96, 1.1, 0.94, 0.96];
        break;
    }

    if (targetLen < 6) {
      notes = notes.slice(0, targetLen);
      timingPattern = timingPattern.slice(0, targetLen);
    } else if (targetLen > 6) {
      const baseNotes = [...notes];
      const baseTiming = [...timingPattern];
      const tailNotes = [m1, m2, top];
      while (notes.length < targetLen) {
        const idx = notes.length;
        notes.push(idx === targetLen - 1 && bridgeNote !== null ? bridgeNote : tailNotes[idx % tailNotes.length] ?? baseNotes[idx % baseNotes.length]);
        timingPattern.push(baseTiming[idx % baseTiming.length] ?? 1.0);
      }
    }
  }

  const lastIdx = notes.length - 1;
  return notes.map((midi, idx) => ({
    midi,
    timingMult: timingPattern[idx] ?? 1.0,
    velMult: idx === 0 && variant > 0 ? 0.88 : 1.0,
    isBridge: idx === lastIdx && bridgeNote !== null && variant > 0,
  }));
}

/**
 * Mapeia as notas MIDI do acorde para o registro medio-quente do pad (C3-E5),
 * evitando choque de sub-graves com o baixo do piano acustico.
 */
function buildPadNotes(midis: number[]): string[] {
  const lifted = midis.map((m) => {
    let note = m;
    while (note < 48) note += 12;
    while (note > 79) note -= 12;
    return note;
  });
  return Array.from(new Set(lifted))
    .sort((a, b) => a - b)
    .map((m) => Tone.Frequency(m, "midi").toNote());
}

function parseChordNotes(chordName: string): string[] | null {
  const parts = chordName.match(/([A-G][b#]?)(.*)/);
  if (!parts) return null;
  const rootMidi = Tone.Frequency(`${parts[1]}3`).toMidi();

  let intervals = [0, 4, 7];
  if (chordName.includes("m") && !chordName.includes("dim")) intervals = [0, 3, 7];
  if (chordName.includes("dim")) intervals = [0, 3, 6];
  if (chordName.includes("7")) intervals.push(10);

  return intervals.map(i => Tone.Frequency(rootMidi + i, "midi").toNote());
}

export function useStringEngine(): StringEngineApi {
  const [isReady, setIsReady] = useState(false);
  const pianoSynthRef = useRef<Tone.Sampler | null>(null);
  const padSynthRef = useRef<Tone.PolySynth<Tone.Synth> | null>(null);
  const activePadNotesRef = useRef<string[]>([]);
  const limiterRef = useRef<Tone.Limiter | null>(null);
  const liveGainRef = useRef<Tone.Gain | null>(null);
  const arpTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const liveArpLoopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveArpMidisRef = useRef<number[]>([]);
  const liveArpNextMidisRef = useRef<number[]>([]);
  const liveArpCycleRef = useRef<number>(0);
  const liveArpCycleStepsRef = useRef<ArpStep[]>([]);
  const liveArpStepIdxRef = useRef<number>(0);
  const liveArpStepMsRef = useRef<number>(360);
  const liveArpVelRef = useRef<number>(0.72);
  const liveArpWaitingRef = useRef<boolean>(false);
  const liveMeterRef = useRef<LiveMeter>({ numerator: 4, denominator: 4 });
  const liveArpeggioEnabledRef = useRef<boolean>(false);
  const scheduleNextArpStepRef = useRef<() => void>(() => {});

  useEffect(() => {
    let disposed = false;

    const limiter = new Tone.Limiter(-2).toDestination();
    limiterRef.current = limiter;

    const liveGain = new Tone.Gain(1).connect(limiter);
    liveGainRef.current = liveGain;

    // Barramento compartilhado de ambiencia (reverb longo + filtro quente)
    const reverbWarmth = new Tone.Filter({
      frequency: 3600,
      type: "lowpass",
      rolloff: -12,
    }).connect(liveGain);

    const reverb = new Tone.Reverb({
      decay: 4.8,
      preDelay: 0.04,
      wet: 1,
    }).connect(reverbWarmth);
    reverb.generate().catch(() => {});

    // Piano acustico: sinal direto limpo + send suave para o reverb
    const pianoDryGain = new Tone.Gain(0.95).connect(liveGain);
    const pianoReverbSend = new Tone.Gain(0.42).connect(reverb);

    const pianoSynth = new Tone.Sampler({
      urls: {
        A0: "A0.mp3",
        C1: "C1.mp3",
        C2: "C2.mp3",
        C3: "C3.mp3",
        C4: "C4.mp3",
        C5: "C5.mp3",
        C6: "C6.mp3",
        C7: "C7.mp3",
      },
      baseUrl: "https://tonejs.github.io/audio/salamander/",
      release: PIANO_PEDAL_SUSTAIN_RELEASE,
      volume: 4,
      onload: () => {
        if (!disposed) setIsReady(true);
      },
      onerror: (err) => {
        console.error("Falha ao carregar samples do piano:", err);
        if (!disposed) setIsReady(true);
      },
    });
    pianoSynth.connect(pianoDryGain);
    pianoSynth.connect(pianoReverbSend);
    pianoSynthRef.current = pianoSynth;

    // Pad etereo em paralelo: swells lentos, chorus estereo e bastante cauda
    const padDryGain = new Tone.Gain(0.45).connect(liveGain);
    const padReverbSend = new Tone.Gain(0.85).connect(reverb);

    const padChorus = new Tone.Chorus({
      frequency: 0.45,
      delayTime: 3.5,
      depth: 0.55,
      wet: 0.6,
    });
    padChorus.connect(padDryGain);
    padChorus.connect(padReverbSend);
    padChorus.start();

    const padFilter = new Tone.Filter({
      frequency: 1250,
      type: "lowpass",
      rolloff: -12,
    }).connect(padChorus);

    const padSynth = new Tone.PolySynth(Tone.Synth, {
      volume: PAD_BASE_VOLUME_DB,
      oscillator: {
        type: "fattriangle",
        count: 3,
        spread: 24,
      },
      envelope: {
        attack: 0.55,
        decay: 1.2,
        sustain: 0.85,
        release: 2.6,
      },
    }).connect(padFilter);
    padSynth.maxPolyphony = 16;
    padSynthRef.current = padSynth;

    return () => {
      disposed = true;
      if (liveArpLoopTimerRef.current) {
        clearTimeout(liveArpLoopTimerRef.current);
        liveArpLoopTimerRef.current = null;
      }
      arpTimersRef.current.forEach(clearTimeout);
      arpTimersRef.current = [];
      activePadNotesRef.current = [];
      pianoSynth.dispose();
      padSynth.dispose();
      padFilter.dispose();
      padChorus.dispose();
      padDryGain.dispose();
      padReverbSend.dispose();
      pianoDryGain.dispose();
      pianoReverbSend.dispose();
      reverb.dispose();
      reverbWarmth.dispose();
      liveGain.dispose();
      limiter.dispose();
    };
  }, []);

  const playMIDINote = useCallback((
    midi: number,
    duration: number = 0.5,
    velocity: number = 0.8,
    delay: number = 0
  ) => {
    const piano = pianoSynthRef.current;
    if (!isReady || !piano) return;
    try {
      const freq = Tone.Frequency(midi, "midi").toNote();
      const time = Tone.now() + Math.max(0.005, delay);
      piano.triggerAttackRelease(freq, duration, time, velocity);
    } catch (e) {
      console.warn("Audio Context not started or invalid note", e);
    }
  }, [isReady]);

  const playChord = useCallback((
    chordName: string,
    duration: number = 0.5,
    velocity: number = 0.8
  ) => {
    const piano = pianoSynthRef.current;
    if (!isReady || !piano) return;
    try {
      const chordNotes = parseChordNotes(chordName);
      if (!chordNotes) return;
      piano.triggerAttackRelease(chordNotes, duration, undefined, velocity);
    } catch (e) {
      console.warn("Audio Context error playChord", e);
    }
  }, [isReady]);

  const playSequence = useCallback(async (seq: PianoSequence) => {
    const piano = pianoSynthRef.current;
    if (!isReady || !piano) return;
    const now = Tone.now() + 0.1;

    seq.notes?.forEach((n) => {
      const freq = Tone.Frequency(n.pitch, "midi").toNote();
      const dur = (n.endTime - n.startTime) || 0.5;
      const time = now + n.startTime;
      piano.triggerAttackRelease(freq, dur, time, n.velocity ?? 0.7);
    });

    seq.progression?.forEach((p) => {
      const chordNotes = parseChordNotes(p.chord);
      if (!chordNotes) return;
      const dur = p.endTime - p.startTime;
      const time = now + p.startTime;
      piano.triggerAttackRelease(chordNotes, dur, time, p.velocity ?? 0.7);
    });

    const totalDuration = seq.notes?.reduce((max, note) => Math.max(max, note.endTime || 0), 0) || 0;
    return new Promise<void>(resolve => setTimeout(resolve, totalDuration * 1000));
  }, [isReady]);

  const stopLiveArpLoop = useCallback(() => {
    if (liveArpLoopTimerRef.current) {
      clearTimeout(liveArpLoopTimerRef.current);
      liveArpLoopTimerRef.current = null;
    }
    liveArpMidisRef.current = [];
    liveArpNextMidisRef.current = [];
    liveArpCycleStepsRef.current = [];
    liveArpCycleRef.current = 0;
    liveArpStepIdxRef.current = 0;
    liveArpWaitingRef.current = false;
  }, []);

  const stopAll = useCallback((immediate: boolean = false) => {
    stopLiveArpLoop();
    const piano = pianoSynthRef.current;
    const pad = padSynthRef.current;

    if (piano) {
      if (immediate) {
        piano.release = 0.05;
      }
      piano.releaseAll();
      if (immediate) {
        setTimeout(() => {
          if (pianoSynthRef.current) {
            pianoSynthRef.current.release = PIANO_PEDAL_SUSTAIN_RELEASE;
          }
        }, 100);
      }
    }

    if (pad) {
      pad.releaseAll(Tone.now());
      activePadNotesRef.current = [];
    }
  }, [stopLiveArpLoop]);

  const setTrackVolume = useCallback((trackIndex: number, vol: number) => {
    if (trackIndex === 0 && pianoSynthRef.current) {
      pianoSynthRef.current.volume.value = Tone.gainToDb(vol);
    } else if (trackIndex === 1 && padSynthRef.current) {
      padSynthRef.current.volume.value = Tone.gainToDb(vol) + PAD_BASE_VOLUME_DB;
    }
  }, []);

  const setTrackMute = useCallback((trackIndex: number, muted: boolean) => {
    if (trackIndex === 0) {
      if (pianoSynthRef.current) {
        pianoSynthRef.current.volume.value = muted ? -Infinity : 4;
      }
      if (padSynthRef.current) {
        padSynthRef.current.volume.value = muted ? -Infinity : PAD_BASE_VOLUME_DB;
      }
    }
  }, []);

  const scheduleNextArpStep = useCallback(() => {
    if (liveArpLoopTimerRef.current) {
      clearTimeout(liveArpLoopTimerRef.current);
      liveArpLoopTimerRef.current = null;
    }

    const piano = pianoSynthRef.current;
    const sortedMidis = liveArpMidisRef.current;
    if (!piano || sortedMidis.length === 0) return;

    const meter = liveMeterRef.current;
    const arpeggioOn = liveArpeggioEnabledRef.current;
    const baseVel = liveArpVelRef.current;
    let nextDelayMs: number;

    if (arpeggioOn) {
      const subdivisions = getArpSubdivisions(meter);
      // Ao iniciar um novo ciclo no mesmo acorde, gera uma nova variacao improvisada ajustada ao compasso
      if (liveArpStepIdxRef.current === 0 || liveArpCycleStepsRef.current.length !== subdivisions) {
        liveArpCycleStepsRef.current = buildCompoundArpCycle(
          sortedMidis,
          liveArpCycleRef.current,
          liveArpNextMidisRef.current,
          subdivisions
        );
      }

      const cycleSteps = liveArpCycleStepsRef.current;
      if (cycleSteps.length === 0) return;

      const stepIdx = liveArpStepIdxRef.current % cycleSteps.length;
      const step = cycleSteps[stepIdx];
      const accents = getArpStepAccents(meter);
      const accent = accents[stepIdx % accents.length] ?? 0.7;
      const waitingAttenuation = liveArpWaitingRef.current ? 0.84 : 1.0;

      // Micro-humanizacao de toque (±4%) e ponte suavizada
      const bridgeScale = step.isBridge ? 0.86 : 1.0;
      const humanVel = Math.min(
        0.98,
        Math.max(0.12, baseVel * accent * step.velMult * bridgeScale * waitingAttenuation * (0.96 + Math.random() * 0.08))
      );

      const baseStepMs = Math.min(620, Math.max(165, liveArpStepMsRef.current));
      const expressiveStepMs = baseStepMs * step.timingMult * (liveArpWaitingRef.current ? 1.08 : 1.0);
      // Sustentacao de pedal generosa para as notas se fundirem como um piano de cauda real
      const noteHoldSec = Math.max(0.65, (expressiveStepMs / 1000) * 2.6);

      try {
        const noteName = Tone.Frequency(step.midi, "midi").toNote();
        piano.triggerAttackRelease(noteName, noteHoldSec, Tone.now() + 0.008, humanVel);
      } catch {
        // ignore
      }

      const nextIdx = stepIdx + 1;
      if (nextIdx >= cycleSteps.length) {
        liveArpStepIdxRef.current = 0;
        liveArpCycleRef.current += 1;
      } else {
        liveArpStepIdxRef.current = nextIdx;
      }

      // Leve rubato humano entre dedos (±7ms)
      const jitterMs = (Math.random() - 0.5) * 14;
      nextDelayMs = Math.max(150, Math.round(expressiveStepMs + jitterMs));
    } else {
      // Arpeggio desligado: marcacao de acordes batidos (1 por tempo),
      // intensidade decrescente ao longo do compasso e tonica tocada apenas no tempo 1 na mao esquerda.
      const beatsPerBar = isCompoundMeter(meter)
        ? Math.max(1, Math.round(meter.numerator / 3))
        : Math.max(1, meter.numerator || 4);
      const beatIdx = liveArpStepIdxRef.current % beatsPerBar;
      const accents = getSimpleBeatAccents(beatsPerBar);
      const accent = accents[beatIdx] ?? 0.4;
      const waitingAttenuation = liveArpWaitingRef.current ? 0.86 : 1.0;
      const beatVel = Math.min(
        0.98,
        Math.max(0.08, baseVel * accent * waitingAttenuation * (0.98 + Math.random() * 0.04))
      );

      const beatMs = Math.min(2200, Math.max(180, liveArpStepMsRef.current)) * (liveArpWaitingRef.current ? 1.05 : 1.0);
      const beatSec = beatMs / 1000;
      const bassMidi = sortedMidis[0];
      const rightHandMidis = sortedMidis.length > 1 ? sortedMidis.slice(1) : [bassMidi + 12];

      try {
        const triggerTime = Tone.now() + 0.008;
        const rhHoldSec = Math.max(0.25, beatSec * 0.88);
        const rhNoteNames = rightHandMidis.map((m) => Tone.Frequency(m, "midi").toNote());

        if (beatIdx === 0) {
          const bassHoldSec = Math.max(0.85, beatSec * beatsPerBar * 0.95);
          const bassNoteName = Tone.Frequency(bassMidi, "midi").toNote();
          piano.triggerAttackRelease(bassNoteName, bassHoldSec, triggerTime, beatVel);
        }

        piano.triggerAttackRelease(rhNoteNames, rhHoldSec, triggerTime, beatVel);
      } catch {
        // ignore
      }

      const nextBeatIdx = beatIdx + 1;
      if (nextBeatIdx >= beatsPerBar) {
        liveArpStepIdxRef.current = 0;
        liveArpCycleRef.current += 1;
      } else {
        liveArpStepIdxRef.current = nextBeatIdx;
      }

      const jitterMs = (Math.random() - 0.5) * 8;
      nextDelayMs = Math.max(170, Math.round(beatMs + jitterMs));
    }

    liveArpLoopTimerRef.current = setTimeout(() => {
      scheduleNextArpStepRef.current();
    }, nextDelayMs);
  }, []);

  useEffect(() => {
    scheduleNextArpStepRef.current = scheduleNextArpStep;
  }, [scheduleNextArpStep]);

  const setLiveArpeggioParams = useCallback((
    stepMs: number,
    velocity?: number,
    isWaiting?: boolean,
    meter?: LiveMeter,
    arpeggioEnabled?: boolean
  ) => {
    if (meter && meter.numerator > 0 && meter.denominator > 0) {
      const prev = liveMeterRef.current;
      if (prev.numerator !== meter.numerator || prev.denominator !== meter.denominator) {
        liveMeterRef.current = { numerator: meter.numerator, denominator: meter.denominator };
        liveArpStepIdxRef.current = 0;
        liveArpCycleRef.current = 0;
        liveArpCycleStepsRef.current = [];
        if (arpeggioEnabled === undefined) {
          liveArpeggioEnabledRef.current = isCompoundMeter(liveMeterRef.current);
        }
      }
    }
    if (arpeggioEnabled !== undefined && liveArpeggioEnabledRef.current !== arpeggioEnabled) {
      liveArpeggioEnabledRef.current = arpeggioEnabled;
      liveArpStepIdxRef.current = 0;
      liveArpCycleRef.current = 0;
      liveArpCycleStepsRef.current = [];
    }
    if (isFinite(stepMs) && stepMs > 0) {
      liveArpStepMsRef.current = liveArpeggioEnabledRef.current
        ? Math.min(620, Math.max(165, stepMs))
        : Math.min(2200, Math.max(180, stepMs));
    }
    if (velocity !== undefined && isFinite(velocity)) {
      liveArpVelRef.current = Math.min(1, Math.max(0.15, velocity));
    }
    if (isWaiting !== undefined) {
      liveArpWaitingRef.current = isWaiting;
    }
  }, []);

  const playLiveNotes = useCallback((
    midis: number[],
    velocity: number,
    overlap: number = 0,
    nextMidis: number[] = [],
    meter?: LiveMeter,
    arpeggioEnabled?: boolean
  ) => {
    const piano = pianoSynthRef.current;
    const pad = padSynthRef.current;
    if (!isReady || !piano || midis.length === 0) return;
    try {
      stopLiveArpLoop();

      if (meter && meter.numerator > 0 && meter.denominator > 0) {
        liveMeterRef.current = { numerator: meter.numerator, denominator: meter.denominator };
      }
      liveArpeggioEnabledRef.current = arpeggioEnabled !== undefined
        ? arpeggioEnabled
        : isCompoundMeter(liveMeterRef.current);

      const sortedMidis = [...midis].sort((a, b) => a - b);
      const sortedNextMidis = [...nextMidis].sort((a, b) => a - b);
      const now = Tone.now();
      const startAt = now + 0.012;
      // Troca de pedal fluida: deixa o final do acorde anterior soar por cima da entrada do novo acorde
      const pedalOverlap = Math.max(0.18, overlap);
      const releaseAt = startAt + pedalOverlap;
      const vel = Math.min(1, Math.max(0.15, velocity));

      piano.release = PIANO_PEDAL_SUSTAIN_RELEASE;
      piano.releaseAll(releaseAt);

      // Inicia o novo ciclo cravado no Tempo 1 (Baixo/Tonica)
      liveArpVelRef.current = vel;
      liveArpMidisRef.current = sortedMidis;
      liveArpNextMidisRef.current = sortedNextMidis;
      liveArpCycleRef.current = 0;
      liveArpStepIdxRef.current = 0;
      liveArpWaitingRef.current = false;
      liveArpCycleStepsRef.current = liveArpeggioEnabledRef.current
        ? buildCompoundArpCycle(sortedMidis, 0, sortedNextMidis, getArpSubdivisions(liveMeterRef.current))
        : [];
      scheduleNextArpStep();

      // Camada de pad etereo: mantem notas em comum sustentadas e faz crossfade nas novas
      if (pad) {
        const nextPadNotes = buildPadNotes(sortedMidis);
        const prevPadNotes = activePadNotesRef.current;
        const nextSet = new Set(nextPadNotes);
        const prevSet = new Set(prevPadNotes);

        const toRelease = prevPadNotes.filter((n) => !nextSet.has(n));
        const toAttack = nextPadNotes.filter((n) => !prevSet.has(n));

        if (toRelease.length > 0) {
          pad.triggerRelease(toRelease, startAt);
        }
        if (toAttack.length > 0) {
          pad.triggerAttack(toAttack, startAt + 0.02, Math.min(0.85, vel * 0.75));
        }
        activePadNotesRef.current = nextPadNotes;
      }
    } catch (e) {
      console.warn("Audio error playLiveNotes", e);
    }
  }, [isReady, stopLiveArpLoop, scheduleNextArpStep]);

  const clearArpTimers = useCallback(() => {
    stopLiveArpLoop();
    arpTimersRef.current.forEach(clearTimeout);
    arpTimersRef.current = [];
  }, [stopLiveArpLoop]);

  const releaseLive = useCallback((fadeSec: number = 0.4) => {
    clearArpTimers();
    const piano = pianoSynthRef.current;
    const pad = padSynthRef.current;

    if (piano) {
      piano.release = fadeSec;
      piano.releaseAll(Tone.now());
      setTimeout(() => {
        if (pianoSynthRef.current) {
          pianoSynthRef.current.release = PIANO_PEDAL_SUSTAIN_RELEASE;
        }
      }, 100);
    }

    if (pad) {
      pad.releaseAll(Tone.now());
      activePadNotesRef.current = [];
    }
  }, [clearArpTimers]);

  const playLiveArpeggio = useCallback((
    notes: { midi: number; offset: number; duration: number; velocity: number }[]
  ) => {
    const piano = pianoSynthRef.current;
    if (!isReady || !piano) return;
    clearArpTimers();
    piano.releaseAll(Tone.now());

    notes.forEach(n => {
      const name = Tone.Frequency(n.midi, "midi").toNote();
      const vel = Math.min(1, Math.max(0.05, n.velocity));
      arpTimersRef.current.push(setTimeout(() => {
        const prev = piano.release;
        piano.release = 0.5;
        piano.triggerAttack(name, Tone.now(), vel);
        piano.release = prev;
      }, Math.max(0, n.offset * 1000)));
      arpTimersRef.current.push(setTimeout(() => {
        piano.triggerRelease(name, Tone.now());
      }, Math.max(0, (n.offset + n.duration) * 1000)));
    });
  }, [isReady, clearArpTimers]);

  const setLiveDynamics = useCallback((gain: number) => {
    liveGainRef.current?.gain.rampTo(Math.min(1.2, Math.max(0, gain)), 0.08);
  }, []);

  return {
    playMIDINote,
    playChord,
    stopAll,
    isReady,
    setTrackVolume,
    setTrackMute,
    playSequence,
    playLiveNotes,
    setLiveArpeggioParams,
    releaseLive,
    setLiveDynamics,
    playLiveArpeggio,
  };
}
