'use client';

// Billing screens: one place for the owner's POST to the server (plan and video routes). The answer is the
// server's; a refusal is shown with the server's own `message`, as it is.
import { useCallback, useRef, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useIdempotencyKey } from '@gitroom/frontend/components/layout/use.idempotency.key';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

// `post(path, body)` answers the server's body, or null after `message` was set to why it failed
// (`refusal.current` then holds the server's code).
export const useBillingPost = () => {
  const t = useT();
  const fetch = useFetch();
  const idempotency = useIdempotencyKey();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // the code of the last refusal ('ORDER_NOT_FOUND', ...), null after an answer
  const refusal = useRef<string | null>(null);

  const post = useCallback(
    async (path: string, body?: object) => {
      setBusy(true);
      setMessage(null);
      refusal.current = null;
      try {
        const response = await fetch(path, {
          method: 'POST',
          headers: {
            'Idempotency-Key': idempotency.key(path + JSON.stringify(body)),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        if (response.status < 500) {
          idempotency.reset();
        }
        const answer = await response.json();
        if (!response.ok) {
          refusal.current = answer?.code ?? String(response.status);
          setMessage(
            answer?.message ||
              t('plan_action_failed', 'This did not work. Try again.')
          );
          return null;
        }
        return answer;
      } finally {
        setBusy(false);
      }
    },
    [fetch, idempotency, t]
  );

  return { post, busy, message, setMessage, refusal };
};
