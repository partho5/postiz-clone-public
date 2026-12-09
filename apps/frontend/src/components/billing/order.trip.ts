// Billing screens: PayPal brings the owner back to /billing?token=<orderId> for both a video purchase and a
// plan upgrade. The page remembers which one it sent the owner to PayPal for, so the return confirms the right
// order first (the other is only tried when the server says it does not know the order).
export type OrderKind = 'videos' | 'plan';

const ORDER_TRIP_KEY = 'billing:order';

// Records what the owner is leaving for PayPal to pay.
export const rememberOrder = (kind: OrderKind) => {
  try {
    window.sessionStorage.setItem(ORDER_TRIP_KEY, kind);
  } catch (e) {}
};

// What the trip that just came back was for, or null when this browser did not start it; the record is cleared.
export const takeOrder = (): OrderKind | null => {
  try {
    const kind = window.sessionStorage.getItem(ORDER_TRIP_KEY);
    window.sessionStorage.removeItem(ORDER_TRIP_KEY);
    return kind === 'videos' || kind === 'plan' ? kind : null;
  } catch (e) {
    return null;
  }
};
