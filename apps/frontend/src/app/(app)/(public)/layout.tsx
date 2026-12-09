// Public pages: the shared header and wide column of the pricing and documentation pages.
import { ReactNode } from 'react';
import {
  PRODUCT_LOGO_PATH,
  PRODUCT_NAME,
} from '@gitroom/helpers/brand/brand.identity';
import { PublicNav } from '@gitroom/frontend/components/site/pricing/public.nav';

// Wraps a public page under the product name and links to its sister pages; needs no session.
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="bg-newBgColor min-h-screen text-newTextColor">
      <div className="max-w-[1120px] mx-auto px-[20px] py-[32px] flex flex-col gap-[40px]">
        <header className="flex flex-wrap items-center justify-between gap-[16px]">
          <a href="/" className="flex items-center gap-[12px] w-fit">
            <img
              src={PRODUCT_LOGO_PATH}
              alt={PRODUCT_NAME}
              width={36}
              height={36}
              className="rounded-[8px]"
            />
            <span className="text-[18px] font-semibold">{PRODUCT_NAME}</span>
          </a>
          <PublicNav />
        </header>
        <main className="flex flex-col gap-[24px]">{children}</main>
      </div>
    </div>
  );
}
