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

// Renders the video, how the extension is used, and plainly what it does and does not do.
export default function ExtensionHomePage() {
  return (
    <div className="max-w-[760px] w-full mx-auto flex flex-col gap-[32px] text-[15px] leading-[24px]">
      <section className="flex flex-col gap-[12px]">
        <h1
          className="text-[32px] leading-[40px] font-semibold"
          data-testid="extension-title"
        >
          Get your social media keys, step by step
        </h1>
        <p>
          The {PRODUCT_NAME} browser extension helps you create the developer
          app each platform asks for, and brings you the two keys {PRODUCT_NAME}{' '}
          needs to post for you. No searching for the right button.
        </p>
        {STORE_URL ? (
          <a
            href={STORE_URL}
            data-testid="extension-install"
            className="w-fit bg-btnPrimary text-white font-semibold px-[20px] py-[10px] rounded-[10px]"
          >
            Add to Chrome
          </a>
        ) : (
          <p data-testid="extension-not-listed" className="font-semibold">
            Coming soon to the Chrome Web Store.
          </p>
        )}
      </section>
      <iframe
        data-testid="extension-video"
        className="w-full aspect-video rounded-[12px] border-0"
        src={`https://www.youtube-nocookie.com/embed/${VIDEO_ID}`}
        title={`${PRODUCT_NAME} extension video`}
        allow="encrypted-media; picture-in-picture; fullscreen"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">How it works</h2>
        <ol className="list-decimal ps-[24px] flex flex-col gap-[4px]">
          {STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p>
          You sign in to each platform yourself, and you stay in charge of
          accepting its terms: where the extension can tick a terms box for you,
          the choice is shown in the side panel and you can untick it.
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">What it does</h2>
        <ul className="list-disc ps-[24px] flex flex-col gap-[4px]">
          {DOES.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">What it does not do</h2>
        <ul className="list-disc ps-[24px] flex flex-col gap-[4px]">
          {DOES_NOT.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Help and privacy</h2>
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
        <p className="text-[13px] opacity-70">
          Not affiliated with, or endorsed by, Meta, Google, LinkedIn, X or
          TikTok. Their names and marks belong to them.
        </p>
      </section>
    </div>
  );
}
