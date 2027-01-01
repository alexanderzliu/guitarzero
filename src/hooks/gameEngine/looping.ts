import type { Tab, LoopConfig } from '../../types';
import { getSectionTimeBounds } from '../../lib/tabs/tempoUtils';
import type { RenderNote } from '../../lib/tabs/tempoUtils';

export function buildLoopConfig(tab: Tab, sectionId: string): LoopConfig | null {
  const section = tab.sections.find((s) => s.id === sectionId);
  const bounds = getSectionTimeBounds(tab, sectionId);
  if (!section || !bounds) return null;

  return {
    sectionId,
    sectionName: section.name,
    startSec: bounds.startSec,
    endSec: bounds.endSec,
  };
}

export function shouldRestartLoop(loopConfig: LoopConfig | null, songTimeSec: number): boolean {
  return !!loopConfig && songTimeSec >= loopConfig.endSec;
}

export function getLoopStartSec(loopConfig: LoopConfig | null): number {
  return loopConfig?.startSec ?? 0;
}

/** The notes the player is responsible for: the looped section, or the whole song. */
export function getNotesToScore(allNotes: RenderNote[], loopConfig: LoopConfig | null): RenderNote[] {
  if (!loopConfig) return allNotes;
  return allNotes.filter((n) => n.timeSec >= loopConfig.startSec && n.timeSec < loopConfig.endSec);
}
