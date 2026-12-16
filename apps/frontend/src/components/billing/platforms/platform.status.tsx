'use client';

// "3 of 5 platforms" on the connect screen and the billing page, with the server's sentence at the limit. When
// the account holds more channels than the plan connects (after a move to a smaller plan), the person chooses
// here which stay on. Turning one off deletes nothing.
import React, { FC, useState } from 'react';
import clsx from 'clsx';
import { useSWRConfig } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  PlatformChannel,
  usePlatforms,
} from '@gitroom/frontend/components/billing/platforms/use.platforms';
import { useAppView } from '@gitroom/helpers/utils/use.app.view';

export const PlatformStatus: FC<{ className?: string }> = ({ className }) => {
  const t = useT();
  const fetch = useFetch();
  const { mutate: mutateKey } = useSWRConfig();
  const { data, mutate } = usePlatforms();
  const appView = useAppView();
  const [busy, setBusy] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);

  // a plan without a limit has nothing to count
  if (!data || data.limit === null) {
    return null;
  }

  const off = data.channels.filter((channel) => channel.disabled).length;
  const choose = off > 0 && data.used + off > data.limit;

  // Turns one channel on or off in its own workspace; the server refuses past the limit.
  const toggle = async (channel: PlatformChannel) => {
    setBusy(channel.id);
    setRefusal(null);
    try {
      const response = await fetch(
        channel.disabled ? '/integrations/enable' : '/integrations/disable',
        {
          method: 'POST',
          headers: { 'x-workspace-id': channel.workspaceId },
          body: JSON.stringify({ id: channel.id }),
        }
      );
      if (!response.ok) {
        const answer = await response.json().catch(() => null);
        setRefusal(
          answer?.message ||
            t('plan_action_failed', 'This did not work. Try again.')
        );
      }
      await Promise.all([mutate(), mutateKey('/integrations/list')]);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className={clsx('flex flex-col gap-[8px]', className)}
      data-testid="platform-status"
    >
      <div className="font-[600]" data-testid="platforms-used">
        {t('platforms_used', '{{used}} of {{limit}} platforms', {
          used: data.used,
          limit: data.limit,
        })}
      </div>
      {data.message && !appView && (
        <div className="text-textItemBlur" data-testid="platforms-message">
          {data.message}
        </div>
      )}
      {choose && (
        <>
          <div>{t('choose_accounts_on', 'Choose which accounts stay on.')}</div>
          <ul
            className="flex flex-col gap-[8px] max-h-[260px] overflow-y-auto"
            data-testid="platforms-choice"
          >
            {data.channels.map((channel) => (
              <li
                key={channel.id}
                className="flex items-center gap-[12px] p-[8px] rounded-[8px] border border-newTableBorder"
              >
                <img
                  src={`/icons/platforms/${channel.identifier}.png`}
                  alt={channel.identifier}
                  className="w-[24px] h-[24px] rounded-[4px]"
                />
                <div
                  className={clsx(
                    'flex-1 min-w-0',
                    channel.disabled && 'opacity-50'
                  )}
                >
                  <div className="truncate">{channel.name}</div>
                  <div className="truncate text-[12px] text-textItemBlur">
                    {channel.workspaceName}
                  </div>
                </div>
                <Button
                  type="button"
                  secondary={!channel.disabled}
                  className="min-h-[44px]"
                  loading={busy === channel.id}
                  disabled={!!busy}
                  onClick={() => toggle(channel)}
                  data-testid={`platform-toggle-${channel.id}`}
                >
                  {channel.disabled
                    ? t('turn_on', 'Turn on')
                    : t('turn_off', 'Turn off')}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {refusal && <div data-testid="platforms-refusal">{refusal}</div>}
    </div>
  );
};
