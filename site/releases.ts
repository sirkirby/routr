// The list of releases published at /releases.json, made from GitHub's release list when the site is built. A
// routr newer than 1.0.2 reads it to find its update, released ones too: its address and the fields it has stay,
// and it only ever gains fields. A release is on it once it is published and complete: its checksum file and the binary of every
// target are uploaded, so one that is still being uploaded is not on it yet. A file whose upload failed keeps its
// name on GitHub, empty and in another state than uploaded, so a name alone is no proof. A tag that is no routr
// version is left out.
// The file names are those of the updater (a test compares them): a name changed there and not here would take
// every release off the list.
export const RELEASE_FILES=['SHA256SUMS','routr-darwin-arm64','routr-darwin-x64','routr-linux-arm64','routr-linux-x64','routr-windows-x64.exe'];
const N='(?:0|[1-9]\\d*)';
const TAG=new RegExp(`^v${N}\\.${N}\\.${N}(?:-(?:alpha|beta|rc)\\.${N})?$`);
export type Listed={tag_name:string;prerelease:boolean;published_at:string};
// The names are GitHub's own, so what reads GitHub's list reads this one.
export function releaseIndex(rows:unknown,now=new Date()){
 const releases:Listed[]=[];
 for(const row of Array.isArray(rows)?rows:[]){
  const {tag_name,draft,prerelease,published_at,assets}=(row&&typeof row==='object'?row:{}) as Record<string,unknown>;
  if(typeof tag_name!=='string'||!TAG.test(tag_name)||draft!==false||typeof prerelease!=='boolean')continue;
  const uploaded=new Set((Array.isArray(assets)?assets:[]).map(asset=>{
   const {name,state,size}=(asset&&typeof asset==='object'?asset:{}) as Record<string,unknown>;
   return state==='uploaded'&&typeof size==='number'&&size>0?name:null;
  }));
  if(typeof published_at!=='string'||!RELEASE_FILES.every(name=>uploaded.has(name)))continue;
  releases.push({tag_name,prerelease,published_at});
 }
 return {schema:1,generated_at:now.toISOString(),releases};
}
