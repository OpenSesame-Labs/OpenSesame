import { RuleTester } from "oxlint/plugins-dev";

import { noChainedTypeAssertionsRule } from "./no-chained-type-assertions.ts";
import { noKnownValueWideningRule } from "./no-known-value-widening.ts";
import { noWidenThenAssertRule } from "./no-widen-then-assert.ts";
import { requireSafetyCommentForTypeAssertionRule } from "./require-safety-comment-for-type-assertion.ts";

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });
const reports = (messageId: string) => (code: string) => ({ code, errors: [{ messageId }] });

tester.run("anti-slop/no-chained-type-assertions", noChainedTypeAssertionsRule, {
	valid: [
		"const user = value as User;",
		"const literal = value as const;",
		"const pair = [left as Left, right as Right];",
	],
	invalid: [
		...["value as unknown", "(value as unknown)", "((value as Source))"]
			.map((value) => `const user = ${value} as User;`),
		"const user = <User><unknown>value;",
	].map(reports("chained")),
});

const prelude = "type Command = () => void; const startCommand = () => {};";
const widening = reports("widening");
const commandExamples = (value: string) => [
	`${prelude} const commands: Record<string, Command> = ${value};`,
	`${prelude} type Index<T> = Record<string, T>; const commands: Index<Command> = ${value};`,
	`${prelude} class Registry { commands: Record<string, Command> = ${value}; }`,
	`${prelude} let commands: Record<string, Command>; commands = ${value};`,
	`${prelude} function create(): Record<string, Command> { return ${value}; }`,
	`${prelude} const commands = ${value} as Record<string, Command>;`,
];
tester.run("anti-slop/no-known-value-widening", noKnownValueWideningRule, {
	valid: [
		...commandExamples("{}"),
		`${prelude} class Registry { accessor commands: Record<string, Command> = {}; }`,
		`${prelude} const create = (): Record<string, Command> => ({});`,
		`${prelude} const commands = <Record<string, Command>>{};`,
		`${prelude} const commands = { start: startCommand };`,
		`${prelude} const commands = { start: startCommand } as const;`,
		`${prelude} const commands = { start: startCommand } satisfies Record<string, Command>;`,
		`${prelude} type Commands = Record<string, Command>; const commands = { start: startCommand } as const satisfies Commands;`,
		`${prelude} interface Commands { readonly start: Command } const commands: Commands = { start: startCommand };`,
		`${prelude} type Commands = { readonly start: Command }; const commands: Commands = { start: startCommand };`,
		`${prelude} type PermissionLevels = { readonly [Level in Permission]: number }; const levels: PermissionLevels = { admin: 1 };`,
		`${prelude} function create() { return { start: startCommand }; }`,
		`${prelude} interface Commands { readonly start: Command } function create(): Commands { return { start: startCommand }; }`,
		`${prelude} declare function make(): Record<string, Command>; const commands: Record<string, Command> = make();`,
		`${prelude} import { Commands } from './types'; const commands: Commands = { start: startCommand };`,
		"const values: unknown[] = [];",
		"let values: unknown[]; values = [];",
		"function consume(values: unknown[]) {} consume([]);",
		"declare const external: (value: unknown) => void; external({ known: true });",
		"declare function external(value: unknown): void; external({ known: true });",
		"interface Known { known: boolean } const inferred = (value: Known) => {}; inferred({ known: true });",
		"declare const service: { consume(value: unknown): void }; service.consume({ known: true });",
	],
	invalid: [
		...commandExamples("{ start: startCommand }").map(widening),
		...["unknown", "object"].map((type) => widening(`const value: ${type} = {};`)),
		widening("let value: unknown; value = {};"),
		widening("function create(): unknown { return {}; }"),
		...["[key: string]", "[K in string]", "start"]
			.map((key) => widening(`${prelude} const commands: { ${key}: Command } = { start: startCommand };`)),
		{ code: `${prelude} const commands = ({ start: startCommand } as Record<string, Command>) as object;`, errors: 1 },
		widening(`${prelude} function create(): { start: Command } { return { start: startCommand }; }`),
		widening(`${prelude} const source = { start: startCommand }; const commands: Record<string, Command> = source;`),
		...["Record<string, Command>", "Readonly<Record<string, Command>>",
			"{ [key: string]: Command }", "{ [key in string]: Command }"]
			.map((type) => widening(`${prelude} type Open = ${type}; const source = { start: startCommand }; const commands: Open = source;`)),
		widening(`${prelude} type Index<T> = Record<string, T>; type CommandsByName = Index<Command>; const commands: CommandsByName = { start: startCommand };`),
		widening(`${prelude} type Index<T = Command> = Record<string, T>; const commands: Index = { start: startCommand };`),
		widening("const value: unknown = 1;"),
		widening("const value: object = [];"),
		widening("const values: unknown[] = [1];"),
		widening("let values: unknown[] = []; values = [1];"),
		widening(`${prelude} function consume(value: Record<string, Command>) {} consume({ start: startCommand });`),
		widening(`${prelude} const consume: (value: Record<string, Command>) => void = () => {}; consume({ start: startCommand });`),
		widening(`${prelude} ((value: Record<string, Command>) => {})({ start: startCommand });`),
		widening(`${prelude} function consume(value: Record<string, Command> = { start: startCommand }) {}`),
		widening(`${prelude} class Registry { commands: Record<string, Command> = {}; set() { this.commands = { start: startCommand }; } }`),
		widening(`${prelude} async function create(): Promise<Record<string, Command>> { return { start: startCommand }; }`),
		widening(`${prelude} const create = async (): Promise<Record<string, Command>> => ({ start: startCommand });`),
	],
});

