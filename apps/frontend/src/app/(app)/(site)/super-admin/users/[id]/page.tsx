// Activity tracker (api.activity-tracker): /super-admin/users/[id], the log of one person (a user id or a device id).
export const dynamic = 'force-dynamic';
import { UsersPerson } from '@gitroom/frontend/components/admin/users/users.person';
import { PRODUCT_NAME } from '@gitroom/helpers/brand/brand.identity';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: `${PRODUCT_NAME} Admin User Log`,
  description: '',
};

// Renders the log of one person. The key makes a move to another person start from a clean state.
export default async function Page(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  return (
    <div className="bg-newBgColorInner flex-1 min-w-0 flex-col flex p-[20px] gap-[12px]">
      <UsersPerson key={params.id} id={params.id} />
    </div>
  );
}
