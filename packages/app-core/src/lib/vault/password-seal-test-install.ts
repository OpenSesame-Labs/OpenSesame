/**
 * Turn the legacy password seal on before `vault/store.js` builds a session.
 *
 * Fixtures and Vitest setup import this module first. Product UI must not.
 */

import { allowPasswordSealForTests } from "./password-seal-test-only.js";

allowPasswordSealForTests();
