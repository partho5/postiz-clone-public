// Activity tracker (api.activity-tracker): /super-admin/users, the Users tab of the super admin area (TSD-10).
export const dynamic = 'force-dynamic';
import { UsersList } from '@gitroom/frontend/components/admin/users/users.list';
import { PRODUCT_NAME } from '@gitroom/helpers/brand/brand.identity';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: `${PRODUCT_NAME} Admin Users`,
  description: '',
};

export default async function Page() {
  return (
    <div className="bg-newBgColorInner flex-1 min-w-0 flex-col flex p-[20px] gap-[12px]">
      <UsersList />
    </div>
  );
}
