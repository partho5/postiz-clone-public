// App view: a browser tab that arrived with `?app=1` (every address the mobile app opens) offers no payment: no
// way to the plans, no price, no checkout. The mark is kept for this tab only (sessionStorage, never a cookie or
// localStorage), so the same person in a new tab sees everything.

const PARAM = 'app';
const PARAM_VALUE = '1';
const STORAGE_KEY = 'app-view';

// Run by the root layout before any page code, which may rewrite the address (the one-time sign-in link does).
export const APP_VIEW_SCRIPT = `try{if(new URLSearchParams(location.search).get('${PARAM}')==='${PARAM_VALUE}'){window.__appView=true;sessionStorage.setItem('${STORAGE_KEY}','${PARAM_VALUE}')}}catch(e){}`;

// Whether an address asks for the app view.
export const hasAppParam = (search: string) =>
  new URLSearchParams(search).get(PARAM) === PARAM_VALUE;

// Keeps the mark for every later page of this tab.
export const markAppView = () => {
  (window as { __appView?: boolean }).__appView = true;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, PARAM_VALUE);
  } catch (e) {}
};

// Whether this tab is in the app view; always false on the server.
export const isAppView = (): boolean => {
  if (typeof window === 'undefined') {
    return false;
  }
  if ((window as { __appView?: boolean }).__appView) {
    return true;
  }
  try {
    if (window.sessionStorage.getItem(STORAGE_KEY) === PARAM_VALUE) {
      return true;
    }
  } catch (e) {}
  if (hasAppParam(window.location.search)) {
    markAppView();
    return true;
  }
  return false;
};

// The same query string with the mark added, for a redirect that would drop it.
export const addAppParam = (search: string) => {
  if (hasAppParam(search)) {
    return search;
  }
  return `${search ? `${search}&` : '?'}${PARAM}=${PARAM_VALUE}`;
};

// The query string without the mark, for an address that is saved and opened later (in another tab, maybe).
export const removeAppParam = (search: string) => {
  if (!hasAppParam(search)) {
    return search;
  }
  const rest = search
    .slice(1)
    .split('&')
    .filter((part) => part !== `${PARAM}=${PARAM_VALUE}`)
    .join('&');
  return rest ? `?${rest}` : '';
};

// A server refusal (402) words its reason with plan names and prices; the app view gets the same answer with plain
// words instead. The day's post limit names neither, so it stays as it is.
export const toAppViewRefusal = async (response: Response) => {
  const body = await response
    .clone()
    .json()
    .catch((): null => null);
  if (!body || body.code === 'DAILY_POST_LIMIT') {
    return response;
  }
  const { url, requiredPlan, msg, ...rest } = body;
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  return new Response(
    JSON.stringify({
      ...rest,
      message:
        body.code === 'PLATFORM_LIMIT'
          ? 'No more accounts can be connected.'
          : 'This is not available for this account.',
    }),
    { status: response.status, headers }
  );
};
