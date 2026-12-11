// Legal pages: the privacy policy of the Nany Social browser extension alone (the site's own is /privacy).
// It must stay true to the extension's code; change both together.
import type { Metadata } from 'next';
import {
  PRODUCT_CONTACT_EMAIL,
  PRODUCT_NAME,
  PRODUCT_OPERATOR,
} from '@gitroom/helpers/brand/brand.identity';

export const metadata: Metadata = {
  title: `${PRODUCT_NAME} Extension Privacy Policy`,
  description: `What the ${PRODUCT_NAME} browser extension reads, keeps and sends.`,
};

// Renders what the extension reads, keeps, does and never sends, and how to remove it all.
export default function ExtensionPrivacyPage() {
  return (
    <>
      <a
        href="/extension/social-connector"
        data-testid="extension-policy-back"
        className="underline w-fit"
      >
        ← About the extension
      </a>
      <h1 className="text-[28px] font-semibold">
        {PRODUCT_NAME} browser extension: Privacy Policy
      </h1>
      <p>Last updated: 10 December 2026</p>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">In short</h2>
        <p>
          The extension helps you get the keys (an ID and a Secret) of a
          developer app on a social platform. It works inside your own browser.{' '}
          <strong>
            It sends nothing to us: no keys, no page content, no usage records.
          </strong>{' '}
          It has no analytics and no advertising.
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">
          Who is responsible, and what this covers
        </h2>
        <p>
          The extension is published by {PRODUCT_OPERATOR}. Contact:{' '}
          <a className="underline" href={`mailto:${PRODUCT_CONTACT_EMAIL}`}>
            {PRODUCT_CONTACT_EMAIL}
          </a>
          . This policy covers the browser extension only. The {PRODUCT_NAME}{' '}
          website and service, including this web page, are covered by the{' '}
          <a className="underline" href="/privacy">
            {PRODUCT_NAME} Privacy Policy
          </a>
          .
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">
          What the extension reads, and why
        </h2>
        <ul className="list-disc ps-[24px] flex flex-col gap-[4px]">
          <li>
            <strong>Pages of the developer sites</strong>{' '}
            (developers.facebook.com, console.cloud.google.com,
            www.linkedin.com, developers.tiktok.com and console.x.com): text,
            buttons and form fields, to work out which step you are on,
            highlight the next button, and fill in fields. On LinkedIn the
            developer pages share their address with the rest of the site, so
            the extension is present on all www.linkedin.com pages; it is made
            to guide only the developer app steps.
          </li>
          <li>
            <strong>What happens on those pages</strong>: which labelled fields
            were edited, which buttons were pressed and when something was
            copied, so the guide knows whether a step is done. The values you
            type are not recorded by this, and these notes are gone when the
            page is closed or reloaded.
          </li>
          <li>
            <strong>The address of the tab you are looking at</strong>, while
            the side panel is open, and only on the sites listed here and on
            their sign-in pages (www.facebook.com, accounts.google.com,
            www.tiktok.com and x.com), to tell you where to go next. No browsing
            history is kept.
          </li>
          <li>
            <strong>Your app’s ID and Secret</strong>, when the platform shows
            them, or when you paste them into the side panel.
          </li>
        </ul>
        <p>
          The extension never reads, stores or types your account password. You
          sign in yourself.
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">What is kept, and where</h2>
        <ul className="list-disc ps-[24px] flex flex-col gap-[4px]">
          <li>
            <strong>IDs and Secrets</strong>: in the extension’s own storage on
            your computer, encrypted (AES-256), which web pages cannot read.
            They expire after 7 days and are removed the next time the extension
            runs. The key that opens them is kept in the same browser profile,
            so anyone who controls your browser profile can still get them.
          </li>
          <li>
            <strong>Your agreement</strong> to the notice shown the first time.
          </li>
          <li>
            <strong>Progress notes</strong> in the browser storage of the
            developer site itself, such as the name of the project the guide
            just created or that you skipped a step. They never contain a Secret
            or a password.
          </li>
        </ul>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">
          What the extension does on your behalf
        </h2>
        <p>
          On the developer pages it clicks buttons and fills in fields: an app
          name, the permissions needed to post, {PRODUCT_NAME}’s connection
          addresses and website, privacy and terms links, and on some platforms
          the {PRODUCT_NAME} logo. Where you have ticked (or left ticked) the
          box to accept a platform’s terms, it also accepts them while creating
          the app. You can switch “Click for me” off and do every step yourself.
          Whatever is entered on a platform is handled by that platform under
          its own terms and privacy policy.
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Sharing</h2>
        <p>
          The extension does not send, sell or share your data. Your keys leave
          your computer only if you copy them somewhere yourself. If you enter
          them into the {PRODUCT_NAME} service, its privacy policy applies from
          then on.
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">
          Chrome Web Store User Data Policy
        </h2>
        <p>
          The use of information received by this extension adheres to the{' '}
          <a
            className="underline"
            href="https://developer.chrome.com/docs/webstore/program-policies/policies"
          >
            Chrome Web Store User Data Policy
          </a>
          , including the Limited Use requirements. The information is used only
          to provide the guide described above. It is not transferred to others,
          not used for advertising or to judge creditworthiness, and not read by
          any person on our side, because we never receive it.
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Your choices</h2>
        <ul className="list-disc ps-[24px] flex flex-col gap-[4px]">
          <li>“Delete from this computer” removes a platform’s saved keys.</li>
          <li>
            Removing the extension deletes everything it keeps in its own
            storage.
          </li>
          <li>
            Clearing a developer site’s data in your browser removes the
            progress notes.
          </li>
        </ul>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Changes</h2>
        <p>
          If what the extension handles changes, this page and its date are
          updated, and the extension tells you before you go on.
        </p>
      </section>
    </>
  );
}
