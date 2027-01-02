import { RuleTester } from "oxlint/plugins-dev";

import { noReflectApplyRule } from "./no-reflect-apply.ts";
import { noReflectGetRule } from "./no-reflect-get.ts";

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

function reflectCases(method: "get" | "apply") {
  const get = method === "get";
  const alias = get ? "read" : "invoke";
  const args = get ? "owner, key" : "operation, owner, args";
  const local = `{ ${method}() { return 1; } }`;
  const signature = `{ ${method}(): number }`;
  const result = get ? "const value = " : "";
  const messageId = get ? "reflectGet" : "reflectApply";

  function invalid(code: string, name?: string) {
    const test = { code, errors: [{ messageId }] };
    return name ? { name, ...test } : test;
  }

  const alternatives = get
    ? ["const value = owner.property;", "const value = owner[key];", "Reflect.set(owner, key, value);"]
    : ["const value = operation.apply(owner, args);", "Reflect.get(owner, key);"];

  return {
    valid: [
      ...alternatives,
      `const Reflect = ${local}; Reflect.${method}();`,
      `function ${alias}(Reflect: ${signature}) { return Reflect.${method}(); }`,
      `const localReflect = ${local}; const alias = localReflect; alias.${method}();`,
      `const localReflect = ${local}; const { ${method}: ${alias} } = localReflect; ${alias}();`,
      `const reflection = Reflect; function ${alias}(reflection: ${signature}) { return reflection.${method}(); }`,
      `function ${alias}() { const Reflect = ${local}; const reflection = Reflect; return reflection.${method}(); }`,
      `const method = '${method}'; Reflect[method](${args});`,
      `let reflection = Reflect; reflection = localReflect; reflection.${method}(${get ? args : ""});`,
    ],
    invalid: [
      invalid(`const value = Reflect.${method}(${args});`, get ? "static access" : undefined),
      invalid(`const value = Reflect['${method}'](${args});`, get ? "computed access" : undefined),
      invalid(`const reflection = Reflect; ${result}reflection.${method}(${args});`, "Reflect object alias"),
      invalid(`const ${alias} = Reflect.${method}; ${result}${alias}(${args});`, "Reflect method alias"),
      invalid(`const { ${method}: ${alias} } = Reflect; ${result}${alias}(${args});`, "destructured Reflect method"),
      invalid(`const { ['${method}']: ${alias} } = Reflect; ${result}${alias}(${args});`, "computed destructured Reflect method"),
      invalid(`const first = Reflect; const second = first; const third = second.${method}; ${result}third(${args});`, "bounded alias chain"),
      invalid(`let reflection = Reflect; ${result}reflection.${method}(${args});`, "stable let alias"),
    ],
  };
}

tester.run("anti-slop/no-reflect-get", noReflectGetRule, reflectCases("get"));
tester.run("anti-slop/no-reflect-apply", noReflectApplyRule, reflectCases("apply"));
