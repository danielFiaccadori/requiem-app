// ─────────────────────────────────────────────────────────
//  ScoreBuilder — MIDI → partitura de referência para Score Following
// ─────────────────────────────────────────────────────────
//
//  Converte um arquivo MIDI (geralmente um piano cover, com arpejos)
//  em duas linhas paralelas, alinhadas no mesmo eixo de tempo musical:
//
//   1. MELODIA  → sequência de alturas (pitch classes) que o cantor
//                 deve cantar. É o que o ScoreFollower usa para
//                 descobrir ONDE o cantor está na música.
//   2. HARMONIA → sequência de acordes com início/fim. É o que o
//                 acompanhamento toca naquele trecho.
//
//  Unidade de tempo: "beat" = unidade do denominador da fórmula de
//  compasso (em 6/8, 1 beat = 1 colcheia; 1 compasso = 6 beats).
//
//  ⚠ Este módulo não tem dependências de runtime (apenas tipos),
//    para poder ser testado offline em Node.
// ─────────────────────────────────────────────────────────

import type { SongManifest, SongMeter } from "../songs/catalog";
import type { SerializedBlock, SerializedChordSegment, SerializedNote } from "../lib/api";

// ── Tipos de entrada (subconjunto estrutural do @tonejs/midi) ──
export interface MidiNoteLike {
  midi: number;
  ticks: number;
  durationTicks: number;
  velocity: number;
}
export interface MidiTrackLike {
  notes: MidiNoteLike[];
  channel?: number;
  instrument?: {
    percussion?: boolean;
    number?: number;
    name?: string;
  };
}
export interface MidiLike {
  header: { ppq: number };
  tracks: MidiTrackLike[];
}

// ── Tipos de saída ──────────────────────────────────────
export interface MelodyEvent {
  index: number;
  /** Pitch class 0-11 */
  pc: number;
  /** Nota MIDI representativa (primeira ocorrência) */
  midi: number;
  /** Início em beats */
  start: number;
  /** Fim em beats (= início do próximo evento) */
  end: number;
  /** Duração calculada em beats */
  duration: number;
  /** Ataques internos (re-articulações da mesma nota colapsadas neste evento) */
  onsets: number[];
  bar: number;
  /** Posição do tempo dentro do compasso (0 .. beatsPerBar) */
  beatInBar: number;
  /** Se o ataque ocorre exatamente no tempo forte (downbeat) */
  isDownbeat: boolean;
  /** Peso de "ponto de reentrada" (início de frase / tempo forte) */
  entryWeight: number;
  /** Índice do acorde soando no início do evento */
  chordIndex: number;
  /** Símbolo do acorde associado */
  chordSymbol: string;
  /** Intervalo em semitons em relação à nota anterior (0 na primeira nota) */
  intervalFromPrev: number;
  /** Intervalo em semitons em relação à próxima nota (0 na última nota) */
  intervalToNext: number;
  /** Se esta nota melódica pertence à tétrade/tríade do acorde */
  isChordTone: boolean;
}

export interface ScoreChord {
  index: number;
  /** Símbolo para exibição (ex: "Bm7/A") */
  symbol: string;
  root: number;
  bass: number;
  pcs: number[];
  start: number;
  end: number;
  bar: number;
  pattern?: ArpeggioNote[];
  /** Classes de notas melódicas (0-11) esperadas durante este acorde */
  melodyPcs?: number[];
}

export interface ArpeggioNote {
  interval: number; // Semitons em relacao a tonica
  timeOffset: number; // Em compassos (beats) em relacao ao inicio do acorde
  duration: number; // Em compassos (beats)
  velocity: number;
}

export interface LearnedMelodySignature {
  /** N-gram de 2 notas: "pc1_pc2" -> lista de índices na melodia */
  bigrams: Record<string, number[]>;
  /** N-gram de 3 notas: "pc1_pc2_pc3" -> lista de índices na melodia */
  trigrams: Record<string, number[]>;
  /** Intervalos relativos entre notas sucessivas */
  intervals: Record<string, number[]>;
}

export interface ScoreNote {
  midi: number;
  start: number;
  end: number;
  duration: number;
  velocity: number;
  track: number;
}

export interface SongScore {
  songId: string;
  title: string;
  key: string;
  originalKey?: string;
  meter: SongMeter;
  beatsPerBar: number;
  /** Duração nominal de 1 beat em ms (derivada do BPM do manifesto) */
  msPerBeat: number;
  totalBeats: number;
  melody: MelodyEvent[];
  chords: ScoreChord[];
  /** Padrões N-Gram aprendidos da melodia para reconhecimento instantâneo de saltos e repetições */
  signatures?: LearnedMelodySignature;
  /** Matriz de transições de acordes aprendidas a partir do próprio MIDI */
  chordTransitions?: Record<string, { symbol: string; count: number }[]>;
  /** Gramática harmônica aprendida do MIDI para o motor generativo ao vivo */
  grammar?: SongHarmonicGrammar;
  /** Notas reais completas do arranjo MIDI para execução instrumental ao vivo */
  notes: ScoreNote[];
}

export interface SongHarmonicGrammar {
  /** Sequência cronológica de acordes do MIDI */
  sequence: string[];
  /** Vocabulário único de acordes presentes na música */
  vocabulary: string[];
  /** Transições empíricas: fromChord -> { symbol, prob, count }[] */
  transitions: Record<string, { symbol: string; prob: number; count: number }[]>;
  /** Dicionário direto para lookup O(1): fromChord -> toChord -> prob */
  transitionMatrix: Record<string, Record<string, number>>;
  /** Ritmo harmônico típico (duração de acordes em ms baseado no BPM da obra) */
  typicalChordDurationMs: number;
  /** Tonalidade principal da obra */
  key: string;
  /** Primeiro acorde da música */
  initialChord: string;
}

// ─────────────────────────────────────────────────────────
//  Teoria básica
// ─────────────────────────────────────────────────────────
const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const FLAT_KEYS = new Set(["F", "Bb", "Eb", "Ab", "Db", "Gb", "Dm", "Gm", "Cm", "Fm", "Bbm", "Ebm"]);

const NAME_TO_PC: Record<string, number> = {
  C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6,
  G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11,
};

