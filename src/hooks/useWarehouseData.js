// ─────────────────────────────────────────────────────────────────────────────
// src/hooks/useWarehouseData.js
// Suscribe en tiempo real a las 4 colecciones del módulo de Almacén y avisa
// cuando las 4 primeras cargas ya llegaron (loading=false). Extraído de
// WarehouseModule.jsx al separar el monolito por componentes.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect } from "react";
import {
  subscribeToLocations, subscribeToWarehouseStock,
  subscribeToWarehouseMovements, subscribeToWarehouseProducts,
} from "../services/firestoreService";

const tables = {
  locations: subscribeToLocations, stock: subscribeToWarehouseStock,
  movements: subscribeToWarehouseMovements, warehouseProducts: subscribeToWarehouseProducts,
};
const empty = {locations:[], stock:[], movements:[], warehouseProducts:[]};
export function useWarehouseData(companyId, scope = "") {
  const key = JSON.stringify([companyId,scope]);
  const [snapshot,set] = useState(null);
  useEffect(() => {
    if (!companyId) return;
    const unsub = Object.entries(tables).map(([name,subscribe]) =>
      subscribe(companyId, rows => set(prev => ({
        key, data: {...(prev?.key === key ? prev.data : {}), [name]:rows},
      }))));
    return () => unsub.forEach(stop => stop());
  }, [companyId,key]);
  const data = snapshot?.key === key ? snapshot.data : {};
  return {...empty,...data, loading:Boolean(companyId) && Object.keys(data).length < Object.keys(tables).length};
}
