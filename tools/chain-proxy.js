// Proxy locale senza auth per Chromium: inoltra CONNECT al proxy di uscita VM.
const http=require('http'); const net=require('net');
function startChainProxy(){
  const raw=process.env.https_proxy||process.env.HTTPS_PROXY;
  if(!raw) return Promise.resolve(null);
  const up=new URL(raw);
  const auth='Basic '+Buffer.from(decodeURIComponent(up.username)+':'+decodeURIComponent(up.password)).toString('base64');
  const server=http.createServer((req,res)=>{
    // richieste http:// assolute: inoltra via upstream
    const opts={host:up.hostname,port:up.port,path:req.url,method:req.method,
      headers:{...req.headers,'proxy-authorization':auth}};
    const r=http.request(opts,resp=>{res.writeHead(resp.statusCode,resp.headers);resp.pipe(res);});
    r.on('error',()=>{res.writeHead(502);res.end();}); req.pipe(r);
  });
  server.on('connect',(req,clientSocket,head)=>{
    const upstream=net.connect(Number(up.port),up.hostname,()=>{
      upstream.write(`CONNECT ${req.url} HTTP/1.1\r\nHost: ${req.url}\r\nProxy-Authorization: ${auth}\r\nProxy-Connection: keep-alive\r\n\r\n`);
    });
    let buf=Buffer.alloc(0);
    const onData=chunk=>{
      buf=Buffer.concat([buf,chunk]);
      const idx=buf.indexOf('\r\n\r\n');
      if(idx===-1) return;
      upstream.removeListener('data',onData);
      const headStr=buf.slice(0,idx).toString();
      if(/ 200 /.test(headStr)){
        clientSocket.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: filiquiz-chain\r\n\r\n');
        const rest=buf.slice(idx+4); if(rest.length) upstream.unshift(rest);
        if(head&&head.length) upstream.write(head);
        clientSocket.pipe(upstream); upstream.pipe(clientSocket);
      } else { clientSocket.write(buf); clientSocket.end(); upstream.end(); }
    };
    upstream.on('data',onData);
    upstream.on('error',()=>clientSocket.destroy());
    clientSocket.on('error',()=>upstream.destroy());
  });
  return new Promise(resolve=>server.listen(0,'127.0.0.1',()=>{
    resolve({server,url:`http://127.0.0.1:${server.address().port}`});
  }));
}
module.exports={startChainProxy};
if(require.main===module){ startChainProxy().then(p=>console.log(p&&p.url)); }
