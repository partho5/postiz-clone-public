// Public pages: the pricing page, rendered from GET /pricing.
import type { Metadata } from 'next';
import { PRODUCT_NAME } from '@gitroom/helpers/brand/brand.identity';
import { PricingPage } from '@gitroom/frontend/components/site/pricing/pricing.page';

export const metadata: Metadata = {
  title: `${PRODUCT_NAME} Prices`,
  description: '',
};

// Renders the plans a visitor can choose from; the numbers and plan names all come from the server.
export default function Page() {
  return <PricingPage />;
}
