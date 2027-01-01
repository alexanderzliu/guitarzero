import { useState, useCallback, useEffect, useRef } from 'react';
import { getAudioCapture } from '../lib/audio/audioCapture';
import type { AudioCapture } from '../lib/audio/audioCapture';
import type { PitchDetectionResult, AudioConfig, NoteAttack, OnsetEvent } from '../types';

export interface AudioInputState {
  isRunning: boolean;
  isStarting: boolean;
  error: string | null;
  devices: MediaDeviceInfo[];
  selectedDeviceId: string | null;
  currentPitch: PitchDetectionResult | null;
  currentLevel: { rmsDb: number; peakDb: number } | null;
  lastOnset: OnsetEvent | null;
  sampleRate: number;
  inputOffsetSec: number;
}

export interface UseAudioInputReturn extends AudioInputState {
  start: () => Promise<void>;
  stop: () => void;
  selectDevice: (deviceId: string | null) => void;
  refreshDevices: () => Promise<void>;
  getAudioContext: () => AudioContext | null;
  getCurrentTime: () => number;
  /**
   * Take all note attacks received since the last call.
   * Queued rather than kept in state so none are lost between animation frames.
   */
  drainNotes: () => NoteAttack[];
}

const MAX_NOTE_QUEUE = 100;

export function useAudioInput(config?: Partial<AudioConfig>): UseAudioInputReturn {
  const initialConfigRef = useRef(config);

  const [state, setState] = useState<AudioInputState>({
    isRunning: false,
    isStarting: false,
    error: null,
    devices: [],
    selectedDeviceId: null,
    currentPitch: null,
    currentLevel: null,
    lastOnset: null,
    sampleRate: 48000,
    inputOffsetSec: 0,
  });

  const audioCaptureRef = useRef<AudioCapture | null>(null);
  const noteQueueRef = useRef<NoteAttack[]>([]);

  const refreshDevices = useCallback(async () => {
    try {
      // Need to request permission first to get device labels
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = devices.filter((d) => d.kind === 'audioinput');
      setState((s) => ({ ...s, devices: audioInputs }));
    } catch (error) {
      console.error('Failed to enumerate devices:', error);
    }
  }, []);

  // Create callbacks that update this hook's state
  // Memoized so we can reuse for both start() and re-registering on mount
  const createCallbacks = useCallback(() => ({
    onPitch: (result: PitchDetectionResult) => {
      setState((s) => ({ ...s, currentPitch: result }));
    },
    onLevel: (level: { rmsDb: number; peakDb: number }) => {
      setState((s) => ({ ...s, currentLevel: level }));
    },
    onOnset: (onset: OnsetEvent) => {
      setState((s) => ({ ...s, lastOnset: onset }));
    },
    onNote: (note: NoteAttack) => {
      noteQueueRef.current.push(note);
      if (noteQueueRef.current.length > MAX_NOTE_QUEUE) noteQueueRef.current.shift();
    },
    onStateChange: (newState: 'starting' | 'running' | 'stopped' | 'error') => {
      setState((s) => ({
        ...s,
        isRunning: newState === 'running',
        isStarting: newState === 'starting',
      }));
    },
    onError: (error: Error) => {
      setState((s) => ({
        ...s,
        error: error.message,
        isRunning: false,
        isStarting: false,
      }));
    },
  }), []);

  // Initialize audio capture on mount
  // Note: We do NOT stop audio on unmount - the singleton should persist
  // across view changes so the game can use the same audio stream
  useEffect(() => {
    audioCaptureRef.current = getAudioCapture(initialConfigRef.current);
    void refreshDevices();

    // Sync local state with singleton state (in case audio was already started)
    const capture = audioCaptureRef.current;
    if (capture.isRunning()) {
      // Re-register callbacks so THIS component receives events
      capture.setCallbacks(createCallbacks());
      const config = capture.getConfig();
      setState((s) => ({
        ...s,
        isRunning: true,
        selectedDeviceId: capture.getDeviceId(),
        sampleRate: config.sampleRate,
        inputOffsetSec: config.inputOffsetSec,
      }));
    } else {
      // Sync device ID even if not running
      setState((s) => ({
        ...s,
        selectedDeviceId: capture.getDeviceId(),
      }));
    }
  }, [createCallbacks, refreshDevices]);

  const selectDevice = useCallback((deviceId: string | null) => {
    audioCaptureRef.current?.setDevice(deviceId);
    setState((s) => ({ ...s, selectedDeviceId: deviceId }));
  }, []);

  const start = useCallback(async () => {
    if (!audioCaptureRef.current) return;

    setState((s) => ({ ...s, isStarting: true, error: null }));

    try {
      await audioCaptureRef.current.start(createCallbacks());

      // Update sample rate from actual context
      const config = audioCaptureRef.current.getConfig();
      setState((s) => ({ ...s, sampleRate: config.sampleRate, inputOffsetSec: config.inputOffsetSec }));

      // Refresh devices to get labels (now that we have permission)
      await refreshDevices();
    } catch (error) {
      setState((s) => ({
        ...s,
        error: error instanceof Error ? error.message : 'Failed to start audio',
        isStarting: false,
      }));
    }
  }, [createCallbacks, refreshDevices]);

  const stop = useCallback(() => {
    audioCaptureRef.current?.stop();
    noteQueueRef.current.length = 0;
    setState((s) => ({
      ...s,
      isRunning: false,
      currentPitch: null,
      currentLevel: null,
    }));
  }, []);

  const getAudioContext = useCallback(() => {
    return audioCaptureRef.current?.getAudioContext() ?? null;
  }, []);

  const getCurrentTime = useCallback(() => {
    return audioCaptureRef.current?.getCurrentTime() ?? 0;
  }, []);

  const drainNotes = useCallback((): NoteAttack[] => noteQueueRef.current.splice(0), []);

  return {
    ...state,
    start,
    stop,
    selectDevice,
    refreshDevices,
    getAudioContext,
    getCurrentTime,
    drainNotes,
  };
}
