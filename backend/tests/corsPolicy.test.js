import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedOrigin } from "../corsPolicy.js";

test("CORS allows non-browser requests without an Origin header",()=>{
  assert.equal(isAllowedOrigin(undefined,[]),true);
});
test("CORS allows only exact configured frontend origins",()=>{
  const allowed=["https://archivo-33-frontend.onrender.com","https://archivo-33-preview.onrender.com"];
  assert.equal(isAllowedOrigin(allowed[0],allowed),true);
  assert.equal(isAllowedOrigin("https://untrusted.example",allowed),false);
});
test("CORS fails closed when the allowlist is empty",()=>{
  assert.equal(isAllowedOrigin("https://untrusted.example",[]),false);
});
