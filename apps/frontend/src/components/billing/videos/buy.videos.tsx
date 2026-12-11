'use client';

// Buying videos (C5): a - / + picker, the server's sentence, and the per-video and total price from the
// server's quote, asked again on every count. The owner pays at PayPal and comes back to the billing page,
// which confirms the order.
import React, { FC, useEffect, useState } from 'react';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { usePricing } from '@gitroom/frontend/components/site/pricing/use.pricing';
import { useVideoQuote } from '@gitroom/frontend/components/billing/videos/use.video.quote';
import { useBillingPost } from '@gitroom/frontend/components/billing/use.billing.post';
import { rememberOrder } from '@gitroom/frontend/components/billing/order.trip';
import {
  dayText,
  formatPrice,
} from '@gitroom/frontend/components/billing/billing.format';

// The buy box of the billing page: the picker starts at the step of the kind the server quotes (an extra
// video on an edit plan, a single video otherwise) and moves by that step.
export const BuyVideos: FC = () => {
  const t = useT();
  const { data: pricing } = usePricing();
  const { post, busy, message } = useBillingPost();
  // null until the person moves the picker: the first quote then decides where it starts
  const [chosen, setChosen] = useState<number | null>(null);
  const extrasStep = pricing?.video.extrasStep;
  const requested = chosen ?? extrasStep;
  const { data: quote, error } = useVideoQuote(requested ?? null);

  // The first quote tells the kind: a single video starts at the single step, not the extras step.
  useEffect(() => {
    if (chosen === null && quote && pricing) {
      setChosen(
        quote.kind === 'single'
          ? pricing.video.singleStep
          : pricing.video.extrasStep
      );
    }
  }, [chosen, quote, pricing]);

  if (!pricing || requested === undefined) {
    return null;
  }

  const step =
    quote?.kind === 'single'
      ? pricing.video.singleStep
      : pricing.video.extrasStep;
  // the quote of the count on the picker; while another count is asked, the old one is not shown as its number
  const shown = quote && quote.count === requested ? quote : null;

  // Sends the owner to PayPal to pay for the quoted videos.
  const buy = async () => {
    const answer = await post('/videos/buy', { count: requested });
    if (answer?.approveUrl) {
      rememberOrder('videos');
      window.location.assign(answer.approveUrl);
    }
  };

  return (
    <div
      className="flex flex-col gap-[12px] bg-newBgColorInner rounded-[12px] p-[20px] border border-newTableBorder"
      data-testid="buy-videos"
    >
      <div className="text-[20px] font-[600]">
        {t('buy_videos', 'Buy videos')}
      </div>
      <div className="flex items-center gap-[16px]">
        <Button
          secondary={true}
          className="min-h-[44px] min-w-[44px] !px-0"
          disabled={requested - step < step}
          onClick={() => setChosen(requested - step)}
          data-testid="buy-videos-less"
          aria-label={t('fewer_videos', 'Fewer videos')}
        >
          −
        </Button>
        <div
          className="text-[28px] font-[600] min-w-[48px] text-center"
          data-testid="buy-videos-count"
        >
          {requested}
        </div>
        <Button
          secondary={true}
          className="min-h-[44px] min-w-[44px] !px-0"
          disabled={requested + step > pricing.video.buyMax}
          onClick={() => setChosen(requested + step)}
          data-testid="buy-videos-more"
          aria-label={t('more_videos', 'More videos')}
        >
          +
        </Button>
      </div>
      {shown && (
        <div className="flex flex-col gap-[6px]" data-testid="buy-videos-quote">
          <div data-testid="buy-videos-sentence">{shown.sentence}</div>
          <div className="text-textItemBlur" data-testid="buy-videos-unit">
            {t('price_per_video', '{{price}} a video', {
              price: formatPrice(shown.unitPriceCents, pricing.currency),
            })}
          </div>
          <div className="font-[600]" data-testid="buy-videos-total">
            {t('total_price', 'Total {{price}}', {
              price: formatPrice(shown.totalCents, pricing.currency),
            })}
          </div>
          <div className="text-textItemBlur" data-testid="buy-videos-valid">
            {t('usable_until', 'Usable until {{date}}', {
              date: dayText(shown.validUntil, { dateStyle: 'medium' }),
            })}
          </div>
        </div>
      )}
      {!shown && error?.code && error.message && (
        <div data-testid="buy-videos-refusal">{error.message}</div>
      )}
      {message && <div data-testid="buy-videos-message">{message}</div>}
      <Button
        loading={busy}
        disabled={!shown}
        onClick={buy}
        className="min-h-[44px] w-full sm:w-auto sm:self-start"
        data-testid="buy-videos-pay"
      >
        {t('pay_with_paypal', 'Pay with PayPal')}
      </Button>
    </div>
  );
};
