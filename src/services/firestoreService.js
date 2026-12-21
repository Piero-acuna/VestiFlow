// Servicios de Supabase agrupados por dominio. Se conserva la ruta de importación histórica.
// Mapa de dónde vive cada cosa ahora:
//   ./firestore/shared.js        → helpers de ruta + subscribeToCollection (genérico)
//   ./firestore/companies.js     → empresa, perfil, facturación, suscripción, invoiceCounter
//   ./firestore/employees.js     → equipo/permisos/activar-desactivar empleados
//   ./firestore/products.js      → catálogo de productos de tienda + su historial
//   ./firestore/suppliers.js     → catálogo de proveedores
//   ./firestore/transactions.js  → resumen de movimientos y devoluciones
//   ./firestore/supplierSales.js → ventas de almacén a proveedores + cancelación
//   ./firestore/warehouse.js     → ubicaciones, stock, movimientos, catálogo de almacén
//   ./firestore/apparel.js       → prendas con variantes talla/color, compras de ropa y lote surtido, ver 0035
//
// Para agregar una función nueva: ponla en el dominio que corresponda dentro
// de ./firestore/ y agrega su export acá abajo. Si no encaja en ningún
// dominio existente, probablemente merece su propio archivo nuevo en
// ./firestore/.
// ─────────────────────────────────────────────────────────────────────────────

export { subscribeToCollection } from "./firestore/shared";

export {
  createCompany,
  getUserProfile,
  getCompanyProfile,
  subscribeToCompany,
  updateCompanyBilling, assignReceiptNumber,
  subscribeToSubscription,
} from "./firestore/companies";

export {
  subscribeToEmployees,
  updateUserPermissions,
  setEmployeeActive,
  setMyPhone,
} from "./firestore/employees";

export {
  updateProduct,
  deleteProduct,
  adjustProductStock,
  recordStocktake,
  subscribeToProductHistory,
} from "./firestore/products";

export {
  addSupplier,
  updateSupplier,
  deleteSupplier,
} from "./firestore/suppliers";

export {
  recordCustomerReturn,
} from "./firestore/transactions";

export {
  sellWarehouseToSupplier,
  returnFloorToSupplier,
  updateSupplierSaleStatus,
  cancelSupplierSale,
} from "./firestore/supplierSales";

export {
  createGarment,
  uploadGarmentPhotos,
  recordGarmentPurchase,
  recordAssortedPurchase,
  classifyAssortedLot,
  ensureVariantInCatalog,
  cancelAssortedLot,
  saveVariantIdentity,
  setStylePhotos,
} from "./firestore/apparel";

export {
  subscribeToLocations,
  addLocation,
  updateLocation,
  deleteLocation,
  subscribeToWarehouseStock,
  subscribeToWarehouseMovements,
  subscribeToWarehouseProducts,
  updateWarehouseProduct,
  deleteWarehouseProduct,
  sendWarehouseToInventory,
  addWarehouseMovement,
} from "./firestore/warehouse";
