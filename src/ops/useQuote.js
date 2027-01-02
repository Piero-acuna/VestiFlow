import { useState, useEffect } from "react";
import { ops } from "./core";
export function useQuote(company, cart, options) {
  const [response, set] = useState({});
  const online = options.online !== false;
  const [previousOnline,setPreviousOnline]=useState(online);
  if (previousOnline!==online) {
    setPreviousOnline(online);
    set({});
  }
  const key = JSON.stringify({
    cart: cart.map(({ id, qty, presentationId }) => ({
      id,
      qty,
      presentationId,
    })),
    ...(options.checkout ? {checkout:true, explain:true, id:options.id || ""} : {}),
    ...(options.simulate ? {simulate:true} : {}),
    manual: options.manual || 0,
    revision: options.revision || 0,
  });
  useEffect(() => {
    if (!online || !JSON.parse(key).cart.length) return;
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
  }, [company, key, online]);
  return online && response.key === key && response.company === company ? response : {};
}
