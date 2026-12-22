'use client';

// Content plan: shared Web Speech API dictation hook for controlled textareas.
import {
  RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export type VoiceDictationState = 'idle' | 'starting' | 'listening' | 'stopping';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike {
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const getSpeechRecognitionCtor = (): SpeechRecognitionCtor | null => {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
};

const joinParts = (...parts: string[]) => {
  let out = '';
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    out = out ? `${out} ${part}` : part;
  }
  return out;
};

const noopSubscribe = () => () => {};
const getClientSupported = () => !!getSpeechRecognitionCtor();
const getServerSupported = () => false;

const MAX_AUTO_RESTARTS = 5;

// Ensures only one field uses the microphone at a time across the whole page.
let activeCommitAndRelease: (() => void) | null = null;

interface UseVoiceDictationOptions {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  maxLength?: number;
  lang?: string;
  onBeforeStart?: () => void;
  onCancel?: () => void;
}

export interface VoiceDictationController {
  supported: boolean;
  state: VoiceDictationState;
  elapsedSeconds: number;
  error: string | null;
  start: () => void;
  confirm: () => void;
  cancel: () => void;
  discard: () => void;
  handleInput: () => void;
  clearError: () => void;
}

const buildInsertedValue = (
  baseBefore: string,
  baseAfter: string,
  rawText: string,
  maxLength?: number
) => {
  if (!rawText) {
    return { value: baseBefore + baseAfter, caret: baseBefore.length };
  }

  const needsLeadingSpace =
    baseBefore.length > 0 &&
    !/[\s([{"'“‘]$/.test(baseBefore) &&
    !/^[,.;:!?)}\]"'”’]/.test(rawText);
  const needsTrailingSpace =
    baseAfter.length > 0 && !/^[\s,.;:!?)}\]"'”’]/.test(baseAfter);

  const prefix = baseBefore + (needsLeadingSpace ? ' ' : '');
  const suffix = (needsTrailingSpace ? ' ' : '') + baseAfter;

  let text = rawText;
  if (typeof maxLength === 'number') {
    const room = maxLength - prefix.length - suffix.length;
    if (room <= 0) {
      return { value: baseBefore + baseAfter, caret: baseBefore.length };
    }
    if (text.length > room) {
      text = text.slice(0, room);
    }
  }

  return {
    value: prefix + text + suffix,
    caret: prefix.length + text.length,
  };
};

export const useVoiceDictation = ({
  textareaRef,
  value,
  onValueChange,
  disabled = false,
  maxLength,
  lang,
  onBeforeStart,
  onCancel,
}: UseVoiceDictationOptions): VoiceDictationController => {
  const t = useT();
  const supported = useSyncExternalStore(
    noopSubscribe,
    getClientSupported,
    getServerSupported
  );
  const [state, setState] = useState<VoiceDictationState>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const valueRef = useRef(value);
  const onValueChangeRef = useRef(onValueChange);
  const onBeforeStartRef = useRef(onBeforeStart);
  const onCancelRef = useRef(onCancel);
  const maxLengthRef = useRef(maxLength);
  const disabledRef = useRef(disabled);
  const stateRef = useRef<VoiceDictationState>('idle');
  const tRef = useRef(t);

  useEffect(() => {
    valueRef.current = value;
    onValueChangeRef.current = onValueChange;
    onBeforeStartRef.current = onBeforeStart;
    onCancelRef.current = onCancel;
    maxLengthRef.current = maxLength;
    disabledRef.current = disabled;
    tRef.current = t;
  });

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopIntentRef = useRef<'commit' | 'cancel'>('commit');
  const editedManuallyRef = useRef(false);
  const fatalErrorRef = useRef(false);
  const autoRestartsRef = useRef(0);
  const originalValueRef = useRef('');
  const originalStartRef = useRef(0);
  const originalEndRef = useRef(0);
  const baseBeforeRef = useRef('');
  const baseAfterRef = useRef('');
  const committedRef = useRef('');
  const sessionFinalRef = useRef('');
  const sessionInterimRef = useRef('');
  const releaseSelfRef = useRef<() => void>(() => {});
  const mountAliveRef = useRef(true);

  useEffect(() => {
    mountAliveRef.current = true;
    return () => {
      mountAliveRef.current = false;
    };
  }, []);

  const updateState = useCallback((next: VoiceDictationState) => {
    stateRef.current = next;
    if (mountAliveRef.current) {
      setState(next);
    }
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startTimer = useCallback(() => {
    stopTimer();
    const startedAt = Date.now();
    if (mountAliveRef.current) {
      setElapsedSeconds(0);
    }
    timerRef.current = setInterval(() => {
      if (mountAliveRef.current) {
        setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
      }
    }, 250);
  }, [stopTimer]);

  const detachRecognition = useCallback((rec: SpeechRecognitionLike | null) => {
    if (!rec) return;
    rec.onstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
  }, []);

  const clearBuffers = useCallback(() => {
    committedRef.current = '';
    sessionFinalRef.current = '';
    sessionInterimRef.current = '';
    editedManuallyRef.current = false;
    autoRestartsRef.current = 0;
  }, []);

  const releaseActiveSlot = useCallback(() => {
    if (activeCommitAndRelease === releaseSelfRef.current) {
      activeCommitAndRelease = null;
    }
  }, []);

  const applyCaret = useCallback(
    (start: number, end: number, focus = false) => {
      requestAnimationFrame(() => {
        const box = textareaRef.current;
        if (!box) return;
        if (focus) {
          box.focus();
        } else if (document.activeElement !== box) {
          return;
        }
        try {
          box.setSelectionRange(start, end);
        } catch {
          // Ignore selection errors if the element became unavailable.
        }
      });
    },
    [textareaRef]
  );

  const applyDictationText = useCallback(
    (focusOnEnd = false) => {
      if (editedManuallyRef.current) return;
      const dictated = joinParts(
        committedRef.current,
        sessionFinalRef.current,
        sessionInterimRef.current
      );
      if (!dictated) {
        if (focusOnEnd) {
          applyCaret(originalStartRef.current, originalEndRef.current, true);
        }
        return;
      }
      const { value: nextValue, caret } = buildInsertedValue(
        baseBeforeRef.current,
        baseAfterRef.current,
        dictated,
        maxLengthRef.current
      );
      if (nextValue !== valueRef.current) {
        onValueChangeRef.current(nextValue);
      }
      applyCaret(caret, caret, focusOnEnd);
    },
    [applyCaret]
  );

  const errorMessageFor = useCallback(
    (code: string, resolvedLang: string) => {
      const translate = tRef.current;
      switch (code) {
        case 'not-allowed':
        case 'service-not-allowed':
          return translate(
            'plan_voice_err_permission',
            'Microphone access was denied. Enable it in your browser permissions and try again.'
          );
        case 'audio-capture':
          return translate(
            'plan_voice_err_no_mic',
            'No microphone was found. Check your audio input device.'
          );
        case 'network':
          return translate(
            'plan_voice_err_network',
            'Network error during voice typing. Please try again.'
          );
        case 'language-not-supported':
          return translate('plan_voice_err_language', {
            defaultValue: 'Voice language "{{lang}}" is not supported by this browser.',
            lang: resolvedLang,
          });
        default:
          return translate('plan_voice_err_generic', {
            defaultValue: 'Voice typing stopped unexpectedly ({{code}}).',
            code,
          });
      }
    },
    []
  );

  const forceCommitAndRelease = useCallback(() => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    detachRecognition(rec);
    stopTimer();
    applyDictationText(false);
    clearBuffers();
    stopIntentRef.current = 'commit';
    releaseActiveSlot();
    updateState('idle');
    try {
      rec?.abort();
    } catch {
      // Already stopped.
    }
  }, [applyDictationText, clearBuffers, detachRecognition, releaseActiveSlot, stopTimer, updateState]);

  useEffect(() => {
    releaseSelfRef.current = forceCommitAndRelease;
  }, [forceCommitAndRelease]);

  const resolveLang = useCallback(() => {
    if (lang) return lang;
    if (typeof document !== 'undefined' && document.documentElement.lang) {
      return document.documentElement.lang;
    }
    if (typeof navigator !== 'undefined' && navigator.language) {
      return navigator.language;
    }
    return 'en-US';
  }, [lang]);

  const attachAndStart = useCallback(
    (Ctor: SpeechRecognitionCtor, resolvedLang: string) => {
      const openSession = () => {
        const rec = new Ctor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = resolvedLang;
        recognitionRef.current = rec;

        rec.onstart = () => {
          if (recognitionRef.current !== rec) return;
          if (stateRef.current === 'starting') {
            updateState('listening');
            startTimer();
          }
        };

        rec.onresult = (event) => {
          if (recognitionRef.current !== rec || editedManuallyRef.current) return;
          let finalText = '';
          let interimText = '';
          for (let i = 0; i < event.results.length; i++) {
            const result = event.results[i];
            const transcript = result[0]?.transcript ?? '';
            if (result.isFinal) {
              finalText += transcript;
            } else {
              interimText += transcript;
            }
          }
          if (finalText || interimText) {
            autoRestartsRef.current = 0;
          }
          sessionFinalRef.current = finalText;
          sessionInterimRef.current = interimText;
          applyDictationText(false);
        };

        rec.onerror = (event) => {
          if (recognitionRef.current !== rec) return;
          if (event.error === 'no-speech') return;
          if (event.error === 'aborted' && stopIntentRef.current === 'cancel') {
            return;
          }
          fatalErrorRef.current = true;
          stopIntentRef.current = 'commit';
          if (mountAliveRef.current) {
            setError(errorMessageFor(event.error, resolvedLang));
          }
        };

        rec.onend = () => {
          if (recognitionRef.current !== rec) return;
          const canRestart =
            stateRef.current === 'listening' &&
            !editedManuallyRef.current &&
            !disabledRef.current &&
            stopIntentRef.current === 'commit' &&
            !fatalErrorRef.current &&
            mountAliveRef.current;

          if (canRestart && autoRestartsRef.current < MAX_AUTO_RESTARTS) {
            committedRef.current = joinParts(
              committedRef.current,
              sessionFinalRef.current,
              sessionInterimRef.current
            );
            sessionFinalRef.current = '';
            sessionInterimRef.current = '';
            autoRestartsRef.current += 1;
            try {
              detachRecognition(rec);
              openSession();
              return;
            } catch {
              // Fall through and commit captured speech cleanly.
            }
          }

          const intent = stopIntentRef.current;
          recognitionRef.current = null;
          detachRecognition(rec);
          stopTimer();
          releaseActiveSlot();

          if (intent === 'cancel') {
            if (onCancelRef.current) {
              onCancelRef.current();
            } else {
              onValueChangeRef.current(originalValueRef.current);
            }
            applyCaret(originalStartRef.current, originalEndRef.current, true);
          } else {
            applyDictationText(true);
          }

          clearBuffers();
          stopIntentRef.current = 'commit';
          updateState('idle');
        };

        try {
          rec.start();
        } catch (err) {
          detachRecognition(rec);
          if (recognitionRef.current === rec) {
            recognitionRef.current = null;
          }
          throw err;
        }
      };

      openSession();
    },
    [
      applyCaret,
      applyDictationText,
      clearBuffers,
      detachRecognition,
      errorMessageFor,
      releaseActiveSlot,
      startTimer,
      stopTimer,
      updateState,
    ]
  );

  const start = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor || disabled || stateRef.current !== 'idle') return;

    // Gracefully commit and release any other field currently using the mic.
    if (activeCommitAndRelease && activeCommitAndRelease !== forceCommitAndRelease) {
      activeCommitAndRelease();
    }

    setError(null);
    fatalErrorRef.current = false;
    onBeforeStartRef.current?.();

    const box = textareaRef.current;
    const isFocused = !!box && document.activeElement === box;
    const current = valueRef.current;
    const selStart = isFocused && box ? box.selectionStart : current.length;
    const selEnd = isFocused && box ? box.selectionEnd : current.length;

    originalValueRef.current = current;
    originalStartRef.current = selStart;
    originalEndRef.current = selEnd;
    baseBeforeRef.current = current.slice(0, selStart);
    baseAfterRef.current = current.slice(selEnd);

    clearBuffers();
    stopIntentRef.current = 'commit';
    activeCommitAndRelease = forceCommitAndRelease;
    updateState('starting');

    const resolvedLang = resolveLang();
    try {
      attachAndStart(Ctor, resolvedLang);
    } catch (err) {
      detachRecognition(recognitionRef.current);
      recognitionRef.current = null;
      releaseActiveSlot();
      updateState('idle');
      setError(
        err instanceof Error
          ? err.message
          : tRef.current('plan_voice_err_start', 'Could not start voice typing.')
      );
    }
  }, [
    attachAndStart,
    clearBuffers,
    detachRecognition,
    disabled,
    forceCommitAndRelease,
    releaseActiveSlot,
    resolveLang,
    textareaRef,
    updateState,
  ]);

  const confirm = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec || (stateRef.current !== 'listening' && stateRef.current !== 'starting')) {
      return;
    }
    stopIntentRef.current = 'commit';
    updateState('stopping');
    try {
      rec.stop();
    } catch {
      forceCommitAndRelease();
    }
  }, [forceCommitAndRelease, updateState]);

  const cancel = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec || (stateRef.current !== 'listening' && stateRef.current !== 'starting')) {
      return;
    }
    stopIntentRef.current = 'cancel';
    updateState('stopping');
    try {
      rec.abort();
    } catch {
      recognitionRef.current = null;
      detachRecognition(rec);
      stopTimer();
      releaseActiveSlot();
      if (onCancelRef.current) {
        onCancelRef.current();
      } else {
        onValueChangeRef.current(originalValueRef.current);
      }
      applyCaret(originalStartRef.current, originalEndRef.current, true);
      clearBuffers();
      stopIntentRef.current = 'commit';
      updateState('idle');
    }
  }, [applyCaret, clearBuffers, detachRecognition, releaseActiveSlot, stopTimer, updateState]);

  const discard = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec && stateRef.current === 'idle') return;
    recognitionRef.current = null;
    detachRecognition(rec);
    stopTimer();
    releaseActiveSlot();
    clearBuffers();
    stopIntentRef.current = 'commit';
    updateState('idle');
    try {
      rec?.abort();
    } catch {
      // Already stopped.
    }
  }, [clearBuffers, detachRecognition, releaseActiveSlot, stopTimer, updateState]);

  const handleInput = useCallback(() => {
    if (error) {
      setError(null);
    }
    if (stateRef.current === 'listening' || stateRef.current === 'starting') {
      // Never overwrite manual typing or paste performed mid-dictation.
      editedManuallyRef.current = true;
      discard();
    }
  }, [discard, error]);

  // Capture Escape globally while active so it always cancels dictation (even unfocused)
  // and stops surrounding modal hotkeys from closing the dialog.
  useEffect(() => {
    if (state !== 'listening' && state !== 'starting') return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      cancel();
    };
    window.addEventListener('keydown', onEscape, true);
    return () => {
      window.removeEventListener('keydown', onEscape, true);
    };
  }, [cancel, state]);

  const clearError = useCallback(() => setError(null), []);

  // Stop and commit if the field becomes disabled (for example, while saving).
  useEffect(() => {
    if (!disabled || stateRef.current === 'idle') return;
    stopIntentRef.current = 'commit';
    const rec = recognitionRef.current;
    if (!rec) {
      queueMicrotask(forceCommitAndRelease);
      return;
    }
    try {
      rec.stop();
    } catch {
      queueMicrotask(forceCommitAndRelease);
    }
  }, [disabled, forceCommitAndRelease]);

  // Clean up on unmount.
  useEffect(() => {
    return () => {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      detachRecognition(rec);
      stopTimer();
      releaseActiveSlot();
      try {
        rec?.abort();
      } catch {
        // Already stopped.
      }
    };
  }, [detachRecognition, releaseActiveSlot, stopTimer]);

  return {
    supported,
    state,
    elapsedSeconds,
    error,
    start,
    confirm,
    cancel,
    discard,
    handleInput,
    clearError,
  };
};
