// ─────────────────────────────────────────────────────────────────────────────
// src/config/countryConfig.js
//
// Vestiflow opera solo en Perú: moneda PEN (S/) y cobro con Culqi.
//
// Se mantiene la forma { country, paymentGateway, currencyCode, currencySymbol }
// porque la empresa la guarda en la base (companies.country / payment_gateway /
// currency_*) y toda la app la lee desde AuthContext (companyCurrency).
// ─────────────────────────────────────────────────────────────────────────────

export const COUNTRIES = [{ code: "PE", name: "Perú" }];

export function getCountryConfig() {
  return { country: "PE", paymentGateway: "culqi", currencyCode: "PEN", currencySymbol: "S/" };
}

// Empresas con datos antiguos (sin country/paymentGateway guardados): soles + Culqi.
export const LEGACY_DEFAULT_CONFIG = getCountryConfig();
