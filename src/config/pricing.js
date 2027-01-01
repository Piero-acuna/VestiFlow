export const PLAN_DAYS = 30;
export const SUNAT_EXTRA = 29.90;
export const PLANS = {
  start: {name:"Start", price:59.90, users:2, variants:200},
  pro: {name:"Pro", price:119.90, users:4, variants:400},
  max: {name:"Max", price:189.90, users:10, variants:Infinity},
};
const previous={start:49,pro:99,max:149};
export function quotePlan(tier,addon=false,legacy=false) {
  if(typeof tier!=="string" || !Object.hasOwn(PLANS,tier) || typeof addon!=="boolean" || (tier==="max" && addon)) return null;
  const plan=PLANS[tier];
  const price=legacy?previous[tier]:plan.price;
  const extra=legacy?25:SUNAT_EXTRA;
  const cents=Math.round(price*100)+(addon?Math.round(extra*100):0);
  return {...plan,price,extra,legacy,cents,tier,addon,sunat:tier==="max" || addon,advanced:tier!=="start",amount:cents/100};
}
// Los periodos se agregan por orden de pago. Las pruebas y cortesías conservan acceso completo.
export function planAt(subscription,now=Date.now()){
  const periods=subscription?.periods || [];
  const current=periods.filter(p=>Date.parse(p.at)<=now).at(-1);
  return {...quotePlan(current?.tier || "max",current?.addon,subscription?.legacyPricing===true || subscription?.legacy_pricing===true),pending:periods.filter(p=>Date.parse(p.at)>now)};
}

// Un SKU trasladado entre piso y almacén ocupa un solo cupo. Sin SKU cada fila cuenta.
function catalogUsage(advanced,products,warehouse,incoming){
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
  if(advanced) warehouse.forEach(p=>add(p,1));
  const before=used;
  incoming.forEach(p=>add(p,p.destination==="almacen"?1:0));
  return {before,used};
}
export function restockWarning(limit,advanced,products=[],warehouse=[]){
  if(!Number.isFinite(limit)) return "";
  const {before}=catalogUsage(advanced,products,warehouse,[]);
  return before>limit ? `Tienes ${before} variantes y tu plan admite ${limit}. Puedes vender y registrar devoluciones. Para reponer stock, reduce el catálogo a ${limit} variantes o mejora tu plan.` : "";
}
export function catalogWarning(plan,products=[],warehouse=[],incoming=[]){
  if(!Number.isFinite(plan.variants)) return "";
  const {before,used}=catalogUsage(plan.advanced,products,warehouse,incoming);
  return before>plan.variants || used>plan.variants
    ? `${plan.name} admite hasta ${plan.variants} variantes. Quedan ${Math.max(0,plan.variants-before)} cupos. Reduce la cantidad o mejora a ${plan.advanced?"Max":"Pro"}.` : "";
}
