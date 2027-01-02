export const normalize=value=>String(value || "").trim().toLowerCase();
export function compatible(w,p){
  if(!w || !p || !normalize(w.name) || normalize(w.name)!==normalize(p.name)) return false;
  if((normalize(w.size)||"única")!==(normalize(p.size)||"única") ||
    (normalize(w.color)||"único")!==(normalize(p.color)||"único") ||
    (w.unitType||"unidad")!==(p.unitType||"unidad")) return false;
  const barcode=String(w.barcode||"").trim(), other=String(p.barcode||"").trim();
  if(barcode && other && barcode!==other) return false;
  return !normalize(w.sku) || normalize(w.sku)===normalize(p.sku) ||
    Boolean(w.styleId && w.styleId===p.styleId) || Boolean(barcode && barcode===other);
}

export function counterpart(source,products){
  if(!source) return null;
  const matches=products.filter(p=>compatible(source,p));
  return matches.length===1 ? matches[0] : null;
}

