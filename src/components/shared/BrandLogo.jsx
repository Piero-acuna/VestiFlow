// Logotipo de Vestiflow (public/icon-512.png). Un solo componente para que el
// encabezado, el login, la carga y las páginas legales muestren SIEMPRE el mismo logo.
// `className` define el tamaño (ej. "w-8 h-8"); `rounded` el redondeo.
export default function BrandLogo({ className = "w-8 h-8", rounded = "rounded-lg" }) {
  return (
    <img src="/icon-512.png" alt="Vestiflow" width="512" height="512" decoding="async" draggable={false}
      className={`${className} ${rounded} flex-shrink-0 select-none shadow-md shadow-amber-500/30`} />
  );
}
