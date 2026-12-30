import test from "node:test";
import assert from "node:assert/strict";
import {stripTypeScriptTypes} from "node:module";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

test("VF75 · aviso anónimo sin selección de cuenta y recuperación solo con nueva aprobación",async()=>{
  const source=readFileSync("supabase/functions/vf-close-trial/index.ts","utf8").replace(/^import .+$/m,"");
  let worker,approved=false,finished=false,fail=true,reported=false;
  const uid="11111111-1111-1111-1111-111111111111";
  const files=new Set(Array.from({length:101},(_,i)=>uid+"/"+i+".jpg"));
  const db={rpc:async(name,args)=>{
    if(name==="vf_next_trial_job"){
      assert.equal(Object.keys(args).length,0);
      if(!approved)return {data:null};
      approved=false;
      return {data:{uid,paths:[...files],token:"a".repeat(64)}};
    }
    assert.equal(args.p_uid,uid);
    assert.equal(args.p_token,"a".repeat(64));
    if(name==="vf_trial_checkpoint")return {data:files.size};
    if(name==="vf_fail_trial_job"){reported=true;return {data:true};}
    assert.equal(name,"vf_finish_trial_close");
    assert.equal(files.size,0);
    finished=true;
    return {data:true};
  },storage:{from:bucket=>({remove:async paths=>{
    assert.equal(bucket,"product-photos");
    if(files.size===1 && fail)return {error:true};
    for(const file of paths)assert(files.delete(file));
    return {};
  }})}};
  runInNewContext(stripTypeScriptTypes(source),{Response,createClient:()=>db,Deno:{serve:f=>worker=f,env:{get:()=>""}}});
  const call=(headers={})=>worker(new Request("https://example.invalid",{method:"POST",headers,body:"{}"}));
  assert.equal((await call()).status,202);
  assert.equal(files.size,101);
  approved=true;
  assert.equal((await call({"x-vf-job":uid})).status,400);
  assert(approved);
  const response=await call();
  assert.equal(response.status,202);
  assert.equal(await response.text(),"");
  assert(reported && !finished);
  assert.equal(files.size,1);
  fail=false;
  await call();
  assert(!finished);
  approved=true;
  await call();
  assert(finished);
});
