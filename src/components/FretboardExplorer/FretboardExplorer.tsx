import { useMemo, useState } from 'react';
import { TUNINGS } from '../../types';
import { playStrings } from '../../lib/audio/pluck';
import { midiToNoteName } from '../../lib/audio/midiUtils';
import { identifyChords, intervalName, pitchClassName, pitchClassOf } from '../../lib/theory/chords';
import { CHORD_SHAPES, type Fingering } from '../../lib/theory/shapes';
import { Fretboard, type LabelMode, type ToneLabel } from './Fretboard';

// ============================================================================
// Fretboard Explorer - click a fingering, see and hear what it is
// ============================================================================

const TUNING_OPTIONS = [
  { id: 'standard', label: 'Standard (E A D G B E)' },
  { id: 'dropD', label: 'Drop D (D A D G B E)' },
  { id: 'openG', label: 'Open G (D G D G B D)' },
] as const;
type TuningId = (typeof TUNING_OPTIONS)[number]['id'];

const LABEL_MODES: Array<{ id: LabelMode; label: string }> = [
  { id: 'note', label: 'Notes' },
  { id: 'degree', label: 'Intervals' },
];

const NOTHING_PLAYED: Fingering = [null, null, null, null, null, null];
const C_MAJOR: Fingering = [null, 3, 2, 0, 1, 0];

const pillClass = (active: boolean) =>
  `px-3 py-1.5 text-sm rounded border transition-colors ${
    active
      ? 'bg-[#dc2626] border-[#dc2626] text-[#f5f0e6]'
      : 'bg-[#292524] border-[#3f3f46] text-[#d6d3cd] hover:border-[#dc2626]'
  }`;

interface FretboardExplorerProps {
  onExit: () => void;
}

