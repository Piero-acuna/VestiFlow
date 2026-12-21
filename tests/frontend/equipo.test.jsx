import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { subscribeToEmployees } from "../../src/services/firestore/employees.js";

test("Equipo descarta respuestas anteriores al recuperar la pestaña o cerrar el panel", async () => {
  const pending = [], received = [];
  let channels = 0;
  globalThis.__fakeSupabase = {
    from(table) {
      assert.equal(table,"users");
      return {
        select(fields) {assert.equal(fields,"id,name,email,role,active,permissions");return this;},
        eq(key,company) {assert.equal(key,"company_id");assert.equal(company,"c1");return this;},
        order() {return new Promise(resolve => pending.push(resolve));},
      };
    },
    channel() {channels++;return {on(){return this;},subscribe(){return this;}};},
    removeChannel(){channels--;},
  };
  const stop = subscribeToEmployees("c1",rows=>received.push(rows[0].uid),()=>assert.fail());
  const restore = () => window.dispatchEvent(new window.PageTransitionEvent("pageshow",{persisted:true}));
  restore();
  pending[1]({data:[{id:"actual"}]});
  await Promise.resolve();
  pending[0]({data:[{id:"anterior"}]});
  await Promise.resolve();
  restore();
  stop();
  pending[2]({data:[{id:"tarde"}]});
  await Promise.resolve();
  assert.deepEqual(received,["actual"]);
  assert.equal(channels,0);
});
