'use client';

// Content plan: mic button and active dictation controls shared by plan textareas and the compact "Other" row.
import React, { FC } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { VoiceDictationController } from '@gitroom/frontend/components/content-plan/use.voice.dictation';

const formatDuration = (seconds: number) => {
  const mins = Math.floor(seconds / 60);
  const secs = String(seconds % 60).padStart(2, '0');
  return `${mins}:${secs}`;
};

export const PlanVoiceControls: FC<{
  voice: VoiceDictationController;
  variant?: 'default' | 'compact';
  testId?: string;
  className?: string;
}> = ({ voice, variant = 'default', testId, className }) => {
  const t = useT();
  if (!voice.supported) {
    return null;
  }

  const prefix = testId ? `${testId}-voice` : 'plan-voice';
  const isCompact = variant === 'compact';
  const isStopping = voice.state === 'stopping';
  const isPaused = voice.state === 'starting' || isStopping;
  const btnSize = isCompact ? 'h-[28px] w-[28px]' : 'h-[32px] w-[32px]';
  const iconSize = isCompact ? 'h-[15px] w-[15px]' : 'h-[17px] w-[17px]';

  const keepFocus = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
  };

  if (voice.state === 'idle') {
    const label = t('plan_voice_start', 'Dictate with voice');
    return (
      <button
        type="button"
        data-testid={`${prefix}-mic`}
        aria-label={label}
        aria-pressed="false"
        title={label}
        onMouseDown={keepFocus}
        onClick={(event) => {
          event.stopPropagation();
          voice.start();
        }}
        className={clsx(
          'inline-flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full text-newTextColor/60 transition hover:bg-newTextColor/10 hover:text-newTextColor active:scale-95 outline-none focus-visible:ring-[3px] focus-visible:ring-btnPrimary/40',
          className
        )}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="h-[18px] w-[18px]"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0" />
          <line x1="12" y1="18" x2="12" y2="21" />
        </svg>
      </button>
    );
  }

  const cancelLabel = t('plan_voice_cancel', 'Cancel dictation');
  const confirmLabel = t('plan_voice_confirm', 'Stop and keep text');

  return (
    <div
      role="group"
      aria-label={t('plan_voice_controls', 'Voice dictation controls')}
      onClick={(event) => event.stopPropagation()}
      className={clsx(
        'inline-flex shrink-0 items-center',
        isCompact ? 'gap-[4px]' : 'gap-[6px]',
        className
      )}
    >
      <div
        aria-hidden="true"
        className={clsx(
          'inline-flex items-center rounded-full bg-newTextColor/[0.07] text-newTextColor tabular-nums select-none',
          isCompact
            ? 'h-[26px] gap-[5px] px-[8px] text-[12px]'
            : 'h-[28px] gap-[6px] px-[10px] text-[12px]'
        )}
      >
        <span
          className="plan-voice-eq inline-flex h-[12px] items-center gap-[2px]"
          data-paused={isPaused ? 'true' : 'false'}
        >
          <span className="bg-red-500" />
          <span className="bg-red-500" />
          <span className="bg-red-500" />
          <span className="bg-red-500" />
        </span>
        <span>{formatDuration(voice.elapsedSeconds)}</span>
      </div>

      <button
        type="button"
        data-testid={`${prefix}-cancel`}
        aria-label={cancelLabel}
        title={`${cancelLabel} (Esc)`}
        disabled={isStopping}
        onMouseDown={keepFocus}
        onClick={voice.cancel}
        className={clsx(
          'inline-flex shrink-0 items-center justify-center rounded-full text-newTextColor/65 transition hover:bg-newTextColor/10 hover:text-newTextColor active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed outline-none focus-visible:ring-[3px] focus-visible:ring-btnPrimary/40',
          btnSize
        )}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className={iconSize}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>

      <button
        type="button"
        data-testid={`${prefix}-confirm`}
        aria-label={confirmLabel}
        title={confirmLabel}
        disabled={isStopping}
        onMouseDown={keepFocus}
        onClick={voice.confirm}
        className={clsx(
          'inline-flex shrink-0 items-center justify-center rounded-full bg-newTextColor/10 text-newTextColor transition hover:bg-newTextColor/20 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed outline-none focus-visible:ring-[3px] focus-visible:ring-btnPrimary/40',
          btnSize
        )}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className={iconSize}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </button>
    </div>
  );
};