export function FretboardExplorer({ onExit }: FretboardExplorerProps) {
  const [tuningId, setTuningId] = useState<TuningId>('standard');
  const [fingering, setFingering] = useState<Fingering>(C_MAJOR);
  const [labelMode, setLabelMode] = useState<LabelMode>('note');
  const [showNeck, setShowNeck] = useState(false);

  const tuning = TUNINGS[tuningId];

  // Index = string from low E (0) to high E (5), matching the tuning arrays
  const played = useMemo(
    () => fingering.flatMap((fret, string) => (fret === null ? [] : [{ string, midi: tuning[string] + fret }])),
    [fingering, tuning]
  );
  const chords = useMemo(() => identifyChords(played.map((n) => n.midi)), [played]);
  const chord = chords[0];

  const labels = useMemo(() => {
    const byPitch = new Map<number, ToneLabel>();
    for (const { midi } of played) {
      const pitchClass = pitchClassOf(midi);
      byPitch.set(pitchClass, { note: pitchClassName(pitchClass), degree: null });
    }
    for (const tone of chord?.tones ?? []) byPitch.set(tone.pitchClass, { note: tone.note, degree: tone.degree });
    return byPitch;
  }, [played, chord]);

  const setString = (string: number, fret: number | null) => {
    setFingering((current) => current.map((f, i) => (i === string ? fret : f)));
    if (fret !== null) playStrings([{ string, midi: tuning[string] + fret }]);
  };

  const showShape = (shape: Fingering) => {
    setFingering(shape);
    playStrings(shape.flatMap((fret, string) => (fret === null ? [] : [{ string, midi: tuning[string] + fret }])));
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] p-4 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-4xl text-[#f5f0e6] tracking-wide">FRETBOARD EXPLORER</h1>
            <p className="text-[#a8a29e]">
              Click frets to place your fingers. Click O or X by the nut to choose which strings you strum.
            </p>
          </div>
          <button onClick={onExit} className={pillClass(false)}>
            Back
          </button>
        </header>

        <section className="bg-[#1a1614] border border-[#292524] rounded p-5 min-h-40" aria-live="polite">
          <ChordReadout played={played.map((n) => n.midi)} chords={chords} />
        </section>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex gap-2">
            <button
              onClick={() => playStrings(played)}
              disabled={played.length === 0}
              className="px-5 py-1.5 bg-[#dc2626] hover:bg-[#ef4444] disabled:opacity-40 text-[#f5f0e6] rounded font-semibold"
            >
              Strum down
            </button>
            <button
              onClick={() => playStrings([...played].reverse())}
              disabled={played.length === 0}
              className={`${pillClass(false)} disabled:opacity-40`}
            >
              Strum up
            </button>
            <button onClick={() => setFingering(NOTHING_PLAYED)} className={pillClass(false)}>
              Clear
            </button>
          </div>

          <div className="flex gap-2" role="group" aria-label="Dot labels">
            {LABEL_MODES.map((mode) => (
              <button
                key={mode.id}
                onClick={() => setLabelMode(mode.id)}
                aria-pressed={labelMode === mode.id}
                className={pillClass(labelMode === mode.id)}
              >
                {mode.label}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-2 text-sm text-[#d6d3cd] cursor-pointer">
            <input
              type="checkbox"
              checked={showNeck}
              onChange={(e) => setShowNeck(e.target.checked)}
              className="accent-[#dc2626]"
            />
            Show these notes everywhere on the neck
          </label>

          <label className="flex items-center gap-2 text-sm text-[#d6d3cd]">
            Tuning
            <select
              value={tuningId}
              onChange={(e) => setTuningId(e.target.value as TuningId)}
              className="bg-[#0a0a0a] text-[#f5f0e6] border border-[#292524] rounded px-2 py-1.5"
            >
              {TUNING_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <Fretboard
          tuning={tuning}
          fingering={fingering}
          labels={labels}
          labelMode={labelMode}
          showNeck={showNeck}
          onSetString={setString}
        />

        {tuningId === 'standard' ? (
          <section className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4" aria-label="Common chord shapes">
            {CHORD_SHAPES.map(({ group, shapes }) => (
              <div key={group}>
                <h2 className="text-sm text-[#a8a29e] mb-2">{group}</h2>
                <div className="flex flex-wrap gap-2">
                  {shapes.map(({ symbol, fingering: shape }) => (
                    <button
                      key={symbol}
                      onClick={() => showShape(shape)}
                      className={pillClass(shape.every((fret, i) => fret === fingering[i]))}
                    >
                      {symbol}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </section>
        ) : (
          <p className="text-sm text-[#a8a29e]">Ready-made chord shapes are available in standard tuning.</p>
        )}
      </div>
    </div>
  );
}

function ChordReadout({ played, chords }: { played: number[]; chords: ReturnType<typeof identifyChords> }) {
  if (played.length === 0) {
    return <p className="text-[#a8a29e]">No strings are being played. Click a fret, or an X by the nut, to start.</p>;
  }

  const [chord, ...others] = chords;
  const pitches = [...new Set(played.map(pitchClassOf))];

  if (!chord) {
    const isInterval = pitches.length === 2;
    return (
      <div className="space-y-2">
        <p className="text-5xl font-bold text-[#f5f0e6]">
          {pitches.length === 1 ? pitchClassName(pitches[0]) : pitches.map(pitchClassName).join(' – ')}
        </p>
        <p className="text-[#a8a29e]">
          {pitches.length === 1 && (played.length === 1 ? `Single note: ${midiToNoteName(played[0])}` : 'The same note in different places')}
          {isInterval &&
            `Two notes, a ${intervalName(played[0], played.find((m) => pitchClassOf(m) !== pitchClassOf(played[0]))!)} apart`}
          {pitches.length > 2 && 'These notes don’t form a common chord.'}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-start justify-between gap-6">
      <div>
        {/* The display font has no lowercase, and "Am7" must not read as "AM7" */}
        <p className="text-5xl font-bold text-[#f5f0e6]" data-testid="chord-symbol">
          {chord.symbol}
        </p>
        <p className="text-[#d6d3cd] mt-1">
          {chord.fullName}
          {chord.missingFifth && ' (5th left out)'}
        </p>
        {others.length > 0 && (
          <p className="text-sm text-[#a8a29e] mt-2">
            Could also be called{' '}
            {others
              .slice(0, 3)
              .map((c) => c.symbol)
              .join(', ')}
          </p>
        )}
      </div>
      <ul className="flex flex-wrap gap-3">
        {chord.tones.map((tone) => (
          <li key={tone.degree} className="bg-[#0a0a0a] border border-[#292524] rounded px-4 py-2 text-center min-w-20">
            <div className="text-2xl text-[#f5f0e6] font-semibold">{tone.note}</div>
            <div className="text-xs text-[#a8a29e]">{tone.description}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}
