import {catalogWarning} from "../config/pricing";
import {usePlan} from "./planContext";
import {requireAdvanced} from "../services/advanced";
import ImportExcelModal from "./ImportExcelModal";
import { apparelTemplate, parseApparelImportRows } from "../utils/importApparel";
import { createGarment } from "../services/firestoreService";

export default function GarmentExcel({ destination, companyId, userName, products, warehouseProducts, locations, canPurchase = false, canViewFinance = false, onClose }) {
  const plan=usePlan();
  const wh = destination === "almacen";
  const { headers, examples } = apparelTemplate(destination, locations, { canViewFinance, canPurchase });
  async function importRow(v) {
    const result = await createGarment(companyId, {
      ...v, userName, existingPhotosByColor: { [v.color]: v.photos },
      variants: [{ key:v.vkey, size:v.size, color:v.color, sku:v.sku, barcode:v.barcode, qty:v.stock, locations:v.locations }],
    });
    if (result.stockErrors.length) {
      const err = new Error("Variante creada. Revisa el stock pendiente en " + result.stockErrors.join(", ") + ". No vuelvas a crear la prenda.");
      err.partial = true;
      throw err;
    }
  }
  return <ImportExcelModal open onClose={onClose}
    title={wh ? "Importar prendas a Almacén" : "Importar prendas a Inventario"}
    templateFilename={wh ? "VestiFlow_Plantilla_Almacen" : "VestiFlow_Plantilla_Inventario"}
    templateHeaders={headers} templateExample={examples}
    guidance={wh ? "Usa una ubicación existente para cada entrada. Repite la variante en otra fila para repartir su stock entre ubicaciones." : !canPurchase ? "Indica el precio de venta y la cantidad física." : canViewFinance ? "Marca Sí en compra solo para registrar un egreso." : "Si ingresas un costo, indica el stock y marca Sí en compra para registrar un egreso."}
    parseRows={rows=>parseApparelImportRows(rows,{destination,products,warehouseProducts,locations,canPurchase,canViewFinance})}
    checkCapacity={rows=>catalogWarning(plan,products,warehouseProducts,rows.map(r=>r.values))}
    beforeImport={()=>requireAdvanced(companyId)} onImportRow={importRow} itemNoun="variantes" />;
}
