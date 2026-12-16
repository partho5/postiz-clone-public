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
import { LogoEyes } from './logo.eyes.component';
const ReturnUrlComponent = loadDynamic(() => import('./return.url.component'));

// The look of the side panel: the logo with its eyes, and soft ripples that spread from it like a stone in a pond
// (thick blurred rings, never thin lines). The logo is 140px and sits 88px from the top, so its centre is 158px down.
const SIDE_CSS = `
.nany-art { position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  background: radial-gradient(520px 420px at 50% 158px, rgba(55,182,254,.14), transparent 72%); }
.nany-ripple { position: absolute; left: 50%; top: 158px; width: 1200px; height: 1200px; margin: -600px 0 0 -600px;
  border-radius: 50%; border: 10px solid rgba(55,182,254,.30); filter: blur(7px); opacity: 0; transform: scale(.12);
  animation: nany-ripple 12s cubic-bezier(.2,.5,.3,1) infinite; }
.nany-r2 { animation-delay: 3s; } .nany-r3 { animation-delay: 6s; } .nany-r4 { animation-delay: 9s; }
@keyframes nany-ripple { 0% { transform: scale(.12); opacity: 0; } 8% { opacity: .9; } 100% { transform: scale(1.1); opacity: 0; } }
.nany-logo { position: relative; width: 140px; height: 140px; cursor: pointer;
  transition: transform .35s cubic-bezier(.3,1.7,.5,1); }
.nany-logo.happy { transform: rotate(-5deg) scale(1.07); }
.nany-logo img, .nany-logo svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.nany-lid { transform-box: fill-box; transform-origin: 50% 0; transform: scaleY(0); animation: nany-wake .7s .25s ease-out backwards; }
@keyframes nany-wake { 0% { transform: scaleY(1); } 100% { transform: scaleY(0); } }
.nany-logo.blink .nany-lid { animation: nany-blink .2s ease-in-out; }
@keyframes nany-blink { 0% { transform: scaleY(0); } 50% { transform: scaleY(1); } 100% { transform: scaleY(0); } }
@media (prefers-reduced-motion: reduce) {
  .nany-ripple { animation: none; opacity: .5; }
  .nany-r1 { transform: scale(.22); } .nany-r2 { transform: scale(.4); opacity: .35; }
  .nany-r3 { transform: scale(.6); opacity: .22; } .nany-r4 { transform: scale(.85); opacity: .12; }
  .nany-lid { animation: none; }
}`;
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
      <div className="bg-newBgColor flex flex-1 p-[12px] gap-[12px] min-h-screen w-screen text-newTextColor">
        {/*<style>{`html, body {overflow-x: hidden;}`}</style>*/}
        <ReturnUrlComponent />
        <div data-auth-form className="flex flex-col py-[40px] px-[20px] flex-1 lg:w-[600px] lg:flex-none rounded-[12px] text-newTextColor p-[12px] bg-newBgColorInner">
          <div className="w-full max-w-[440px] mx-auto justify-center gap-[20px] h-full flex flex-col text-newTextColor">
            <LogoTextComponent />
            <div className="flex">{children}</div>
          </div>
        </div>
        <div className="relative overflow-hidden rounded-[12px] bg-newBgColorInner flex-1 pt-[88px] px-[20px] pb-[40px] hidden lg:flex flex-col items-center">
          <style>{SIDE_CSS}</style>
          <div className="nany-art" aria-hidden="true">
            <div className="nany-ripple nany-r1" />
            <div className="nany-ripple nany-r2" />
            <div className="nany-ripple nany-r3" />
            <div className="nany-ripple nany-r4" />
          </div>
          <div className="relative z-[1] flex flex-col items-center gap-[20px] text-center text-[36px]">
            <LogoEyes src={PRODUCT_LOGO_PATH} alt={PRODUCT_NAME} />
            {PRODUCT_NAME}
          </div>
          <div className="relative z-[1] w-full max-w-[480px] mt-[64px] flex flex-col gap-[28px]">
            <p className="text-[24px] text-newTextColor/55 leading-[1.4]">
              {t(
                'auth_side_problem',
                'Other scheduling tools let you schedule posts. But building your brand with them is your job.'
              )}
            </p>
            <div className="h-[1px] w-[64px] bg-newTextColor/25" />
            <div className="flex flex-col gap-[12px]">
              <p className="text-[32px] font-semibold leading-[1.2] text-[#0369a1] dark:text-[#37b6fe]">
                {t('auth_side_promise', 'Nany Social takes that job.')}
              </p>
              <p className="text-[20px] text-newTextColor/80 leading-[1.5]">
                {t(
                  'auth_side_how',
                  'It gives you what actually builds a brand on social media. Especially through its Face Branding mobile app.'
                )}
              </p>
            </div>
            {/* "Every platform is crowded." section: HIDDEN for now, not removed (owner, 2026-12-09). Remove the
                `hidden` classes on the line and the box to show it again. */}
            <hr className="hidden w-full border-0 border-t border-newTextColor/15 m-0" />
            <div className="hidden flex flex-col gap-[8px] rounded-[12px] border-l-[4px] border-[#f5b13d] bg-[#f5b13d]/10 px-[20px] py-[18px]">
              <p className="text-[24px] font-semibold leading-[1.3]">
                {t('auth_side_crowded', 'Every platform is crowded.')}
              </p>
              <p className="text-[18px] text-newTextColor/85 leading-[1.5]">
                {t(
                  'auth_side_adds_up',
                  'But a little audience from each platform adds up - and that total keeps you ahead of your competitors.'
                )}
              </p>
            </div>
          </div>
        </div>
      </div>
    </MantineWrapper>
  );
}
