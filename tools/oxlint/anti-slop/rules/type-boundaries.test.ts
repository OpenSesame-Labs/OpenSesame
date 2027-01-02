import { RuleTester } from "oxlint/plugins-dev";

import { noObjectParametersRule } from "./no-object-parameters.ts";
import { noUnknownParametersRule } from "./no-unknown-parameters.ts";
import { noUnknownReturnsRule } from "./no-unknown-returns.ts";
import { noUnknownTypeAliasesRule } from "./no-unknown-type-aliases.ts";

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

function invalid(messageId: string, examples: (string | [string, number])[]) {
	return examples.map((example) => {
		const [code, count] = Array.isArray(example) ? example : [example, 1];
		return { code, errors: Array.from({ length: count }, () => ({ messageId })) };
	});
}

tester.run("anti-slop/no-object-parameters", noObjectParametersRule, {
	valid: [
		"interface Owner { readonly id: string } function consume(value: Owner) {}",
		"function consume<Value>(value: Value) {}",
		"function consume<Value extends object>(value: Value) {}",
		"function consume<Value extends Owner, Owner extends { readonly id: string }>(value: Value) {}",
		"type Owner = { readonly id: string }; function consume<Value extends Owner>(value: Value) {}",
		"type Alias = object; function consume<Alias>(value: Alias) {}",
		"type Alias = object; type Consumer<Alias> = (value: Alias) => void;",
		"type Alias = object; interface Consumer<Alias> { consume(value: Alias): void }",
		"type Key = object; type Mapped<Input> = { [Key in keyof Input]: (value: Key) => void };",
		"type Item = object; type Unpacked<Input> = Input extends Promise<infer Item> ? (value: Item) => void : never;",
		"function consume(value: object & { readonly id: string }) {}",
		'import type { Input } from "./input.ts"; function consume(value: Input) {}',
		"function consume(value: MissingInput) {}",
		"type First = Second; type Second = First; function consume(value: First) {}",
	],
	invalid: invalid("objectParameter", [
		"function consume(value: object) {}",
		"type Alias = object; function consume(value: Alias) {}",
		"type Alias = object | string; function consume(value: Alias) {}",
		"type Identity<Value> = Value; function consume(value: Identity<object>) {}",
		"type Input<Value = object> = Value; function consume(value: Input) {}",
		"function consume<Value = object>(value: Value) {}",
		'import type { Input } from "./input.ts"; function consume(value: Input<object>) {}',
		"function consume(value: readonly object[]) {}",
		"type Item = object; type Fallback<Input> = Input extends infer Item ? string : (value: Item) => void;",
	]),
});

tester.run("anti-slop/no-unknown-parameters", noUnknownParametersRule, {
	valid: [
		"interface Input { readonly id: string } function parse(input: Input) {}",
		"function enrich(cause: unknown) {}",
		"function parse(input: string | number) {}",
		"function identity<Value>(value: Value) {}",
		"function identity<Value extends unknown>(value: Value) {}",
		"type Value = unknown; function identity<Value>(value: Value) {}",
		"function parse(input: unknown & string) {}",
		"type Result = { readonly value: unknown }; function inspect(result: Result) {}",
		"function construct(options: ErrorOptions) {}",
		'import type { Input } from "./input.ts"; function parse(input: Input) {}',
		"function parse(input: MissingInput) {}",
		"type A = B; type B = A; function parse(input: A) {}",
	],
	invalid: invalid("unknownParameter", [
		"function parse(input: unknown) {}",
		"function parse(input: string | unknown) {}",
		"type Input = unknown; type Alias = Input; function parse(input: Alias) {}",
		"type Identity<Value> = Value; function parse(input: Identity<unknown>) {}",
		"type Input<Value = unknown> = Value; function parse(input: Input) {}",
		"function parse<Value = unknown>(input: Value) {}",
		'import type { Input } from "./input.ts"; function parse(input: Input<unknown>) {}',
		"function enrich(cause: unknown | Error) {}",
		"type Cause = unknown; function enrich(cause: Cause) {}",
		"function enrich(...cause: unknown[]) {}",
		"function parse(input: readonly unknown[]) {}",
		"function parse(input: [string, unknown]) {}",
	]),
});

tester.run("anti-slop/no-unknown-returns", noUnknownReturnsRule, {
	valid: [
		"interface User { readonly id: string } function parse(): User { return user; }",
		"function infer() { return input; }",
		"const infer = () => 42;",
		"function generic<Value>(): Value { return value; }",
		"type Value = unknown; function generic<Value>(): Value { return value; }",
		"type Key = unknown; type Mapped<Input> = { [Key in keyof Input]: () => Key };",
		"type Item = unknown; type Unpacked<Input> = Input extends Promise<infer Item> ? () => Item : never;",
		"function cause(): { cause: unknown } { return { cause: input }; }",
		"type Result = { value: unknown }; function load(): Result { return result; }",
		"interface User { readonly id: string } function load(): Promise<User> { return promise; }",
		"const echo = (value: string) => value;",
		"const resolved = (value: string) => Promise.resolve(value);",
		'import type { Result } from "./result.ts"; function load(): Result { return value; }',
		'import type { Input } from "./input.ts"; const echo = (value: Input) => value;',
		"function load(): MissingResult { return value; }",
		"type First = Second; type Second = First; function load(): First { return value; }",
	],
	invalid: invalid("unknownReturn", [
		"function load(): unknown { return input; }",
		"const load = (): unknown => input;",
		"type Loader = () => unknown;",
		"interface Loader { load(): unknown }",
		"declare function load(): unknown;",
		"function load(): string | unknown { return input; }",
		"function load(): Promise<unknown> { return promise; }",
		"type UnknownValue = unknown; function load(): UnknownValue { return input; }",
		"type Identity<Value> = Value; function load(): Identity<unknown> { return input; }",
		"type Result<Value = unknown> = Value; function load(): Result { return input; }",
		"function load<Value = unknown>(): Value { return value; }",
		'import type { Result } from "./result.ts"; function load(): Result<unknown> { return value; }',
		"const echo = (value: unknown) => value;",
		"function echo(value: unknown) { return value; }",
		"const echo = <Value = unknown>(value: Value) => value;",
		"function load() { return input as unknown; }",
		"const choose = (value: unknown, fallback: string) => flag ? value : fallback;",
		"const resolved = (value: unknown) => Promise.resolve(value);",
		"type Item = unknown; type Fallback<Input> = Input extends infer Item ? string : () => Item;",
	]),
});

tester.run("anti-slop/no-unknown-type-aliases", noUnknownTypeAliasesRule, {
	valid: [
		"type User = { readonly id: string };",
		"type Alias = string; type UserId = Alias;",
		"interface User { readonly id: string } type Alias = User;",
		"type Identity<Value> = Value;",
		"type Maybe<Value> = Value | string;",
		"type Narrowed = unknown & string;",
		"type ErrorDetail = { readonly cause: unknown };",
		'import type { External } from "./external.ts"; type Alias = External;',
		'type Alias = import("./external.ts").External;',
		"type Alias = Missing;",
		"type First = Second; type Second = First;",
		"type Box<Value> = Value; type Alias = Box;",
	],
	invalid: invalid("unknownAlias", [
		"type Alias = unknown;",
		"type Alias = string | unknown;",
		["type UnknownValue = unknown; type Alias = UnknownValue;", 2],
		"type Identity<Value = unknown> = Value;",
		"type Identity<Value> = Value; type Alias = Identity<unknown>;",
		'import type { External } from "./external.ts"; type Alias = External<unknown>;',
	]),
});
