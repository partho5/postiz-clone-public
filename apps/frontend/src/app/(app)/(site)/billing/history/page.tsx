// "Where my videos went": the page the billing page's history link opens.
export const dynamic = 'force-dynamic';
import { VideoHistory } from '@gitroom/frontend/components/billing/videos/video.history';
import { PRODUCT_NAME } from '@gitroom/helpers/brand/brand.identity';
import { Metadata } from 'next';
export const metadata: Metadata = {
  title: `${PRODUCT_NAME} Where my videos went`,
  description: '',
};
// Renders the list of every video used, given back, added or expired in this workspace.
export default async function Page() {
  return (
    <div className="bg-newBgColorInner flex-1 flex-col flex p-[20px] gap-[12px]">
      <VideoHistory />
    </div>
  );
}