tester.run("anti-slop/no-widen-then-assert", noWidenThenAssertRule, {
	valid: [
		"const source = { id: 'first' }; const widened: unknown = source;",
		"declare const input: unknown; const parsed = input as { readonly id: string };",
		"const source = { id: 'changed' }; let widened: unknown = source; widened = getExternalValue(); const parsed = widened as { readonly id: string };",
		"const source = { id: 'changed' }; let widened: unknown = source; const parse = () => widened as { readonly id: string };",
	],
	invalid: [
		"const source = { id: 'second' }; const widened: unknown = source; const parsed = widened as { readonly id: string };",
		"const source = { id: 'mutable' }; let widened: unknown = source; const parsed = widened as { readonly id: string };",
		"const source = { id: 'later-write' }; let widened: unknown = source; const parsed = widened as { readonly id: string }; widened = getExternalValue();",
		"const source = { id: 'captured' }; const alias = source; const widened: unknown = alias; const parse = () => widened as { readonly id: string };",
	].map(reports("widenThenAssert")),
});

const missing = reports("missingSafetyComment");
const invalidComment = reports("invalidSafetyComment");
tester.run("anti-slop/require-safety-comment-for-type-assertion", requireSafetyCommentForTypeAssertionRule, {
	valid: [
		"const values = [1, 2] as const;",
		"const value = <const>{ id: 'one' };",
		"// SAFETY: The parser established the UserId invariant.\nconst id = value as UserId;",
		"function parse(): UserId {\n// SAFETY: Validation above established the UserId invariant.\nreturn value as UserId;\n}",
		"const id = /* SAFETY: Validation established the invariant. */ value as UserId;",
	],
	invalid: [
		missing("const id = value as UserId;"),
		missing("const id = <UserId>value;"),
		missing("const id = value as UserId; // SAFETY: Too late."),
		missing("// This cast seems fine.\nconst id = value as UserId;"),
		invalidComment("// SAFETY: Type assertion required; TypeScript cannot prove this overlap.\nconst id = value as UserId;"),
		invalidComment("// SAFETY: Trust me.\nconst id = value as UserId;"),
		missing("// SAFETY: The parser established the UserId invariant.\nconst other = 1;\nconst id = value as UserId;"),
	],
});
