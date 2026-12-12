import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { assertStaticRuntimeSandbox } from "./site-static-runtime-preflight";

const observation = z.object({
	result: z.object({
		outcome: z.string(),
		reason: z.string().optional(),
		retryable: z.boolean().optional(),
		status: z.string().optional(),
		finalUrl: z.string().optional(),
		html: z.string().optional(),
		bytes: z.number().optional(),
	}),
	attempts: z.number(),
	received: z.array(
		z.object({
			path: z.string(),
			method: z.string(),
			count: z.number(),
			host: z.string(),
		}),
	),
	connections: z.number(),
	count: z.number(),
	sni: z.array(z.string()),
	environments: z.array(z.record(z.string(), z.string())),
	node: z.string(),
	bun: z.string(),
	lookups: z.array(z.string()),
});

export function staticBudgetRuntimeFixture(
	mode: string,
	resource: "document" | "robots",
) {
	const node = assertStaticRuntimeSandbox();
	const directory = mkdtempSync(join(tmpdir(), "static-budget-runtime-"));
	try {
		const key = join(directory, "key.pem");
		const cert = join(directory, "cert.pem");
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
				"/CN=budget.example.com",
				"-addext",
				"subjectAltName=DNS:budget.example.com",
			],
			{ env: {}, stdio: "ignore" },
		);
		const trust = join(directory, "trust.mjs");
		writeFileSync(
			trust,
			`import https from 'node:https';import assert from 'node:assert/strict';const request=https.request;https.request=(options,callback)=>{assert.equal(options.rejectUnauthorized,true);assert.equal(options.servername,'budget.example.com');return request({...options,ca:${JSON.stringify(readFileSync(cert, "utf8"))}},callback);};`,
		);
		const entry = join(directory, "entry.ts");
		const output = join(directory, "parent.mjs");
		writeFileSync(
			entry,
			`import https from 'node:https';import cp from 'node:child_process';import {readFileSync} from 'node:fs';
import {db,setPrismaLogSink} from ${JSON.stringify(resolve("../../packages/db/src/index.ts"))};
import {readStaticSite} from ${JSON.stringify(resolve("agent/lib/site-static-reader.ts"))};
import {inspectSiteRobots} from ${JSON.stringify(resolve("agent/lib/site-robots.ts"))};
import {siteStaticTransport} from ${JSON.stringify(resolve("agent/lib/site-static-transport.ts"))};
setPrismaLogSink(()=>{});
const mode=${JSON.stringify(mode)},resource=${JSON.stringify(resource)},received=[],sni=[],environments=[],lookups=[];let attempts=0,connections=0,documents=0,robots=0;
const controller=new AbortController();
const count=async()=>(await db.trackingCounter.findFirst({where:{key:{startsWith:'site:get:'}}}))?.value??0;
const spawn=cp.spawn;cp.spawn=(command,args,options)=>{attempts++;environments.push(options.env);const forwarded=[...args];forwarded[forwarded.indexOf('/usr/local/bin/node')]=${JSON.stringify(node)};forwarded.splice(-1,0,${JSON.stringify(`--allow-fs-read=${trust}`)},${JSON.stringify(`--import=${trust}`)});return spawn(command,forwarded,options);};
siteStaticTransport.lookup=async(host)=>{lookups.push(host);if((mode==='private-dns'&&lookups.length===3)||(mode==='document-private-dns'&&lookups.length===4))return [{address:'127.0.0.1',family:4}];return [{address:'93.184.216.34',family:4},{address:'93.184.216.34',family:4},{address:'1.1.1.1',family:4}];};
const server=https.createServer({key:readFileSync(${JSON.stringify(key)}),cert:readFileSync(${JSON.stringify(cert)})},async(req,res)=>{
received.push({path:req.url,method:req.method,host:req.headers.host,count:await count()});
const isRobots=req.url==='/robots.txt'||req.url==='/rules';
if(isRobots){robots++;if(mode==='cancel-robots'){controller.abort();return;}
if(mode==='deny'){res.writeHead(200,{'content-type':'text/plain'});return res.end('User-agent: *\\nDisallow: /');}
if(mode==='robots-error'){res.writeHead(503);return res.end();}
if(mode==='robots-unsupported'){res.writeHead(200,{'content-type':'text/html'});return res.end('not robots');}
if(req.url==='/robots.txt'&&(mode==='robots-redirect'||(resource==='robots'&&['redirect','redirect-near-cap'].includes(mode)))){res.writeHead(302,{location:'/rules'});return res.end();}
if(req.url==='/robots.txt'&&mode==='robots-blocked-redirect'){res.writeHead(302,{location:'https://weibo.com/rules'});return res.end();}
if(resource==='robots'&&mode==='get-reset')return req.socket.destroy();
res.writeHead(200,{'content-type':'text/plain'});return res.end(['path-allow','path-deny'].includes(mode)?'User-agent: *\\nDisallow: /private\\nAllow: /private?public=1$':mode==='fresh-deny'&&robots===2?'User-agent: *\\nDisallow: /page':'User-agent: *\\nAllow: /');}
documents++;
if(mode==='cancel-document'){controller.abort();return;}
if(mode==='get-reset')return req.socket.destroy();
if(documents===1&&['redirect','redirect-near-cap','budget','private-dns','document-private-dns','fresh-deny','path-allow','path-deny','blocked-redirect','offorigin-redirect','private-redirect'].includes(mode)){const location=mode==='blocked-redirect'?'https://weibo.com/page':mode==='offorigin-redirect'?'https://other.com/page':mode==='private-redirect'?'https://127.0.0.1/page':mode==='path-allow'?'/private?public=1':mode==='path-deny'?'/private?public=0':'/page';res.writeHead(302,{location});return res.end();}
res.writeHead(200,{'content-type':'text/html'});res.end('synthetic');
});server.on('connection',()=>connections++);server.on('secureConnection',socket=>sni.push(socket.servername));
await new Promise(resolve=>server.listen(443,['preconnect','preconnect-near-cap'].includes(mode)?'1.1.1.1':'0.0.0.0',resolve));
try{const result=resource==='robots'?await inspectSiteRobots(new URL('https://budget.example.com/private'),5000):await readStaticSite(mode==='blocked-initial'?'https://weibo.com/':'https://budget.example.com/',{timeoutMs:5000,signal:controller.signal});console.log(JSON.stringify({result,attempts,received,sni,environments,connections,lookups,count:await count(),node:process.versions.node,bun:typeof globalThis.Bun}));}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await db.$disconnect();}`,
		);
		const build = spawnSync(
			process.execPath,
			["build", entry, "--target=node", "--format=esm", "--outfile", output],
			{ env: {}, encoding: "utf8" },
		);
		if (build.status !== 0)
			throw new Error(`budget fixture build: ${build.stderr}`);
		const child = spawnSync(node, [output], {
			cwd: resolve("."),
			env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? "" },
			encoding: "utf8",
			timeout: 15000,
		});
		if (child.status !== 0)
			throw new Error(
				`budget fixture parent: ${child.stderr}\n${child.stdout}`,
			);
		const observed = observation.parse(JSON.parse(child.stdout));
		console.log(JSON.stringify({ mode, resource, ...observed }));
		return observed;
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}
