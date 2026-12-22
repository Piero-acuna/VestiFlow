export const PLAN_DAYS = 30;
export const SUNAT_EXTRA = 25;
export const PLANS = {
  start: {name:"Start", price:49, users:2, variants:1000},
  pro: {name:"Pro", price:99, users:5, variants:Infinity},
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
