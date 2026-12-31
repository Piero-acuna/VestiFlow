export default function CatalogPhotoNotice({ links = false, pending = false, checked, onChange }) {
  return (
    <div className="my-2 rounded-lg border border-amber-400/25 bg-amber-400/5 p-3 text-xs leading-relaxed text-slate-300">
      <strong className="text-amber-300">Solo fotos públicas de catálogo. </strong>
      {links
        ? "Usa enlaces públicos permanentes. Se guardan en la ficha y se incluyen en las exportaciones."
        : "Cualquier persona con el enlace podrá verlas sin iniciar sesión."}
      {" "}Evita imágenes internas, documentos y datos personales.
      {pending && !links && <p className="mt-2 text-emerald-300">Las fotos se comprimen en tu dispositivo. Se subirán al guardar.</p>}
      {pending && (
        <label className="mt-2 flex cursor-pointer items-start gap-2 font-semibold text-slate-100">
          <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="mt-0.5 accent-amber-400" />
          Confirmo que puedo publicar estas fotos en el catálogo.
        </label>
      )}
    </div>
  );
}
