// Legal pages: the public Privacy Policy page.
import type { Metadata } from 'next';
import {
  ANDROID_APP_LISTING_NAME,
  ANDROID_APP_NAME,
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
            recordings, edits and posts end, errors and crashes, the AI results
            you report, the campaign tags of the Google Play link the install
            came from, a device id, and the phone model, Android version,
            language and app version. When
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
            How many free video plans, free tool recordings and free AI edits a
            phone and an account have used, counted by device id.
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
        <h2 className="text-[20px] font-semibold">The Android app</h2>
        <p>
          This policy also covers the Android app listed on Google Play as{' '}
          {ANDROID_APP_LISTING_NAME} and shown on the phone as{' '}
          {ANDROID_APP_NAME}. The app signs in to a {PRODUCT_NAME} account.
        </p>
        <ul className="list-disc ps-[24px] flex flex-col gap-[4px]">
          <li>
            On the phone: recording, the pen, the board, background replacement,
            the script that follows your voice, cropping and the rendering of AI
            edits all run on the phone. Voice following uses Android&apos;s
            on-device speech recognizer. A recording, or a part of one, is sent
            to our server only for the features below.
          </li>
          <li>
            Speech to text: when you are signed in and your account has a video
            left for AI editing, or AI post text, the app sends the sound of a
            new recording right after you record it, so the transcript is ready.
            The sound is also sent when AI editing or AI post text needs a
            transcript that does not exist yet. ElevenLabs turns the sound into
            text.
          </li>
          <li>
            AI editing: the app sends to our server the transcript or the sound
            of the recording, the topic titles and scripts shown while
            recording, and a log of the recording (when topics changed, when the
            pen and the board were used and where the face camera was). At the
            Standard and Advanced levels the app also sends short low-resolution
            clips (10 seconds each, 360 pixels high, with sound) that together
            cover the recording. Anthropic (Claude) receives the transcript,
            with the timing taken from the log, to decide the edit. Cloudflare
            Workers AI (Clef-omni) receives the clips to read mood and energy.
            Pexels and IconScout may receive short search words based on what
            you said, to find stock video and icons. Uploaded clips are deleted
            from our storage about a day after the upload. Earlier versions of
            the app use an earlier editing process, in which the transcript and
            the topic titles and scripts can go to Meta, Anthropic or OpenAI.
          </li>
          <li>
            AI post text: the transcript, your brand voice notes and any text you
            typed for the post go to the AI model the operator has chosen to
            write it: by default Meta (Muse Spark), with Anthropic (Claude) when
            that model cannot write it.
          </li>
          <li>
            Instant video plan and weekly plan: what you type about your idea and
            your business, and your answers to the questions, go to Meta (Muse
            Spark) to write the plan. Changes you make in the app to the topics
            of an instant video in your weekly plan are sent back to your
            account.
          </li>
          <li>
            Free video plans and free uses: the app sends a device id, made by a
            one-way hash of the phone&apos;s media DRM id (a random id when the
            phone has none). It is not the advertising id. Our server uses it to
            count free video plans, free tool recordings and free AI edits per
            phone and per account. Before a free video plan without sign-in,
            Google Play Integrity checks that the request comes from the genuine
            app on a genuine phone: Google Play gives the app a token, and our
            server sends the token to Google to be read. What you type for that
            plan is kept on our server with the device id.
          </li>
          <li>
            Continue with Google: Google gives the app a sign-in token, and our
            server reads your verified email address and name from it.
          </li>
          <li>
            Payments: nothing is sold in the app. Plans and videos are bought on
            the website, where PayPal processes the payments and receives the
            payment details.
          </li>
          <li>
            Publishing: the video, its cover picture and the post text are
            uploaded to our server and sent to the platforms you choose.
          </li>
          <li>
            Reporting AI results: from version 2.1, a Report button on the
            instant video plan, the AI-written post text and the preview of an
            AI-edited video sends where the result was shown, the reason you
            choose and the id of the result, not the result itself. You can also
            report a result by email.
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
            AI providers for tools: OpenAI, fal, ElevenLabs, Evolink, Deepgram
            and Tavily receive the prompts, media or search terms you send to a
            text, image, voice, video, transcription or research tool.
          </li>
          <li>
            AI captions, AI post text and AI editing: ElevenLabs receives the
            sound of your recording to turn it into text, and the stored sound is
            deleted once it is transcribed. The transcript is kept to analyse and
            improve the AI. By default Meta (Muse Spark), or Anthropic (Claude)
            when that model cannot, receives the transcript to write captions and
            post text. For AI editing, Anthropic, Cloudflare Workers AI, Pexels
            and IconScout receive what is listed under The Android app.
          </li>
          <li>
            Content plan and instant video plan: Meta (Muse Spark) receives the
            business details and ideas you enter there.
          </li>
          <li>
            The Meta model used for plans, and by default for captions and post
            text, is a &quot;contributor&quot; model: Meta may use what is sent
            to it to improve its models.
          </li>
          <li>
            Google Play Integrity: Google checks requests for free video plans,
            as described under The Android app.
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
