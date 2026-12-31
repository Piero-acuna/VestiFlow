import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {visibleRefresh} from "../../src/utils/visibleRefresh";
const wait=()=>new Promise(r=>setTimeout(r,30));
test("Una lectura por ráfaga, ninguna al ocultar o desmontar y datos nuevos al volver", async()=>{
  let calls=0;
  const old=Object.getOwnPropertyDescriptor(document,"visibilityState");
  const visibility=v=>{
    Object.defineProperty(document,"visibilityState",{value:v,configurable:true});
    document.dispatchEvent(new window.Event("visibilitychange"));
  };
  visibility("visible");
  const stop=visibleRefresh(()=>calls++,{delay:5,online:true});
  try {
    await wait();
    assert.equal(calls,1);
    for(let n=0;n<10;n++) window.dispatchEvent(new window.Event("focus"));
    visibility("visible");
    window.dispatchEvent(new window.Event("online"));
    await wait();
    assert.equal(calls,2);
    visibility("hidden");
    window.dispatchEvent(new window.Event("focus"));
    await wait();
    assert.equal(calls,2);
    visibility("visible");
    await wait();
    assert.equal(calls,3);
    visibility("visible");
    stop();
    await wait();
    assert.equal(calls,3);
  } finally {
    stop();
    if(old) Object.defineProperty(document,"visibilityState",old);
    else delete document.visibilityState;
  }
});
