'use client';

// Content plan: the small pieces the setup, the preview and the running plan share.
import React, {
  ComponentProps,
  FC,
  TextareaHTMLAttributes,
  useLayoutEffect,
  useRef,
} from 'react';
import clsx from 'clsx';
import { Button } from '@gitroom/react/form/button';
import Spinner from '@gitroom/frontend/components/layout/loading';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useVoiceDictation } from '@gitroom/frontend/components/content-plan/use.voice.dictation';
import { PlanVoiceControls } from '@gitroom/frontend/components/content-plan/plan.voice.controls';
import { PlanFailureReason } from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

// The date `days` after a YYYY-MM-DD date, as YYYY-MM-DD.
export const planAddDays = (date: string, days: number) => {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
};

// A YYYY-MM-DD date in the reader's own language and date order (a calendar date has no time zone, so it is read as UTC).
export const planDate = (date: string) =>
  new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));

// The first and last day of the 7 days that start on `weekStart`.
export const planWeekRange = (weekStart: string) =>
  `${planDate(weekStart)} - ${planDate(planAddDays(weekStart, 6))}`;

// A titled block of the page: the preview and the running plan draw their parts with it.
export const PlanSection: FC<{ title: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <div className="flex flex-col gap-[12px] bg-newBgColorInner rounded-[16px] p-[20px] sm:p-[24px] border border-newTextColor/15 min-w-0">
    <div className="font-[600]">{title}</div>
    {children}
  </div>
);

// Shared controlled textarea with optional auto-grow and built-in voice dictation.
export const PlanVoiceTextarea: FC<
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
    label: string;
    labelClassName?: string;
    helperText?: React.ReactNode;
    containerClassName?: string;
    name: string;
    value: string;
    onValueChange: (value: string) => void;
    autoGrow?: boolean;
    error?: string;
    'data-testid'?: string;
  }
> = ({
  label,
  labelClassName,
  helperText,
  containerClassName,
  name,
  value,
  onValueChange,
  autoGrow = false,
  disabled,
  maxLength,
  className,
  error,
  onKeyDown,
  'data-testid': testId,
  ...rest
}) => {
  const t = useT();
  const boxRef = useRef<HTMLTextAreaElement | null>(null);
  const voice = useVoiceDictation({
    textareaRef: boxRef,
    value,
    onValueChange,
    disabled,
    maxLength,
  });

  useLayoutEffect(() => {
    if (!autoGrow) {
      return;
    }
    const box = boxRef.current;
    if (!box) {
      return;
    }
    const fit = () => {
      box.style.height = 'auto';
      if (box.scrollHeight) {
        box.style.height = `${box.scrollHeight}px`;
      }
    };
    fit();
    let width = box.offsetWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (box.offsetWidth !== width) {
        width = box.offsetWidth;
        frame = requestAnimationFrame(fit);
      }
    });
    observer.observe(box);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [autoGrow, value]);

  const isActive = voice.state !== 'idle';
  const fieldId = `plan-field-${name}`;

  return (
    <div className={clsx('flex flex-col gap-[6px]', disabled && 'opacity-50')}>
      {label && (
        <label htmlFor={fieldId} className={clsx('text-[14px]', labelClassName)}>
          {label}
        </label>
      )}
      {helperText}
      <div
        data-voice-state={voice.state}
        className={clsx(
          'flex flex-col rounded-[10px] border bg-newFieldBg transition-colors',
          isActive
            ? 'border-btnPrimary ring-[3px] ring-btnPrimary/25'
            : 'border-newTextColor/25 hover:border-newTextColor/40 focus-within:border-btnPrimary focus-within:ring-[3px] focus-within:ring-btnPrimary/25',
          containerClassName
        )}
      >
        <textarea
          ref={boxRef}
          id={fieldId}
          name={name}
          data-testid={testId}
          value={value}
          disabled={disabled}
          maxLength={maxLength}
          onChange={(event) => {
            voice.handleInput();
            onValueChange(event.target.value);
          }}
          onKeyDown={onKeyDown}
          className={clsx(
            'w-full bg-transparent px-[14px] pt-[12px] text-[15px] leading-[1.5] text-newTextColor placeholder:text-newTextColor/50 outline-none disabled:cursor-not-allowed',
            voice.supported && !disabled ? 'pb-[4px]' : 'pb-[12px]',
            autoGrow ? 'resize-none overflow-hidden' : 'resize-y',
            className
          )}
          {...rest}
        />
        {voice.supported && !disabled && (
          <div
            onClick={(event) => {
              if ((event.target as HTMLElement).closest('button, [role="group"]')) {
                return;
              }
              boxRef.current?.focus();
            }}
            className="flex min-h-[38px] cursor-text items-center justify-end gap-[6px] px-[8px] pb-[6px]"
          >
            <PlanVoiceControls voice={voice} variant="default" testId={testId || name} />
          </div>
        )}
      </div>
      {voice.error && (
        <div
          role="alert"
          data-testid={`${testId || name}-voice-error`}
          className="text-[12px] text-red-400"
        >
          {voice.error}
        </div>
      )}
      {error && <div className="text-[12px] text-red-400">{error}</div>}
      <div className="sr-only" aria-live="polite">
        {voice.state === 'listening' ? t('plan_voice_listening', 'Listening') : ''}
      </div>
    </div>
  );
};

