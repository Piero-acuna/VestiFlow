import "./setup.mjs";
import React from "react";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, cleanup, waitFor, act } from "@testing-library/react";
import { AuthProvider, useAuth } from "../../src/contexts/AuthContext.jsx";
import { reportClientError, __resetTelemetry } from "../../src/utils/telemetry.js";

const STRONG = "Tomate azul bajo la lluvia 77";
const sessionFor = (meta = {}) => ({ access_token: "t", user: { id: "u1", email: "ana.torres@tienda.pe", user_metadata: { name: "Ana Torres", ...meta }, identities: [{ provider: "email" }] } });

function setup({ session = null, updateUser, signUp } = {}) {
  const fake = {
    calls: { updateUser: [], signOut: 0, signUp: [] },
    emit: null,
    channel: () => ({on(_type, _filter, fn){fake.refresh=fn;return this;},subscribe(){return this;}}),
    removeChannel:()=>{fake.refresh=null;},
    auth: {
      getSession: async () => ({ data: { session } }),
      onAuthStateChange: (cb) => { fake.emit = cb; return { data: { subscription: { unsubscribe() {} } } }; },
      updateUser: async (a) => { fake.calls.updateUser.push(a); return updateUser ? updateUser(a) : { data: {}, error: null }; },
      signOut: async () => { fake.calls.signOut++; return {}; },
      signUp: async (a) => { fake.calls.signUp.push(a); return signUp ? signUp(a) : { data: { session: null, user: { id: "u9" } }, error: null }; },
    },
  };
  globalThis.__fakeSupabase = fake;
  globalThis.__svc = {
    getUserProfile: async () => ({ id: "u1", name: "Ana Torres", companyId: "c1", role: "empleado", active: true }),
    getCompanyProfile: async () => ({ name: "Tienda", country: "PE", paymentGateway: "culqi", currencyCode: "PEN", currencySymbol: "S/" }),
    createCompany: async () => {},
  };
  return fake;
}
function Probe() {
  const a = useAuth(); React.useLayoutEffect(() => { globalThis.__ctx = a; }, [a]);
  return <div data-testid="p">{`${a.currentUser ? String(a.currentUser.mustChangePassword) : "nouser"}|${a.recoveryMode}|${a.loading ? "loading" : "ready"}`}</div>;
}
const mount = async () => { render(<AuthProvider><Probe /></AuthProvider>); await waitFor(() => assert.match(screen.getByTestId("p").textContent, /ready/)); };
const probe = () => screen.getByTestId("p").textContent;
// Una promesa que RECHAZA no se puede envolver en act(): React descarta el render programado al salir por
// excepción y el estado no se pinta (artefacto de act; en el navegador no existe). Se llama sin act y los
// efectos visibles se esperan con waitFor, como haría la app real.
const rejectsWith = async (fn, re) => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  try { await assert.rejects(fn, re); } finally { globalThis.IS_REACT_ACT_ENVIRONMENT = true; }
};

beforeEach(() => { sessionStorage.clear(); });
afterEach(cleanup);

test("normalizeUser: user_metadata.must_change_password=true → mustChangePassword", async () => {
  setup({ session: sessionFor({ must_change_password: true }) }); await mount();
  assert.equal(probe(), "true|false|ready");
});

test("sin la marca, un usuario normal NO es forzado a cambiar", async () => {
  setup({ session: sessionFor() }); await mount();
  assert.equal(probe(), "false|false|ready");
});

test("changePassword OK: updateUser recibe la contraseña Y apaga la marca en la MISMA llamada", async () => {
  const fake = setup({ session: sessionFor({ must_change_password: true }) }); await mount();
  await act(async () => { await globalThis.__ctx.changePassword(STRONG); });
  assert.equal(fake.calls.updateUser.length, 1);
  assert.deepEqual(fake.calls.updateUser[0], { password: STRONG, data: { must_change_password: false } });
  assert.equal(probe(), "false|false|ready");
});

test("contraseña débil: se rechaza ANTES de llamar a Supabase y se informa", async () => {
  const fake = setup({ session: sessionFor({ must_change_password: true }) }); await mount();
  await rejectsWith(() => globalThis.__ctx.changePassword("123456"), /Mínimo 10/);
  await rejectsWith(() => globalThis.__ctx.changePassword("Password123!"), /común/);
  await rejectsWith(() => globalThis.__ctx.changePassword("mi-torres-2024!"), /nombre|correo/);
  assert.equal(fake.calls.updateUser.length, 0);
  assert.equal(probe(), "true|false|ready", "sigue obligado a cambiarla");
  await waitFor(() => assert.match(globalThis.__ctx.authError, /nombre|correo/)); // act() que termina en excepción no vacía las actualizaciones pendientes
});

test("Supabase responde same_password → mensaje en español y sigue obligado", async () => {
  setup({ session: sessionFor({ must_change_password: true }), updateUser: async () => ({ error: { code: "same_password", message: "New password should be different from the old password." } }) }); await mount();
  await rejectsWith(() => globalThis.__ctx.changePassword(STRONG), /distinta de la actual/);
  assert.equal(probe(), "true|false|ready");
});

test("Supabase responde weak_password (ajuste del servidor más estricto) → mensaje claro", async () => {
  setup({ session: sessionFor(), updateUser: async () => ({ error: { code: "weak_password", message: "x" } }) }); await mount();
  await rejectsWith(() => globalThis.__ctx.changePassword(STRONG), /demasiado débil/);
});

