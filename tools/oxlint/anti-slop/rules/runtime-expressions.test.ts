import { RuleTester } from "oxlint/plugins-dev";

import { noConditionalEmptyObjectSpreadRule } from "./no-conditional-empty-object-spread.ts";
import { noModuleMockingRule } from "./no-module-mocking.ts";
import { noRuntimeTypeofRule } from "./no-runtime-typeof.ts";

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

function report(code: string, messageId: string, count = 1) {
  return { code, errors: Array.from({ length: count }, () => ({ messageId })) };
}

if (noConditionalEmptyObjectSpreadRule.meta?.fixable !== undefined) {
  throw new Error("The rule must not offer an unsafe semantics-changing fix.");
}

tester.run("anti-slop/no-conditional-empty-object-spread", noConditionalEmptyObjectSpreadRule, {
  valid: ["{ value }", "{ ...values }", "condition ? { value } : {}"].map((rhs) => `const result = ${rhs};`),
  invalid: ["value !== undefined ? { value } : {}", "condition ? {} : { value }"]
    .map((branch) => report(`const result = { ...(${branch}) };`, "avoid")),
});

const guardOptions = [{ allowInTypeGuards: true }];
const guard = 'function isString(value: unknown): value is string { return typeof value === "string"; }';
const typeQuery = (code: string) => report(code, "runtimeTypeof");
tester.run("anti-slop/no-runtime-typeof", noRuntimeTypeofRule, {
  valid: [
    "const value = input;",
    { code: guard, options: guardOptions },
    { code: 'const isString = (value: unknown): value is string => typeof value === "string";', options: guardOptions },
    { code: 'function assertString(value: unknown): asserts value is string { if (typeof value !== "string") throw new Error(); }', options: guardOptions },
  ],
  invalid: [
    typeQuery('if (typeof input === "string") use(input);'),
    typeQuery(guard),
    { ...typeQuery('function parse(value: unknown): string { if (typeof value !== "string") throw new Error(); return value; }'), options: guardOptions },
    { ...typeQuery('function isString(value: unknown): value is string { const check = () => typeof value === "string"; return check(); }'), options: guardOptions },
  ],
});

const moduleMock = (code: string) => report(code, "moduleMock");
const namedMock = (name: string, code: string, count = 1) => ({ name, ...report(code, "moduleMock", count) });

tester.run("anti-slop/no-module-mocking", noModuleMockingRule, {
  valid: [
    "const store = new InMemoryUserStore();",
    "vi.spyOn(store, 'save');",
    "const vi = { mock() {} }; vi.mock();",
    "function test(jest: { mock(): void }) { jest.mock(); }",
    "import { vi as localVi } from './helpers'; localVi.mock('./module');",
    "import * as testing from './helpers'; testing.vi.mock('./module');",
    "const localReflector = { vi: { mock() {} } }; const { vi: localVi } = localReflector; localVi.mock();",
    "function invoke(vi: { mock(name: string): void }) { vi.mock('./module'); }",
    "const jest = factory(); const { setMock } = jest; setMock('./module', factory);",
    "const property = 'mock'; vi[property]('./module');",
    "let testApi = vi; testApi = localApi; testApi.mock('./module');",
    "const localApi = { mock(name: string) { return name; } }; const replaceModule = (name: string) => localApi.mock(name); replaceModule('./module');",
    "import * as testing from 'vitest'; function run(testing: { vi: { mock(name: string): void } }) { testing.vi.mock('./module'); }",
  ],
  invalid: [
    ...["vi.mock", "jest.mock", "vi['doMock']", "jest.unstable_mockModule"]
      .map((method) => moduleMock(`${method}('./user-store');`)),
    moduleMock("import { vi } from 'vitest'; vi.mock('./user-store');"),
    moduleMock("import { vi as testApi } from 'vitest'; testApi.mock('./user-store');"),
    moduleMock("import { jest } from '@jest/globals'; jest.mock('./user-store');"),
    moduleMock("jest.setMock('./user-store', factory);"),
    namedMock("Vitest namespace import", "import * as testing from 'vitest'; testing.vi.mock('./user-store');"),
    namedMock("Jest namespace import", "import * as testing from '@jest/globals'; testing.jest.setMock('./user-store', factory);"),
    namedMock("namespace alias chain", "import * as testing from 'vitest'; const namespace = testing; const testApi = namespace.vi; testApi.doMock('./user-store');"),
    namedMock("destructured framework and method aliases", "import * as testing from 'vitest'; const { vi: testApi } = testing; const { mock: replaceModule } = testApi; replaceModule('./user-store');"),
    namedMock("nested destructuring", "import * as testing from '@jest/globals'; const { jest: { setMock: replaceModule } } = testing; replaceModule('./user-store', factory);"),
    namedMock("computed method alias", "const replaceModule = vi['unstable_mockModule']; replaceModule('./user-store');"),
    namedMock("stable let alias", "let testApi = vi; testApi.mock('./user-store');"),
    namedMock("dynamic import destructuring", "async function test() { const { vi: testApi } = await import('vitest'); const { mock } = testApi; mock('./user-store'); }"),
    namedMock("arrow wrapper", "const replaceModule = (name: string) => vi.mock(name); replaceModule('./user-store');", 2),
    namedMock("function wrapper", "function replaceModule(name: string) { return jest.doMock(name); } replaceModule('./user-store');", 2),
  ],
});
