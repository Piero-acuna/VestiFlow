export const PLAN_DAYS = 30;
export const SUNAT_EXTRA = 25;
export const PLANS = {
  start: {name:"Start", price:49, users:2, variants:200},
  pro: {name:"Pro", price:99, users:4, variants:400},
  max: {name:"Max", price:149, users:10, variants:Infinity},
};
export function quotePlan(tier,addon=false) {
  if(typeof tier!=="string" || !Object.hasOwn(PLANS,tier) || typeof addon!=="boolean" || (tier==="max" && addon)) return null;
  const plan=PLANS[tier];
  return {...plan,tier,addon,sunat:tier==="max" || addon,advanced:tier!=="start",amount:plan.price+(addon?SUNAT_EXTRA:0)};
}
// Los periodos se agregan por orden de pago. Las pruebas y cortesías conservan acceso completo.
export function planAt(subscription,now=Date.now()){
  const periods=subscription?.periods || [];
  const current=periods.filter(p=>Date.parse(p.at)<=now).at(-1);
  return {...quotePlan(current?.tier || "max",current?.addon),pending:periods.filter(p=>Date.parse(p.at)>now)};
}

// Un SKU trasladado entre piso y almacén ocupa un solo cupo. Sin SKU cada fila cuenta.
export function catalogWarning(plan,products=[],warehouse=[],incoming=[]){
  if(!Number.isFinite(plan.variants)) return "";
  const bySku=new Map();
  let used=0;
  function add(row,side){
    const sku=String(row.sku||"").trim().toLowerCase();
    if(!sku){used++;return;}
    const count=bySku.get(sku)||[0,0];
    if(++count[side]>count[1-side]) used++;
    bySku.set(sku,count);
  }
  products.forEach(p=>add(p,0));
  if(plan.advanced) warehouse.forEach(p=>add(p,1));
  const before=used;
  incoming.forEach(p=>add(p,p.destination==="almacen"?1:0));
  return used>Math.max(before,plan.variants)
    ? `${plan.name} admite hasta ${plan.variants} variantes. Quedan ${Math.max(0,plan.variants-before)} cupos. Reduce la cantidad o mejora a ${plan.advanced?"Max":"Pro"}.` : "";
}
