(function(){
 "use strict";

 let sincronizando=false;
 let repetirSincronizacao=false;
 let dbSync=null;

 function novoId(){
  if(crypto.randomUUID) return crypto.randomUUID();
  return "rf-"+Date.now()+"-"+Math.random().toString(36).slice(2);
 }

 function novoUuid(){
  if(crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g,c=>{
   const r=Math.random()*16|0;
   return (c==="x"?r:(r&3|8)).toString(16);
  });
 }

 function uuidValido(valor){
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(valor||""));
 }

 function abrirBanco(){
  if(dbSync) return Promise.resolve(dbSync);
  return new Promise((resolve,reject)=>{
   const req=indexedDB.open("RotaFacilDB",2);
   req.onupgradeneeded=()=>{
    const db=req.result;
    if(!db.objectStoreNames.contains("encomendas")){
     db.createObjectStore("encomendas",{
      keyPath:"id",
      autoIncrement:true
     });
    }
    if(!db.objectStoreNames.contains("clientes")){
     db.createObjectStore("clientes",{
      keyPath:"id"
     });
    }
   };
   req.onsuccess=()=>{
    dbSync=req.result;
    dbSync.onversionchange=()=>{
     dbSync.close();
     dbSync=null;
    };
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

 async function todosClientesSync(){
  const db=await abrirBanco();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction("clientes","readonly");
   const req=tx.objectStore("clientes").getAll();
   req.onsuccess=()=>resolve(req.result||[]);
   req.onerror=()=>reject(req.error);
  });
 }

 async function gravarClienteSync(registro){
  const db=await abrirBanco();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction("clientes","readwrite");
   tx.objectStore("clientes").put(registro);
   tx.oncomplete=resolve;
   tx.onerror=()=>reject(tx.error);
   tx.onabort=()=>reject(tx.error);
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

 function normalizarTextoSync(valor){
  return String(valor || "")
   .normalize("NFD")
   .replace(/[\u0300-\u036f]/g,"")
   .toLowerCase()
   .replace(/[^a-z0-9]/g,"");
 }

 function chaveClienteSync(c){
  let telefone=String(c.telefone||"").replace(/\D/g,"");
  if(telefone.startsWith("55") && telefone.length>=12){
   telefone=telefone.slice(2);
  }
  if(telefone.length>=8) return "telefone:"+telefone;

  const nome=normalizarTextoSync(c.nome);
  const rua=normalizarTextoSync(c.rua);
  const numero=normalizarTextoSync(c.numero);
  const cep=String(c.cep||"").replace(/\D/g,"");

  return "endereco:"+[nome,rua,numero,cep].join("|");
 }

 function dadosClienteSync(dados){
  const campos=[
   "nome","telefone","cep","rua","numero","bairro",
   "complemento","cidade","estado","referencia",
   "latitude","longitude","fotoCasa","fotoCasaPath"
  ];

  const resultado={};
  for(const campo of campos){
   if(dados[campo]!==undefined){
    resultado[campo]=dados[campo];
   }
  }
  return resultado;
 }

 function dataRegistroCliente(registro){
  return Date.parse(
   registro?.atualizado_em ||
   registro?.data?.atualizado_em ||
   ""
  )||0;
 }

 function mesclarCliente(map,dados,userId,atualizadoEm){
  if(!dados) return;

  const chave=chaveClienteSync(dados);
  if(!chave || chave==="endereco:|||") return;

  const anterior=map.get(chave);
  const dataAnterior=dataRegistroCliente(anterior);
  const dataNova=Date.parse(atualizadoEm||"")||0;

  if(anterior && dataNova<dataAnterior) return;

  const campos=dadosClienteSync(dados);
  const dadosAnteriores=anterior?.data||{};

  const combinado={
   ...dadosAnteriores,
   ...campos,
   atualizado_em:atualizadoEm||new Date().toISOString()
  };

  if(!combinado.fotoCasa && dadosAnteriores.fotoCasa){
   combinado.fotoCasa=dadosAnteriores.fotoCasa;
  }
  if(!combinado.fotoCasaPath && dadosAnteriores.fotoCasaPath){
   combinado.fotoCasaPath=dadosAnteriores.fotoCasaPath;
  }

  const idAnterior=anterior?.id;

  map.set(chave,{
   id:uuidValido(idAnterior)?idAnterior:novoUuid(),
   user_id:userId,
   customer_key:chave,
   atualizado_em:combinado.atualizado_em,
   data:combinado
  });
 }

 async function sincronizarClientes(userId,supabase,locais,remotos){
  const locaisClientes=await todosClientesSync();
  const mapaClientes=new Map();

  for(const registro of locaisClientes){
   if(registro.user_id!==userId || !registro.customer_key) continue;

   const id=uuidValido(registro.id)?registro.id:novoUuid();
   mapaClientes.set(registro.customer_key,{
    ...registro,
    id,
    data:registro.data||{}
   });
  }

  const {data:clientesRemotos,error:erroClientes}=await supabase
   .from("customers")
   .select("id,customer_key,data")
   .eq("user_id",userId);

  if(erroClientes) throw erroClientes;

  for(const remoto of (clientesRemotos||[])){
   if(!remoto.customer_key) continue;

   const dados=remoto.data||{};
   const existente=mapaClientes.get(remoto.customer_key);
   const dataRemota=Date.parse(dados.atualizado_em||"")||0;
   const dataLocal=dataRegistroCliente(existente);

   if(!existente || dataRemota>dataLocal){
    mapaClientes.set(remoto.customer_key,{
     id:uuidValido(remoto.id)?remoto.id:novoUuid(),
     user_id:userId,
     customer_key:remoto.customer_key,
     atualizado_em:dados.atualizado_em||new Date().toISOString(),
     data:dados
    });
   }else if(existente && uuidValido(remoto.id)){
    existente.id=remoto.id;
   }
  }

  // Migra clientes antigos sem sobrescrever cadastros independentes.
  // Entre as encomendas antigas, escolhe a mais recentemente atualizada.
  const migracoes=new Map();

  function considerarMigracao(dados,atualizadoEm){
   if(!dados) return;

   const chave=chaveClienteSync(dados);
   if(!chave || chave==="endereco:|||") return;

   // Se já existe cadastro independente, ele é a fonte principal.
   if(mapaClientes.has(chave)) return;

   const dataNova=Date.parse(atualizadoEm||"")||0;
   const anterior=migracoes.get(chave);
   const dataAnterior=anterior
    ? (Date.parse(anterior.atualizadoEm||"")||0)
    : 0;

   if(!anterior || dataNova>dataAnterior){
    migracoes.set(chave,{
     dados,
     atualizadoEm:atualizadoEm||new Date().toISOString()
    });
   }
  }

  // Encomendas locais ativas.
  for(const entrega of locais){
   if(entrega.user_id!==userId || entrega._deleted===true) continue;

   considerarMigracao(
    entrega,
    entrega.atualizado_em
   );
  }

  // Encomendas remotas ativas.
  for(const remoto of (remotos||[])){
   if(!remoto.local_id) continue;

   const local=locais.find(r=>r.local_id===remoto.local_id);

   // Não recupera cliente de encomenda com exclusão pendente.
   if(local && local._deleted===true) continue;

   const dados=remoto.data||{};
   if(dados._deleted===true) continue;

   considerarMigracao(
    dados,
    remoto.updated_at||dados.atualizado_em
   );
  }

  // Cria somente os cadastros que ainda não existem.
  for(const [chave,migracao] of migracoes){
   if(mapaClientes.has(chave)) continue;

   mesclarCliente(
    mapaClientes,
    migracao.dados,
    userId,
    migracao.atualizadoEm
   );
  }

  const registros=[...mapaClientes.values()];

  // Baixa fotos que já existem na nuvem, quando necessário.
  for(const registro of registros){
   const dados=registro.data||{};

   if(
    dados.fotoCasaPath &&
    (!dados.fotoCasa || !String(dados.fotoCasa).startsWith("data:"))
   ){
    dados.fotoCasa=await baixarArquivo(dados.fotoCasaPath);
   }

   // Envia a foto da fachada antes de sincronizar o cadastro.
   if(
    typeof dados.fotoCasa==="string" &&
    dados.fotoCasa.startsWith("data:") &&
    !dados.fotoCasaPath
   ){
    dados.fotoCasaPath=await enviarArquivo(
     dados.fotoCasa,
     userId,
     "fachadas",
     registro.id
    );
   }

   dados.atualizado_em=registro.atualizado_em;
   registro.data=dados;

   await gravarClienteSync(registro);
  }

  // Grava os cadastros independentes na nuvem.
  const envio=registros.map(registro=>{
   const dados={...(registro.data||{})};
   delete dados.fotoCasa;

   return {
    id:registro.id,
    user_id:userId,
    customer_key:registro.customer_key,
    data:dados
   };
  });

  if(envio.length){
   const {error}=await supabase
    .from("customers")
    .upsert(envio,{onConflict:"user_id,customer_key"});

   if(error) throw error;
  }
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
  if(sincronizando){
   repetirSincronizacao=true;
   return;
  }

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

   // Busca os dados remotos antes de enviar exclusões.
   const {data:remotosAntes,error:erroRemotos}=await supabase
    .from("deliveries")
    .select("local_id,data,updated_at")
    .eq("user_id",userId);

   if(erroRemotos) throw erroRemotos;

   // Preserva e sincroniza os clientes antes de processar tombstones.
   await sincronizarClientes(
    userId,
    supabase,
    locais,
    remotosAntes||[]
   );

   const mapa=new Map(locais.map(r=>[r.local_id,r]));

   // Envia exclusões pendentes somente depois de preservar os clientes.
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

   // Busca novamente para considerar as exclusões recém-enviadas.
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

     const gpsRemotoValido=
      dadosRemotos.latitude!==null&&dadosRemotos.latitude!==undefined&&
      String(dadosRemotos.latitude).trim()!==""&&
      Number.isFinite(Number(dadosRemotos.latitude))&&
      dadosRemotos.longitude!==null&&dadosRemotos.longitude!==undefined&&
      String(dadosRemotos.longitude).trim()!==""&&
      Number.isFinite(Number(dadosRemotos.longitude));

     const gpsLocalValido=!!local&&
      local.latitude!==null&&local.latitude!==undefined&&
      String(local.latitude).trim()!==""&&
      Number.isFinite(Number(local.latitude))&&
      local.longitude!==null&&local.longitude!==undefined&&
      String(local.longitude).trim()!==""&&
      Number.isFinite(Number(local.longitude));

     if(local&&!gpsRemotoValido&&gpsLocalValido){
      novo.latitude=local.latitude;
      novo.longitude=local.longitude;
     }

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

   if(repetirSincronizacao){
    repetirSincronizacao=false;
    Promise.resolve().then(()=>sincronizar());
   }
  }
 }

 window.addEventListener("online",()=>sincronizar());
 window.addEventListener("focus",()=>sincronizar());
 document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible") sincronizar();
 });

 window.rotaSincronizar=sincronizar;
})();