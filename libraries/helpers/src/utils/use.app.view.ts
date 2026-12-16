'use client';

import { useSyncExternalStore } from 'react';
import { isAppView } from '@gitroom/helpers/utils/app.view';

// The mark never changes while a page is open.
const subscribe = () => (): void => undefined;
// The server cannot read the tab's mark.
const unknown = (): boolean | undefined => undefined;

// Whether this tab is in the app view; undefined while the server renders and the page takes over.
export const useAppView = (): boolean | undefined =>
  useSyncExternalStore<boolean | undefined>(subscribe, isAppView, unknown);
