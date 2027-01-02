// Las unidades son indivisibles. Solo los artículos por peso admiten gramos.
export function validStock(value, unitType) {
  const qty=Number(value);
  return value != null && String(value).trim()!=="" && Number.isFinite(qty) &&
    qty>=0 && qty<=99999999999.999 &&
    (unitType==="peso" ? qty===Number(qty.toFixed(3)) : Number.isInteger(qty));
}

export function adjustmentError(product, type, value, multiplier=1) {
  const qty=Number(value)*Number(multiplier);
  if (!validStock(value,product.unitType) || !(qty>0) ||
    !validStock(product.unitType==="peso" ? Number(qty.toFixed(3)) : qty, product.unitType))
    return product.unitType==="peso" ? "Ingresa un peso positivo con hasta tres decimales." : "Ingresa una cantidad entera mayor que cero.";
  if (type==="remove" && Number(qty.toFixed(3))>Number(product.stock))
    return "Stock insuficiente. Solo quedan "+product.stock+" disponibles.";
  return "";
}
