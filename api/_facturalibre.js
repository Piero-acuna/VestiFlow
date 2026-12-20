// API de distribuidores. El cliente nunca elige la URL, la clave ni la asociación empresa/RUC.
export function bindingError(company,ruc,env=process.env){
  if(!/^\d{11}$/.test(ruc))return "Indica el RUC del emisor.";
  if(!/^\S{12,4096}$/.test(env.FACTURALIBRE_TOKEN || ""))return "Falta configurar el token del distribuidor en Vercel.";
  let map;
  try{map=JSON.parse(env.FACTURALIBRE_EMPRESAS);}catch{return "Configura la lista de empresas de FacturaLibre en Vercel.";}
  if(!company || !map || !Object.hasOwn(map,company) || map[company]!==ruc ||
     Object.values(map).filter(value=>value===ruc).length!==1)
    return "El RUC debe estar vinculado exclusivamente a esta empresa por el administrador del distribuidor.";
  return "";
}

export function toFacturaLibre(p){
  const day=p.fechaEmision.slice(0,10);
  return {
    serie_documento:p.serie,numero_documento:String(p.correlativo),fecha_de_emision:day,
    hora_de_emision:p.fechaEmision.slice(11,19),fecha_de_vencimiento:day,
    codigo_tipo_operacion:p.tipoOperacion,codigo_tipo_documento:p.tipoDoc,codigo_tipo_moneda:p.tipoMoneda,
    datos_del_cliente_o_receptor:{
      codigo_tipo_documento_identidad:String(p.client.tipoDoc),numero_documento:p.client.numDoc,
      apellidos_y_nombres_o_razon_social:p.client.rznSocial,codigo_pais:"PE",direccion:p.client.address?.direccion || "-"
    },
    totales:{total_exportacion:0,total_operaciones_gravadas:p.mtoOperGravadas,total_operaciones_inafectas:0,
      total_operaciones_exoneradas:0,total_operaciones_gratuitas:0,total_igv:p.mtoIGV,total_impuestos:p.totalImpuestos,
      total_valor:p.valorVenta,total_venta:p.mtoImpVenta},
    items:p.details.map(d=>({
      codigo_interno:d.codProducto,descripcion:d.descripcion,unidad_de_medida:d.unidad,cantidad:d.cantidad,
      valor_unitario:d.mtoValorUnitario,codigo_tipo_precio:"01",precio_unitario:d.mtoPrecioUnitario,
      codigo_tipo_afectacion_igv:String(d.tipAfeIgv),total_base_igv:d.mtoBaseIgv,porcentaje_igv:d.porcentajeIgv,
      total_igv:d.igv,total_impuestos:d.totalImpuestos,total_valor_item:d.mtoValorVenta,
      total_item:Number((d.mtoValorVenta+d.igv).toFixed(2))
    }))
  };
}
const pending=message=>({outcome:"pending",message});
export async function facturaLibre({company,payload:p,environment,fetchFn,consult=false,ticket,env=process.env}){
  const ruc=p?.company?.ruc;
  if(environment!=="produccion" || bindingError(company,ruc,env))throw new Error("Vínculo FacturaLibre inválido");
  const number=p.serie+"-"+p.correlativo;
  const unresolved=pending("Sin confirmación de FacturaLibre. Consulta el estado antes de realizar otra emisión.");
  try{
    const body=consult?(ticket?{external_id:ticket}:{serie_number:number}):toFacturaLibre(p);
    const response=await fetchFn("https://proapi.facturalibre.org/api/documents"+(consult?"/status":""),{
      method:"POST",redirect:"manual",signal:AbortSignal.timeout(25000),
      headers:{"Content-Type":"application/json",Accept:"application/json",Authorization:"Bearer "+env.FACTURALIBRE_TOKEN,"X-Business-Number":ruc},
      body:JSON.stringify(body)
    });
    if(!response.ok){
      const auth=[401,403].includes(response.status);
      const message=auth?"FacturaLibre denegó el acceso. Revisa el token y el RUC en el panel del distribuidor.":
        "FacturaLibre respondió HTTP "+response.status+". Revisa el comprobante en el panel del distribuidor.";
      return {outcome:!consult && (auth || response.status===422)?"error":"pending",message};
    }
    const json=await response.json();
    const data=json?.data;
    if(!data || data.number!==number || data.filename!==[ruc,p.tipoDoc,number].join("-") ||
      !/^[a-f0-9-]{36}$/i.test(data.external_id || "") || (ticket && ticket!==data.external_id))
      return unresolved;
    const state=String(data.state_type_id ?? data.status_id ?? "").padStart(2,"0");
    const info={ticket:data.external_id,code:state,hash:/^[a-zA-Z0-9+/=]{20,128}$/.test(data.hash||"")?data.hash:null};
    if(state==="09")return {...info,outcome:"rejected",message:"SUNAT rechazó el comprobante. Revisa el CDR en FacturaLibre."};
    if(state==="11")return {...info,outcome:"voided",message:"Comprobante anulado en FacturaLibre."};
    if(json.success!==true)return unresolved;
    if(state==="05")return {...info,outcome:"accepted",message:"Aceptado por SUNAT mediante FacturaLibre."};
    if(state==="07")return {...info,outcome:"accepted",message:"Con observaciones de SUNAT. Revisa el CDR en FacturaLibre."};
    return {...info,...pending(state==="03"?"Enviado a SUNAT. Consulta el estado desde Facturación.":"En revisión en FacturaLibre. Consulta el estado desde Facturación.")};
  }catch{return unresolved;}
}
