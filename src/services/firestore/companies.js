// ─────────────────────────────────────────────────────────────────────────────
// src/services/firestore/companies.js — versión Supabase
// Mismos exports que la versión Firestore original (ver firestoreService.js).
// ─────────────────────────────────────────────────────────────────────────────
import { supabase, rowToCamel, assertNoError, subscribeToRow } from "./shared";

export const TRIAL_DAYS = 14; // informativo — el valor real vive en create_company() (SQL)

/**
 * Crea la empresa + perfil del Dueño + suscripción de prueba, TODO dentro de
 * una sola función Postgres atómica (create_company). auth.uid() ya debe
 * estar autenticado (se llama justo después de supabase.auth.signUp()).
 */
export async function createCompany({ companyName, ownerName, ownerEmail, country = "PE" }) {
  const { data, error } = await supabase.rpc("create_company", {
    p_company_name: companyName,
    p_country: country,
    p_owner_name: ownerName,
    p_owner_email: ownerEmail,
  });
  assertNoError(error, "createCompany");
  return data; // companyId (== ownerUid)
}

export async function getUserProfile(uid) {
  const { data, error } = await supabase.from("users").select("*").eq("id", uid).maybeSingle();
  assertNoError(error, "getUserProfile");
  return data ? rowToCamel(data) : null;
}

export async function getCompanyProfile(companyId) {
  const { data, error } = await supabase.from("companies").select("*").eq("id", companyId).maybeSingle();
  assertNoError(error, "getCompanyProfile");
  return data ? rowToCamel(data) : null;
}

export function subscribeToCompany(companyId, onData) {
  return subscribeToRow("companies", "id", companyId, onData);
}

export function subscribeToSubscription(companyId, onData) {
  return subscribeToRow("subscriptions", "company_id", companyId, onData);
}

export async function getSubscription(companyId) {
  const { data, error } = await supabase.from("subscriptions").select("*").eq("company_id", companyId).maybeSingle();
  assertNoError(error, "getSubscription");
  return data ? rowToCamel(data) : null;
}

