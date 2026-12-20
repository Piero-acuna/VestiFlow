import { useRef } from "react";
import { Check, X } from "lucide-react";
import { PLAN_AMOUNT_SOLES, PLAN_DAYS } from "../config/pricing";
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS } from "../utils/importExcel";

export function PlanDetails() {
  return (
    <div className="rounded-xl bg-slate-800/40 border border-slate-700 p-3">
      <h3 className="text-sm font-bold text-white">VestiFlow</h3>
      <p className="font-bold text-amber-400">
        S/ {PLAN_AMOUNT_SOLES.toFixed(2)}
        <span className="text-[11px] font-medium text-slate-400"> / mes</span>
      </p>
      <ul className="mt-2 space-y-1 text-xs text-slate-300">
        {[
          "Inventario por prenda, talla y color",
          "Ventas, caja por turno e historial",
          "Almacén, ubicaciones y proveedores",
          "Promociones, reservas y vales",
          "Equipo con permisos por persona",
        ].map((line) => (
          <li key={line} className="flex items-start gap-1.5">
            <Check size={13} className="shrink-0 text-emerald-400" />
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PlanLink() {
  const dialog = useRef(null);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => dialog.current.showModal()}
        className="font-semibold underline underline-offset-2 hover:text-amber-300"
      >
        Ver planes y restricciones
      </button>
      <dialog
        ref={dialog}
        aria-label="Plan y restricciones de VestiFlow"
        className="m-auto bg-slate-900 border border-slate-700 p-5 rounded-2xl text-left text-slate-100 font-normal w-[min(92vw,32rem)] max-h-[88dvh] overflow-y-auto backdrop:bg-black/70"
      >
        <div className="flex justify-between items-center mb-4">
          <h2 className="font-bold text-base">Plan y restricciones</h2>
          <button
            type="button"
            aria-label="Cerrar"
            className="p-2"
            onClick={() => dialog.current.close()}
          >
            <X size={18} />
          </button>
        </div>
        <PlanDetails />
        <div className="my-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-100">
          <h3 className="font-semibold text-amber-300">
            Condiciones del plan único
          </h3>
          <ul className="list-disc pl-4 space-y-2 mt-2">
            <li>
              Una suscripción por empresa. Cada pago suma {PLAN_DAYS} días y
              conserva los días vigentes de prueba o de pago.
            </li>
            <li>
              Al vencer el acceso, el titular debe renovar para continuar
              operando.
            </li>
            <li>
              El titular administra el equipo. Cada empleado accede a las
              funciones autorizadas.
            </li>
            <li>
              El plan no fija cupos de productos, ubicaciones o empleados
              activos.
            </li>
          </ul>
        </div>
        <h3 className="text-sm font-semibold">Límites por operación</h3>
        <ul className="mt-2 list-disc pl-4 space-y-1 text-xs text-slate-300">
          <li>
            Importación de Excel de hasta{" "}
            {MAX_IMPORT_ROWS.toLocaleString("es-PE")} filas y{" "}
            {MAX_IMPORT_BYTES / 1048576} MB por archivo.
          </li>
          <li>Hasta 1,000 prendas por conteo y 200 líneas por venta.</li>
          <li>
            Un turno abierto por vendedor. Se requiere turno para confirmar
            ventas.
          </li>
        </ul>
        <div className="mt-4 text-right">
          <button
            type="button"
            onClick={() => dialog.current.close()}
            className="rounded-lg bg-amber-500 px-4 py-2 font-semibold text-slate-950 text-sm"
          >
            Entendido
          </button>
        </div>
      </dialog>
    </>
  );
}
