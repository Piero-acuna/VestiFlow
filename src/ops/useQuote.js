import { useState, useEffect } from "react";
import { ops } from "./core";
export function useQuote(company, cart, options) {
  const [response, set] = useState({});
  const key = JSON.stringify({
    cart: cart.map(({ id, qty, presentationId }) => ({
      id,
      qty,
      presentationId,
    })),
    customer: options.customer || "",
    manual: options.manual || 0,
    coupon: options.coupon || "",
    revision: options.revision || 0,
  });
  useEffect(() => {
    if (!JSON.parse(key).cart.length) return;
    let active = true;
    const t = setTimeout(
      () =>
        ops(company, "quote", JSON.parse(key))
          .then((quote) => {
            if (active) set({ company, key, quote });
          })
          .catch((e) => {
            if (active) set({ company, key, error: e.message });
          }),
      180,
    );
    return () => {
      clearTimeout(t);
      active = false;
    };
  }, [company, key]);
  return response.key === key && response.company === company ? response : {};
}
