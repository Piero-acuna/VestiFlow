// ─────────────────────────────────────────────────────────────────────────────
// src/config/support.js
// Canales de soporte que se muestran en Panel → Soporte. Edita SOLO este archivo
// para cambiar un número, correo o usuario (el resto de la pantalla se arma sola).
//   id     → whatsapp | email | instagram (define ícono y color)
//   value  → lo que se muestra y se copia
//   href   → a dónde lleva el botón "abrir"
// ─────────────────────────────────────────────────────────────────────────────
export const SUPPORT_CHANNELS = [
  { id: "whatsapp",  label: "WhatsApp",  value: "+51 938431397",          href: "https://wa.me/51938431397" },
  { id: "email",     label: "Correo",    value: "acunaalesx29@gmail.com", href: "mailto:acunaalesx29@gmail.com" },
  { id: "instagram", label: "Instagram", value: "@pio_cu18",              href: "https://instagram.com/pio_cu18" },
];
