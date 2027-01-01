import type { NoteAttack } from '../../types';
import { MAX_ANALYSIS_DELAY_SEC } from '../../lib/audio/noteDetector';
import { getSongTimeSec } from './clock';

export interface TimedAttack {
  attack: NoteAttack;
  songTimeSec: number;
}

/** Slack for message delivery and animation-frame jitter. */
const DELIVERY_SLACK_SEC = 0.05;

/** Place attacks on the song's timeline, compensating for calibrated input latency. */
export function toSongTime(params: {
  attacks: NoteAttack[];
  playStartTimeSec: number;
  speed: number;
  inputOffsetSec: number;
}): TimedAttack[] {
  return params.attacks.map((attack) => ({
    attack,
    songTimeSec: getSongTimeSec(attack.timestampSec - params.inputOffsetSec, params.playStartTimeSec, params.speed),
  }));
}

/**
 * How long (in song time) an attack played right now can take to reach scoring.
 * Notes must not be declared missed before this has passed.
 */
export function getScoringDelaySec(inputOffsetSec: number, speed: number): number {
  return (Math.max(0, inputOffsetSec) + MAX_ANALYSIS_DELAY_SEC + DELIVERY_SLACK_SEC) * speed;
}
