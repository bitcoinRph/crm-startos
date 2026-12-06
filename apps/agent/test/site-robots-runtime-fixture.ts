import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertStaticRuntimeSandbox } from "./site-static-runtime-preflight";

// No process/listener is created until the shared kernel + exact-binary guard passes.
export function robotsRuntimeFixture(mode: string) {
	const node = assertStaticRuntimeSandbox();
	const directory = mkdtempSync(join(tmpdir(), "robots-runtime-"));
	try {
		const key = join(directory, "key.pem"),
			cert = join(directory, "cert.pem"),
			trust = join(directory, "trust.mjs");
		const hostname =
			mode === "wrong-name" ? "other.example.com" : "s3-fixture.example.com";
		execFileSync(
			"openssl",
			[
				"req",
				"-x509",
				"-newkey",
				"rsa:2048",
				"-nodes",
				"-keyout",
				key,
				"-out",
				cert,
				"-days",
				"1",
				"-subj",
				`/CN=${hostname}`,
				"-addext",
				`subjectAltName=DNS:${hostname}`,
			],
			{ env: {}, stdio: "ignore" },
		);
		writeFileSync(
			trust,
			`import https from 'node:https';import assert from 'node:assert/strict';
const request=https.request;let readers=0,bytes=0,firstChunk=0,destroyed=0,ticks=0;const started=process.memoryUsage().rss;
const tick=setInterval(()=>ticks++,10);tick.unref();
https.request=(options,callback)=>{
assert.equal(options.rejectUnauthorized,true);assert.equal(options.servername,'s3-fixture.example.com');assert.equal(options.minVersion,'TLSv1.2');assert.equal(options.headers.host,'s3-fixture.example.com');assert.equal(options.headers['accept-encoding'],'identity');assert.equal(options.headers.accept,'text/plain');
return request({...options,${mode === "untrusted" ? "" : `ca:${JSON.stringify(readFileSync(cert, "utf8"))}`}},incoming=>{
 const on=incoming.on,destroy=incoming.destroy;incoming.on=function(event,...args){if(event==='data'){readers++;const handler=args[0];args[0]=chunk=>{if(!firstChunk)firstChunk=chunk.length;bytes+=chunk.length;handler(chunk);};}return on.call(this,event,...args);};incoming.destroy=function(...args){destroyed++;return destroy.apply(this,args);};
 ${mode === "stalled-raw" ? "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,250);" : ""}
 ${mode === "wedged" ? "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,3000);" : ""}
 ${mode === "buffer-control" ? "globalThis.retained=Buffer.alloc(64*1024*1024,1);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,250);" : ""}
 callback(incoming);
});};
process.on('exit',()=>process.stderr.write(JSON.stringify({readers,bytes,firstChunk,destroyed,ticks,started,rss:process.memoryUsage().rss,node:process.versions.node,environment:Object.keys(process.env)})));`,
		);
		const entry = join(directory, "entry.ts"),
			output = join(directory, "parent.mjs");
		writeFileSync(
			entry,
			`import https from 'node:https';import cp from 'node:child_process';import {readFileSync} from 'node:fs';import {gzipSync,deflateSync,brotliCompressSync} from 'node:zlib';
import {inspectSiteRobots} from ${JSON.stringify(resolve("agent/lib/site-robots.ts"))};
import {siteStaticTransport} from ${JSON.stringify(resolve("agent/lib/site-static-transport.ts"))};
const mode=${JSON.stringify(mode)},attempts=[],received=[],sni=[],lookups=[],telemetry=[],workers=[],workerCloses=[];
const spawn=cp.spawn;cp.spawn=(command,args,options)=>{
 attempts.push({command,args,options});const forwarded=[...args];forwarded[forwarded.indexOf('/usr/local/bin/node')]=${JSON.stringify(node)};forwarded.splice(-1,0,${JSON.stringify(`--allow-fs-read=${trust}`)},${JSON.stringify(`--import=${trust}`)});
 const child=spawn(command,forwarded,{...options,stdio:['pipe','pipe','pipe']});const stats={pid:child.pid,peakKiB:0,reaped:false};workers.push(stats);let err='';child.stderr.on('data',c=>err+=c);const sample=()=>{try{const text=readFileSync('/proc/'+child.pid+'/status','utf8');stats.peakKiB=Math.max(stats.peakKiB,Number(text.match(/VmHWM:\\s+(\\d+)/)?.[1]??0));}catch{}};const interval=setInterval(sample,2);workerCloses.push(new Promise(resolve=>child.on('close',()=>{sample();clearInterval(interval);stats.reaped=true;if(err)telemetry.push(JSON.parse(err));resolve();})));return child;
};
let globalFetches=0;globalThis.fetch=()=>{globalFetches++;throw Error('global fetch forbidden');};
siteStaticTransport.lookup=async(host)=>{lookups.push(host);return mode==='redirect-rebind'&&lookups.length>1?[{address:'10.0.0.1',family:4}]:[{address:'93.184.216.34',family:4},{address:'1.1.1.1',family:4}];};
const compressedMode=['gzip','tiny-gzip','br','deflate'].includes(mode);
const expanded=Buffer.alloc(!compressedMode?0:mode==='gzip'?64*1024*1024:1024*1024,35);
const compressed=!compressedMode?Buffer.alloc(0):mode==='br'?brotliCompressSync(expanded,{params:{0:1}}):mode==='deflate'?deflateSync(expanded):gzipSync(expanded);
const server=https.createServer({key:readFileSync(${JSON.stringify(key)}),cert:readFileSync(${JSON.stringify(cert)})},(req,res)=>{
 received.push({method:req.method,host:req.headers.host,ip:req.socket.localAddress,path:req.url,accept:req.headers.accept,encoding:req.headers['accept-encoding']});
 if(mode==='get-reset')return req.socket.destroy();
 if(mode==='redirect-good'&&req.url==='/robots.txt'||mode==='redirect-rebind'){res.writeHead(302,{location:'/policy'});return res.end();}
 if(mode==='redirect-blocked'){res.writeHead(302,{location:'https://weibo.com/policy'});return res.end();}
 if(mode==='404'||mode==='503'){res.writeHead(Number(mode),{'content-type':'text/html'});return res.end('ignored');}
 if(mode==='duplicate-content-type'){res.writeHead(200,['Content-Type','text/plain','Content-Type','text/html']);return res.end('User-agent: *\\nAllow: /');}
 if(['gzip','tiny-gzip','br','deflate'].includes(mode)){res.writeHead(200,{'content-type':'text/plain','content-encoding':mode==='tiny-gzip'?'gzip':mode});return res.end(compressed);}
 if(mode==='wrong-media'){res.writeHead(200,{'content-type':'text/html'});return res.end('User-agent: *\\nAllow: /');}
 if(mode==='length-cap'){res.writeHead(200,{'content-type':'text/plain','content-length':String(512*1024+1)});res.flushHeaders();return;}
 res.writeHead(200,{'content-type':'text/plain'});res.flushHeaders();
 if(mode==='body-reset'){res.write('#fragment');return setTimeout(()=>req.socket.destroy(),10);}
 if(mode==='body-stall'||mode==='wedged'){res.write('#fragment');return;}
 if(mode==='invalid-utf8'||mode==='incomplete-utf8')return res.end(Buffer.concat([Buffer.from('User-agent: *\\nAllow: /\\n#'),Buffer.from(mode==='invalid-utf8'?[0xff]:[0xe2,0x82])]));
 if(mode==='cap-exact')return res.end(Buffer.alloc(512*1024,35));
 if(['raw-overflow','stalled-raw'].includes(mode)){let sent=0;const chunk=Buffer.alloc(65536,35);const pump=()=>{while(sent<64*1024*1024){sent+=chunk.length;if(!res.write(chunk)){res.once('drain',pump);return;}}res.end();};return pump();}
 res.end('User-agent: *\\nDisallow: /private');
});server.on('secureConnection',socket=>sni.push(socket.servername));
await new Promise(resolve=>server.listen(443,mode==='preconnect'?'1.1.1.1':'0.0.0.0',resolve));
let peakParent=process.memoryUsage().rss;const parentStart=peakParent;const sampler=setInterval(()=>{peakParent=Math.max(peakParent,process.memoryUsage().rss);},2);const started=Date.now();
try {const result=await inspectSiteRobots(new URL('https://s3-fixture.example.com/private'),['body-stall','wedged'].includes(mode)?400:5000);const elapsed=Date.now()-started;let closeTimer;try{await Promise.race([Promise.all(workerCloses),new Promise((_,reject)=>{closeTimer=setTimeout(()=>reject(new Error('worker_close_timeout')),1200);})]);}finally{clearTimeout(closeTimer);}console.log(JSON.stringify({mode,result,attempts,received,sni,lookups,telemetry,workers,globalFetches,parentStart,peakParent,elapsed,compressedBytes:compressed.length,expandedBytes:expanded.length,node:process.versions.node,bun:typeof globalThis.Bun}));}finally{clearInterval(sampler);server.closeAllConnections();await new Promise(r=>server.close(r));}`,
		);
		const build = spawnSync(
			process.execPath,
			[resolve("test/site-static-budget-build-fixture.ts"), entry, output],
			{ env: {}, encoding: "utf8" },
		);
		if (build.status !== 0)
			throw new Error(`native fixture build: ${build.stderr}`);
		const run = spawnSync(node, [output], {
			env: {},
			cwd: resolve("."),
			encoding: "utf8",
			timeout: 15000,
		});
		if (run.status !== 0)
			throw new Error(`native fixture parent: ${run.stderr}`);
		const observed = JSON.parse(run.stdout);
		console.log(JSON.stringify(observed));
		return observed;
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}
