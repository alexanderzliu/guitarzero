# Architecture

This document explains how the Guitar Hero app works under the hood.

## System Overview

```
┌─────────────────────────────────────────────────────────────────────┐
│                           Browser                                    │
│                                                                      │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────────────┐  │
│  │  USB Audio   │───►│ AudioWorklet │───►│  Main Thread (React) │  │
│  │  Interface   │    │  (YIN Pitch) │    │                      │  │
│  └──────────────┘    └──────────────┘    │  ┌────────────────┐  │  │
│                            │              │  │  Game Engine   │  │  │
│                            │ onset/note   │  │  (RAF Loop)    │  │  │
│                            ▼              │  └───────┬────────┘  │  │
│                      ┌───────────┐        │          │           │  │
│                      │ Message   │───────►│  ┌───────▼────────┐  │  │
│                      │ Port      │        │  │  Hit Detection │  │  │
│                      └───────────┘        │  │  & Scoring     │  │  │
│                                           │  └───────┬────────┘  │  │
│                                           │          │           │  │
│                                           │  ┌───────▼────────┐  │  │
│                                           │  │ Canvas Render  │  │  │
│                                           │  │ (Highway)      │  │  │
│                                           │  └────────────────┘  │  │
│                                           └──────────────────────┘  │
└─────────────────────────────────────────────────────────────────────┘
```

## Audio Pipeline

### 1. Audio Capture (`lib/audio/audioCapture.ts`)

The `AudioCapture` class manages the Web Audio API:

```
MediaStream (USB input)
    │
    ▼
MediaStreamAudioSourceNode
    │
    ▼
AudioWorkletNode (pitch-detector.worklet.ts)
    │
    ▼
MessagePort → Main thread callbacks
```

Key responsibilities:
- Device enumeration and selection
- AudioContext lifecycle management
- Worklet loading and message handling
- Calibration offset management

### 2. Note detection (`lib/audio/noteDetector.ts`)

`NoteDetector` is plain DSP with no Web Audio dependency. The AudioWorklet
(`worklets/pitch-detector.worklet.ts`) is a thin wrapper that Vite bundles via
`?worker&url`, so the audio thread and the tests run the same code.

**Onsets** come from *spectral flux*: new energy appearing at any frequency. An
overall loudness jump is not usable, because a string that is still ringing hides
the next pluck. Spectra are compressed relative to the recent peak, so input gain
doesn't matter.

**Pitch** is measured only on audio recorded after the attack, otherwise the
previous note is reported. Each attack therefore produces two messages:

| Message | When | Contents |
|---------|------|----------|
| `onset` | immediately | time, level (hit-zone flash, calibration) |
| `note` | up to `MAX_ANALYSIS_DELAY_SEC` later | attack time, YIN pitch, chroma, strength of each newly started pitch |

`pitch` and `level` messages (~30/sec) only drive the tuner-style displays.

### 3. Calibration (`hooks/useCalibration.ts`)

Measures end-to-end audio latency:

1. Display visual metronome at 90 BPM
2. User strums on each beat (8 samples)
3. Compare onset detection time vs expected beat time
4. Calculate median offset to filter reaction time variance
5. Store per-device offset in localStorage

The calibration offset is applied to all timing comparisons during gameplay.

## Game Engine

### State Machine (`hooks/useGameEngine.ts`)

```
idle → countdown → playing → finished
         │            │
         └────────────┘
              pause
```

States:
- **idle**: Waiting to start
- **countdown**: 4-beat countdown with metronome clicks
- **playing**: Active gameplay with scoring
- **finished**: Song complete, showing results

### Game Loop (requestAnimationFrame)

```typescript
function gameLoop(timestamp) {
  // 1. Calculate song time from audio clock
  const audioTime = audioContext.currentTime
  const songTime = (audioTime - playStartTime) * playbackSpeed

  // 2. Check for loop boundary
  if (loopConfig && songTime >= loopConfig.endSec) {
    resetToLoopStart()
  }

  // 3. Process pending notes in time window
  for (note of getVisibleNotes(songTime)) {
    if (hasOnsetNear(note.timeSec) && pitchMatches(note.midi)) {
      markHit(note)
      updateScore(note)
    } else if (note.timeSec < songTime - tolerance) {
      markMiss(note)
    }
  }

  // 4. Render highway
  renderFrame(canvas, visibleNotes, songTime)

  requestAnimationFrame(gameLoop)
}
```

### Timing

All timing derives from `audioContext.currentTime` (in seconds). Never mix with `performance.now()`.

```
audioContext.currentTime ──► playStartTime offset ──► songTime
                                    │
                                    ▼
                          songTime * playbackSpeed = actual position
```

## Scoring System

### Hit Detection (`lib/scoring/hitDetection.ts`)

A tab event is "hit" when an attack falls inside its timing window and
`lib/scoring/noteMatching.ts` agrees that the expected notes were played:

