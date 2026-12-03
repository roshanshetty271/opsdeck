import { expect, type Page, test } from "@playwright/test";

/*
 * The operator never leaves OpsDeck: an email arrives, the agents plan and work, approvals happen
 * in the chat, the customer gets their email, and the case closes with a receipt. Mock mode, so
 * the same steps run every time and cost nothing.
 */

const signInAs = async (page: Page, userId: string) => {
  await page.addInitScript((id) => localStorage.setItem("opsdeck.user", id), userId);
};
const switchUser = async (page: Page, userId: string) => {
  await page.getByRole("combobox", { name: "Signed in as" }).selectOption(userId);
};
const openCase = async (page: Page, prefix: string) => {
  await page
    .getByRole("navigation", { name: "Chats" })
    .getByRole("button", { name: new RegExp(`^${prefix}`) })
    .first()
    .click();
};
const approveLatest = async (page: Page, tool: string) => {
  const card = page.locator("[id^=approval-]").filter({ hasText: tool }).last();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: /^Approve v\d+/ }).click();
};

test("an email becomes an endorsement, an approved confirmation email and a receipt", async ({ page }) => {
  await signInAs(page, "u-maya");
  await page.goto("/");
  await page.getByRole("button", { name: /Play the demo/ }).click();

  await openCase(page, "Smith:");
  const submit = page.locator("[id^=approval-]").filter({ hasText: "portal_submit" }).last();
  await expect(submit).toBeVisible({ timeout: 45_000 });

  // Maya is an operator: she sees the card but can't approve it, and is told why.
  await expect(submit.getByRole("button", { name: /^Approve v\d+/ })).toBeDisabled();
  await expect(submit).toContainText("You're signed in as");

  await switchUser(page, "u-ana");
  await approveLatest(page, "portal_submit");
  await approveLatest(page, "send_email");

  await expect(page.getByText("Email sent to").last()).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText(/^Receipt/).last()).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("Closed").first()).toBeVisible();
});

test("a customer calls, Phone takes the claim without putting them on hold", async ({ page }) => {
  await signInAs(page, "u-ana");
  await page.goto("/");
  await page.getByRole("button", { name: "Customer's phone" }).click();
  const phone = page.getByRole("dialog", { name: "Customer's phone (demo)" });
  await phone.getByRole("combobox", { name: "Customer" }).selectOption({ label: "Sam Lee" });
  await phone.getByRole("button", { name: "Call", exact: true }).click();
  await phone.getByRole("button", { name: "Call the agency as Sam Lee" }).click();

  await expect(phone.getByText(/Hi Sam, thanks for calling/)).toBeVisible({ timeout: 30_000 });
  const say = phone.getByRole("textbox", { name: "What you say on the call" });
  if (!(await say.isVisible())) await phone.getByRole("button", { name: "Type instead" }).click();
  await say.fill("Someone backed into my car at the gym yesterday and dented the bumper.");
  await say.press("Enter");
  await expect(phone.getByText(/passed it to our claims team/)).toBeVisible({ timeout: 30_000 });
  await phone.getByRole("button", { name: "Hang up" }).click();
  await expect(phone.getByText("Call ended")).toBeVisible();

  // The call is in the case chat, and the claim waits for a person.
  await openCase(page, "Lee:");
  await expect(page.getByText("Said on the call").first()).toBeVisible();
  await expect(page.locator("[id^=approval-]").filter({ hasText: "portal_file_claim" }).last()).toBeVisible({
    timeout: 30_000,
  });
});

test("a group chat routes an @mention to that agent", async ({ page }) => {
  await signInAs(page, "u-maya");
  await page.goto("/");
  await page.getByRole("button", { name: "New group chat" }).click();
  const dialog = page.getByRole("dialog", { name: "New group chat" });
  await dialog.getByLabel("Name").fill("Lee follow-up");
  await dialog.getByRole("button", { name: /^Intake/ }).click();
  await dialog.getByRole("button", { name: /^Comms/ }).click();
  await dialog.getByRole("button", { name: "Start group chat" }).click();

  const box = page.getByPlaceholder(/Message the group/);
  await expect(
    page.getByRole("heading", { name: "Lee follow-up" }).or(page.getByText("Lee follow-up").first()),
  ).toBeVisible();
  await expect(box).toBeVisible();
  await box.pressSequentially("@Int");
  await box.press("Enter"); // picks Intake from the list; doesn't send
  await expect(box).toHaveValue("@Intake ");
  await box.pressSequentially("what's on Sam Lee's policy?");
  await box.press("Enter");
  await expect(page.getByText(/P-1002/).last()).toBeVisible({ timeout: 30_000 });
});
