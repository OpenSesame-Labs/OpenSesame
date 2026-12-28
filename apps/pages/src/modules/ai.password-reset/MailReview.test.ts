import { expect, it } from "vitest";
import { reviewRequest, uniqueDestination } from "./MailReview.js";

const site = "https://account.example";
const mailbox = {
  id: "inbox",
  name: "Home",
  address: "person@example.com",
  readable: true,
};
const mail = (text: string) => ({
  mailbox: mailbox.address,
  subject: "Reset",
  text,
});
it("only accepts fresh review requests for an exact secure origin", () => {
  const fragment = `#site=${site}&since=10000`;
  expect(reviewRequest(fragment, 11000)).toEqual({ site, since: 10000 });
  expect(reviewRequest(fragment, 131000)).toBeNull();
  expect(reviewRequest(fragment + "&reviewed=129000", 131000)).not.toBeNull();
  expect(reviewRequest(fragment, 9000)).toBeNull();
  expect(reviewRequest(fragment.replace("https", "http"), 11000)).toBeNull();
  expect(
    reviewRequest(fragment.replace(site, `${site}/path`), 11000),
  ).toBeNull();
});
it("never confuses origins or mailboxes and stops on ambiguous messages", () => {
  const link = `${site}/reset/example`;
  const pick = (...messages: ReturnType<typeof mail>[]) =>
    uniqueDestination(mailbox, site, messages);
  expect(pick(mail(link))).toBe(link);
  expect(pick(mail(link), mail(`${link}2`))).toBeUndefined();
  const other = { ...mail(link), mailbox: "other@example.com" };
  expect(pick(other)).toBeUndefined();
  for (const raw of [
    `${site}/about`,
    `${site}:8443/reset/test`,
    `${site}.other/reset/test`,
    "https://test@account.example/reset",
    "http://account.example/reset",
  ])
    expect(pick(mail(raw))).toBeUndefined();
});

it("retains subject hints and strips enclosing punctuation", () => {
  const link = `${site}/forgot-password?token=example`;
  expect(uniqueDestination(mailbox, site, [mail("(" + link + ").")])).toBe(
    link,
  );
  const body = (text: string) =>
    uniqueDestination(mailbox, site, [
      { ...mail(text), subject: "Account access" },
    ]);
  expect(body(link)).toBeUndefined();
  expect(body("Reset your password at " + link)).toBe(link);
  expect(body("https://other.example/reset " + link)).toBeUndefined();
});