- **Single notes**: the expected pitch is among the strongest that *started* at the
  attack (so other ringing strings don't matter), or YIN agrees with weaker support.
  The neighbouring fret is rejected; an octave is sometimes accepted.
- **Chords**: the strum's pitch classes resemble the expected chord. Close relatives
  (Em/E, Am/C) are not told apart.
- **Muted notes**: any attack counts. Bends, slides and the like get a wider tolerance.

One attack hits at most one event. Misses are declared only after
`getScoringDelaySec`, since a good hit may still be in analysis.

```typescript
// Timing windows (applied to calibrated time)
Perfect: ±50ms   → 100 points
Good:    ±100ms  → 75 points
OK:      ±200ms  → 50 points
Miss:    >200ms  → 0 points
```

### Score Calculation (`lib/scoring/scoreCalculator.ts`)

```typescript
score = basePoints * streakMultiplier

// Streak multiplier
hits 0-9:   1x
hits 10-19: 2x
hits 20-29: 3x
hits 30+:   4x

// Streak resets on miss
```

## Tab Format & Timing

### Tick-Based Timing

Musical positions are stored in ticks (PPQ = pulses per quarter note):

```typescript
// Convert ticks to seconds
function tickToSec(tick: number, tempoMap: TempoEvent[], ppq: number): number {
  // Find applicable tempo at this tick
  const tempo = getTempoAtTick(tick, tempoMap)
  const ticksFromTempoStart = tick - tempo.tick
  const beatsFromTempoStart = ticksFromTempoStart / ppq
  const secondsFromTempoStart = beatsFromTempoStart * (60 / tempo.bpm)
  return tempo.startTimeSec + secondsFromTempoStart
}
```

This allows:
- Speed adjustment without recalculating positions
- Proper handling of tempo changes mid-song
- Standard MIDI-compatible timing

### Note Scheduling (`lib/tabs/tempoUtils.ts`)

On tab load, all notes are pre-processed into `RenderNote` objects with absolute time in seconds:

```typescript
interface RenderNote {
  id: string
  timeSec: number      // Absolute position in seconds
  durationSec: number
  string: number       // 1-6
  fret: number
  midi: number
  sectionId: string
  measureNumber: number
}
```

## Rendering

### Highway Display (`lib/rendering/highwayRenderer.ts`)

Canvas-based rendering at 60fps:

```
                    Hit Zone
                       │
┌──────────────────────┼──────┐
│ 1 ───────────────────┼────── │  ← high E
│ 2 ───────────────────┼────── │
│ 3 ──────[3]──────────┼────── │  ← note approaching
│ 4 ───────────────────┼────── │
│ 5 ───────────────────┼────── │
│ 6 ───────────────────┼────── │  ← low E
└──────────────────────┼──────┘
                       │
        ◄── notes scroll this way
```

Notes scroll right-to-left. Position calculated as:

```typescript
const x = hitZoneX + (note.timeSec - songTime) * pixelsPerSecond
```

### Visual Feedback

- **Pending notes**: White with fret number
- **Hit notes**: Color glow based on timing (cyan/green/yellow)
- **Missed notes**: Red, faded
- **Hit animation**: 200ms pulse/scale effect using sine wave interpolation

## Fretboard Explorer

`lib/theory/chords.ts` names a set of notes by trying every sounding note as the root
against a table of chord qualities, ranked by how common the quality is and whether the
root is in the bass. `lib/theory/shapes.ts` holds the ready-made shapes, and
`lib/audio/pluck.ts` synthesises the strings (also used as the test signal).

## Data Persistence

### localStorage

- **Tabs**: Full tab JSON with metadata index for fast listing
- **Calibration**: Per-device offset in seconds

### IndexedDB (Dexie.js)

- **Sessions**: Play events with timing offsets, aggregated stats, grades

```typescript
interface SessionRecord {
  id: string
  tabId: string
  startedAt: Date
  finishedAt: Date
  playbackSpeed: number
  events: PlayEventRecord[]  // Hit/miss events with timing
  aggregates: SessionAggregate  // Pre-computed stats
}
```

## Component Architecture

```
App
├── TabList              # Song selection
├── TabImport            # JSON import wizard
├── TabPreview           # Tab details + session history
│   └── SessionHistory
├── GameScreen           # Main gameplay
│   ├── GameControls     # Speed, loop, look-ahead
│   ├── Highway          # Canvas display
│   └── SessionResults   # Post-game overlay
├── FretboardExplorer    # Click a fingering, see its notes and chord names
├── Calibration          # Latency wizard
└── DebugPanel           # Audio diagnostics
```

### Key Hooks

| Hook | Purpose |
|------|---------|
| `useAudioInput` | Audio capture state and controls |
| `useGameEngine` | Game loop, scoring, state machine |
| `useCalibration` | Calibration flow state machine |
| `useSessionRecorder` | Captures play events during gameplay |
| `useSessionHistory` | Queries past sessions for a tab |

## Performance Considerations

### Audio thread budget

Heavy analysis runs once per attack, not per frame, and YIN runs at half the sample
rate, to stay well inside the audio callback deadline.

### Canvas Optimization

```typescript
canvas.getContext('2d', {
  alpha: false,        // No transparency needed
  desynchronized: true // Reduce latency
})
```

### Memory Management

- Game loop uses refs to avoid re-renders during gameplay
- Session events stored in ref array, committed to IndexedDB only on completion
- Cleanup on unmount: `cancelAnimationFrame`, `AudioContext.close()`
