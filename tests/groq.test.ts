import { after, test } from "node:test";
import assert from "node:assert/strict";
import { groq, requestBody } from "../server/groq.ts";
import { roastRepo, writeCheck } from "../server/agent.ts";
import { streamReport } from "../server/report.ts";
const original = globalThis.fetch;
process.env.LLM_PROVIDER = "groq";
process.env.GROQ_API_KEY = "synthetic";
process.env.GROQ_MODEL = "openai/gpt-oss-20b";
after(() => { globalThis.fetch = original; });
let asks: any[] = [];
function mock(responses: Response[]) {
  asks = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer synthetic");
    asks.push(JSON.parse(String(init?.body)));
    const r = responses.shift();
    assert.ok(r, "No unexpected live requests");
    return r;
  }) as typeof fetch;
}
function reply(id: string, name: string, args: object) {
  return Response.json({ model: "openai/gpt-oss-20b", choices: [{ message: { tool_calls: [{ id, type: "function", function: {name, arguments: JSON.stringify(args)} }] }, finish_reason:"tool_calls" }], usage:{prompt_tokens:12, completion_tokens:4} });
}
test("forced tool contract sent as Groq JSON schema", () => {
  const r = requestBody("openai/gpt-oss-20b", {contents: [{role:"user", parts:[{text:"check"}]}], tools:[{functionDeclarations:[{name:"a",parameters:{type:"OBJECT",properties:{value:{type:"STRING"}}}},{name:"b",parameters:{type:"OBJECT"}}]}],toolConfig:{functionCallingConfig:{mode:"ANY",allowedFunctionNames:["a"]}}}, false);
  assert.equal(r.tools?.length, 1);
  assert.equal(r.tools?.[0].function.parameters.properties.value.type, "string");
  assert.deepEqual(r.tool_choice, {type:"function",function:{name:"a"}});
});
test("refusal preserves real call id and tool result in second request", async () => {
  const roast = {verdict:"ok",score:50,roast_english:"ha",issues:[],fix:{path:"a.js",explanation:"x",new_content:"y"}};
  mock([reply("call_one","submit_roast",roast),reply("call_two","submit_roast",{...roast,fix:{...roast.fix,path:"b.js"}})]);
  let n=0;
  const got = await roastRepo({} as never,"https://github.com/a/b","","","en",undefined,async () => n++ ? null : {why:"mock check refused",again:true});
  assert.equal(got.result.fix?.path,"b.js");
  assert.equal(got.model,"openai/gpt-oss-20b");
  assert.equal(got.usage.input,24);
  assert.equal(asks[1].messages.at(-1).tool_call_id,"call_one");
  assert.match(asks[1].messages.at(-1).content,/mock check refused/);
});
test("Groq proof response and streaming report parse usage and UTF-8 chunks", async () => {
  mock([reply("check","submit_check",{code:"mock code",summary:"mock summary"})]);
  assert.equal((await writeCheck({path:"a.js",old:"old",next:"new"},"check")).code,"mock code");
  const chunks = [
    {choices:[{delta:{content:"न"},finish_reason:null}]},
    {choices:[{delta:{content:"मस्ते"},finish_reason:null}]},
    {choices:[{delta:{},finish_reason:"stop"}]},
    {choices:[],usage:{prompt_tokens:100,completion_tokens:6}},
  ];
  const bytes=new TextEncoder().encode(chunks.map(x=>`data: ${JSON.stringify(x)}\n\n`).join("")+"data: [DONE]\n\n");
  mock([new Response(new ReadableStream({start(c){for(let i=0;i<bytes.length;i++)c.enqueue(bytes.subarray(i,i+1));c.close();}}))]);
  const got=await streamReport({repoUrl:"https://github.com/a/b",lang:"hi",roast:{},checks:""},async()=>{});
  assert.equal(got.text,"नमस्ते");
  assert.equal(got.complete,true);
  assert.deepEqual(got.usage,{input:100,output:6});
  assert.equal(asks[0].stream,true);
});

test("Groq switches on generated tool errors only, without exposing provider payload", async () => {
  const body = {contents:[{role:"user",parts:[{text:"sample"}]}],tools:[{functionDeclarations:[{name:"a",parameters:{type:"OBJECT"}}]}]};
  mock([Response.json({error:{code:"tool_use_failed",failed_generation:"private output"}},{status:400}),reply("ok","a",{})]);
  const result = await groq("synthetic","generateContent",body,{only:["openai/gpt-oss-120b","openai/gpt-oss-20b"]});
  assert.equal(result.model,"openai/gpt-oss-20b");
  assert.equal(asks.length,2);
  mock([Response.json({error:{code:"invalid_request_error",message:"private output"}},{status:400})]);
  const invalid = await groq("synthetic","generateContent",body,{only:["openai/gpt-oss-120b","openai/gpt-oss-20b"]});
  assert.equal(invalid.res.status,400);
  assert.equal(await invalid.res.text(),"Groq HTTP 400");
  assert.equal(asks.length,1);
});
