import { getT } from '@gitroom/react/translation/get.translation.service.backend';

export const dynamic = 'force-dynamic';
import { ReactNode } from 'react';
import loadDynamic from 'next/dynamic';
import {
  PRODUCT_LOGO_PATH,
  PRODUCT_NAME,
} from '@gitroom/helpers/brand/brand.identity';
import { LogoTextComponent } from '@gitroom/frontend/components/ui/logo-text.component';
import { MantineWrapper } from '@gitroom/react/helpers/mantine.wrapper';
import { Toaster } from '@gitroom/react/toaster/toaster';
const ReturnUrlComponent = loadDynamic(() => import('./return.url.component'));
// Wraps the sign-in pages: the form column with the logo, and a side panel showing the logo and product name.
export default async function AuthLayout({
  children,
}: {
  children: ReactNode;
}) {
  const t = await getT();

  return (
    <MantineWrapper>
      <Toaster />
      <div className="bg-[#0E0E0E] flex flex-1 p-[12px] gap-[12px] min-h-screen w-screen text-white">
        {/*<style>{`html, body {overflow-x: hidden;}`}</style>*/}
        <ReturnUrlComponent />
        <div className="flex flex-col py-[40px] px-[20px] flex-1 lg:w-[600px] lg:flex-none rounded-[12px] text-white p-[12px] bg-[#1A1919]">
          <div className="w-full max-w-[440px] mx-auto justify-center gap-[20px] h-full flex flex-col text-white">
            <LogoTextComponent />
            <div className="flex">{children}</div>
          </div>
        </div>
        <div className="flex-1 pt-[88px] px-[20px] hidden lg:flex flex-col items-center">
          <div className="flex flex-col items-center gap-[20px] text-center text-[36px]">
            <img
              src={PRODUCT_LOGO_PATH}
              alt={PRODUCT_NAME}
              width={120}
              height={120}
              className="rounded-[24px]"
            />
            {PRODUCT_NAME}
          </div>
          <div className="w-full max-w-[480px] mt-[64px] flex flex-col gap-[28px]">
            <p className="text-[24px] text-white/55 leading-[1.4]">
              {t(
                'auth_side_problem',
                'Other scheduling tools let you schedule posts. But building your brand with them is your job.'
              )}
            </p>
            <div className="h-[1px] w-[64px] bg-white/25" />
            <div className="flex flex-col gap-[12px]">
              <p className="text-[32px] font-semibold leading-[1.2]">
                {t('auth_side_promise', 'Nany Social takes that job.')}
              </p>
              <p className="text-[20px] text-white/80 leading-[1.5]">
                {t(
                  'auth_side_how',
                  'It gives you what actually builds a brand on social media. Especially through its Face Branding mobile app.'
                )}
              </p>
            </div>
          </div>
        </div>
      </div>
    </MantineWrapper>
  );
}
