#!/usr/bin/env bash
# Solo en el clúster local temporal generado durante test:db.
set -euo pipefail
[[ "$PGHOST" == "127.0.0.1" && "$1" == "vf_trial" ]]
q(){ psql -X -qAt -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
c=aaaaaaaa-0000-0000-0000-000000000001
e=eeeeeeee-0000-0000-0000-000000000002
p=a8000000-0000-0000-0000-000000000001
k=a8000000-0000-0000-0000-000000000002
late=a8000000-0000-0000-0000-000000000003
q "$1" "insert into products(id,company_id,name,sku,stock,min_stock,price,cost) values('$p','$c','Última unidad','TEST8',1,0,50,20);"
for user in "$c" "$e"; do
 q "$1" "set role authenticated;set request.jwt.claim.sub='$user'; select caja_operar('$c','abrir',null,0,'',gen_random_uuid());" >/dev/null
done
sale(){
 q vf_trial "set role authenticated; set request.jwt.claim.sub='$1';
 do \$\$ declare b jsonb; quote1 jsonb; sid uuid; begin
 sid:=(caja_operar('$c','estado')->>'id')::uuid;
 b:=jsonb_build_object('turno',sid,'cart','[{\"id\":\"$p\",\"qty\":1}]'::jsonb);
 quote1:=vf_ops('$c','quote',b);
 perform vf_ops('$c','sale',b||jsonb_build_object('quote',quote1,'split',jsonb_build_object('Efectivo',(quote1->>'total')::numeric)),'$2');
 end \$\$;"
}
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
sale "$c" "$k" >"$tmp/a" 2>&1 & one=$!
sale "$e" "$(q "$1" 'select gen_random_uuid()')" >"$tmp/b" 2>&1 & two=$!
wins=0
if wait "$one";then wins=$((wins+1));fi
if wait "$two";then wins=$((wins+1));fi
if [[ "$wins" != 1 ]] || ! grep -iq 'stock' "$tmp/"*; then cat "$tmp/"*;exit 1;fi
q "$1" "do \$\$ declare win uuid; req uuid; payload1 jsonb; begin
 assert (select stock=0 from products where id='$p');
 assert (select count(*)=1 from transactions where product_id='$p' and type='venta');
 select actor,request,payload into strict win,req,payload1 from vf_log where action='sale' and payload->'cart'->0->>'id'='$p';
 assert not has_function_privilege('anon','public.vf_resolver_venta(uuid,uuid)','execute');
 perform set_config('request.jwt.claim.sub',win::text,true);
 set local role authenticated;
 assert vf_resolver_venta('$c',req)='confirmed';
 perform vf_ops('$c','sale',payload1,req);
 assert vf_resolver_venta('$c','$late')='closed';
 assert vf_resolver_venta('$c','$late')='closed';
 begin perform vf_ops('$c','sale',payload1,'$late');assert false;
 exception when raise_exception then assert sqlerrm like '%otros datos%';end;
 perform set_config('request.jwt.claim.sub',case when win='$c' then '$e' else '$c' end,true);
 begin perform vf_resolver_venta('$c',req);assert false;
 exception when raise_exception then assert sqlerrm like 'Sin acceso%';end;
 reset role;
 assert (select count(*)=1 from transactions where product_id='$p' and type='venta');
 assert (select count(*)=1 from vf_records where kind='cobro' and data->>'solicitud'=req::text);
 end \$\$;"
echo "Última unidad, reintento, respuesta perdida y permisos verificados"