// A text box that grows with what is in it, so a long answer is read whole. A box in a hidden tab has no size yet, so it
// is measured again when its width changes (shown, or the window resized).
export const PlanGrowingText: FC<
  Omit<ComponentProps<typeof PlanVoiceTextarea>, 'autoGrow'>
> = (props) => <PlanVoiceTextarea autoGrow {...props} />;

// The primary and the lower-priority button of the page: one purple family (a soft gradient, and an outline).
export const PLAN_PRIMARY_BUTTON =
  'min-h-[48px] w-full sm:w-auto rounded-[10px] px-[28px] font-[600] bg-gradient-to-br from-btnPrimary to-[#0077cc] ring-1 ring-inset ring-white/15 shadow-[0_6px_20px_color-mix(in_srgb,var(--new-btn-primary)_35%,transparent)] transition hover:brightness-110 hover:-translate-y-px';
export const PLAN_OUTLINE_BUTTON =
  'min-h-[48px] w-full sm:w-auto rounded-[10px] px-[28px] font-[600] border border-btnPrimary !bg-transparent !text-newTextColor transition hover:!bg-btnPrimary/15';
// A select of the page: the shared field look (a recessed well), at the height of the page's buttons.
export const PLAN_SELECT =
  'h-[48px] w-full sm:w-[160px] bg-newFieldBg border border-newTextColor/25 hover:border-newTextColor/40 rounded-[10px] px-[14px] text-[15px] text-newTextColor outline-none transition-colors focus:border-btnPrimary focus:ring-[3px] focus:ring-btnPrimary/25 disabled:opacity-50';

// The "Previous" button every step but the first has.
export const PlanBackButton: FC<{ onClick: () => void; disabled?: boolean }> = ({
  onClick,
  disabled,
}) => {
  const t = useT();
  return (
    <Button onClick={onClick} disabled={disabled} className={PLAN_OUTLINE_BUTTON}>
      <span aria-hidden="true" className="me-[8px] inline-block rtl:rotate-180">
        ←
      </span>
      {t('plan_previous', 'Previous')}
    </Button>
  );
};

// A short note under a step: what happens to the next steps if the owner changes this one.
export const PlanChangeNote: FC<{ text: string }> = ({ text }) => (
  <div
    role="status"
    className="rounded-[10px] border border-btnPrimary/40 bg-btnPrimary/10 px-[12px] py-[10px] text-[14px]"
  >
    {text}
  </div>
);

// Seconds each waiting line shows before the next; the last one stays.
const THINKING_STEP_SECONDS = 3;

