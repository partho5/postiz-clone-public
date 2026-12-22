'use client';

// Content plan: one question of a setup round with its options, the recommended ones pre-ticked, and an "Other" box.
// A question takes one option (a circle) or several (a square); the tick is an icon, the real input stays for keyboards
// and screen readers.
import React, { FC, useEffect, useLayoutEffect, useRef } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useVoiceDictation } from '@gitroom/frontend/components/content-plan/use.voice.dictation';
import { PlanVoiceControls } from '@gitroom/frontend/components/content-plan/plan.voice.controls';
import {
  LIMITS,
  PlanQuestion,
} from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

// What the owner chose for a question: options, and/or their own words.
export interface PlanQuestionValue {
  optionIds: string[];
  other: string;
}

// The options the AI recommends; a round stored before several answers were allowed recommends one.
const recommendedOf = (question: PlanQuestion) =>
  question.recommendedOptionIds ?? [question.recommendedOptionId];

// The value a question starts with: its recommended options ticked.
export const initialQuestionValue = (
  question: PlanQuestion
): PlanQuestionValue => ({
  optionIds: recommendedOf(question),
  other: '',
});

// A question card. For a question that takes one, typing in "Other" un-selects the options and choosing an option
// clears "Other"; for one that takes several, "Other" adds to the ticks.
export const PlanQuestionCard: FC<{
  question: PlanQuestion;
  value: PlanQuestionValue;
  disabled: boolean;
  onChange: (value: PlanQuestionValue) => void;
}> = ({ question, value, disabled, onChange }) => {
  const t = useT();
  const multiple = !!question.multiple;
  const recommended = recommendedOf(question);
  const otherSelected = !!value.other.trim();
  // "Other" is a box that grows with what is typed, so a long answer stays readable.
  const otherBox = useRef<HTMLTextAreaElement | null>(null);
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);
  const beforeDictationRef = useRef<PlanQuestionValue | null>(null);
  const otherTestId = `plan-question-${question.id}-other`;

  const updateOther = (nextOther: string) => {
    onChange({
      optionIds: multiple || !nextOther ? valueRef.current.optionIds : [],
      other: nextOther,
    });
  };

  const voice = useVoiceDictation({
    textareaRef: otherBox,
    value: value.other,
    onValueChange: updateOther,
    disabled,
    maxLength: LIMITS.other,
    onBeforeStart: () => {
      beforeDictationRef.current = {
        optionIds: [...valueRef.current.optionIds],
        other: valueRef.current.other,
      };
    },
    onCancel: () => {
      const snapshot = beforeDictationRef.current;
      beforeDictationRef.current = null;
      if (!snapshot) return;
      if (multiple) {
        // Keep any checkbox toggles the user made while dictating.
        onChange({ optionIds: valueRef.current.optionIds, other: snapshot.other });
      } else {
        onChange(snapshot);
      }
    },
  });

  const choose = (optionId: string) => {
    if (!multiple) {
      voice.discard();
      beforeDictationRef.current = null;
      onChange({ optionIds: [optionId], other: '' });
      return;
    }
    onChange({
      ...value,
      optionIds: value.optionIds.includes(optionId)
        ? value.optionIds.filter((id) => id !== optionId)
        : [...value.optionIds, optionId],
    });
  };

  useLayoutEffect(() => {
    const box = otherBox.current;
    if (box) {
      box.style.height = 'auto';
      if (box.scrollHeight) {
        box.style.height = `${box.scrollHeight}px`;
      }
    }
  }, [value.other]);
  return (
    <fieldset
      disabled={disabled}
      className="flex flex-col gap-[20px] bg-newBgColorInner rounded-[16px] p-[20px] sm:p-[28px] border border-newTextColor/15 min-w-0 max-sm:p-0 max-sm:border-0 max-sm:bg-transparent"
    >
      <legend className="sr-only">{question.text}</legend>
      <div className="flex flex-col gap-[6px]">
        <div
          aria-hidden="true"
          dir="auto"
          className="font-[700] text-[20px] sm:text-[22px] leading-[1.35] break-words"
        >
          {question.text}
        </div>
        {multiple && (
          <div className="text-newTextColor/60 text-[15px]">
            {t('plan_choose_all', 'Choose all that apply')}
          </div>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-[10px] sm:gap-[16px]">
        {question.options.map((option) => {
          const selected = value.optionIds.includes(option.id);
          return (
            <label
              key={option.id}
              className={clsx(
                'flex items-center gap-[16px] cursor-pointer rounded-[14px] border-2 px-[14px] sm:px-[20px] py-[16px] min-h-[72px] text-[17px] leading-[1.4] transition duration-150 motion-reduce:transition-none active:scale-[0.99]',
                selected
                  ? 'border-btnPrimary bg-btnPrimary/15 font-[600] shadow-[0_8px_24px_color-mix(in_srgb,var(--new-btn-primary)_28%,transparent)]'
                  : 'border-newTextColor/10 bg-newTextColor/[0.04] hover:bg-newTextColor/[0.07] hover:border-btnPrimary/50 hover:-translate-y-px'
              )}
            >
              <input
                type={multiple ? 'checkbox' : 'radio'}
                name={question.id}
                checked={selected}
                onChange={() => choose(option.id)}
                className="peer sr-only"
              />
              <span
                aria-hidden="true"
                className={clsx(
                  'shrink-0 flex items-center justify-center h-[28px] w-[28px] border-2 transition duration-150 motion-reduce:transition-none peer-focus-visible:ring-2 peer-focus-visible:ring-btnPrimary peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-newBgColorInner',
                  multiple ? 'rounded-[8px]' : 'rounded-full',
                  selected
                    ? 'bg-btnPrimary border-btnPrimary text-white'
                    : 'border-newTextColor/30 text-transparent'
                )}
              >
                <svg
                  viewBox="0 0 16 16"
                  className={clsx(
                    'h-[16px] w-[16px] transition duration-150 motion-reduce:transition-none',
                    selected ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
                  )}
                  fill="none"
                >
                  <path
                    d="M3.5 8.5l3 3 6-7"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <span dir="auto" className="flex-1 break-words">
                {option.label}
              </span>
              {recommended.includes(option.id) && (
                <span className="text-[12px] font-[600] whitespace-nowrap rounded-full bg-btnPrimary/25 px-[10px] py-[4px]">
                  {t('plan_recommended', 'Recommended')}
                </span>
              )}
            </label>
          );
        })}
        <div className="flex flex-col gap-[6px]">
          <div
            data-voice-state={voice.state}
            onClick={(event) => {
              if ((event.target as HTMLElement).closest('button, textarea')) {
                return;
              }
              otherBox.current?.focus();
            }}
            className={clsx(
              'flex items-center gap-[8px] sm:gap-[10px] rounded-[14px] border-2 px-[10px] sm:px-[14px] min-h-[60px] sm:min-h-[64px] text-[17px] cursor-text transition duration-150 motion-reduce:transition-none focus-within:border-btnPrimary focus-within:shadow-[0_0_0_4px_color-mix(in_srgb,var(--new-btn-primary)_25%,transparent)]',
              voice.state !== 'idle' && 'flex-wrap sm:flex-nowrap',
              voice.state !== 'idle' || otherSelected
                ? 'border-btnPrimary'
                : 'border-newTextColor/10 hover:border-btnPrimary/50',
              otherSelected
                ? 'bg-btnPrimary/15'
                : 'bg-newTextColor/[0.04] hover:bg-newTextColor/[0.07]'
            )}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className={clsx(
                'shrink-0 h-[20px] w-[20px]',
                otherSelected ? 'text-brandText' : 'text-newTextColor/50'
              )}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4L16.5 3.5z" />
            </svg>
            <textarea
              ref={otherBox}
              rows={1}
              dir="auto"
              data-testid={otherTestId}
              value={value.other}
              maxLength={LIMITS.other}
              placeholder={t('plan_other', 'Other')}
              aria-label={t('plan_other', 'Other')}
              onChange={(event) => {
                voice.handleInput();
                updateOther(event.target.value);
              }}
              className="flex-1 min-w-0 resize-none overflow-hidden bg-transparent py-[12px] text-[17px] leading-[1.4] text-newTextColor placeholder:text-newTextColor/50 outline-none"
            />
            {voice.supported && !disabled && (
              <PlanVoiceControls
                voice={voice}
                variant="compact"
                testId={otherTestId}
                className={clsx(
                  voice.state !== 'idle' && 'w-full justify-end pb-[8px] sm:w-auto sm:pb-0'
                )}
              />
            )}
          </div>
          {voice.error && (
            <div
              role="alert"
              data-testid={`${otherTestId}-voice-error`}
              className="text-[12px] text-red-400"
            >
              {voice.error}
            </div>
          )}
          <div className="sr-only" aria-live="polite">
            {voice.state === 'listening' ? t('plan_voice_listening', 'Listening') : ''}
          </div>
        </div>
      </div>
    </fieldset>
  );
};
