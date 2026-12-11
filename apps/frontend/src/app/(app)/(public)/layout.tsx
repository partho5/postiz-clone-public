// Public pages: the header and column of the browser extension's home page. Nothing here is about the rest of
// the service: the one menu link is the extension's own privacy policy.
import { ReactNode } from 'react';
import {
  PRODUCT_LOGO_PATH,
  PRODUCT_NAME,
} from '@gitroom/helpers/brand/brand.identity';

// Wraps the page under the extension's name; needs no session.
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="bg-newBgColor min-h-screen text-newTextColor">
      <div className="max-w-[1000px] mx-auto px-[20px] py-[24px] flex flex-col gap-[48px]">
        <header className="flex flex-wrap items-center justify-between gap-[16px] border-b border-newTableBorder pb-[20px]">
          <a
            href="/extension/social-connector"
            className="flex items-center gap-[12px] w-fit"
          >
            <img
              src={PRODUCT_LOGO_PATH}
              alt={PRODUCT_NAME}
              width={40}
              height={40}
              className="rounded-[10px]"
            />
            <span className="text-[20px] font-semibold">
              {PRODUCT_NAME} Extension
            </span>
          </a>
          <nav aria-label="Extension" className="text-[17px]">
            <a
              href="/extension/social-connector/privacy-policy"
              data-testid="extension-nav-privacy"
              className="hover:text-[#22d3ee]"
            >
              Privacy Policy
            </a>
          </nav>
        </header>
        <main className="flex flex-col pb-[40px]">{children}</main>
      </div>
    </div>
  );
}
