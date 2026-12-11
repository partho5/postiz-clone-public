// Public pages: the home page of the Nany Social browser extension, linked from its Chrome Web Store listing.
import type { Metadata } from 'next';
import {
  PRODUCT_CONTACT_EMAIL,
  PRODUCT_NAME,
} from '@gitroom/helpers/brand/brand.identity';

// Placeholder video (Blender's "Big Buck Bunny"): put the id of the extension's own video here.
const VIDEO_ID = 'aqz-KE-bpKQ';

// The Chrome Web Store address of the extension; while empty, the page says it is not listed yet.
const STORE_URL: string = '';

const POLICY_PATH = '/extension/social-connector/privacy-policy';

export const metadata: Metadata = {
  title: `${PRODUCT_NAME} browser extension`,
  description: `A side panel guide that helps you get the keys ${PRODUCT_NAME} needs to post to your social accounts.`,
};

const STEPS = [
  'Install the extension, click its icon, and choose a platform.',
  'Follow the side panel. It highlights the next button on the platform’s own page, and does the steps that need no decision.',
  `Copy the two keys it shows at the end into ${PRODUCT_NAME}.`,
];

const DOES = [
  'Guides you through creating a developer app on Facebook, Threads, YouTube (Google Cloud), LinkedIn, X and TikTok. Instagram uses the Facebook app.',
  'Clicks and types for you where there is nothing to decide. You can turn this off.',
  `Enters the addresses that connect your app to ${PRODUCT_NAME}, and chooses the permissions needed to post.`,
  'Keeps your two keys, encrypted, on your computer for 7 days, with a button to delete them sooner.',
];

const DOES_NOT = [
  'It does not sign you in, and never reads or types your account password.',
  'It does not post, like, comment or message for you.',
  'It does not send your keys or anything else to us.',
  'It does not get an app approved by a platform, and cannot remove a platform’s own limits or prices. X charges for each post.',
];

// A card of the page: a heading over its content.
const CARD =
  'flex flex-col gap-[20px] rounded-[20px] border border-newTableBorder bg-newBgColorInner p-[32px]';
const HEADING = 'text-[28px] leading-[36px] font-semibold';

// One list of what the extension does, or does not do, each line under its mark.
const Facts = ({
  title,
  items,
  mark,
  markClass,
}: {
  title: string;
  items: string[];
  mark: string;
  markClass: string;
}) => (
  <section className={CARD}>
    <h2 className="text-[24px] leading-[32px] font-semibold">{title}</h2>
    <ul className="flex flex-col gap-[16px]">
      {items.map((item) => (
        <li key={item} className="flex gap-[12px]">
          <span aria-hidden="true" className={`font-bold ${markClass}`}>
            {mark}
          </span>
          <span>{item}</span>
        </li>
      ))}
    </ul>
  </section>
);

// Renders the video, how the extension is used, and plainly what it does and does not do.
export default function ExtensionHomePage() {
  return (
    <div className="w-full flex flex-col gap-[56px] text-[18px] leading-[28px]">
      <section className="flex flex-col items-center gap-[24px] text-center">
        <h1
          className="max-w-[760px] text-[36px] leading-[44px] sm:text-[52px] sm:leading-[60px] font-bold"
          data-testid="extension-title"
        >
          Get your social media keys, <span className="text-[#22d3ee]">step by step</span>
        </h1>
        <p className="max-w-[720px] text-[20px] leading-[32px]">
          The {PRODUCT_NAME} browser extension helps you create the developer
          app each platform asks for, and brings you the two keys {PRODUCT_NAME}{' '}
          needs to post for you. No searching for the right button.
        </p>
        {STORE_URL ? (
          <a
            href={STORE_URL}
            data-testid="extension-install"
            className="w-fit bg-[#22d3ee] text-[#031417] text-[19px] font-semibold px-[32px] py-[14px] rounded-[12px]"
          >
            Add to Chrome
          </a>
        ) : (
          <p
            data-testid="extension-not-listed"
            className="w-fit rounded-full border border-[#22d3ee] px-[24px] py-[10px] font-semibold"
          >
            Coming soon to the Chrome Web Store.
          </p>
        )}
      </section>
      <iframe
        data-testid="extension-video"
        className="w-full aspect-video rounded-[20px] border border-newTableBorder shadow-[0_24px_80px_-32px_rgba(34,211,238,0.45)]"
        src={`https://www.youtube-nocookie.com/embed/${VIDEO_ID}`}
        title={`${PRODUCT_NAME} extension video`}
        allow="encrypted-media; picture-in-picture; fullscreen"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
      <section className="flex flex-col gap-[24px]">
        <h2 className={`${HEADING} text-center`}>How it works</h2>
        <ol className="grid gap-[16px] md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step} className={`${CARD} text-[20px] leading-[32px]`}>
              <span className="flex size-[44px] items-center justify-center rounded-full bg-[#22d3ee] text-[20px] font-bold text-[#031417]">
                {index + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
        <p className="text-center">
          You sign in to each platform yourself, and you stay in charge of
          accepting its terms: where the extension can tick a terms box for you,
          the choice is shown in the side panel and you can untick it.
        </p>
      </section>
      <div className="grid gap-[16px] md:grid-cols-2">
        <Facts title="What it does" items={DOES} mark="✓" markClass="text-[#22d3ee]" />
        <Facts title="What it does not do" items={DOES_NOT} mark="✕" markClass="text-textItemBlur" />
      </div>
      <section className={`${CARD} items-center text-center`}>
        <h2 className={HEADING}>Help and privacy</h2>
        <p>
          Questions or problems:{' '}
          <a className="underline" href={`mailto:${PRODUCT_CONTACT_EMAIL}`}>
            {PRODUCT_CONTACT_EMAIL}
          </a>
          . What the extension reads and keeps is described in its{' '}
          <a
            className="underline"
            href={POLICY_PATH}
            data-testid="extension-policy-link"
          >
            privacy policy
          </a>
          .
        </p>
        <p className="text-[15px] leading-[22px] text-textItemBlur">
          Not affiliated with, or endorsed by, Meta, Google, LinkedIn, X or
          TikTok. Their names and marks belong to them.
        </p>
      </section>
    </div>
  );
}
