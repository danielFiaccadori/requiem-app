import { useState, useRef, useEffect } from "react";
import { ALL_TONALITIES } from "../engine/TonalityAdapter";
import {
  Plus,
  Settings2,
  Activity,
  Music,
  Waves,
  SlidersHorizontal,
  ChevronDown,
  Check,
} from "lucide-react";

export interface TimeSignature {
  numerator: number;
  denominator: number;
}

interface RecordControlsProps {
  isLive: boolean;
  currentFrequency: number;
  currentNote: string;
  preRecordTimeSignature: TimeSignature;
  setPreRecordTimeSignature: (val: TimeSignature) => void;
  arpeggioEnabled: boolean;
  onToggleArpeggio: () => void;
  preRecordBpm: number | "AUTO";
  setPreRecordBpm: (val: number | "AUTO") => void;
  preRecordTonality: string;
  setPreRecordTonality: (val: string) => void;
  preRecordTemperature: number;
  setPreRecordTemperature: (val: number) => void;
  onToggleLive?: () => void;
}

const NUMERATOR_OPTIONS = [2, 3, 4, 6, 9, 12];
const DENOMINATOR_OPTIONS = [4, 8];

export function RecordControls({
  isLive,
  currentFrequency,
  currentNote,
  preRecordTimeSignature,
  setPreRecordTimeSignature,
  arpeggioEnabled,
  onToggleArpeggio,
  preRecordBpm,
  setPreRecordBpm,
  preRecordTonality,
  setPreRecordTonality,
  preRecordTemperature,
  setPreRecordTemperature,
  onToggleLive,
}: RecordControlsProps) {
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [draftBpmStr, setDraftBpmStr] = useState<string | null>(null);
  const displayedBpmStr =
    draftBpmStr !== null
      ? draftBpmStr
      : preRecordBpm === "AUTO"
        ? ""
        : preRecordBpm.toString();

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        settingsRef.current &&
        !settingsRef.current.contains(target) &&
        !(triggerRef.current && triggerRef.current.contains(target))
      ) {
        setIsSettingsOpen(false);
      }
    };
    if (isSettingsOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isSettingsOpen]);

  const creativityPct = Math.max(
    0,
    Math.min(100, ((preRecordTemperature - 0.1) / 1.4) * 100)
  );

  return (
    <div className="w-full max-w-3xl px-4 flex flex-col items-center transition-all duration-500 mb-8 z-20">
      <div className="w-full max-w-2xl flex flex-col gap-2 relative">
        {/* Top small indicators */}
        <div className="flex justify-between items-center px-4 mb-2">
          <span className="text-[10px] text-white/40 flex items-center gap-1.5 font-mono uppercase tracking-wider">
            <svg className="w-3 h-3 text-white/30" fill="currentColor" viewBox="0 0 24 24">
              <path d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            Requiem Live Engine · Piano
          </span>
          <span className="text-[10px] text-white/40 flex items-center gap-1.5 font-mono uppercase tracking-wider">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isLive
                  ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)] animate-ping"
                  : "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)] animate-pulse"
              }`}
            />
            {isLive ? "Live" : "Ready"}
          </span>
        </div>

        {/* Studio Settings Console Popover */}
        {isSettingsOpen && !isLive && (
          <div
            ref={settingsRef}
            className="absolute bottom-full mb-3 left-0 w-full rounded-2xl bg-[#0a0c10]/95 backdrop-blur-xl border border-white/[0.09] p-3.5 sm:p-4 animate-fade-in origin-bottom z-50 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.06)]"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* 1. Time Signature */}
              <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3 flex flex-col justify-between gap-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-mono tracking-wider text-white/50 flex items-center gap-1.5">
                    <Settings2 size={12} className="text-white/40" /> Time Signature
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/25 text-[10px] font-mono font-semibold text-emerald-300">
                    {preRecordTimeSignature.numerator}/{preRecordTimeSignature.denominator}
                  </span>
                </div>

                {/* Numerator segmented bar */}
                <div className="grid grid-cols-6 gap-1 bg-black/50 p-1 rounded-lg border border-white/[0.05]">
                  {NUMERATOR_OPTIONS.map((n) => {
                    const active = preRecordTimeSignature.numerator === n;
                    return (
                      <button
                        key={`num-${n}`}
                        type="button"
                        onClick={() =>
                          setPreRecordTimeSignature({ ...preRecordTimeSignature, numerator: n })
                        }
                        className={`py-1.5 text-xs font-mono font-medium rounded-md transition-all cursor-pointer ${
                          active
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 shadow-[0_0_10px_rgba(16,185,129,0.18)]"
                            : "text-white/55 border border-transparent hover:bg-white/[0.05] hover:text-white"
                        }`}
                      >
                        {n}
                      </button>
                    );
                  })}
                </div>

                {/* Denominator segmented row */}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-white/35">
                    Beat Unit
                  </span>
                  <div className="grid grid-cols-2 gap-1 bg-black/50 p-1 rounded-lg border border-white/[0.05] w-36">
                    {DENOMINATOR_OPTIONS.map((d) => {
                      const active = preRecordTimeSignature.denominator === d;
                      return (
                        <button
                          key={`den-${d}`}
                          type="button"
                          onClick={() =>
                            setPreRecordTimeSignature({ ...preRecordTimeSignature, denominator: d })
                          }
                          className={`py-1 text-xs font-mono font-medium rounded-md transition-all cursor-pointer ${
                            active
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 shadow-[0_0_10px_rgba(16,185,129,0.18)]"
                              : "text-white/55 border border-transparent hover:bg-white/[0.05] hover:text-white"
                          }`}
                        >
                          /{d}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 2. Tempo (BPM) */}
              <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3 flex flex-col justify-between gap-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-mono tracking-wider text-white/50 flex items-center gap-1.5">
                    <Activity size={12} className="text-white/40" /> Tempo (BPM)
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                      preRecordBpm === "AUTO"
                        ? "bg-emerald-500/15 border-emerald-500/25 text-emerald-300"
                        : "bg-white/[0.06] border-white/15 text-white/80"
                    }`}
                  >
                    {preRecordBpm === "AUTO" ? "AUTO" : `${preRecordBpm} BPM`}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setDraftBpmStr(null);
                    setPreRecordBpm("AUTO");
                  }}
                  className={`w-full py-2 px-3 rounded-lg text-xs font-medium transition-all border flex items-center justify-between whitespace-nowrap cursor-pointer ${
                    preRecordBpm === "AUTO"
                      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/35 shadow-[0_0_12px_rgba(16,185,129,0.15)]"
                      : "bg-black/45 border-white/[0.06] text-white/60 hover:bg-white/[0.05] hover:text-white"
                  }`}
                >
                  <span>Auto (Score Follower)</span>
                  {preRecordBpm === "AUTO" && <Check size={13} className="text-emerald-400 shrink-0" />}
                </button>

                <div className="relative flex items-center">
                  <input
                    type="number"
                    min="40"
                    max="300"
                    placeholder="Manual BPM (e.g. 120)"
                    value={displayedBpmStr}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setDraftBpmStr(raw);
                      const val = parseInt(raw, 10);
                      if (!isNaN(val) && val > 0) {
                        setPreRecordBpm(val);
                      }
                    }}
                    onBlur={() => {
                      if (displayedBpmStr === "" && preRecordBpm !== "AUTO") {
                        setPreRecordBpm(120);
                      }
                      setDraftBpmStr(null);
                    }}
                    className={`no-spinner w-full bg-black/50 border rounded-lg py-2 pl-3 pr-11 text-xs font-mono placeholder-white/30 focus:outline-none transition-colors ${
                      preRecordBpm !== "AUTO"
                        ? "border-emerald-500/45 text-emerald-300"
                        : "border-white/[0.06] text-white focus:border-emerald-500/45"
                    }`}
                  />
                  <span className="pointer-events-none absolute right-3 text-[10px] font-mono uppercase tracking-wider text-white/35">
                    BPM
                  </span>
                </div>
              </div>

              {/* 3. Key Signature */}
              <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3 flex flex-col justify-between gap-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-mono tracking-wider text-white/50 flex items-center gap-1.5">
                    <Music size={12} className="text-white/40" /> Key Signature
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/25 text-[10px] font-mono font-semibold text-emerald-300">
                    {preRecordTonality === "AUTO" ? "ORIGINAL" : preRecordTonality}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setPreRecordTonality("AUTO")}
                  className={`w-full py-2 px-3 rounded-lg text-xs font-medium transition-all border flex items-center justify-between whitespace-nowrap cursor-pointer ${
                    preRecordTonality === "AUTO"
                      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/35 shadow-[0_0_12px_rgba(16,185,129,0.15)]"
                      : "bg-black/45 border-white/[0.06] text-white/60 hover:bg-white/[0.05] hover:text-white"
                  }`}
                >
                  <span>Original Song Key</span>
                  {preRecordTonality === "AUTO" && (
                    <Check size={13} className="text-emerald-400 shrink-0" />
                  )}
                </button>

                <div className="relative">
                  <select
                    value={preRecordTonality}
                    onChange={(e) => setPreRecordTonality(e.target.value)}
                    className={`w-full bg-black/50 border rounded-lg py-2 pl-3 pr-8 text-xs font-medium focus:outline-none appearance-none cursor-pointer transition-colors ${
                      preRecordTonality !== "AUTO"
                        ? "border-emerald-500/45 text-emerald-300"
                        : "border-white/[0.06] text-white/65 hover:border-white/20"
                    }`}
                  >
                    <option value="AUTO" disabled>
                      Select key manually...
                    </option>
                    {ALL_TONALITIES.map((t) => (
                      <option key={t.value} value={t.value} className="bg-zinc-900 text-white">
                        {t.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={14}
                    className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-white/40"
                  />
                </div>
              </div>

              {/* 4. Accompaniment Style (Arpeggio) & Harmonic Creativity */}
              <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3 flex flex-col justify-between gap-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-mono tracking-wider text-white/50 flex items-center gap-1.5">
                    <SlidersHorizontal size={12} className="text-white/40" /> Voicing &amp; Creativity
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/25 text-[10px] font-mono font-semibold text-emerald-300 tabular-nums">
                    {preRecordTemperature.toFixed(1)}
                  </span>
                </div>

                {/* Piano Arpeggio Toggle Switch */}
                <button
                  type="button"
                  onClick={onToggleArpeggio}
                  aria-pressed={arpeggioEnabled}
                  title={arpeggioEnabled ? "Disable Arpeggio" : "Enable Arpeggio"}
                  className={`w-full py-1.5 px-3 rounded-lg border text-xs font-medium transition-all flex items-center justify-between cursor-pointer ${
                    arpeggioEnabled
                      ? "bg-emerald-500/15 text-emerald-200 border-emerald-500/30 shadow-[0_0_12px_rgba(16,185,129,0.12)]"
                      : "bg-black/45 text-white/60 border-white/[0.06] hover:bg-white/[0.05] hover:text-white"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Waves
                      size={14}
                      className={arpeggioEnabled ? "text-emerald-400" : "text-white/40"}
                    />
                    <span>Dynamic Arpeggio</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span
                      className={`text-[10px] font-mono font-bold uppercase tracking-wider ${
                        arpeggioEnabled ? "text-emerald-300" : "text-white/40"
                      }`}
                    >
                      {arpeggioEnabled ? "ON" : "OFF"}
                    </span>
                    <span
                      className={`w-8 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                        arpeggioEnabled ? "bg-emerald-500/50" : "bg-white/10"
                      }`}
                    >
                      <span
                        className={`w-3 h-3 rounded-full transition-transform duration-200 ${
                          arpeggioEnabled
                            ? "translate-x-4 bg-emerald-300 shadow-[0_0_8px_rgba(52,211,153,0.85)]"
                            : "translate-x-0 bg-white/50"
                        }`}
                      />
                    </span>
                  </span>
                </button>

                {/* Creativity Slider */}
                <div className="pt-1 flex flex-col gap-1.5">
                  <input
                    type="range"
                    min="0.1"
                    max="1.5"
                    step="0.1"
                    value={preRecordTemperature}
                    onChange={(e) => setPreRecordTemperature(parseFloat(e.target.value))}
                    style={{
                      background: `linear-gradient(to right, #10b981 0%, #34d399 ${creativityPct}%, rgba(255,255,255,0.1) ${creativityPct}%, rgba(255,255,255,0.1) 100%)`,
                    }}
                    className="requiem-slider w-full cursor-pointer"
                  />
                  <div className="flex justify-between text-[9px] uppercase font-mono tracking-wider text-white/35">
                    <span>Traditional</span>
                    <span>Harmonic Creativity</span>
                    <span>Innovative</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Unboxed Controls & Action Trigger */}
        <div
          onClick={onToggleLive}
          className="relative group flex items-center justify-between sm:justify-start gap-3 w-full py-2.5 px-2 sm:px-3 cursor-pointer transition-all duration-300"
        >
          {/* Left Controls */}
          <div className="flex-shrink-0 flex items-center gap-1.5 sm:gap-2 mr-1 z-30">
            {isLive ? (
              <div className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
              </div>
            ) : (
              <div className="flex items-center gap-1">
                <button
                  ref={triggerRef}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsSettingsOpen((prev) => !prev);
                  }}
                  className={`flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 rounded-full transition-all duration-300 cursor-pointer ${
                    isSettingsOpen
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 shadow-[0_0_12px_rgba(16,185,129,0.25)]"
                      : "text-white/45 hover:text-white/95 hover:bg-white/[0.07]"
                  }`}
                  aria-label="Musical Settings"
                  title="Time Signature, BPM, Key & Arpeggio"
                >
                  <Plus
                    className={`w-4 h-4 sm:w-5 sm:h-5 transition-transform duration-300 ${
                      isSettingsOpen ? "rotate-45" : ""
                    }`}
                  />
                </button>
              </div>
            )}

            {/* Status & Quick Pills */}
            {!isLive && (
              <div className="items-center gap-1.5 hidden sm:flex">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsSettingsOpen(true);
                  }}
                  className="px-2.5 py-0.5 rounded-full bg-white/[0.07] border border-white/15 text-[10px] font-mono font-medium text-white/90 hover:bg-white/[0.12] transition-colors cursor-pointer"
                >
                  {preRecordTimeSignature.numerator}/{preRecordTimeSignature.denominator}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleArpeggio();
                  }}
                  aria-pressed={arpeggioEnabled}
                  title={arpeggioEnabled ? "Disable Arpeggio" : "Enable Arpeggio"}
                  className={`px-2.5 py-0.5 rounded-full border text-[10px] font-mono font-medium transition-colors cursor-pointer flex items-center gap-1 ${
                    arpeggioEnabled
                      ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25"
                      : "bg-white/[0.05] border-white/15 text-white/55 hover:bg-white/10 hover:text-white/85"
                  }`}
                >
                  <Waves size={10} />
                  Arp {arpeggioEnabled ? "On" : "Off"}
                </button>
                {preRecordBpm !== "AUTO" && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsSettingsOpen(true);
                    }}
                    className="px-2.5 py-0.5 rounded-full bg-white/[0.07] border border-white/15 text-[10px] font-mono font-medium text-white/90 hover:bg-white/[0.12] transition-colors cursor-pointer"
                  >
                    {preRecordBpm} BPM
                  </button>
                )}
                {preRecordTonality !== "AUTO" && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsSettingsOpen(true);
                    }}
                    className="px-2.5 py-0.5 rounded-full bg-white/[0.07] border border-white/15 text-[10px] font-mono font-medium text-white/90 hover:bg-white/[0.12] transition-colors cursor-pointer"
                  >
                    Key: {preRecordTonality}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Prompt Livre (Sem caixa no fundo) */}
          <div className="flex-1 flex items-center px-2">
            <span
              className={`flex items-center gap-2 text-sm sm:text-base font-light tracking-wide transition-all duration-300 ${
                isLive ? "text-white" : "text-white/45 group-hover:text-white/90"
              }`}
            >
              {!isLive && (
                <span className="w-1.5 h-1.5 rounded-full bg-white/30 group-hover:bg-emerald-400 group-hover:shadow-[0_0_8px_rgba(52,211,153,0.8)] transition-all duration-300" />
              )}
              {isLive
                ? currentNote
                  ? `Listening: ${currentNote} (${currentFrequency}Hz)`
                  : "Live accompaniment active..."
                : "Click to start accompaniment"}
            </span>
          </div>
        </div>

        {/* AI Disclaimer */}
        <p className="text-center text-[11px] text-white/30 mt-3 font-medium tracking-wide">
          Requiem Live Engine - Real-Time Adaptive Accompaniment
        </p>
      </div>
    </div>
  );
}
