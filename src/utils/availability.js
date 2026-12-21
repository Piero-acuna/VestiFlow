// El inventario conserva el stock físico. Solo el carrito de la reserva libera sus propias unidades.
export function sellableProducts(products, held, linked) {
  return products.map(p => {
    const reserved = Number(held?.[p.id] || 0);
    const own = linked?.product === p.id ? Number(linked.qty) : 0;
    return { ...p, physical: p.stock, reserved, stock: Math.max(0, Number(p.stock || 0) - Math.max(0, reserved - own)) };
  });
}

export function lineLimit(cart, id, presentationId, stock, multiplier, unitType) {
  const others = cart.reduce((n, line) => line.id === id && line.presentationId !== presentationId
    ? n + Number(line.qty || 0) * Number(line.multiplier || 1) : n, 0);
  const remaining = Math.max(0, (Number(stock || 0) - others) / Number(multiplier || 1));
  return unitType === "peso" ? Math.floor(remaining * 1000 + 1e-8) / 1000 : Math.floor(remaining + 1e-9);
}
