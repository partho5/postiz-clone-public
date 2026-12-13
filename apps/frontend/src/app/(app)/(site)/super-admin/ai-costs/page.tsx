export const dynamic = 'force-dynamic';
import { AiCostsComponent } from '@gitroom/frontend/components/admin/ai-costs/ai.costs.component';
import { PRODUCT_NAME } from '@gitroom/helpers/brand/brand.identity';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: `${PRODUCT_NAME} AI Costs`,
  description: '',
};

export default async function Page() {
  return (
    <div className="bg-newBgColorInner flex-1 min-w-0 flex-col flex p-[20px] gap-[12px]">
      <AiCostsComponent />
    </div>
  );
}