export function keyRootPc(key: string): number | null {
  const m = key.match(/^([A-G][#b]?)/);
  if (!m) return null;
  return NAME_TO_PC[m[1]] ?? null;
}

export function spellPc(pc: number, key: string): string {
  const names = FLAT_KEYS.has(key) ? FLAT_NAMES : SHARP_NAMES;
  return names[((pc % 12) + 12) % 12];
}

interface ChordTemplate {
  suffix: string;
  intervals: number[];
}

const TEMPLATES: ChordTemplate[] = [
  { suffix: "", intervals: [0, 4, 7] },
  { suffix: "m", intervals: [0, 3, 7] },
  { suffix: "dim", intervals: [0, 3, 6] },
  { suffix: "sus4", intervals: [0, 5, 7] },
  { suffix: "7", intervals: [0, 4, 7, 10] },
  { suffix: "maj7", intervals: [0, 4, 7, 11] },
  { suffix: "m7", intervals: [0, 3, 7, 10] },
];

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const LETTER_PCS = [0, 2, 4, 5, 7, 9, 11];
/** Quantos "graus de letra" acima da fundamental cada intervalo ocupa (3ª, 5ª, 7ª...). */
const INTERVAL_LETTER_STEPS = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];

/** Soletra uma nota como intervalo da fundamental (ex: 3ª maior de C# = E#, não F). */
function spellFromRoot(rootName: string, interval: number): string {
  const letterIdx = LETTERS.indexOf(rootName[0]);
  const rootPc = NAME_TO_PC[rootName] ?? 0;
  const targetPc = (rootPc + interval) % 12;
  const letter = (letterIdx + INTERVAL_LETTER_STEPS[interval]) % 7;
  let diff = (targetPc - LETTER_PCS[letter] + 12) % 12;
  if (diff > 6) diff -= 12;
  if (Math.abs(diff) > 2) return SHARP_NAMES[targetPc];
  const acc = diff > 0 ? "#".repeat(diff) : "b".repeat(-diff);
  return LETTERS[letter] + acc;
}

/** Monta o símbolo de um acorde (com baixo invertido quando aplicável). */
export function chordSymbol(root: number, suffix: string, bass: number, key: string): string {
  const rootName = spellPc(root, key);
  const base = rootName + suffix;
  if (bass === root) return base;
  return `${base}/${spellFromRoot(rootName, (bass - root + 12) % 12)}`;
}

/** Calcula a menor distância em semitons entre duas tonalidades [-5..+6]. */
export function getSemitoneDifference(fromKey: string, toKey: string): number {
  if (fromKey === toKey) return 0;
  const fromPc = keyRootPc(fromKey);
  const toPc = keyRootPc(toKey);
  if (fromPc === null || toPc === null) return 0;
  let diff = (toPc - fromPc) % 12;
  if (diff > 6) diff -= 12;
  if (diff < -5) diff += 12;
  return diff;
}

/** Transpõe um ScoreChord em `semitones`, re-soletrando para a tonalidade alvo. */
export function transposeChord(chord: ScoreChord, semitones: number, targetKey: string): ScoreChord {
  if (semitones === 0) return chord;
  const t = (pc: number) => (((pc + semitones) % 12) + 12) % 12;
  const suffix = chord.symbol.replace(/^[A-G][#b]?/, "").replace(/\/.*$/, "");
  const root = t(chord.root);
  const bass = t(chord.bass);

  let pattern: ArpeggioNote[] | undefined = undefined;
  if (chord.pattern) {
    const intervalShift = chord.root + semitones - root;
    pattern = chord.pattern.map(p => ({
      ...p,
      interval: p.interval + intervalShift,
    }));
  }

  const melodyPcs = chord.melodyPcs ? chord.melodyPcs.map(t) : undefined;

  return {
    ...chord,
    root,
    bass,
    pcs: chord.pcs.map(t),
    symbol: chordSymbol(root, suffix, bass, targetKey),
    ...(pattern ? { pattern } : {}),
    ...(melodyPcs ? { melodyPcs } : {}),
  };
}

/** Constrói o índice N-Gram melódico (bi-gramas, tri-gramas e intervalos) para identificação instantânea de saltos/voltas. */
export function buildLearnedSignatures(melody: MelodyEvent[]): LearnedMelodySignature {
  const bigrams: Record<string, number[]> = {};
  const trigrams: Record<string, number[]> = {};
  const intervals: Record<string, number[]> = {};

  for (let i = 0; i < melody.length - 1; i++) {
    const bKey = `${melody[i].pc}_${melody[i + 1].pc}`;
    if (!bigrams[bKey]) bigrams[bKey] = [];
    bigrams[bKey].push(i + 1);

    const intKey = `${melody[i + 1].midi - melody[i].midi}`;
    if (!intervals[intKey]) intervals[intKey] = [];
    intervals[intKey].push(i + 1);
  }

  for (let i = 0; i < melody.length - 2; i++) {
    const tKey = `${melody[i].pc}_${melody[i + 1].pc}_${melody[i + 2].pc}`;
    if (!trigrams[tKey]) trigrams[tKey] = [];
    trigrams[tKey].push(i + 2);

    const int2Key = `${melody[i + 1].midi - melody[i].midi}_${melody[i + 2].midi - melody[i + 1].midi}`;
    if (!intervals[int2Key]) intervals[int2Key] = [];
    intervals[int2Key].push(i + 2);
  }

  return { bigrams, trigrams, intervals };
}

/** Extrai a matriz empírica de transição de acordes aprendida da própria obra. */
export function buildChordTransitions(chords: ScoreChord[]): Record<string, { symbol: string; count: number }[]> {
  const counts: Record<string, Record<string, number>> = {};
  for (let i = 0; i < chords.length - 1; i++) {
    const from = chords[i].symbol;
    const to = chords[i + 1].symbol;
    if (!counts[from]) counts[from] = {};
    counts[from][to] = (counts[from][to] || 0) + 1;
  }
  const result: Record<string, { symbol: string; count: number }[]> = {};
  for (const [from, toMap] of Object.entries(counts)) {
    result[from] = Object.entries(toMap).map(([symbol, count]) => ({ symbol, count }));
  }
  return result;
}

/** Extrai a gramática harmônica completa (vocabulário, matriz Markov e ritmo) aprendida do MIDI. */
export function extractHarmonicGrammar(
  chords: ScoreChord[],
  key: string,
  _bpm: number,
  beatsPerBar: number,
  msPerBeat: number
): SongHarmonicGrammar {
  const sequence = chords.map(c => c.symbol).filter(Boolean);
  const vocabulary = Array.from(new Set(sequence));
  const counts: Record<string, Record<string, number>> = {};
  const totalFrom: Record<string, number> = {};

  for (let i = 0; i < sequence.length - 1; i++) {
    const from = sequence[i];
    const to = sequence[i + 1];
    if (!counts[from]) counts[from] = {};
    counts[from][to] = (counts[from][to] || 0) + 1;
    totalFrom[from] = (totalFrom[from] || 0) + 1;
  }

  // Permite fechar o ciclo (refrão -> verso / fim -> início)
  if (sequence.length > 1) {
    const last = sequence[sequence.length - 1];
    const first = sequence[0];
    if (!counts[last]) counts[last] = {};
    counts[last][first] = (counts[last][first] || 0) + 1;
    totalFrom[last] = (totalFrom[last] || 0) + 1;
  }

  const transitions: Record<string, { symbol: string; prob: number; count: number }[]> = {};
  const transitionMatrix: Record<string, Record<string, number>> = {};

  for (const [from, toMap] of Object.entries(counts)) {
    transitions[from] = [];
    transitionMatrix[from] = {};
    const total = totalFrom[from] || 1;
    for (const [to, count] of Object.entries(toMap)) {
      const prob = count / total;
      transitions[from].push({ symbol: to, prob, count });
      transitionMatrix[from][to] = prob;
    }
    transitions[from].sort((a, b) => b.prob - a.prob);
  }

  const durations = chords.map(c => (c.end - c.start) * msPerBeat);
  const avgDuration = durations.length > 0
    ? durations.reduce((a, b) => a + b, 0) / durations.length
    : beatsPerBar * msPerBeat;

  return {
    sequence,
    vocabulary,
    transitions,
    transitionMatrix,
    typicalChordDurationMs: Math.max(800, avgDuration),
    key,
    initialChord: sequence[0] || (key && key !== "AUTO" ? key : "C")
  };
}

/** Transpõe uma SongScore completa em `semitones` para `targetKey`. */
export function transposeSongScore(score: SongScore, semitones: number, targetKey: string): SongScore {
  if (semitones === 0) return { ...score, key: targetKey };
  const tPc = (pc: number) => (((pc + semitones) % 12) + 12) % 12;

  const transposedChords: ScoreChord[] = score.chords.map(c =>
    transposeChord(c, semitones, targetKey)
  );

  const transposedMelody: MelodyEvent[] = score.melody.map(m => {
    const chord = transposedChords[m.chordIndex];
    const newPc = tPc(m.pc);
    return {
      ...m,
      pc: newPc,
      midi: Math.max(0, Math.min(127, m.midi + semitones)),
      chordSymbol: chord ? chord.symbol : m.chordSymbol,
      isChordTone: chord ? chord.pcs.includes(newPc) : m.isChordTone,
    };
  });

  const transposedNotes: ScoreNote[] = (score.notes || []).map(n => ({
    ...n,
    midi: Math.max(0, Math.min(127, n.midi + semitones)),
  }));

  const grammar = extractHarmonicGrammar(
    transposedChords,
    targetKey,
    score.meter ? (60000 / score.msPerBeat) * (4 / score.meter.denominator) : 120,
    score.beatsPerBar,
    score.msPerBeat
  );

  return {
    ...score,
    key: targetKey,
    melody: transposedMelody,
    chords: transposedChords,
    signatures: buildLearnedSignatures(transposedMelody),
    chordTransitions: buildChordTransitions(transposedChords),
    grammar,
    notes: transposedNotes,
  };
}

// ─────────────────────────────────────────────────────────
//  Construção
// ─────────────────────────────────────────────────────────
interface BeatNote {
  midi: number;
  start: number;
  end: number;
  velocity: number;
  track: number;
}

export function buildSongScore(midi: MidiLike, manifest: SongManifest): SongScore {
  const { meter } = manifest;
  const beatsPerBar = meter.numerator;
  const beatInQuarters = manifest.midiBeatInQuarters ?? 4 / meter.denominator;
  const ticksPerBeat = midi.header.ppq * beatInQuarters;
  // BPM do app é em semínimas → duração de 1 beat (unidade do denominador)
  const msPerBeat = (60000 / manifest.bpm) * (4 / meter.denominator);

  const notes: BeatNote[] = [];
  const nonPercussionTrackIndices: number[] = [];

  midi.tracks.forEach((track, ti) => {
    const isPercussion = track.channel === 9 || track.instrument?.percussion === true;
    if (isPercussion && midi.tracks.length > 1) return;
    if (track.notes.length > 0) nonPercussionTrackIndices.push(ti);

    for (const n of track.notes) {
      notes.push({
        midi: n.midi,
        start: n.ticks / ticksPerBeat,
        end: (n.ticks + Math.max(1, n.durationTicks)) / ticksPerBeat,
        velocity: n.velocity || 0.7,
        track: ti,
      });
    }
  });
  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);

  const lastEnd = notes.reduce((m, n) => Math.max(m, n.end), 0);
  const totalBars = Math.max(1, Math.ceil(lastEnd / beatsPerBar - 0.05));
  const totalBeats = totalBars * beatsPerBar;

  const chords = extractHarmony(notes, beatsPerBar, totalBeats, meter, manifest.key);
  const melody = extractMelody(notes, manifest.melodyTrack, beatsPerBar, totalBeats, chords, meter);

  // Associa cada evento melódico ao acorde em que ele é atacado na partitura
  for (const m of melody) {
    if (m.chordIndex >= 0 && m.chordIndex < chords.length) {
      if (!chords[m.chordIndex].melodyPcs) {
        chords[m.chordIndex].melodyPcs = [];
      }
      if (!chords[m.chordIndex].melodyPcs!.includes(m.pc)) {
        chords[m.chordIndex].melodyPcs!.push(m.pc);
      }
    }
  }

  // Fallback para acordes sem evento melódico iniciado dentro da janela:
  // 1) Verifica se há uma nota melódica sustentada que atravessa esse acorde;
  // 2) Se for trecho puramente instrumental, busca apenas na trilha melódica (se definida).
  for (const c of chords) {
    if (!c.melodyPcs || c.melodyPcs.length === 0) {
      const sustained = melody.filter(m => m.start < c.end - 0.05 && m.end > c.start + 0.15);
      if (sustained.length > 0) {
        c.melodyPcs = Array.from(new Set(sustained.map(m => m.pc)));
      } else {
        let topNote: BeatNote | null = null;
        for (const n of notes) {
          if (n.start >= c.end) break;
          if (manifest.melodyTrack !== undefined && n.track !== manifest.melodyTrack) continue;
          if (n.start >= c.start - 0.15 && n.start < c.end - 0.05) {
            if (!topNote || n.midi > topNote.midi) topNote = n;
          }
        }
        if (topNote) {
          c.melodyPcs = [topNote.midi % 12];
        }
      }
    }
  }

  const signatures = buildLearnedSignatures(melody);
  const chordTransitions = buildChordTransitions(chords);
  const grammar = extractHarmonicGrammar(chords, manifest.key, manifest.bpm, beatsPerBar, msPerBeat);

  const scoreNotes: ScoreNote[] = notes.map(n => ({
    midi: n.midi,
    start: n.start,
    end: n.end,
    duration: Math.max(0.05, n.end - n.start),
    velocity: n.velocity,
    track: n.track,
  }));

  return {
    songId: manifest.id,
    title: manifest.title,
    key: manifest.key,
    originalKey: manifest.key,
    meter,
    beatsPerBar,
    msPerBeat,
    totalBeats,
    melody,
    chords,
    signatures,
    chordTransitions,
    grammar,
    notes: scoreNotes,
  };
}

// ─────────────────────────────────────────────────────────
//  Harmonia: template matching por janela harmônica
// ─────────────────────────────────────────────────────────

/** Tamanho da janela de análise harmônica em beats. */
function harmonicWindow(meter: SongMeter): number {
  const { numerator, denominator } = meter;
  // Compasso composto (6/8, 9/8, 12/8): 1 tempo = semínima pontuada = 3 colcheias
  if (denominator === 8 && numerator % 3 === 0 && numerator > 3) return 3;
  if (numerator === 4) return 2;
  return numerator;
}

function extractHarmony(
  notes: BeatNote[],
  beatsPerBar: number,
  totalBeats: number,
  meter: SongMeter,
  key: string,
): ScoreChord[] {
  const win = harmonicWindow(meter);
  const raw: Omit<ScoreChord, "index">[] = [];

  let prev: {
    root: number;
    suffix: string;
    bass: number;
    bassMidi: number;
    pcs: number[];
    bar: number;
  } | null = null;

  for (let ws = 0; ws < totalBeats; ws += win) {
    const we = ws + win;
    const currentBar = Math.floor(ws / beatsPerBar);
    const weights = new Array<number>(12).fill(0);
    let total = 0;
    let lowest: BeatNote | null = null;
    const notesInWindow: BeatNote[] = [];

    for (const n of notes) {
      if (n.start >= we) break;
      // Tolerância de 0.15 beat: ataques "adiantados" do pianista pertencem à janela
      if (n.end <= ws + 0.15) continue;
      const overlap = Math.min(n.end, we) - Math.max(n.start, ws - 0.15);
      if (overlap <= 0) continue;
      // Notas herdadas do pedal de janelas anteriores pesam menos que notas atacadas na janela atual,
      // evitando acordes sus4/maj7 artificiais na cabeça do compasso seguinte.
      const attackFreshness = n.start >= ws - 0.2 ? 1.0 : 0.28;
      const w = overlap * (0.4 + n.velocity) * attackFreshness;
      weights[n.midi % 12] += w;
      total += w;
      // Baixo: prioriza nota grave atacada na própria janela; só usa nota herdada se muito presente
      const eligibleForBass = n.start >= ws - 0.2 ? overlap >= 0.35 : overlap >= 0.85;
      if (eligibleForBass && (!lowest || n.midi < lowest.midi)) lowest = n;
      
      notesInWindow.push(n);
    }

    if (total < 0.5) {
      // Janela vazia: sustenta o acorde anterior
      if (raw.length > 0) raw[raw.length - 1].end = we;
      continue;
    }

    const bassPc = lowest ? lowest.midi % 12 : -1;
    const keyPc = key && key !== "AUTO" ? keyRootPc(key) : null;
    const isMinorKey = key.endsWith("m");
    const scaleOffsets = isMinorKey ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
    const keyScalePcs = keyPc !== null ? new Set(scaleOffsets.map(o => (keyPc + o) % 12)) : null;

    let best = { score: -Infinity, root: 0, t: TEMPLATES[0] };

    for (let root = 0; root < 12; root++) {
      for (const t of TEMPLATES) {
        const members = new Set(t.intervals.map(i => (root + i) % 12));
        let inside = 0;
        for (const pc of members) inside += weights[pc];
        const outside = total - inside;
        let score = inside - 0.6 * outside;
        // Notas do template ausentes na janela também pesam (evita "acordes fantasmas")
        for (const pc of members) if (weights[pc] < 0.04 * total) score -= 0.12 * total;
        if (bassPc === root) score += 0.25 * total;
        else if (members.has(bassPc)) score += 0.08 * total;
        // Tétrades só quando a 7ª é realmente presente; tríades diminutas têm leve custo de raridade frente a dominantes invertidos
        if (t.intervals.length > 3) score -= 0.06 * total;
        if (t.suffix === "dim") score -= 0.08 * total;
        // Desempate diatônico suave quando faltam notas no início de um arpejo (ex: Em/G vs C/G em Ré Maior)
        if (keyScalePcs && t.intervals.every(i => keyScalePcs.has((root + i) % 12))) {
          score += 0.03 * total;
        }
        // Histerese: continuidade com o acorde anterior
        if (prev && prev.root === root && prev.suffix === t.suffix) score += 0.1 * total;
        if (score > best.score) best = { score, root, t };
      }
    }

    const rawPcs = best.t.intervals.map(i => (best.root + i) % 12);
    const rawBass = rawPcs.includes(bassPc) ? bassPc : best.root;
    const lowestMidi = lowest ? lowest.midi : 127;

    // Continuidade de arpejo no mesmo compasso: se a 2ª metade do compasso mantém a mesma tônica
    // (ou sua tríade base quando a 7ª só soou no início) e o baixo subiu >= 5 semitons (notas agudas do dedilhado),
    // preserva o acorde e o baixo da cabeça do compasso em vez de criar inversões artificiais (ex: F#m/A, Bm/F#).
    const sameTriadBase =
      prev !== null &&
      prev.root === best.root &&
      (prev.suffix === best.t.suffix ||
        (prev.suffix === "m7" && best.t.suffix === "m") ||
        ((prev.suffix === "7" || prev.suffix === "maj7") && best.t.suffix === ""));

    const isArpeggioUpperHalf: boolean =
      prev !== null &&
      prev.bar === currentBar &&
      sameTriadBase &&
      lowestMidi >= prev.bassMidi + 5;

    const suffix: string = isArpeggioUpperHalf && prev ? prev.suffix : best.t.suffix;
    const pcs: number[] = isArpeggioUpperHalf && prev ? prev.pcs : rawPcs;
    const bass: number = isArpeggioUpperHalf && prev ? prev.bass : rawBass;
    const bassMidi: number = isArpeggioUpperHalf && prev ? prev.bassMidi : lowestMidi;

    const symbol = chordSymbol(best.root, suffix, bass, key);
    prev = { root: best.root, suffix, bass, bassMidi, pcs, bar: currentBar };

    const last = raw[raw.length - 1];
    
    // Construir padrão de arpejo com as notas que atacam nesta janela de harmonia
    const attackNotes = notes.filter(n => n.start >= ws - 0.1 && n.start < we - 0.05);

    const pattern: ArpeggioNote[] = attackNotes.map(n => ({
      interval: n.midi - (48 + best.root),
      timeOffset: Math.max(0, n.start - ws),
      duration: Math.max(0.25, n.end - n.start),
      velocity: Math.max(0.65, Math.min(1.0, (n.velocity || 0.7) * 1.4)),
    }));

    if (last && last.symbol === symbol) {
      last.end = we;
      if (last.pattern) {
        // Acumula ataques deslocados pelo tempo desde o início do acorde
        last.pattern.push(...pattern.map(p => ({ ...p, timeOffset: p.timeOffset + (ws - last.start) })));
      }
    } else {
      raw.push({ symbol, root: best.root, bass, pcs, start: ws, end: we, bar: Math.floor(ws / beatsPerBar), pattern });
    }
  }

  return raw.map((c, index) => ({ ...c, index }));
}

// ─────────────────────────────────────────────────────────
//  Melodia: "skyline sustentado"
// ─────────────────────────────────────────────────────────
//  Uma nota é melodia se NENHUMA nota mais aguda está soando
//  sobre ela (iniciada antes/junto e ainda soando meio beat depois).
//  Isso remove as notas internas dos arpejos — que soam ABAIXO da
//  nota de melodia sustentada pela mão direita.
function extractMelody(
  notes: BeatNote[],
  melodyTrack: number | undefined,
  beatsPerBar: number,
  totalBeats: number,
  chords: ScoreChord[],
  meter: SongMeter = { numerator: 4, denominator: 4 },
): MelodyEvent[] {
  const beatScale = meter.denominator / 4; // 1.0 em 4/4, 2.0 em 6/8
  let pool: BeatNote[];

  if (melodyTrack !== undefined) {
    const primary = notes.filter(n => n.track === melodyTrack);
    // Se a trilha principal ficar em silêncio durante um compasso inteiro (sem ataque nem nota sustentada
    // atravessando o compasso), preenche aquele compasso com notas agudas (MIDI >= 60) das outras trilhas.
    const totalBars = Math.ceil(totalBeats / beatsPerBar);
    const barHasPrimary = new Uint8Array(totalBars);
    for (const n of primary) {
      const startBar = Math.max(0, Math.floor((n.start + 0.05) / beatsPerBar));
      const endBar = Math.min(totalBars - 1, Math.floor((Math.max(n.start + 0.05, n.end - 0.25)) / beatsPerBar));
      for (let b = startBar; b <= endBar; b++) {
        if (b < totalBars) barHasPrimary[b] = 1;
      }
    }
    const fallbackNotes = notes.filter(n => {
      if (n.track === melodyTrack || n.midi < 60) return false;
      const b = Math.floor(Math.max(0, n.start) / beatsPerBar);
      return b < totalBars && barHasPrimary[b] === 0;
    });
    pool = [...primary, ...fallbackNotes].sort((a, b) => a.start - b.start || a.midi - b.midi);
  } else {
    pool = notes;
  }

  const chordAt = (beat: number) => {
    for (let i = chords.length - 1; i >= 0; i--) if (chords[i].start <= beat + 0.15) return i;
    return 0;
  };

  const coverTolerance = 0.25 * beatScale;
  const maxPedalCarryBeats = Math.max(1.8, harmonicWindow(meter) - 0.15);

  const sky: BeatNote[] = [];
  for (let i = 0; i < pool.length; i++) {
    const n = pool[i];
    const nChord = chordAt(n.start);
    let covered = false;
    for (let j = 0; j < pool.length; j++) {
      const m = pool[j];
      if (m.start > n.start + 0.15) break;
      if (m === n || m.midi <= n.midi) continue;
      // Se `m` veio de um acorde/janela harmônica anterior (pedal sustentado na troca de acorde)
      // e `n` tem duração musical relevante no novo acorde, `m` não encobre `n`.
      const age = n.start - m.start;
      const differentChord = chordAt(m.start) !== nChord;
      if ((age >= maxPedalCarryBeats || (differentChord && age >= 0.8 * beatScale)) && (n.end - n.start) >= 0.5 * beatScale) {
        continue;
      }
      if (m.end > n.start + coverTolerance) { covered = true; break; }
    }
    if (!covered) sky.push(n);
  }

  // Remove notas muito rápidas (escalas/ornamentos instrumentais), escalado pela unidade de tempo
  const minIoi = 0.3 * beatScale;
  const minSustainedIoi = 0.22 * beatScale;
  const minSustainedDur = 0.65 * beatScale;
  const filtered = sky.filter((n, i) => {
    const next = sky[i + 1];
    const ioi = next ? next.start - n.start : n.end - n.start;
    const dur = n.end - n.start;
    return ioi >= minIoi || (ioi >= minSustainedIoi && dur >= minSustainedDur);
  });

  // Colapsa repetições consecutivas da mesma pitch class DENTRO do mesmo acorde e mesmo compasso,
  // mas cria novo evento quando o acorde ou o compasso muda
  type Draft = { pc: number; midi: number; start: number; onsets: number[]; chordIndex: number; bar: number };
  const drafts: Draft[] = [];
  for (const n of filtered) {
    const pc = n.midi % 12;
    const ci = chordAt(n.start);
    const bar = Math.floor((n.start + 0.15) / beatsPerBar);
    const last = drafts[drafts.length - 1];
    if (last && last.pc === pc && last.chordIndex === ci && last.bar === bar) {
      last.onsets.push(n.start);
    } else {
      drafts.push({ pc, midi: n.midi, start: n.start, onsets: [n.start], chordIndex: ci, bar });
    }
  }

  return drafts.map((d, index) => {
    const end = index + 1 < drafts.length ? drafts[index + 1].start : totalBeats;
    const prevDur = index > 0 ? d.start - drafts[index - 1].start : Infinity;
    const posInBar = d.start % beatsPerBar;
    const onDownbeat = posInBar < 0.35 || posInBar > beatsPerBar - 0.35;
    // Pontos de reentrada prováveis: depois de nota longa (respiração) e tempos fortes
    let entryWeight = 1;
    if (prevDur >= beatsPerBar) entryWeight += 4;
    if (onDownbeat) entryWeight += 2;
    const ci = chordAt(d.start);
    const chord = chords[ci];
    const isChordTone = chord ? chord.pcs.includes(d.pc) : false;
    const intervalFromPrev = index > 0 ? d.midi - drafts[index - 1].midi : 0;
    const intervalToNext = index + 1 < drafts.length ? drafts[index + 1].midi - d.midi : 0;

    return {
      index,
      pc: d.pc,
      midi: d.midi,
      start: d.start,
      end,
      duration: end - d.start,
      onsets: d.onsets,
      bar: Math.floor(d.start / beatsPerBar),
      beatInBar: posInBar,
      isDownbeat: onDownbeat,
      entryWeight,
      chordIndex: ci,
      chordSymbol: chord?.symbol ?? "",
      intervalFromPrev,
      intervalToNext,
      isChordTone,
    };
  });
}

/** Índice do acorde soando em `beat` (busca binária). */
export function chordIndexAt(score: SongScore, beat: number): number {
  const { chords } = score;
  let lo = 0, hi = chords.length - 1, ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (chords[mid].start <= beat + 1e-6) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** Projeção da harmonia no formato legado de blocos (ChordSegment). */
export function scoreToChordSegments(score: SongScore) {
  return score.chords.map(c => ({
    id: `${score.songId}_c${c.index}`,
    chord: c.symbol,
    durationBeats: c.end - c.start,
    velocity: 0.7,
  }));
}

export interface LiveScoreTrackingContext {
  /** Nota MIDI absoluta atual (ex: 62 = D4), usada para desempate de registro e contorno */
  currentMidi?: number | null;
  /** Nota MIDI absoluta anterior, usada para validar direção/salto intervalar */
  previousMidi?: number | null;
  /** Histórico recente de pitch classes (0-11), usado para confirmar saltos de seção via N-grams */
  recentPitchClasses?: number[];
  /** Histórico recente de notas MIDI absolutas (para validar intervalos exatos nos saltos) */
  recentMidis?: number[];
  /** Se houve um novo ataque (mudança de nota ou re-ataque) neste ciclo */
  isNewOnset?: boolean;
  /** Índice de acorde sugerido pelo ScoreFollower (HMM) */
  followerChordIndex?: number;
  /** Confiança do ScoreFollower (0-1) */
  followerConfidence?: number;
  /** Escala de tempo ao vivo (ms por beat ajustado pelo BPM da UI, se diferente do MIDI) */
  liveMsPerBeat?: number;
  /** Se o músico acabou de retomar após uma pausa (> 650ms) — habilita reentrada em qualquer seção */
  justResumedFromPause?: boolean;
  /** Quantos eventos melódicos já foram tocados dentro do acorde atual */
  melodyProgressInChord?: number;
  /** Fator adaptativo de andamento (actual / expected, ~0.55..1.65) */
  tempoScale?: number;
}

/**
 * Avalia candidatos de reentrada de seção (usado APENAS quando o músico faz uma pausa > 650ms
 * e retoma em outro trecho, ou quando 3 notas consecutivas com intervalos exatos confirmam início de estrofe).
 */
function findSectionJumpTarget(
  score: SongScore,
  currentChordIndex: number,
  currentPitchClass: number,
  recentPcs: number[],
  recentMidis: number[],
  currentMidi: number | null | undefined,
  justResumedFromPause: boolean
): { chordIndex: number; score: number } | null {
  const { chords, melody, signatures } = score;
  if (!signatures || melody.length === 0 || chords.length === 0) return null;

  const seq = recentPcs.length > 0 && recentPcs[recentPcs.length - 1] === currentPitchClass
    ? recentPcs
    : [...recentPcs, currentPitchClass];

  const candidateHits = new Map<number, number>(); // melodyIndex -> confidence score

  // 1. Sem pausa prévia, EXIGE trigrama exato (3 notas) + intervalo exato em início de frase
  if (!justResumedFromPause) {
    if (seq.length < 3 || recentMidis.length < 3) return null;
    const tKey = `${seq[seq.length - 3]}_${seq[seq.length - 2]}_${seq[seq.length - 1]}`;
    const tHits = signatures.trigrams[tKey] ?? [];
    const n = recentMidis.length;
    const i1 = Math.round(recentMidis[n - 2] - recentMidis[n - 3]);
    const i2 = Math.round(recentMidis[n - 1] - recentMidis[n - 2]);
    const iHits = new Set(signatures.intervals[`${i1}_${i2}`] ?? []);

    for (const mIdx of tHits) {
      if (!iHits.has(mIdx) || mIdx < 2) continue;
      const startEv = melody[mIdx - 2];
      // Só aceita saltar para um início claro de estrofe/frase (compasso múltiplo de 4 ou entryWeight alto)
      if (!startEv || (startEv.bar % 4 !== 0 && startEv.entryWeight < 3)) continue;
      candidateHits.set(mIdx, 14.0);
    }
  } else {
    // 2. Com pausa prévia (reentrada): na 2ª nota após a pausa, verifica bigramas de início de frase
    if (seq.length >= 2) {
      const bKey = `${seq[seq.length - 2]}_${seq[seq.length - 1]}`;
      const bHits = signatures.bigrams[bKey] ?? [];
      const expectedInt = recentMidis.length >= 2
        ? Math.round(recentMidis[recentMidis.length - 1] - recentMidis[recentMidis.length - 2])
        : null;

      for (const mIdx of bHits) {
        if (mIdx < 1) continue;
        const startEv = melody[mIdx - 1];
        const currEv = melody[mIdx];
        if (!startEv || !currEv) continue;
        // A primeira nota da retomada deve ser início de compasso/frase
        const isPhraseHead = startEv.isDownbeat || startEv.entryWeight >= 3 || startEv.bar % 4 === 0;
        if (!isPhraseHead) continue;

        let s = 8.0;
        if (startEv.bar % 4 === 0) s += 2.5;
        if (expectedInt !== null && Math.abs((currEv.intervalFromPrev ?? 0) - expectedInt) <= 1) {
          s += 3.5;
        }
        // Bônus extra se a 3ª nota (trigrama) também confirmar a frase;
        // saltos longos (> 3 acordes de distância) exigem confirmação por trigrama para evitar teleporte falso em pausas curtas.
        let hasTrigramConfirm = false;
        if (seq.length >= 3) {
          const tKey = `${seq[seq.length - 3]}_${seq[seq.length - 2]}_${seq[seq.length - 1]}`;
          const tHits = signatures.trigrams[tKey] ?? [];
          if (tHits.includes(mIdx) || tHits.includes(mIdx + 1)) {
            hasTrigramConfirm = true;
            s += 5.5;
          }
        }
        if (Math.abs(currEv.chordIndex - currentChordIndex) > 3 && !hasTrigramConfirm) {
          continue;
        }
        candidateHits.set(mIdx, s);
      }
    }
  }

  if (candidateHits.size === 0) return null;

  let bestChordIdx = -1;
  let bestScore = -Infinity;

  for (const [mIdx, baseScore] of candidateHits.entries()) {
    const ev = melody[mIdx];
    if (!ev) continue;
    const cIdx = ev.chordIndex;
    if (cIdx < 0 || cIdx >= chords.length || cIdx === currentChordIndex) continue;

    let s = baseScore;
    if (currentMidi !== undefined && currentMidi !== null) {
      const dist = Math.abs(ev.midi - currentMidi);
      if (dist <= 5) s += 3.0;
      else if (dist <= 12 && ev.midi < 82 && currentMidi < 80) s += 1.5;
      else if (ev.midi >= 84 && currentMidi < 79) s -= 2.5;
    }

    const linearDist = Math.abs(cIdx - currentChordIndex);
    s -= Math.min(3.0, linearDist * 0.06);

    if (s > bestScore) {
      bestScore = s;
      bestChordIdx = cIdx;
    }
  }

  if (bestChordIdx < 0) return null;
  return { chordIndex: bestChordIdx, score: bestScore };
}

/**
 * Determina o próximo acorde da partitura baseado na nota cantada/tocada ao vivo,
 * guiado pelo avanço melódico do músico (sem depender de relógio rígido) e com
 * suporte a volta de trechos (backward/forward jump) e reentrada após pausa.
 */
export function determineSongScoreChord(
  score: SongScore,
  currentChordIndex: number,
  currentPitchClass: number,
  timeSinceLastChordChangeMs: number,
  context?: LiveScoreTrackingContext
): {
  chord: string;
  chordIndex: number;
  shouldChange: boolean;
} {
  const chords = score.chords;
  if (!chords || chords.length === 0) {
    return { chord: "C", chordIndex: 0, shouldChange: false };
  }

  // 1. Caso inicial: nenhum acorde foi ancorado ainda (início da execução)
  if (currentChordIndex < 0) {
    let bestStartIdx = 0;
    let bestStartScore = -Infinity;
    const searchLimit = Math.min(chords.length, 25);

    for (let i = 0; i < searchLimit; i++) {
      const c = chords[i];
      const isPrimaryMel = c.melodyPcs && c.melodyPcs[0] === currentPitchClass;
      const isMel = c.melodyPcs && c.melodyPcs.includes(currentPitchClass);
      const isChord = c.pcs.includes(currentPitchClass);
      if (!isMel && !isChord) continue;

      let s = isPrimaryMel ? 7.0 : isMel ? 4.5 : 1.5;
      if (i === 0 || c.bar % 4 === 0) s += 2.0;
      s -= c.bar * 0.1;

      if (context?.currentMidi !== undefined && context.currentMidi !== null) {
        const chordMelEvent = score.melody.find(m => m.chordIndex === i && m.pc === currentPitchClass);
        if (chordMelEvent) {
          const dist = Math.abs(chordMelEvent.midi - context.currentMidi);
          if (dist <= 6) s += 3.2;
          else if (dist <= 12 && chordMelEvent.midi < 82 && context.currentMidi < 80) s += 2.2;
          else if (chordMelEvent.midi >= 84 && context.currentMidi < 79) s -= 1.5;
        }
      }

      if (s > bestStartScore) {
        bestStartScore = s;
        bestStartIdx = i;
      }
    }

    if (bestStartScore === -Infinity) {
      bestStartIdx = 0;
    }

    return {
      chord: chords[bestStartIdx].symbol,
      chordIndex: bestStartIdx,
      shouldChange: true,
    };
  }

  const currentChord = chords[currentChordIndex];
  const msPerBeat = context?.liveMsPerBeat && context.liveMsPerBeat > 0
    ? context.liveMsPerBeat
    : (score.msPerBeat || 500);
  const tempoScale = Math.max(0.68, Math.min(1.45, context?.tempoScale ?? 1.0));
  const chordBeats = Math.max(1, currentChord.end - currentChord.start);
  const expectedDurMs = Math.max(420, chordBeats * msPerBeat * tempoScale);
  const progress = timeSinceLastChordChangeMs / expectedDurMs;
  const minChangeMs = Math.min(320, expectedDurMs * 0.28);

  const curMelPcs = currentChord.melodyPcs ?? [];
  const isChordTone = currentChord.pcs.includes(currentPitchClass);
  const isMelodyTone = curMelPcs.includes(currentPitchClass);
  const isTooSoon = timeSinceLastChordChangeMs < minChangeMs;

  const recentPcs = context?.recentPitchClasses ?? [];
  const recentMidis = context?.recentMidis ?? [];
  const prevPc = recentPcs.length >= 2
    ? recentPcs[recentPcs.length - 2]
    : (recentPcs.length === 1 && recentPcs[0] !== currentPitchClass ? recentPcs[0] : -1);
  const prevPosInCur = prevPc >= 0 ? curMelPcs.indexOf(prevPc) : -1;
  const curPosInCur = curMelPcs.indexOf(currentPitchClass);

  // O músico está caminhando na ordem das notas melódicas internas do acorde atual (ex: E -> F# -> G em Em/G),
  // limitado à janela nominal do compasso para nunca prender a transição ao acorde seguinte após sustentar a nota.
  const isInternalMelodicStep =
    curMelPcs.length > 1 &&
    prevPosInCur >= 0 &&
    curPosInCur > prevPosInCur &&
    progress < 0.92;

  // Modo "Wait-For-Me" estrito:
  // O acorde atual NUNCA decai ou muda sozinho apenas porque o relógio andou.
  // Ele aguarda pacientemente até o músico atacar a nota melódica do próximo acorde.
  let stayScore = 10.0;
  if (isMelodyTone) stayScore += 4.0;
  if (isChordTone) stayScore += 1.5;
  if (isTooSoon) stayScore += 10.0;
  if (isInternalMelodicStep) stayScore += 8.0;

  let bestCandidateIdx = currentChordIndex;
  let bestCandidateScore = stayScore;

  // 2. Avança prioritariamente para o PRÓXIMO acorde (offset = 1).
  // Permite resgatar offset = 2 se o acorde imediato for instrumental sem melodia OU se uma nota rápida
  // de passagem não foi captada e o músico já atacou uma nota nova que é a melodia principal do acorde i+2.
  const nextIdx = (currentChordIndex + 1) % chords.length;
  const nextMelPcs = chords[nextIdx]?.melodyPcs ?? [];
  const nextHasNoMel = nextMelPcs.length === 0;
  const nextMatchesCurrent = nextMelPcs.includes(currentPitchClass);
  const canRescueSkippedChord =
    !nextMatchesCurrent &&
    !isMelodyTone &&
    !isTooSoon &&
    !isInternalMelodicStep &&
    !context?.justResumedFromPause &&
    progress >= 0.68;
  const maxOffset = nextHasNoMel || canRescueSkippedChord ? 2 : 1;

  for (let offset = 1; offset <= maxOffset; offset++) {
    const candidateIdx = (currentChordIndex + offset) % chords.length;
    const cand = chords[candidateIdx];
    const candMelPcs = cand.melodyPcs ?? [];

    const candIsPrimaryMelody = candMelPcs.length > 0 && candMelPcs[0] === currentPitchClass;
    const candIsMelodyTone = candMelPcs.includes(currentPitchClass);

    // Exige obrigatoriamente que a nota tocada pertença à melodia esperada do próximo acorde
    if (!candIsMelodyTone) continue;
    // Para resgate de acorde pulado (offset = 2 com melodia em offset = 1), exige a nota principal de abertura de i+2
    if (offset === 2 && !nextHasNoMel && !candIsPrimaryMelody) continue;

    // Se a nota atual ainda é uma nota melódica do acorde atual:
    //  - Se é a MESMA nota inicial repetida, só avança se já tiver passado >= 60% da duração nominal.
    //  - Se for caminhada interna em ordem dentro da duração do compasso, mantém no acorde atual.
    if (isInternalMelodicStep) continue;
    const isRepeatedOpeningNote = curMelPcs[0] === currentPitchClass && candIsPrimaryMelody;
    if (isRepeatedOpeningNote && progress < 0.6) continue;
    if (isMelodyTone && !candIsPrimaryMelody && progress < 0.75) continue;

    let advanceScore = candIsPrimaryMelody ? 16.5 : 14.5;
    if (offset > 1) advanceScore -= 1.3;
    if (isTooSoon) advanceScore -= 12.0;

    // Bônus de contorno melódico (direção do salto em semitons coerente com a partitura)
    if (
      context?.currentMidi !== undefined &&
      context?.currentMidi !== null &&
      context?.previousMidi !== undefined &&
      context?.previousMidi !== null
    ) {
      const actualInterval = context.currentMidi - context.previousMidi;
      const candMelEvent = score.melody.find(m => m.chordIndex === candidateIdx && m.pc === currentPitchClass);
      if (candMelEvent && candMelEvent.intervalFromPrev !== 0) {
        if (Math.abs(actualInterval - candMelEvent.intervalFromPrev) <= 2) {
          advanceScore += 1.5;
        }
      }
    }

    if (advanceScore > bestCandidateScore) {
      bestCandidateScore = advanceScore;
      bestCandidateIdx = candidateIdx;
    }
  }

  // 3. Reentrada após pausa real (> 650ms) ou no início da música:
  // Só reposiciona se o fluxo local atual não encontrou um avanço imediato claro.
  if (context?.justResumedFromPause && (bestCandidateIdx === currentChordIndex || bestCandidateScore < 13.0)) {
    const jump = findSectionJumpTarget(
      score,
      currentChordIndex,
      currentPitchClass,
      recentPcs,
      recentMidis,
      context?.currentMidi,
      true
    );

    if (jump && jump.score >= Math.max(9.0, bestCandidateScore + 1.0)) {
      bestCandidateIdx = jump.chordIndex;
    }
  }

  if (bestCandidateIdx !== currentChordIndex) {
    return {
      chord: chords[bestCandidateIdx].symbol,
      chordIndex: bestCandidateIdx,
      shouldChange: true,
    };
  }

  return {
    chord: currentChord.symbol,
    chordIndex: currentChordIndex,
    shouldChange: false,
  };
}

// ─────────────────────────────────────────────────────────
//  Serialização Bidirecional: SongScore ↔ SerializedBlock[]
//  (Compatível com compositionData e configurationData da API)
// ─────────────────────────────────────────────────────────

const BLOCK_SUFFIX_INTERVALS: Record<string, number[]> = {
  "": [0, 4, 7],
  m: [0, 3, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  "+": [0, 4, 8],
  sus4: [0, 5, 7],
  sus2: [0, 2, 7],
  "5": [0, 7],
  "6": [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  "7": [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  m7b5: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
  "9": [0, 4, 7, 10, 2],
  maj9: [0, 4, 7, 11, 2],
  m9: [0, 3, 7, 10, 2],
  add9: [0, 4, 7, 2],
  madd9: [0, 3, 7, 2],
  "7b9": [0, 4, 7, 10, 1],
  "7#9": [0, 4, 7, 10, 3],
  "7b5": [0, 4, 6, 10],
  "7alt": [0, 4, 8, 10, 1],
};

function parseChordSymbolToComponents(symbol: string): {
  root: number;
  bass: number;
  pcs: number[];
} {
  const [basePart, bassPart] = symbol.trim().split("/");
  const match = basePart.match(/^([A-G][#b]?)(.*)$/);
  if (!match) {
    return { root: 0, bass: 0, pcs: [0, 4, 7] };
  }

  const rootName = match[1];
  const suffix = (match[2] || "").replace(/[()]/g, "");
  const root = NAME_TO_PC[rootName] ?? 0;

  let intervals = BLOCK_SUFFIX_INTERVALS[suffix];
  if (!intervals) {
    if (suffix.startsWith("m7b5")) intervals = BLOCK_SUFFIX_INTERVALS.m7b5;
    else if (suffix.startsWith("maj7") || suffix.startsWith("maj9")) intervals = BLOCK_SUFFIX_INTERVALS.maj7;
    else if (suffix.startsWith("m") && !suffix.startsWith("maj")) intervals = suffix.includes("7") ? BLOCK_SUFFIX_INTERVALS.m7 : BLOCK_SUFFIX_INTERVALS.m;
    else if (suffix.startsWith("dim")) intervals = BLOCK_SUFFIX_INTERVALS.dim;
    else if (suffix.includes("7")) intervals = BLOCK_SUFFIX_INTERVALS["7"];
    else if (suffix.startsWith("sus")) intervals = BLOCK_SUFFIX_INTERVALS.sus4;
    else intervals = [0, 4, 7];
  }

  const pcs = Array.from(new Set(intervals.map(i => (root + i) % 12)));
  let bass = root;
  if (bassPart) {
    const bassMatch = bassPart.match(/^([A-G][#b]?)/);
    if (bassMatch && NAME_TO_PC[bassMatch[1]] !== undefined) {
      bass = NAME_TO_PC[bassMatch[1]];
      if (!pcs.includes(bass)) pcs.unshift(bass);
    }
  }

  return { root, bass, pcs };
}

function parseTimeSignatureString(ts?: string): SongMeter {
  if (!ts) return { numerator: 4, denominator: 4 };
  const match = ts.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!match) return { numerator: 4, denominator: 4 };
  const numerator = Math.max(1, parseInt(match[1], 10) || 4);
  const denominator = Math.max(1, parseInt(match[2], 10) || 4);
  return { numerator, denominator };
}

/**
 * Converte uma SongScore em um array de SerializedBlock compatível com
 * compositionData (PATCH /sessions/:id) e configurationData (/store/presets).
 */
export function songScoreToSerializedBlocks(
  score: SongScore,
  blockName = "Arranjo Principal"
): SerializedBlock[] {
  const secPerBeat = score.msPerBeat / 1000;
  const bpm = Math.round((60000 / score.msPerBeat) * (4 / score.meter.denominator));

  const progression: SerializedChordSegment[] = score.chords.map((c, idx) => ({
    id: `chord-${idx + 1}`,
    chord: c.symbol,
    durationBeats: Number(Math.max(0.25, c.end - c.start).toFixed(3)),
  }));

  const notes: SerializedNote[] = score.melody.map(m => ({
    pitch: m.midi,
    startTime: Number((m.start * secPerBeat).toFixed(3)),
    endTime: Number((Math.max(m.start + 0.1, m.end) * secPerBeat).toFixed(3)),
    amplitude: 0.8,
  }));

  return [
    {
      id: `block-${score.songId || Date.now()}`,
      name: blockName,
      bpm: bpm > 0 ? bpm : 120,
      key: score.key || "C",
      timeSignature: `${score.meter.numerator}/${score.meter.denominator}`,
      progression,
      notes,
    },
  ];
}

/**
 * Constrói um bloco serializado a partir de uma execução ao vivo no Modo Improviso Livre.
 */
export function createFreeSessionBlocks(
  chordHistory: readonly string[],
  recordedNotes: readonly { pitch: number; startTime: number; endTime: number; amplitude: number }[],
  config: {
    bpm: number;
    key: string;
    numerator: number;
    denominator: number;
    name?: string;
  }
): SerializedBlock[] {
  const beatsPerBar = config.numerator || 4;
  const progression: SerializedChordSegment[] = chordHistory.map((chord, idx) => ({
    id: `free-seg-${idx + 1}`,
    chord,
    durationBeats: beatsPerBar,
  }));

  const notes: SerializedNote[] = recordedNotes.map(n => ({
    pitch: n.pitch,
    startTime: Number(n.startTime.toFixed(3)),
    endTime: Number(Math.max(n.startTime + 0.05, n.endTime).toFixed(3)),
    amplitude: Number((n.amplitude ?? 0.8).toFixed(3)),
  }));

  return [
    {
      id: `block-${Date.now()}`,
      name: config.name || "Live Improv",
      bpm: config.bpm || 120,
      key: config.key || "C",
      timeSignature: `${config.numerator || 4}/${config.denominator || 4}`,
      progression,
      notes,
    },
  ];
}

/**
 * Reconstrói uma SongScore executável pelo ScoreFollower e pelo motor ao vivo
 * a partir de SerializedBlock[] retornados pela API (/sessions ou /store/presets).
 */
export function buildSongScoreFromBlocks(
  blocks: SerializedBlock[],
  options: { songId?: string; title?: string } = {}
): SongScore | null {
  if (!blocks || blocks.length === 0) return null;

  const first = blocks[0];
  const meter = parseTimeSignatureString(first.timeSignature);
  const beatsPerBar = meter.numerator;
  const bpm = first.bpm && first.bpm > 0 ? first.bpm : 120;
  const msPerBeat = (60000 / bpm) * (4 / meter.denominator);
  const key = first.key || "C";

  const chords: ScoreChord[] = [];
  const rawMelodyNotes: { midi: number; start: number; end: number; amplitude: number }[] = [];

  let cursorBeat = 0;

  for (const block of blocks) {
    const blockMeter = parseTimeSignatureString(block.timeSignature || first.timeSignature);
    const blockBpm = block.bpm && block.bpm > 0 ? block.bpm : bpm;
    const blockMsPerBeat = (60000 / blockBpm) * (4 / blockMeter.denominator);
    const blockSecToBeats = 1000 / blockMsPerBeat;

    let blockChordBeats = 0;
    for (const seg of block.progression || []) {
      const dur = seg.durationBeats && seg.durationBeats > 0 ? seg.durationBeats : blockMeter.numerator;
      const start = cursorBeat + blockChordBeats;
      const end = start + dur;
      const parsed = parseChordSymbolToComponents(seg.chord);

      chords.push({
        index: chords.length,
        symbol: seg.chord,
        root: parsed.root,
        bass: parsed.bass,
        pcs: parsed.pcs,
        start,
        end,
        bar: Math.floor(start / beatsPerBar),
      });

      blockChordBeats += dur;
    }

    let maxNoteBeat = 0;
    for (const n of block.notes || []) {
      const startBeat = cursorBeat + Math.max(0, n.startTime) * blockSecToBeats;
      const endBeat = cursorBeat + Math.max(n.startTime + 0.1, n.endTime) * blockSecToBeats;
      rawMelodyNotes.push({
        midi: n.pitch,
        start: startBeat,
        end: endBeat,
        amplitude: n.amplitude ?? 0.8,
      });
      if (endBeat - cursorBeat > maxNoteBeat) maxNoteBeat = endBeat - cursorBeat;
    }

    cursorBeat += Math.max(blockChordBeats, maxNoteBeat, beatsPerBar);
  }

  if (chords.length === 0) return null;

  const totalBeats = Math.max(beatsPerBar, Math.ceil(cursorBeat / beatsPerBar) * beatsPerBar);

  rawMelodyNotes.sort((a, b) => a.start - b.start);

  const chordAt = (beat: number) => {
    for (let i = chords.length - 1; i >= 0; i--) {
      if (chords[i].start <= beat + 0.01) return i;
    }
    return 0;
  };

  const melody: MelodyEvent[] = rawMelodyNotes.map((n, index) => {
    const pc = ((Math.round(n.midi) % 12) + 12) % 12;
    const nextStart = index + 1 < rawMelodyNotes.length ? rawMelodyNotes[index + 1].start : n.end;
    const end = Math.max(n.end, nextStart);
    const posInBar = n.start % beatsPerBar;
    const onDownbeat = posInBar < 0.35 || posInBar > beatsPerBar - 0.35;
    const ci = chordAt(n.start);
    const chord = chords[ci];
    const isChordTone = chord ? chord.pcs.includes(pc) : false;

    if (chord) {
      if (!chord.melodyPcs) chord.melodyPcs = [];
      if (!chord.melodyPcs.includes(pc)) chord.melodyPcs.push(pc);
    }

    return {
      index,
      pc,
      midi: Math.round(n.midi),
      start: n.start,
      end,
      duration: Math.max(0.1, end - n.start),
      onsets: [n.start],
      bar: Math.floor(n.start / beatsPerBar),
      beatInBar: posInBar,
      isDownbeat: onDownbeat,
      entryWeight: onDownbeat ? 3 : 1,
      chordIndex: ci,
      chordSymbol: chord?.symbol ?? "",
      intervalFromPrev: index > 0 ? Math.round(n.midi) - Math.round(rawMelodyNotes[index - 1].midi) : 0,
      intervalToNext: index + 1 < rawMelodyNotes.length ? Math.round(rawMelodyNotes[index + 1].midi) - Math.round(n.midi) : 0,
      isChordTone,
    };
  });

  const scoreNotes: ScoreNote[] = rawMelodyNotes.map(n => ({
    midi: Math.round(n.midi),
    start: n.start,
    end: n.end,
    duration: Math.max(0.05, n.end - n.start),
    velocity: n.amplitude,
    track: 0,
  }));

  return {
    songId: options.songId || first.id || `blocks-${Date.now()}`,
    title: options.title || first.name || "Accompaniment",
    key,
    originalKey: key,
    meter,
    beatsPerBar,
    msPerBeat,
    totalBeats,
    melody,
    chords,
    signatures: buildLearnedSignatures(melody),
    chordTransitions: buildChordTransitions(chords),
    grammar: extractHarmonicGrammar(chords, key, bpm, beatsPerBar, msPerBeat),
    notes: scoreNotes,
  };
}
