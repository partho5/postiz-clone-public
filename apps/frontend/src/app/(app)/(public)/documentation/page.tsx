// Public pages: the documentation page "How videos are counted", rendered from GET /pricing.
import type { Metadata } from 'next';
import { PRODUCT_NAME } from '@gitroom/helpers/brand/brand.identity';
import { DocumentationPage } from '@gitroom/frontend/components/site/pricing/documentation.page';

export const metadata: Metadata = {
  title: `${PRODUCT_NAME} How videos are counted`,
  description: '',
};

// Renders how a video is counted, kept, bought back and repriced; every number comes from the server.
export default function Page() {
  return <DocumentationPage />;
}
