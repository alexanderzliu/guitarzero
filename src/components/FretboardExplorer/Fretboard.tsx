import { Fragment } from 'react';
import type { MidiNote } from '../../types';
import { midiToNoteName } from '../../lib/audio/midiUtils';
import { pitchClassOf, type Degree } from '../../lib/theory/chords';
import type { Fingering } from '../../lib/theory/shapes';

const LAST_FRET = 15;
const FRETS = Array.from({ length: LAST_FRET }, (_, i) => i + 1);
const MARKED_FRETS = new Set([3, 5, 7, 9, 12, 15]);
/** Top row = high E, the way tabs are written. */
const ROWS = [5, 4, 3, 2, 1, 0];

export type LabelMode = 'note' | 'degree';

export interface ToneLabel {
  note: string;
  /** Null when the notes don't form a known chord. */
  degree: Degree | null;
}

interface FretboardProps {
  tuning: readonly MidiNote[];
  fingering: Fingering;
  labels: Map<number, ToneLabel>;
  labelMode: LabelMode;
  showNeck: boolean;
  onSetString: (string: number, fret: number | null) => void;
}

export function Fretboard({ tuning, fingering, labels, labelMode, showNeck, onSetString }: FretboardProps) {
  const renderDot = (midi: MidiNote, isPlayed: boolean) => {
    const label = labels.get(pitchClassOf(midi));
    if (!label || !(isPlayed || showNeck)) return null;
    const isRoot = label.degree === '1';
    const color = isPlayed
      ? isRoot
        ? 'bg-[#dc2626] text-[#f5f0e6]'
        : 'bg-[#f5f0e6] text-[#0a0a0a]'
      : `border bg-[#1a1614] ${isRoot ? 'border-[#dc2626] text-[#f87171]' : 'border-[#78716c] text-[#a8a29e]'}`;
    return (
      <span
        className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold ${color}`}
      >
        {labelMode === 'degree' ? (label.degree ?? label.note) : label.note}
      </span>
    );
  };

  return (
    <div className="overflow-x-auto bg-[#1a1614] border border-[#292524] rounded p-4">
      <div
        className="grid min-w-[860px]"
        style={{ gridTemplateColumns: `2.5rem 3.5rem repeat(${LAST_FRET}, minmax(2.75rem, 1fr))` }}
      >
        {ROWS.map((string) => {
          const fret = fingering[string];
          const open = tuning[string];
          const name = midiToNoteName(open);
          return (
            <Fragment key={string}>
              <span className="self-center text-sm text-[#a8a29e]">{name}</span>

              {/* Nut: open / not strummed */}
              <button
                onClick={() => onSetString(string, fret === 0 ? null : 0)}
                aria-label={`${name} string: ${fret === null ? 'not strummed' : fret === 0 ? 'open' : `fret ${fret}`}. Click to ${fret === 0 ? 'stop strumming it' : 'play it open'}`}
                className="h-11 flex items-center justify-center border-r-4 border-[#d6d3cd] hover:bg-[#292524]"
              >
                {fret === 0 ? (
                  renderDot(open, true)
                ) : (
                  <span className={`text-lg ${fret === null ? 'text-[#f87171]' : 'text-[#57534e]'}`}>
                    {fret === null ? 'X' : 'O'}
                  </span>
                )}
              </button>

              {FRETS.map((f) => {
                const isPlayed = fret === f;
                return (
                  <button
                    key={f}
                    // Clicking a placed finger lifts it
                    onClick={() => onSetString(string, isPlayed ? 0 : f)}
                    aria-label={`${name} string, fret ${f}: ${midiToNoteName(open + f)}`}
                    aria-pressed={isPlayed}
                    className="relative h-11 flex items-center justify-center border-r border-[#57534e] hover:bg-[#292524]"
                  >
                    <span
                      className="absolute inset-x-0 top-1/2 -translate-y-1/2 bg-[#a8a29e]/50"
                      style={{ height: 1 + (5 - string) * 0.5 }}
                    />
                    {renderDot(open + f, isPlayed)}
                  </button>
                );
              })}
            </Fragment>
          );
        })}

        <span />
        <span />
        {FRETS.map((f) => (
          <span
            key={f}
            className={`pt-2 text-center text-sm font-mono ${MARKED_FRETS.has(f) ? 'text-[#f5f0e6]' : 'text-[#57534e]'}`}
          >
            {f}
            {MARKED_FRETS.has(f) && <span className="block leading-none text-[#a8a29e]">{f === 12 ? '••' : '•'}</span>}
          </span>
        ))}
      </div>
    </div>
  );
}
