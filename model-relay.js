"use strict";
// Only share download_model, never browser control, credentials or arbitrary commands.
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
    throw Error("Model relay authentication failed");
}
function serve(socket,key,validator,call,cancel) {
  const challenge=nonce(), id=Symbol("download");
  const timer=setTimeout(()=>socket.terminate(),5000);
  socket.once("close",()=>{clearTimeout(timer);cancel(id);});
  socket.send(challenge);
  socket.once("message",async raw=>{
    let request, response;
    try {
      if(raw.length>16384) throw Error();
      const {text,proof}=JSON.parse(raw);
      verify(key,"request",challenge,text,proof);
      request=JSON.parse(text);
      if(!validator(request.args) || !/^[a-f0-9]{64}$/.test(request.token)) throw Error();
    } catch { return socket.close(1008,"Invalid model request"); }
    clearTimeout(timer);
    try { response={result:await call(id,"download_model",request.args)}; }
    catch(e){ response={error:e.message}; }
    if(socket.readyState!==WebSocket.OPEN)return;
    const text=JSON.stringify(response);
    socket.send(JSON.stringify({text,proof:tag(key,"reply",request.token,text).toString("hex")}));
    socket.close();
  });
}
function client(key,port){
  const active=new Map();
  const cancel=id=>active.get(id)?.terminate();
  function call(id,tool,args){
    if(tool!=="download_model")throw Error("Shared session supports only download_model");
    return new Promise((resolve,reject)=>{
      const socket=new WebSocket("ws://127.0.0.1:"+port+"/bridge",{
        headers:{"X-Gecko-Model":"1"},maxPayload:65536,handshakeTimeout:4000
      });
      const token=nonce();
      active.set(id,socket);
      const timer=setTimeout(()=>socket.terminate(),125000);
      socket.on("error",reject);
      socket.once("close",()=>{
        clearTimeout(timer);active.delete(id);
        reject(Error("Model relay disconnected or unavailable"));
      });
      socket.once("message",raw=>{
        const challenge=String(raw);
        if(!/^[a-f0-9]{64}$/.test(challenge))return socket.terminate();
        const text=JSON.stringify({token,args});
        socket.send(JSON.stringify({text,proof:tag(key,"request",challenge,text).toString("hex")}));
        socket.once("message",data=>{
          try{
            const reply=JSON.parse(data);
            verify(key,"reply",token,reply.text,reply.proof);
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
