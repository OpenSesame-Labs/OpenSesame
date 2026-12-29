import {
  type Move,
  RESET_MODEL,
} from "@opensesame/cua-password-reset/control-decision";
import { isString } from "@opensesame/os-domain";
import { sha256Hex } from "./bytes";
import type { StandardField } from "./standard-page";
import type { StandardProfile } from "./standard-profile";
import type { SealedKv } from "./store";

// Local inference memoization only. A record grants no page access. It has
// no scripts, URLs, selectors, input values or actions for a challenge.
const LIMIT = 12;
const pattern =
  /^(?:[a-f0-9]{64}[012]){3}:(?:direct|verification|provider|authenticator)$/;
export type UserStep = "verification" | "authenticator" | "provider";

export class FormMemory {
  private readonly observed: string[] = [];
  private readonly hits = new Set<string>();
  private completion: UserStep | "direct" = "direct";

  private constructor(
    private readonly kv: SealedKv,
    private readonly key: string,
    private readonly scope: string,
    private readonly variants: string[],
  ) {}

  static async load(kv: SealedKv, key: string, profile: StandardProfile) {
    const saved = await kv.getJson(key);
    const variants: string[] = [];
    if (Array.isArray(saved)) {
      for (const row of saved.slice(0, LIMIT)) {
        if (isString(row) && pattern.test(row)) variants.push(row);
      }
    }
    // Bump the policy version whenever the control decision policy changes.
    const scope = JSON.stringify([
      "login-v1",
      RESET_MODEL,
      profile.login,
      profile.change,
      profile.account,
    ]);
    return new FormMemory(kv, key, scope, variants);
  }

  userStep(step: UserStep) {
    this.completion = step;
  }

  async choose(
    fields: StandardField[],
    infer: () => Move | null,
  ): Promise<Move | null> {
    const prefix =
      this.observed.join("") +
      (await sha256Hex(JSON.stringify([this.scope, fields])));
    const found = this.variants.find((v) => v.startsWith(prefix));
    if (found) {
      const index = Number(found[prefix.length]);
      const field = fields[index];
      const action =
        field?.autocomplete === "username"
          ? "identifier"
          : field?.autocomplete === "current-password"
            ? "password"
            : field?.kind === "button"
              ? "login"
              : null;
      if (action && !field?.filled && !field?.disabled) {
        this.hits.add(found);
        this.observed.push(prefix.slice(-64) + index);
        return { index, action };
      }
    }
    const move = infer();
    if (move) this.observed.push(prefix.slice(-64) + move.index);
    return move;
  }

  // No additional submit on failure. Invalidate only matching traces for
  // the next independently approved run, retaining unrelated variants.
  async finish(confirmed: boolean) {
    const path = this.observed.join("");
    const record = `${path}:${this.completion}`;
    if (confirmed && pattern.test(record)) {
      const others = this.variants.filter((v) => !v.startsWith(path));
      await this.kv.setJson(this.key, [record, ...others].slice(0, LIMIT));
    } else if (this.hits.size) {
      await this.kv.setJson(
        this.key,
        this.variants.filter((v) => !this.hits.has(v)),
      );
    }
  }
}
