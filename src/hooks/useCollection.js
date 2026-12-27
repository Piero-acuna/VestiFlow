// ─────────────────────────────────────────────────────────────────────────────
// src/hooks/useCollection.js
// Hook compartido: se suscribe en tiempo real a una colección de Firestore
// de la empresa actual y expone [items, loading].
// Extraído de InventorySystem.jsx al separar el monolito por módulos.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect } from "react";
import { subscribeToCollection } from "../services/firestoreService";

const EMPTY_ROWS = [];
export function useCollection(companyId, colName, orderField = "createdAt", limit = null, scope = "") {
  const [snapshot, setSnapshot] = useState(null);
  const key = JSON.stringify([companyId, colName, orderField, limit, scope]);
  useEffect(() => {
    if (!companyId) return;
    return subscribeToCollection(companyId, colName, items => setSnapshot({key, items}), orderField, limit);
  }, [companyId, colName, orderField, limit, key]);
  return snapshot?.key === key ? [snapshot.items, false] : [EMPTY_ROWS, Boolean(companyId)];
}
