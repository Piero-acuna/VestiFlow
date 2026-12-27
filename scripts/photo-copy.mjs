import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile,lstat,realpath} from "node:fs/promises";
import {join,resolve,sep} from "node:path";
const hash = data => createHash("sha256").update(data).digest("hex");
const valid = name => typeof name==="string" && /^[a-z0-9_-][a-z0-9_. -]{0,254}$/i.test(name) && !name.endsWith(".");
function check(path) {
  const parts=path.split("/");
  if (parts.length>12 || parts.length<2 || !parts.every(valid) || !/\.(jpg|jpeg|png|webp)$/i.test(path)) throw Error();
  return parts;
}
async function fresh(dest) {
  const dir=resolve(dest);
  const parent=await realpath(resolve(dir,".."));
  if ((parent+sep).startsWith(process.cwd()+sep)) throw Error();
  await mkdir(dir,{mode:0o700});
  return dir;
}
async function inventory(bucket,prefix="",out=new Map()) {
  if(prefix.split("/").length>12) throw Error();
  for(let offset=0;;) {
    const {data,error}=await bucket.list(prefix,{offset,limit:100,sortBy:{column:"name",order:"asc"}});
    if(error||!Array.isArray(data)) throw Error();
    if(!data.length) return out;
    for(const item of data) {
      if(!valid(item.name)) throw Error();
      const name=prefix?prefix+"/"+item.name:item.name;
      if(item.id===null) { await inventory(bucket,name,out); continue; }
      check(name);
      if(!item.id || out.has(name)) throw Error();
      out.set(name,JSON.stringify([item.id,item.updated_at,item.metadata?.size,item.metadata?.eTag]));
    }
    offset+=data.length;
    if(data.length<100) return out;
  }
}
export async function backup(bucket,dest,project) {
  const before=await inventory(bucket);
  if(!before.size) throw Error();
  const dir=await fresh(dest), files=[];
  for(const [path] of before) {
    const {data,error}=await bucket.download(path);
    if(error || !data?.size) throw Error();
    const bytes=Buffer.from(await data.arrayBuffer());
    const file=String(files.length)+".bin";
    await writeFile(join(dir,file),bytes,{flag:"wx",mode:0o600});
    files.push({path,size:bytes.length,sha256:hash(bytes)});
  }
  if(JSON.stringify([...before])!==JSON.stringify([...await inventory(bucket)])) throw Error();
  await writeFile(join(dir,"manifest.json"),JSON.stringify({schema:1,bucket:"product-photos",project,created:new Date().toISOString(),files}),{mode:0o600,flag:"wx"});
  return verify(dir);
}
export async function verify(dir,restoreTo) {
  const read=async name=>{
    const from=join(dir,name);
    if(!(await lstat(from)).isFile()) throw Error();
    return readFile(from);
  };
  const manifest=JSON.parse(await read("manifest.json"));
  const {files}=manifest;
  if(manifest.schema!==1 || manifest.bucket!=="product-photos" || !Array.isArray(files) || !files.length) throw Error();
  const seen=new Set();
  async function scan(dest) {
    for(const [index,entry] of files.entries()) {
      const parts=check(entry.path);
      const data=await read(index+".bin");
      if(!data.length || data.length!==entry.size || hash(data)!==entry.sha256) throw Error();
      if(!dest) {
        if(seen.has(entry.path)) throw Error();
        seen.add(entry.path);
      } else {
        const file=join(dest,...parts);
        await mkdir(resolve(file,".."),{recursive:true,mode:0o700});
        await writeFile(file,data,{flag:"wx",mode:0o600});
        if(hash(await readFile(file))!==entry.sha256) throw Error();
      }
    }
  }
  await scan();
  if(restoreTo) await scan(await fresh(restoreTo));
  return files.length;
}
