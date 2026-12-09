'use client';

// Public pages: the links between the pricing page, the documentation page and the sign-in page.
import React, { FC } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

// Renders the three links as plain anchors, so the pages open outside any workspace.
export const PublicNav: FC = () => {
  const t = useT();
  return (
    <nav className="flex items-center gap-[20px] text-[15px]" aria-label="Site">
      <a
        href="/pricing"
        data-testid="public-nav-pricing"
        className="hover:underline"
      >
        {t('public_nav_pricing', 'Prices')}
      </a>
      <a
        href="/documentation"
        data-testid="public-nav-documentation"
        className="hover:underline"
      >
        {t('public_nav_documentation', 'How videos are counted')}
      </a>
      <a
        href="/auth"
        data-testid="public-nav-start"
        className="bg-btnPrimary text-white font-semibold px-[18px] py-[8px] rounded-[10px]"
      >
        {t('public_nav_start', 'Start free')}
      </a>
    </nav>
  );
};
