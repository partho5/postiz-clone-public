'use client';

// Public pages: the pricing page. Two tabs, "Edit and post for me" and "I only need posting", with one card
// per plan: the plan's name, the big number, the price and the benefits. Every number and plan name is
// the server's (GET /pricing); the page's own words hold none.
import React, { FC, useMemo, useState } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  PricingPlanView,
  usePricing,
} from '@gitroom/frontend/components/site/pricing/use.pricing';

type Tab = 'edit' | 'post';

// A big number or word longer than this many characters is set smaller, so "Unlimited" fits the card.
const SHORT_BIG = 3;

// The rows of a tab's cards in one order for every card, so the cards compare side by side: a line a plan
// has sits where the earlier plans put it, and a plan that lacks a line leaves that row blank.
export const alignRows = (plans: PricingPlanView[]): string[] => {
  const rows: string[] = [];
  for (const plan of plans) {
    let at = 0;
    for (const line of plan.benefits) {
      const found = rows.indexOf(line);
      if (found === -1) {
        rows.splice(at, 0, line);
        at += 1;
      } else {
        at = found + 1;
      }
    }
  }
  return rows;
};

// Where a card's button leads: a person with no plan signs up; a paid plan opens the billing page on it
// (a signed-out visitor is sent to sign in first and comes back to it).
export const planHref = (plan: PricingPlanView) =>
  plan.kind === 'free' ? '/auth' : `/billing?tier=${plan.key}`;

const Check: FC = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 18 18"
    aria-hidden="true"
    className="flex-none mt-[2px]"
  >
    <circle cx="9" cy="9" r="9" fill="#4ade80" />
    <path d="M5 9.3l2.7 2.7L13 6.6" stroke="#14301e" strokeWidth="2" fill="none" />
  </svg>
);

// One plan's card.
const PlanCard: FC<{
  plan: PricingPlanView;
  rows: string[];
  note?: string;
}> = ({ plan, rows, note }) => {
  const t = useT();
  const has = new Set(plan.benefits);
  return (
    <div
      data-testid={`pricing-plan-${plan.key}`}
      data-recommended={plan.recommended ? 'true' : 'false'}
      className={clsx(
        'flex flex-col gap-[8px] rounded-[16px] p-[16px] bg-newBgColorInner border-2',
        plan.recommended ? 'border-btnPrimary' : 'border-newTableBorder'
      )}
    >
      <div className="min-h-[24px] flex justify-center">
        {plan.recommended && (
          <span
            data-testid={`pricing-plan-${plan.key}-recommended`}
            className="text-[12px] font-semibold text-btnPrimary"
          >
            {t('pricing_recommended', 'Recommended')}
          </span>
        )}
      </div>
      <h3
        data-testid={`pricing-plan-${plan.key}-name`}
        className="text-[20px] font-semibold rounded-[10px] bg-newTextColor text-newBgColor min-h-[58px] p-[6px] flex items-center justify-center text-center"
      >
        {plan.name}
      </h3>
      <div className="flex flex-col items-center text-center pt-[10px]">
        <div
          data-testid={`pricing-plan-${plan.key}-big`}
          className={clsx(
            'font-bold leading-[1.1] min-h-[72px] flex items-center justify-center',
            [...plan.big].length > SHORT_BIG ? 'text-[36px]' : 'text-[64px]'
          )}
        >
          {plan.big}
        </div>
        <div className="text-[17px] font-semibold">{plan.unit}</div>
      </div>
      <div
        data-testid={`pricing-plan-${plan.key}-price`}
        className="text-center text-[17px] pt-[4px] pb-[14px] border-b border-newTableBorder"
      >
        {plan.priceText}
      </div>
      <ul className="flex flex-col gap-[10px] py-[6px]">
        {rows.map((line) => (
          <li
            key={line}
            data-has={has.has(line) ? 'true' : 'false'}
            aria-hidden={has.has(line) ? undefined : true}
            className={clsx(
              'flex gap-[8px] items-start text-[14px] leading-[1.4]',
              !has.has(line) && 'invisible'
            )}
          >
            <Check />
            <span>{line}</span>
          </li>
        ))}
      </ul>
      {!!note && (
        <p
          data-testid="pricing-teams-note"
          className="text-center text-[14px] text-textItemBlur"
        >
          {note}
        </p>
      )}
      <a
        href={planHref(plan)}
        data-testid={`pricing-plan-${plan.key}-start`}
        className={clsx(
          'mt-auto min-h-[46px] rounded-[10px] font-semibold flex items-center justify-center border border-btnPrimary',
          plan.recommended
            ? 'bg-btnPrimary text-white'
            : 'bg-transparent text-newTextColor'
        )}
      >
        {plan.kind === 'free'
          ? t('pricing_start_free', 'Start free')
          : t('pricing_start', 'Start')}
      </a>
    </div>
  );
};

// Renders the pricing page from the server's pricing file; no amount, count or plan name is written here.
export const PricingPage: FC = () => {
  const t = useT();
  const { data, error } = usePricing();
  const [tab, setTab] = useState<Tab>('edit');

  const editPlans = useMemo(
    () => (data?.plans || []).filter((plan) => plan.kind === 'edit'),
    [data]
  );
  const postPlans = useMemo(
    () => (data?.plans || []).filter((plan) => plan.kind !== 'edit'),
    [data]
  );
  const shown = tab === 'edit' ? editPlans : postPlans;
  const rows = useMemo(() => alignRows(shown), [shown]);
  const lastEdit = editPlans[editPlans.length - 1];

  return (
    <section className="flex flex-col gap-[26px] items-center">
      <h1 className="text-[34px] font-semibold text-center">
        {t('pricing_title', 'How often do you want to show up?')}
      </h1>
      <div
        role="tablist"
        className="flex flex-wrap justify-center gap-[6px] bg-newBgColorInner p-[6px] rounded-[14px]"
      >
        {(['edit', 'post'] as Tab[]).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            data-testid={`pricing-tab-${id}`}
            onClick={() => setTab(id)}
            className={clsx(
              'min-h-[44px] px-[20px] rounded-[10px] text-[15px] cursor-pointer',
              tab === id
                ? 'bg-btnPrimary text-white font-semibold'
                : 'bg-transparent text-newTextColor'
            )}
          >
            {id === 'edit'
              ? t('pricing_tab_edit', 'Edit and post for me')
              : t('pricing_tab_post', 'I only need posting')}
          </button>
        ))}
      </div>
      {error && (
        <p data-testid="pricing-error" className="text-textItemBlur">
          {t('pricing_unavailable', 'The prices cannot be shown right now.')}
        </p>
      )}
      {!data && !error && (
        <p data-testid="pricing-loading" className="text-textItemBlur">
          {t('pricing_loading', 'Loading')}
        </p>
      )}
      {!!data && (
        <>
          <div
            data-testid={`pricing-grid-${tab}`}
            className={clsx(
              'grid gap-[14px] w-full',
              tab === 'edit'
                ? 'grid-cols-[repeat(auto-fit,minmax(200px,1fr))]'
                : 'grid-cols-[repeat(auto-fit,minmax(230px,1fr))]'
            )}
          >
            {shown.map((plan) => (
              <PlanCard
                key={plan.key}
                plan={plan}
                rows={rows}
                note={
                  tab === 'edit' && plan.key === lastEdit?.key
                    ? data.teamsNote
                    : undefined
                }
              />
            ))}
          </div>
          <p
            data-testid="pricing-footer"
            className="text-center text-textItemBlur"
          >
            {t('pricing_cancel', 'Cancel any time.')} {data.singleVideoText}
          </p>
        </>
      )}
    </section>
  );
};
