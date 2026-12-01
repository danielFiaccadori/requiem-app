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

export interface StringEngineApi {
  playMIDINote: (midi: number, duration?: number, velocity?: number, delay?: number) => void;
  playChord: (chordName: string, duration?: number, velocity?: number) => void;
  playSequence: (seq: PianoSequence) => Promise<void>;
  stopAll: (immediate?: boolean) => void;
  isReady: boolean;

  setTrackVolume: (trackIndex: number, vol: number) => void;
  setTrackMute: (trackIndex: number, muted: boolean) => void;

  // Acompanhamento ao vivo (nao afeta a tela de edicao)
  /** Inicia/transiciona o acorde ao vivo (pad etereo sustentado + arpejo continuo improvisado de piano). */
  playLiveNotes: (midis: number[], velocity: number, overlap?: number, nextMidis?: number[]) => void;
  /** Atualiza em tempo real a velocidade (ms por nota), dinamica e estado de espera do arpejo. */
  setLiveArpeggioParams: (stepMs: number, velocity?: number, isWaiting?: boolean) => void;
  /** Libera todas as notas ao vivo com fade-out curto. */
  releaseLive: (fadeSec?: number) => void;
  /** Ajusta o ganho geral ao vivo (0-1.2) conforme a dinamica do cantor. */
  setLiveDynamics: (gain: number) => void;
  /** Toca um arpejo de piano ao vivo cancelando o anterior (sem sobreposicao). Tempos em segundos. */
  playLiveArpeggio: (notes: { midi: number; offset: number; duration: number; velocity: number }[]) => void;
}

const PIANO_PEDAL_SUSTAIN_RELEASE = 2.4;
const PAD_BASE_VOLUME_DB = -14;

// Pesos metricos de um compasso 6/8 (tempo 1 forte, tempo 4 meio-forte, demais suaves)
const ARP_STEP_ACCENTS = [1.0, 0.65, 0.72, 0.86, 0.70, 0.62];

interface ArpStep {
  midi: number;
  /** Multiplicador expressivo do tempo desse passo (rubato interno do pianista) */
  timingMult: number;
  /** Multiplicador de intensidade desse passo */
  velMult: number;
  /** Se true, funciona como nota-ponte suave */
  isBridge?: boolean;
}

/**
 * Extrai as vozes consonantes do acorde e monta um ciclo improvisado de 6 notas
 * que varia organicamente conforme o pianista aguarda no mesmo acorde.
 */
function buildImprovisedCycle(
  sortedMidis: number[],
  cycleIndex: number,
  nextSortedMidis: number[]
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
    // Escolhe uma nota comum ou vizinha por grau conjunto entre o acorde atual e o proximo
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

  // Seleciona o desenho melodico do arpejo conforme o numero do ciclo no mesmo acorde
  const variant = cycleIndex === 0 ? 0 : 1 + ((cycleIndex - 1) % 4);

  let notes: number[];
  let timingPattern: number[];

  switch (variant) {
    case 0:
      // Entrada firme: Baixo -> 3a -> 5a -> 8a -> 5a -> 3a
      notes = [bass, m1, m2, top, m2, m1];
      timingPattern = [1.04, 0.96, 0.98, 1.04, 0.98, 1.0];
      break;
    case 1:
      // Abertura eterea para o agudo enquanto espera
      notes = [bass, m2, top, highCand1, top, bridgeNote ?? m2];
      timingPattern = [1.06, 0.94, 0.96, 1.12, 0.95, 0.97];
      break;
    case 2:
      // Dedilhado quebrado estilo balada (muda o grave para o tenor para respirar)
      notes = [tenorBass, m1, top, m2, highCand2, bridgeNote ?? m1];
      timingPattern = [1.14, 0.92, 0.94, 1.08, 0.95, 0.97];
      break;
    case 3:
      // Balanco lirico descendente com respiracao no meio do compasso
      notes = [bass, top, m2, highCand1, m2, m1];
      timingPattern = [1.08, 0.94, 1.16, 0.92, 0.94, 0.96];
      break;
    default:
      // Variacao ampla cruzando regioes ate a ponte do proximo acorde
      notes = [tenorBass, m2, m1, highCand1, top, bridgeNote ?? m2];
      timingPattern = [1.10, 0.94, 0.96, 1.10, 0.94, 0.96];
      break;
  }

  return notes.map((midi, idx) => ({
    midi,
    timingMult: timingPattern[idx] ?? 1.0,
    velMult: idx === 0 && variant > 0 ? 0.88 : 1.0,
    isBridge: idx === 5 && bridgeNote !== null && variant > 0,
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
    if (!piano || liveArpMidisRef.current.length === 0) return;

    // Ao iniciar um novo ciclo no mesmo acorde, gera uma nova variacao improvisada
    if (liveArpStepIdxRef.current === 0 || liveArpCycleStepsRef.current.length === 0) {
      liveArpCycleStepsRef.current = buildImprovisedCycle(
        liveArpMidisRef.current,
        liveArpCycleRef.current,
        liveArpNextMidisRef.current
      );
    }

    const cycleSteps = liveArpCycleStepsRef.current;
    if (cycleSteps.length === 0) return;

    const stepIdx = liveArpStepIdxRef.current % cycleSteps.length;
    const step = cycleSteps[stepIdx];
    const accent = ARP_STEP_ACCENTS[stepIdx % ARP_STEP_ACCENTS.length] ?? 0.7;
    const baseVel = liveArpVelRef.current;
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
    const nextDelayMs = Math.max(150, Math.round(expressiveStepMs + jitterMs));
    liveArpLoopTimerRef.current = setTimeout(scheduleNextArpStep, nextDelayMs);
  }, []);

  const setLiveArpeggioParams = useCallback((stepMs: number, velocity?: number, isWaiting?: boolean) => {
    if (isFinite(stepMs) && stepMs > 0) {
      liveArpStepMsRef.current = Math.min(620, Math.max(165, stepMs));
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
    nextMidis: number[] = []
  ) => {
    const piano = pianoSynthRef.current;
    const pad = padSynthRef.current;
    if (!isReady || !piano || midis.length === 0) return;
    try {
      stopLiveArpLoop();

      const sortedMidis = [...midis].sort((a, b) => a - b);
      const sortedNextMidis = [...nextMidis].sort((a, b) => a - b);
      const now = Tone.now();
      const startAt = now + 0.012;
      // Troca de pedal fluida: deixa o final do arpejo anterior soar por cima da entrada do novo acorde
      const pedalOverlap = Math.max(0.18, overlap);
      const releaseAt = startAt + pedalOverlap;
      const vel = Math.min(1, Math.max(0.15, velocity));

      piano.release = PIANO_PEDAL_SUSTAIN_RELEASE;
      piano.releaseAll(releaseAt);

      // Inicia o novo ciclo de arpejo continuo cravado no Tempo 1 (Baixo)
      liveArpVelRef.current = vel;
      liveArpMidisRef.current = sortedMidis;
      liveArpNextMidisRef.current = sortedNextMidis;
      liveArpCycleRef.current = 0;
      liveArpStepIdxRef.current = 0;
      liveArpWaitingRef.current = false;
      liveArpCycleStepsRef.current = buildImprovisedCycle(sortedMidis, 0, sortedNextMidis);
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
