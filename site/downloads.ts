// The Pages build and browser use the same public aggregate. Updates count as downloads.
export async function releaseDownloads(){
 try{
  const response=await fetch('https://api.chriskirby.net/v1/projects/routr',{
   credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(3500)
  });
  if(!response.ok)return null;
  const project=await response.json();
  if(project?.repo!=='sirkirby/routr')return null;
  const {total,updated}=project.downloads?.releases??{};
  if(!Number.isSafeInteger(total)||total<0||typeof updated!=='string')return null;
  const timestamp=Date.parse(updated);
  if(!Number.isFinite(timestamp))return null;
  const date=new Date(timestamp).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
  return {timestamp,date,label:total.toLocaleString('en-US')+(total===1?' download':' downloads')};
 }catch{
  // An unavailable project API must never interrupt installation or publication.
  return null;
 }
}
