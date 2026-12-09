// Legal pages: the public Privacy Policy page.
import type { Metadata } from 'next';
import {
  PRODUCT_CONTACT_EMAIL,
  PRODUCT_NAME,
  PRODUCT_OPERATOR,
} from '@gitroom/helpers/brand/brand.identity';

export const metadata: Metadata = {
  title: `${PRODUCT_NAME} Privacy Policy`,
  description: '',
};

// Renders the privacy policy: what is kept, who receives data, and how to reach the operator.
export default function PrivacyPage() {
  return (
    <>
      <h1 className="text-[28px] font-semibold">Privacy Policy</h1>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Who is responsible</h2>
        <p>
          {PRODUCT_NAME} is run by {PRODUCT_OPERATOR}, who decides how your data
          is used. Contact:{' '}
          <a className="underline" href={`mailto:${PRODUCT_CONTACT_EMAIL}`}>
            {PRODUCT_CONTACT_EMAIL}
          </a>
          .
        </p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">What is kept about you</h2>
        <ul className="list-disc ps-[24px] flex flex-col gap-[4px]">
          <li>
            Your email address, name and profile text, your picture, and the
            sign-in sessions of your devices.
          </li>
          <li>
            The IP address and browser string recorded when you sign up; they
            are also sent to Meta with the sign-up event when that analytics is
            enabled.
          </li>
          <li>
            What you do in the phone app, also before you sign in: the screens
            you open, the buttons you tap, the settings you change, how
            recordings, edits and posts end, errors and crashes, a device id,
            and the phone model, Android version, language and app version. When
            you are signed in, these records, and earlier ones from the same
            phone that no account has yet, are linked to your account, and your
            email address is stored in the phone&apos;s device record. Records
            are kept for 365 days. The newest 300 records of each phone, and its
            device record, are kept longer. When you delete your account, the
            records linked to it are deleted.
          </li>
          <li>
            With every sign-in, and every time the phone app uploads its
            activity, also before you sign in: the IP address the request came
            from, the country of that address and the app or browser string. The
            phone app also sends the device type, screen size and density, and
            time zone name. The IP address, country and app or browser string
            are emptied after 90 days; for a sign-in, 90 days after it was last
            used. The device type, screen size and density, and time zone name
            are emptied after 90 days without an upload from the phone. The
            country is looked up on our own server, without sending your address
            to anyone, with{' '}
            <a className="underline" href="https://db-ip.com">
              IP Geolocation by DB-IP
            </a>{' '}
            (
            <a
              className="underline"
              href="https://creativecommons.org/licenses/by/4.0/"
            >
              CC BY 4.0
            </a>
            ).
          </li>
          <li>
            Your brands, scheduled and published posts, and the media you upload.
          </li>
          <li>
            For each channel you connect: its name, picture and the access token
            the platform gave us, which is used only to publish and read
            analytics for you.
          </li>
          <li>
            Your video balance and a history of every video added, held and used,
            and your payment records.
          </li>
          <li>
            The prompts you send to the AI tools and the results they return.
          </li>
          <li>
            When you use AI captions or AI editing, the transcript of the
            speech in a recording and the steps the AI took to edit it. They
            are kept to analyse and improve the AI. Deleting a caption in the
            app hides it; its transcript is kept.
          </li>
          <li>
            When you use AI editing, the details of how each video was edited
            and rendered (the choices made, what was applied to the video and
            any errors) are kept to find and fix problems; only the developer
            reads them.
          </li>
        </ul>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Who receives your data</h2>
        <p>
          Data is shared only with the services below, and only as far as the
          feature you use needs. A service is used only when it is set up for
          this deployment.
        </p>
        <ul className="list-disc ps-[24px] flex flex-col gap-[4px]">
          <li>
            Social platforms you connect: the posts, media and channel requests
            you make are sent to the platform of each channel.
          </li>
          <li>
            Payments: PayPal receives your plan and video payments.
          </li>
          <li>
            Sign-in: if you sign in with Google, GitHub, Apple, Farcaster
            (through Neynar), a crypto wallet or the operator&apos;s own OpenID
            provider, that provider receives your sign-in request.
          </li>
          <li>
            Email: Mailgun, Resend or the operator&apos;s own SMTP server
            delivers sign-in codes and notifications to your email address.
          </li>
          <li>
            File storage: uploaded media is stored on this service&apos;s server
            or in Cloudflare R2.
          </li>
          <li>
            AI providers: OpenAI, fal, ElevenLabs, Evolink, Deepgram and Tavily
            receive the prompts, media or search terms you send to a text,
            image, voice, video, transcription or research tool. For AI
            captions, Meta Muse Transcribe receives the voice audio of your
            recording to turn it into text, and the stored audio is deleted once
            it is transcribed; OpenAI receives the transcript to write the
            captions. The transcript is kept to analyse and improve the AI. For the
            content plan, the business details you enter there are sent to
            Meta (Meta Muse) to write the plan, and Meta may use them to
            improve its models.
          </li>
          <li>
            Design editor: Polotno provides the in-app design and media editor
            and receives the licence check and the stock photo and video
            searches you make in it.
          </li>
          <li>
            Assistant: CopilotKit receives product usage telemetry from the
            in-app assistant component, which does not include your posts.
          </li>
          <li>
            Webhooks: if you configure a webhook, the post data is sent to the
            address you saved.
          </li>
          <li>
            Media tools you connect yourself: HeyGen and ReelFarm receive the
            text and settings you send to them with your own API key.
          </li>
          <li>
            Agent Media: if you open Agent Media from the menu, it receives the
            id and name of your workspace.
          </li>
          <li>
            Media processing: RunPod and Transloadit process video and media you
            upload or generate.
          </li>
          <li>
            Short links: Dub, Kutt, LinkDrip or Short.io shortens the links you
            choose to shorten.
          </li>
          <li>
            Newsletter, when set up: Beehiiv or Listmonk receives your email
            address when you sign in with a connected provider account.
          </li>
          <li>Error tracking: Sentry receives error reports from the app.</li>
          <li>
            Analytics, when enabled: PostHog, Google Tag Manager, Meta Pixel and
            DataFast receive usage events from your browser, and Meta and
            DataFast also receive sign-up events from our server.
          </li>
          <li>
            Abuse protection and support, when enabled: Google reCAPTCHA
            protects the comment form on shared post previews, and Chatbase
            provides the support chat.
          </li>
        </ul>
        <p>We do not sell your data.</p>
      </section>
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[20px] font-semibold">Your choices</h2>
        <p>
          You can disconnect a channel, delete a post, or delete your whole
          account at any time. See the data deletion page for how, and what is
          removed.
        </p>
      </section>
    </>
  );
}
