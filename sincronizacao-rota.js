(function(){
 "use strict";

 let sincronizando=false;
 let dbSync=null;

 function novoId(){
  if(crypto.randomUUID) return crypto.randomUUID();
  return "rf-"+Date.now()+"-"+Math.random().toString(36).slice(2);
 }

 function abrirBanco(){
  if(dbSync) return Promise.resolve(dbSync);
  return new Promise((resolve,reject)=>{
   const req=indexedDB.open("RotaFacilDB",1);
   req.onsuccess=()=>{
    dbSync=req.result;
    dbSync.onversionchange=()=>dbSync.close();
    resolve(dbSync);
   };
   req.onerror=()=>reject(req.error);
  });
 }

 async function todosRegistros(){
  const db=await abrirBanco();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction("encomendas","readonly");
   const req=tx.objectStore("encomendas").getAll();
   req.onsuccess=()=>resolve(req.result||[]);
   req.onerror=()=>reject(req.error);
  });
 }

 async function apagarLocal(id){
  const db=await abrirBanco();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction("encomendas","readwrite");
   tx.objectStore("encomendas").delete(id);
   tx.oncomplete=resolve;
   tx.onerror=()=>reject(tx.error);
   tx.onabort=()=>reject(tx.error);
  });
 }

 async function gravar(dados){
  const db=await abrirBanco();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction("encomendas","readwrite");
   tx.objectStore("encomendas").put(dados);
   tx.oncomplete=resolve;
   tx.onerror=()=>reject(tx.error);
   tx.onabort=()=>reject(tx.error);
  });
 }


 async function enviarArquivo(arquivo,userId,pasta,localId){
  if(!arquivo) return null;
  let blob=arquivo;
  let tipo=arquivo.type||"image/jpeg";
  if(typeof arquivo==="string"){
   if(!arquivo.startsWith("data:")) return null;
   const resposta=await fetch(arquivo);
   blob=await resposta.blob();
   tipo=blob.type||"image/jpeg";
  }
  let extensao=tipo.includes("png")?"png":tipo.includes("webp")?"webp":"jpg";
  const caminho=userId+"/"+pasta+"/"+localId+"."+extensao;
  const {error}=await window.rotaSupabase.storage.from("rota-arquivos").upload(caminho,blob,{upsert:true,contentType:tipo});
  if(error) throw error;
  return caminho;
 }

 async function linkArquivo(caminho){
  if(!caminho) return null;

  const {data,error}=await window.rotaSupabase.storage
   .from("rota-arquivos")
   .createSignedUrl(caminho,3600);

  if(error) throw error;
  return data.signedUrl;
 }



 async function baixarArquivo(caminho){
  if(!caminho) return null;
  const url=await linkArquivo(caminho);
  const resposta=await fetch(url);
  if(!resposta.ok) throw new Error("Falha ao baixar imagem.");
  const blob=await resposta.blob();
  return await new Promise((resolve,reject)=>{
   const leitor=new FileReader();
   leitor.onload=()=>resolve(leitor.result);
   leitor.onerror=reject;
   leitor.readAsDataURL(blob);
  });
 }

 function dadosNuvem(registro){
  const dados={...registro};
  delete dados.id;
  delete dados.etiqueta;
  delete dados.fotoCasa;
  delete dados.comprovanteEntrega;
  delete dados.dataComprovante;
  return dados;
 }

 async function sincronizar(){
  if(sincronizando) return;
  const supabase=window.rotaSupabase;
  const userId=window.rotaUsuarioAtualId;
  if(!supabase||!userId) return;

  sincronizando=true;

  try{
   let locais=(await todosRegistros()).filter(r=>r.user_id===userId);

   for(const r of locais){
    if(!r.local_id) r.local_id=novoId();
    if(!r.atualizado_em) r.atualizado_em=new Date().toISOString();
    await gravar(r);
   }

   const mapa=new Map(locais.map(r=>[r.local_id,r]));

   // Envia exclusões que ficaram pendentes neste aparelho.
   for(const r of locais){
    if(r._deleted!==true) continue;

    const {error}=await supabase
     .from("deliveries")
     .upsert({
      user_id:userId,
      local_id:r.local_id,
      data:{_deleted:true},
      updated_at:r.atualizado_em
     },{onConflict:"user_id,local_id"});

    if(error) throw error;

    await apagarLocal(r.id);
    mapa.delete(r.local_id);
   }

   const {data:remotos,error}=await supabase
    .from("deliveries")
    .select("local_id,data,updated_at")
    .eq("user_id",userId);

   if(error) throw error;

   for(const remoto of (remotos||[])){
    if(!remoto.local_id) continue;

    const local=mapa.get(remoto.local_id);
    const dadosRemotos=remoto.data||{};

    if(dadosRemotos._deleted===true){
     const dataExclusao=Date.parse(remoto.updated_at||"")||0;
     const dataLocalExclusao=local?(Date.parse(local.atualizado_em||"")||0):0;

     if(!local || dataExclusao>=dataLocalExclusao){
      if(local && local.user_id===userId){
       await apagarLocal(local.id);
      }
      mapa.delete(remoto.local_id);
     }
     continue;
    }

    const dataRemota=Date.parse(remoto.updated_at||"")||0;
    const dataLocal=local?(Date.parse(local.atualizado_em||"")||0):0;

    if(!local || dataRemota>dataLocal){
     const novo={
      ...(local||{}),
      ...dadosRemotos,
      user_id:userId,
      local_id:remoto.local_id,
      atualizado_em:remoto.updated_at||new Date().toISOString()
     };

     if(local){
      novo.id=local.id;
      if(local.etiqueta) novo.etiqueta=local.etiqueta;
      if(local.fotoCasa) novo.fotoCasa=local.fotoCasa;
      if(local.comprovanteEntrega) novo.comprovanteEntrega=local.comprovanteEntrega;
      if(local.dataComprovante) novo.dataComprovante=local.dataComprovante;
     }else{
      delete novo.id;
     }

     if(dadosRemotos.fotoCasaPath && (!local || local.fotoCasaPath!==dadosRemotos.fotoCasaPath || !local.fotoCasa)){
      novo.fotoCasa=await baixarArquivo(dadosRemotos.fotoCasaPath);
      novo.fotoCasaPath=dadosRemotos.fotoCasaPath;
     }

     await gravar(novo);
     mapa.set(novo.local_id,novo);
    }
   }

   locais=Array.from(mapa.values());

   for(const r of locais){
    if(r._deleted===true) continue;
    if(typeof r.fotoCasa==="string" && r.fotoCasa.startsWith("data:") && !r.fotoCasaPath){
     r.fotoCasaPath=await enviarArquivo(r.fotoCasa,userId,"fachadas",r.local_id);
     await gravar(r);
    }
   }

   const envio=locais.map(r=>({
    user_id:userId,
    local_id:r.local_id,
    data:dadosNuvem(r),
    updated_at:r.atualizado_em||new Date().toISOString()
   }));

   if(envio.length){
    const {error:erroEnvio}=await supabase
     .from("deliveries")
     .upsert(envio,{onConflict:"user_id,local_id"});
    if(erroEnvio) throw erroEnvio;
   }

   if(typeof window.atualizar==="function") await window.atualizar();
   if(typeof window.atualizarMapaEntregas==="function") window.atualizarMapaEntregas();
   if(typeof window.atualizarGanhos==="function") window.atualizarGanhos();

   console.log("ROTA FÁCIL: sincronização concluída.");
  }catch(erro){
   console.error("Erro na sincronização:",erro);
   alert("Falha na sincronização: "+(erro.message||erro));
  }finally{
   sincronizando=false;
  }
 }

 window.addEventListener("online",()=>sincronizar());
 window.addEventListener("focus",()=>sincronizar());
 document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible") sincronizar();
 });

 window.rotaSincronizar=sincronizar;
})();
