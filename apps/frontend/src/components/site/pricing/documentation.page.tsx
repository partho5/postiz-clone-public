'use client';

// Public pages: the documentation page "How videos are counted". The sentences that hold a number come
// from the server (GET /pricing); the page's own words hold none.
import React, { FC, ReactNode } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { usePricing } from '@gitroom/frontend/components/site/pricing/use.pricing';

// One block of the page: a heading over one or more sentences.
const Section: FC<{ id: string; title: string; children: ReactNode }> = ({
  id,
  title,
  children,
}) => (
  <section data-testid={`docs-${id}`} className="flex flex-col gap-[8px]">
    <h2 className="text-[20px] font-semibold">{title}</h2>
    <div className="flex flex-col gap-[8px] text-[15px] leading-[24px]">
      {children}
    </div>
  </section>
);

// Renders how videos are counted, kept, given back, cancelled and repriced.
export const DocumentationPage: FC = () => {
  const t = useT();
  const { data, error } = usePricing();

  return (
    <article className="flex flex-col gap-[28px] max-w-[760px]">
      <h1 className="text-[28px] font-semibold">
        {t('docs_title', 'How videos are counted')}
      </h1>
      {error && (
        <p data-testid="docs-error" className="text-textItemBlur">
          {t('docs_unavailable', 'This page cannot be shown right now.')}
        </p>
      )}
      {!data && !error && (
        <p data-testid="docs-loading" className="text-textItemBlur">
          {t('docs_loading', 'Loading')}
        </p>
      )}
      {!!data && (
        <>
          <Section id="levels" title={t('docs_levels_title', 'Levels')}>
            <p>
              {t(
                'docs_levels_intro',
                'Every plan and every balance counts in videos. How much one edit uses depends on the level you choose.'
              )}
            </p>
            <p data-testid="docs-levels-text">{data.docs.levelsText}</p>
          </Section>
          <Section id="length" title={t('docs_length_title', 'One video')}>
            <p data-testid="docs-length-text">{data.docs.lengthText}</p>
            <p>
              {t(
                'docs_length_shown',
                'You see how many videos a recording counts as before the edit starts.'
              )}
            </p>
          </Section>
          <Section id="keeping" title={t('docs_keeping_title', 'Keeping your videos')}>
            <p data-testid="docs-carry-over-text">{data.docs.carryOverText}</p>
            <p>
              {t(
                'docs_keeping_order',
                'The videos that expire soonest are used first.'
              )}
            </p>
            <p data-testid="docs-single-text">{data.docs.singleValidText}</p>
          </Section>
          <Section id="failed" title={t('docs_failed_title', 'When an edit fails')}>
            <p>
              {t(
                'docs_failed_text',
                'An edit that fails or that you cancel gives its videos back. Running the same level again on the same recording is free. Choosing another level counts as a new edit.'
              )}
            </p>
          </Section>
          <Section id="cancel" title={t('docs_cancel_title', 'Cancelling')}>
            <p>
              {t(
                'docs_cancel_text',
                'You can cancel any time. Your plan runs to the end of the paid month, and every video you have stays usable until its own date. Nothing is lost.'
              )}
            </p>
          </Section>
          <Section id="prices" title={t('docs_prices_title', 'When prices change')}>
            <p>
              {t(
                'docs_prices_text',
                'You pay the lower of the price you signed up at and the price today. A lower price reaches everyone. A higher price reaches only new sign-ups.'
              )}
            </p>
            <p>
              {t(
                'docs_prices_videos',
                'The same goes for the number of videos: you get the higher of the number you signed up for and the number today.'
              )}
            </p>
          </Section>
          <Section id="free" title={t('docs_free_title', 'Free')}>
            <p>
              {t(
                'docs_free_recording',
                'Recording, the face camera, slides, the video editor and every size are free, always.'
              )}
            </p>
            <p data-testid="docs-free-tools-text">{data.docs.freeToolsText}</p>
            <p data-testid="docs-free-edits-text">{data.docs.freeEditsText}</p>
          </Section>
        </>
      )}
      <p data-testid="docs-geo-attribution" className="text-[13px] text-textItemBlur">
        {t('docs_geo_attribution', 'The country of a connection is looked up with')}{' '}
        <a className="underline" href="https://db-ip.com">
          IP Geolocation by DB-IP
        </a>{' '}
        (
        <a className="underline" href="https://creativecommons.org/licenses/by/4.0/">
          CC BY 4.0
        </a>
        ).
      </p>
    </article>
  );
};
