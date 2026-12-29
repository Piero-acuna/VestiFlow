import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {render,fireEvent,screen,cleanup} from "@testing-library/react";
import forge from "node-forge";
import EinvoiceSettings from "../../src/components/EinvoiceSettings";
import {checkFile} from "../../src/utils/pfx";
import {saveEinvoiceSettings} from "../../src/services/sunat";
test("Certificado de ensayo local y ubigeo incompleto sin enviar el archivo",async()=>{
 const original=globalThis.fetch;
 let sent=0;
 globalThis.fetch=async()=>{sent++;throw Error("Solicitud inesperada");};
 globalThis.__auth={};
 globalThis.FileReader=window.FileReader;
 globalThis.__fakeSupabase={auth:{getSession:async()=>({data:{session:{user:{id:"owner"}}}})},rpc:async()=>({data:{actorId:"owner",companyId:"a",settings:{provider:"sunat",environment:"beta"}}})};
 try{
  const {privateKey,publicKey}=forge.pki.rsa.generateKeyPair(2048);
  const cert=forge.pki.createCertificate();
  cert.publicKey=publicKey;
  cert.validity.notBefore=new Date(Date.now()-60000);
  cert.validity.notAfter=new Date(Date.now()+86400000);
  cert.setSubject([{name:"commonName",value:"SOLO PRUEBAS"}]);
  cert.setIssuer(cert.subject.attributes);
  cert.sign(privateKey,forge.md.sha256.create());
  const bytes=forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(privateKey,cert,"prueba")).getBytes();
  assert.throws(()=>checkFile(forge.util.encode64(bytes),"errada"),/contraseña/);
  const {container}=render(<EinvoiceSettings companyId="a"/>);
  const ubigeo=await screen.findByLabelText(/Ubigeo/);
  fireEvent.change(ubigeo,{target:{value:"14010"}});
  fireEvent.click(screen.getByText("Guardar facturación electrónica"));
  assert.ok(screen.getByText(/Completa los seis/));
  const file=new window.File([Uint8Array.from(bytes,c=>c.charCodeAt(0))],"prueba.pfx");
  fireEvent.change(container.querySelector('input[type=file]'),{target:{files:[file]}});
  await screen.findByText(/Archivo seleccionado/);
  fireEvent.change(screen.getByLabelText("Contraseña del certificado"),{target:{value:"prueba"}});
  fireEvent.click(screen.getByText("Validar certificado sin emitir"));
  await screen.findByText(/Archivo y contraseña verificados/);
  assert.equal(sent,0);
  globalThis.fetch=async()=>new Response(JSON.stringify({reason:"FE01",error:"no mostrar"}),{status:503});
  await assert.rejects(saveEinvoiceSettings("a",{}),/ubicación.*FE01/);
 }finally{cleanup();globalThis.fetch=original;delete globalThis.__fakeSupabase;delete globalThis.__auth;delete globalThis.FileReader;}
});
test("El formulario admite distintas regiones y conserva los ceros del ubigeo",async()=>{
 const original=globalThis.fetch;
 globalThis.__auth={};
 globalThis.__fakeSupabase={auth:{getSession:async()=>({data:{session:{user:{id:"owner"}}}})},rpc:async()=>({data:{actorId:"owner",companyId:"a",settings:{provider:"sunat",environment:"beta",enabled:false}}})};
 const sent=[];
 globalThis.fetch=async(_url,options)=>{
   const payload=JSON.parse(options.body);
   sent.push(payload);
   return Response.json({settings:payload});
 };
 try{
   render(<EinvoiceSettings companyId="a"/>);
   const ubigeo=await screen.findByLabelText(/Ubigeo/);
   for(const [code,region] of [["010101","Amazonas"],["150101","Lima"],["040101","Arequipa"],["140101","Lambayeque"]]){
     fireEvent.change(ubigeo,{target:{value:code}});
     fireEvent.change(screen.getByLabelText("Departamento"),{target:{value:region}});
     fireEvent.click(screen.getByText("Guardar facturación electrónica"));
     await screen.findByText("Guardado");
     assert.equal(sent.at(-1).ubigeo,code);
     assert.equal(sent.at(-1).departamento,region);
   }
 }finally{cleanup();globalThis.fetch=original;delete globalThis.__fakeSupabase;delete globalThis.__auth;}
});