test("evento PASSWORD_RECOVERY activa el modo recuperación (y lo recuerda en sessionStorage)", async () => {
  const fake = setup({ session: sessionFor() }); await mount();
  assert.equal(probe(), "false|false|ready");
  await act(async () => { await fake.emit("PASSWORD_RECOVERY", sessionFor()); });
  assert.equal(probe(), "false|true|ready");
  assert.equal(sessionStorage.getItem("invenxio.recovery"), "1");
  await act(async () => { await globalThis.__ctx.changePassword(STRONG); });
  assert.equal(probe(), "false|false|ready");
  assert.equal(sessionStorage.getItem("invenxio.recovery"), null);
});

test("un refresco de página en medio de la recuperación NO la pierde", async () => {
  sessionStorage.setItem("invenxio.recovery", "1");
  setup({ session: sessionFor() }); await mount();
  assert.equal(probe(), "false|true|ready");
});

test("logout limpia el modo recuperación y cierra la sesión", async () => {
  const fake = setup({ session: sessionFor() }); sessionStorage.setItem("invenxio.recovery", "1"); await mount();
  await act(async () => { await globalThis.__ctx.logout(); });
  assert.equal(fake.calls.signOut, 1);
  assert.equal(sessionStorage.getItem("invenxio.recovery"), null);
  assert.match(probe(), /\|false\|/);
});

test("register: contraseña débil se rechaza ANTES de signUp, con el mensaje real (no el genérico)", async () => {
  const fake = setup(); await mount();
  await rejectsWith(() => globalThis.__ctx.register("ana@x.pe", "abc12345", "Ana", "Mi Tienda"), /Mínimo 10/);
  assert.equal(fake.calls.signUp.length, 0);
  await waitFor(() => assert.match(globalThis.__ctx.authError, /Mínimo 10/));
  await act(async () => { await globalThis.__ctx.register("ana@x.pe", STRONG, "Ana", "Mi Tienda"); });
  assert.equal(fake.calls.signUp.length, 1);
  assert.equal(fake.calls.signUp[0].password, STRONG);
});

test("telemetría: AuthContext pasa el token de sesión (y lo retira al cerrar sesión) para asociar errores al usuario", async () => {
  __resetTelemetry();
  const fake = setup({ session: { ...sessionFor(), access_token: "jwt-abc" } }); await mount();
  const sent = []; const deps = { enabled: true, fetchFn: async (u, i) => { sent.push(i.headers); return {}; }, win: { location: { pathname: "/" } } };
  reportClientError(new Error("con sesión"), {}, deps);
  assert.equal(sent[0].Authorization, "Bearer jwt-abc");
  await act(async () => { await fake.emit("SIGNED_OUT", null); });
  reportClientError(new Error("sin sesión"), {}, deps);
  assert.equal(sent[1].Authorization, undefined);
});

test("Al volver a la pestaña se actualizan permisos y se cierra el acceso desactivado", async () => {
  const fake = setup({ session: sessionFor() });
  await mount();
  const profile = globalThis.__ctx.userProfile;
  globalThis.__svc.getUserProfile = async () => ({ ...profile, permissions: { registrar_ventas: false } });
  await act(async () => window.dispatchEvent(new window.Event("focus")));
  await waitFor(() => assert.equal(globalThis.__ctx.userProfile.permissions.registrar_ventas, false));
  globalThis.__svc.getUserProfile = async () => ({ ...profile, active: false });
  await act(async () => window.dispatchEvent(new window.Event("focus")));
  await waitFor(() => assert.equal(fake.calls.signOut, 1));
  assert.equal(globalThis.__ctx.currentUser, null);
  assert.equal(globalThis.__ctx.companyId, null);
});

test("Una consulta de perfil tardía no restaura una empresa tras salir", async () => {
  const fake = setup();
  await mount();
  let resolveCompany;
  globalThis.__svc.getCompanyProfile = () => new Promise(resolve => { resolveCompany = resolve; });
  await act(async () => fake.emit("SIGNED_IN",sessionFor()));
  await waitFor(() => assert.equal(typeof resolveCompany,"function"));
  await act(async () => fake.emit("SIGNED_OUT",null));
  await act(async () => resolveCompany({ name:"Anterior" }));
  assert.equal(globalThis.__ctx.currentUser,null);
  assert.equal(globalThis.__ctx.userProfile,null);
  assert.equal(globalThis.__ctx.companyId,null);
  assert.equal(globalThis.__ctx.companyName,"");
});

test("Cambiar de cuenta limpia la empresa anterior antes de recibir el nuevo perfil", async () => {
  const fake = setup({session: sessionFor()});
  await mount();
  let resume;
  globalThis.__svc.getUserProfile = () => new Promise(resolve => { resume = resolve; });
  const session = sessionFor();
  session.user.id = "u2";
  await act(async () => fake.emit("SIGNED_IN",session));
  await waitFor(() => assert.equal(typeof resume,"function"));
  assert.equal(globalThis.__ctx.userProfile,null);
  assert.equal(globalThis.__ctx.companyId,null);
  assert.equal(globalThis.__ctx.loading,true);
  await act(async () => resume({id:"u2",role:"empleado",companyId:"c2",active:true}));
  assert.equal(globalThis.__ctx.companyId,"c2");
  assert.equal(globalThis.__ctx.loading,false);
});

test("El evento de equipo vuelve a leer el permiso financiero de la sesión",async()=>{
 const fake=setup({session:sessionFor()});
 const original=globalThis.__svc.getUserProfile;
 let financial=true;
 globalThis.__svc.getUserProfile=async()=>({...await original(),permissions:{ver_metricas_financieras:financial}});
 await mount();
 assert.equal(globalThis.__ctx.userProfile.permissions.ver_metricas_financieras,true);
 financial=false;
 await act(async()=>fake.refresh({new:{permissions:{ver_metricas_financieras:true}}}));
 assert.equal(globalThis.__ctx.userProfile.permissions.ver_metricas_financieras,false);
});