// The line shown while the AI works on a part of the page. With a `kind` it walks through what is happening; the
// timing lives in CSS animations (the dashboard loader's), so there is no timer to clean up.
export const PlanThinking: FC<{ kind?: 'start' | 'round' | 'proposal' | 'video' }> = ({
  kind,
}) => {
  const t = useT();
  const lines = {
    start: [
      t('plan_wait_start_1', 'Reading your business description…'),
      t('plan_wait_start_2', 'Understanding your business and your customers…'),
      t('plan_wait_start_3', 'Working out what to ask you…'),
      t('plan_wait_start_4', 'Preparing your questions…'),
      t('plan_wait_start_5', 'Choosing recommended answers…'),
      t('plan_wait_almost', 'Almost ready…'),
      t('plan_wait_still', 'Still working, this can take up to a minute…'),
    ],
    round: [
      t('plan_wait_round_1', 'Saving your answers…'),
      t('plan_wait_round_2', 'Updating what I understood…'),
      t('plan_wait_round_3', 'Checking what is still unclear…'),
      t('plan_wait_round_4', 'Preparing the next questions…'),
      t('plan_wait_almost', 'Almost ready…'),
      t('plan_wait_still', 'Still working, this can take up to a minute…'),
    ],
    proposal: [
      t('plan_wait_proposal_1', 'Putting your answers together…'),
      t('plan_wait_proposal_2', 'Choosing themes for your videos…'),
      t('plan_wait_proposal_3', 'Planning the first weeks…'),
      t('plan_wait_proposal_4', 'Writing your content plan…'),
      t('plan_wait_almost', 'Almost ready…'),
      t('plan_wait_still', 'Still working, this can take up to a minute…'),
    ],
    video: [
      t('plan_wait_video_1', 'Reading your idea…'),
      t('plan_wait_video_2', "Checking what's unclear…"),
      t('plan_wait_video_3', 'Writing your video…'),
      t('plan_wait_almost', 'Almost ready…'),
      t('plan_wait_still', 'Still working, this can take up to a minute…'),
    ],
  };
  const messages = kind ? lines[kind] : [t('plan_thinking', 'Thinking…')];
  return (
    <div
      role="status"
      className="flex items-center gap-[12px] min-h-[48px] text-newTextColor/80"
    >
      <Spinner width={18} height={18} />
      <div className="grid">
        {messages.map((message, index) => {
          const isLast = index === messages.length - 1;
          const start = index * THINKING_STEP_SECONDS;
          return (
            <div
              key={index}
              className="boot-message col-start-1 row-start-1"
              style={{
                animationName: isLast ? 'boot-in' : 'boot-in, boot-out',
                animationDelay: isLast
                  ? `${start}s`
                  : `${start}s, ${start + THINKING_STEP_SECONDS}s`,
              }}
            >
              {message}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// Whether showing a "Try again" button makes sense for this failure reason (editing text or waiting is needed for
// safety refusals and unconfigured servers).
export const planFailureCanRetry = (reason?: PlanFailureReason) =>
  reason !== 'refused' && reason !== 'not_configured';

// Plain, calm user-facing sentence for each normalized script failure reason (never raw AI text).
export const planFailureMessage = (
  t: (key: string, defaultValue: string) => string,
  reason?: PlanFailureReason
) => {
  switch (reason) {
    case 'refused':
      return t(
        'plan_instant_failed_refused',
        "This topic can't be processed because of safety or policy limits. Try rephrasing it with a safe, educational angle."
      );
    case 'timeout':
      return t(
        'plan_instant_failed_timeout',
        'The AI took too long to respond. Try again, or shorten your text.'
      );
    case 'rate_limited':
      return t(
        'plan_instant_failed_rate_limited',
        'Too many requests hit the AI at once. Wait about 30 seconds and try again.'
      );
    case 'overloaded':
      return t(
        'plan_instant_failed_overloaded',
        'The AI provider is temporarily overloaded or down. Wait a minute and try again.'
      );
    case 'cut_off':
      return t(
        'plan_instant_failed_cut_off',
        "The AI's answer got cut off before finishing. Ask for fewer slides or a shorter idea, then try again."
      );
    case 'invalid_output':
      return t(
        'plan_instant_failed_invalid_output',
        "The AI returned an unusable format, so we couldn't load this step. Try again."
      );
    case 'network':
      return t(
        'plan_instant_failed_network',
        "Our server couldn't connect to the AI provider. Try again in a moment."
      );
    case 'not_configured':
      return t(
        'plan_instant_failed_not_configured',
        "The AI service isn't available right now (account or key issue). Please try later."
      );
    default:
      return t(
        'plan_instant_failed',
        'Something unexpected failed while contacting the AI. Please try again.'
      );
  }
};

// The one quiet line shown when the AI could not finish, with the button that asks again.
export const PlanFailed: FC<{
  text: string;
  onRetry?: () => void;
  loading?: boolean;
}> = ({ text, onRetry, loading }) => {
  const t = useT();
  return (
    <div className="flex items-center gap-[12px] flex-wrap">
      <div className="text-red-400">{text}</div>
      {onRetry && (
        <Button loading={loading} onClick={onRetry} className={PLAN_OUTLINE_BUTTON}>
          {t('plan_try_again', 'Try again')}
        </Button>
      )}
    </div>
  );
};
