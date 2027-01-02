"use strict";
// Keep v1 model-only for older clients. v2 authenticates the owner before sending arguments.
const validNonce = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const { WebSocket } = require("ws");
const { randomBytes, createHmac, timingSafeEqual } = require("node:crypto");
const nonce = () => randomBytes(32).toString("hex");
function tag(key, role, challenge, text) {
  return createHmac("sha256", Buffer.from(key,"hex"))
    .update(JSON.stringify(["gecko-model-v1",role,challenge,text])).digest();
}
function verify(key, role, challenge, text, proof) {
  if(typeof proof !== "string" || !/^[a-f0-9]{64}$/.test(proof) ||
     !timingSafeEqual(tag(key,role,challenge,text),Buffer.from(proof,"hex")))
    throw Error("Gecko relay authentication failed");
}
function serve(socket,key,validator,call,cancel,session) {
  const full = !!session;
  const challenge=nonce(), id=Symbol("relay");
  const timer=setTimeout(()=>socket.terminate(),5000);
  socket.once("close",()=>{clearTimeout(timer);cancel(id);});
  socket.send(full ? JSON.stringify({
    challenge, proof:tag(key,"owner-v2",session.token,challenge).toString("hex")
  }) : challenge);
  socket.once("message",async raw=>{
    let request, response;
    try {
      if(raw.length>(full ? 256*1024 : 16384)) throw Error();
      const {text,proof}=JSON.parse(raw);
      verify(key,full ? "request-v2" : "request",challenge,text,proof);
      request=JSON.parse(text);
      if(!validNonce(request.token)) throw Error();
      if(full) {
        if(request.token!==session.token) throw Error();
        if(request.tool!==null && !session.validators.get(request.tool)?.(request.args)) throw Error();
      } else if(!validator(request.args)) throw Error();
    } catch { return socket.close(1008,"Invalid relay request"); }
    clearTimeout(timer);
    try {
      const tool=full ? request.tool : "download_model";
      response={result:tool===null ? [...session.validators.keys()] : await call(id,tool,request.args)};
    }
    catch(e){ response={error:e.message}; }
    if(socket.readyState!==WebSocket.OPEN)return;
    const text=JSON.stringify(response);
    socket.send(JSON.stringify({text,proof:tag(key,full ? "reply-v2" : "reply",request.token,text).toString("hex")}));
    socket.close();
  });
}
function client(key,port,full=false){
  const active=new Map();
  const cancel=id=>active.get(id)?.terminate();
  function call(id,tool,args){
    if(active.has(id)) throw Error("Duplicate active request ID");
    if(!full && tool!=="download_model")throw Error("Shared session supports only download_model");
    return new Promise((resolve,reject)=>{
      const token=nonce();
      const socket=new WebSocket("ws://127.0.0.1:"+port+"/bridge",{
        headers:full ? {"X-Gecko-Relay":token} : {"X-Gecko-Model":"1"},
        maxPayload:full ? 26*1024*1024 : 65536,handshakeTimeout:4000
      });
      active.set(id,socket);
      let timer=setTimeout(()=>socket.terminate(),5000);
      const cleanup=()=>{
        clearTimeout(timer);
        if(active.get(id)===socket) active.delete(id);
      };
      socket.on("error",error=>{cleanup();reject(error);});
      socket.once("close",()=>{
        cleanup();
        reject(Error("Gecko relay disconnected or unavailable"));
      });
      socket.once("message",raw=>{
        let challenge=String(raw);
        if(full) {
          try {
            const hello=JSON.parse(raw);
            challenge=hello.challenge;
            verify(key,"owner-v2",token,challenge,hello.proof);
          } catch {return socket.terminate();}
        }
        if(!validNonce(challenge))return socket.terminate();
        clearTimeout(timer);
        timer=setTimeout(()=>socket.terminate(),["download_model","download","download_images","download_documents","export_page"].includes(tool) ? 86600000 : 155000);
        const text=JSON.stringify({token,args,tool:full ? tool : undefined});
        socket.send(JSON.stringify({text,proof:tag(key,full ? "request-v2" : "request",challenge,text).toString("hex")}));
        socket.once("message",data=>{
          cleanup();
          try{
            const reply=JSON.parse(data);
            verify(key,full ? "reply-v2" : "reply",token,reply.text,reply.proof);
            const response=JSON.parse(reply.text);
            if(response.error)throw Error(response.error);
            resolve(response.result);
          }catch(e){reject(e);}
          socket.close();
        });
      });
    });
  }
  return {call,cancel,close(){for(const socket of active.values())socket.terminate();}};
}
module.exports={serve,client};
