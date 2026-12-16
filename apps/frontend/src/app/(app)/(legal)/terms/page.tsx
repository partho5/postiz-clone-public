// Legal pages: the public Terms of Service page.
import type { Metadata } from 'next';
import {
  PRODUCT_CONTACT_EMAIL,
  PRODUCT_NAME,
  PRODUCT_OPERATOR,
} from '@gitroom/helpers/brand/brand.identity';

export const metadata: Metadata = {
  title: `${PRODUCT_NAME} Terms of Service`,
  description: '',
};

// Renders the terms: who runs the service, how to reach them, the video and posting rules and the no-refund rule.
export default function TermsPage() {
  return (
    <>
      <h1 className="text-[28px] font-semibold">Terms of Service</h1>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Who runs the service</h2>
        <p>
          {PRODUCT_NAME} is run by {PRODUCT_OPERATOR}. You can reach the operator
          at{' '}
          <a className="underline" href={`mailto:${PRODUCT_CONTACT_EMAIL}`}>
            {PRODUCT_CONTACT_EMAIL}
          </a>
          .
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">The service</h2>
        <p>
          {PRODUCT_NAME} lets you connect social media channels, schedule and
          publish posts to them, organise channels into brands under one
          account, and use AI tools for text, images and video. By creating an
          account or using the service you agree to these terms.
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Videos and posting</h2>
        <p>
          AI editing uses videos from your balance. How much of a video an edit
          uses is shown in the app before you confirm it. If you do not have
          enough, the edit is refused and nothing is charged. Your plan states
          how many accounts you can connect and how many posts you can publish a
          day.
        </p>
        <ul className="list-disc ps-[24px] flex flex-col gap-[4px]">
          <li>
            Videos that come with a plan, and videos bought separately, can be
            used until the date shown with them in your balance.
          </li>
          <li>A failed edit is given back to your balance.</li>
          <li>
            You can cancel a plan at any time. It runs to the end of the period
            you paid for, and every video you have stays usable until its date.
          </li>
        </ul>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Payments and refunds</h2>
        <p>
          Payments are taken by PayPal. Nothing is sold in the mobile app: plans
          and videos are bought on the website. There are no cash refunds. A
          video that was already used for a finished edit is not returned.
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Your content and channels</h2>
        <p>
          You are responsible for the content you publish and for following the
          rules of each social platform you connect. You keep ownership of your
          content. Posts are published to your channels with the access you grant
          when you connect them, and you can disconnect a channel at any time.
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Ending your account</h2>
        <p>
          You can delete your account at any time; see the data deletion page.
          The operator may suspend an account that breaks these terms or the
          rules of a connected platform.
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Contact</h2>
        <p>
          Questions about these terms:{' '}
          <a className="underline" href={`mailto:${PRODUCT_CONTACT_EMAIL}`}>
            {PRODUCT_CONTACT_EMAIL}
          </a>
          .
        </p>
      </section>
    </>
  );
}
