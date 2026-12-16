import { PRODUCT_NAME } from '@gitroom/helpers/brand/brand.identity';
import React, { FC, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { ModalWrapperComponent } from '@gitroom/frontend/components/new-launch/modal.wrapper.component';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { Button } from '@gitroom/react/form/button';
import { workspacePath } from '@gitroom/helpers/utils/workspace.path';
import { useAppView } from '@gitroom/helpers/utils/use.app.view';

export const PreConditionComponentModal: FC = () => {
  const modal = useModals();
  const appView = useAppView();
  if (appView) {
    return (
      <div className="flex flex-col gap-[16px]">
        <div>
          This social channel was connected previously to another{' '}
          {PRODUCT_NAME} account.
        </div>
        <div className="flex justify-center">
          <Button onClick={modal.closeCurrent} data-testid="precondition-close">
            Close
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-[16px]">
      <div className="whitespace-pre-line">
        This social channel was connected previously to another {PRODUCT_NAME} account.
        {'\n'}
        To continue, please fast-track your trial for an immediate charge.{'\n'}
        {'\n'}
        ** Please be advised that the account will not eligible for a refund,
        and the charge is final.
      </div>
      <div className="flex gap-[2px] justify-center">
        <Button
          onClick={() => (window.location.href = workspacePath('/billing?finishTrial=true'))}
        >
          Fast track - Charge me now
        </Button>
        <Button onClick={modal.closeCurrent} secondary={true}>Cancel</Button>
      </div>
    </div>
  );
};
export const PreConditionComponent: FC = () => {
  const modal = useModals();
  const query = useSearchParams();
  useEffect(() => {
    if (query.get('precondition')) {
      modal.openModal({
        title: 'Suspicious activity detected',
        withCloseButton: true,
        classNames: {
          modal: 'text-textColor',
        },
        children: <PreConditionComponentModal />,
      });
    }
  }, []);
  return null;
};
