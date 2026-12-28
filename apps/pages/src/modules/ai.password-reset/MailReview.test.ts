import { expect, it } from "vitest";
import { hasSingleMatch, reviewRequest } from "./MailReview.js";

const site = "https://account.example";
const mailbox = {
  id: "inbox",
  name: "Home",
  address: "person@example.com",
  readable: true,
};
const mail = (text: string, subject = "Reset") => ({
  mailbox: mailbox.address,
  subject,
  text,
});
const pick = (...messages: ReturnType<typeof mail>[]) =>
  hasSingleMatch(mailbox, site, messages);
it("only accepts fresh review requests for an exact secure origin", () => {
  const fragment = `#site=${site}&since=10000`;
  expect(reviewRequest(fragment, 11000)).toEqual({ site, since: 10000 });
  expect(reviewRequest(fragment, 131000)).toBeNull();
  expect(reviewRequest(fragment + "&reviewed=309000", 311000)).not.toBeNull();
  expect(reviewRequest(fragment, 9000)).toBeNull();
  expect(reviewRequest(fragment.replace("https", "http"), 11000)).toBeNull();
  expect(
    reviewRequest(fragment.replace(site, `${site}/path`), 11000),
  ).toBeNull();
});
it("never confuses origins or mailboxes and stops on ambiguous messages", () => {
  const link = `${site}/reset/example`;
  expect(pick(mail(link))).toBe(true);
  expect(pick(mail(link), mail(link))).toBe(false);
  expect(pick(mail(link), mail(`${link}2`))).toBe(false);
  const other = { ...mail(link), mailbox: "other@example.com" };
  expect(pick(other)).toBe(false);
  for (const raw of [
    `${site}/about`,
    `${site}:8443/reset/test`,
    `${site}.other/reset/test`,
    "https://test@account.example/reset",
    "http://account.example/reset",
  ])
    expect(pick(mail(raw))).toBe(false);
});

it("retains subject hints and strips enclosing punctuation", () => {
  const link = `${site}/forgot-password?token=example`;
  expect(pick(mail(`(${link}).`))).toBe(true);
  const body = (text: string) => pick(mail(text, "Account access"));
  expect(body(link)).toBe(false);
  expect(body("Reset your password at " + link)).toBe(true);
  expect(body("https://other.example/reset " + link)).toBe(false);
});
