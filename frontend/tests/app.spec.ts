import { expect, test } from "@playwright/test";

test("Balancio Liquid Glass desktop, new navigation, AI accountant, and mobile layout", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  // --- Desktop 1440x900 ---
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  await expect(page.getByText("Balancio").first()).toBeVisible();
  await expect(page.getByText("Available Balance")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Income" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Expense" })).toBeVisible();
  await expect(page.getByText("Monthly Income vs. Expenses")).toBeVisible();
  await expect(page.getByText("Spending Category Breakdown")).toBeVisible();

  const demoBtn = page.getByRole("button", { name: "Try Demo INR Data" });
  if (await demoBtn.isVisible()) {
    await demoBtn.click();
    await expect(page.getByText("DEMO MODE:")).toBeVisible();
  }

  // Navigate across Balancio Desktop Sidebar items
  for (const [linkName, heading] of [
    ["Transactions", "Transactions"],
    ["Income", /Income & Salary/i],
    ["Expenses", /Expenses & Deductions/i],
    ["Analytics", /Analytics & Financial Reports/i],
    ["Settings", "Settings"],
  ] as const) {
    await page.getByRole("link", { name: linkName, exact: true }).click();
    await expect(
      page.getByRole("heading", { name: heading, level: 1 }),
    ).toBeVisible();
  }
  await page.getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(page.getByText("Available Balance")).toBeVisible();

  // Test AI Accountant query
  const aiInput = page.getByPlaceholder("Ask your accountant...", { exact: true });
  await aiInput.fill("How much did I spend today?");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(
    page.getByText(/Today's total recorded spending/i).first(),
  ).toBeVisible();

  // Verify Light (white) theme toggle applies clean light background & text
  await page.getByRole("button", { name: "Switch to light mode" }).click();
  await expect(page.locator("html")).toHaveClass(/light/);
  const lightBg = await page.evaluate(
    () => getComputedStyle(document.body).backgroundColor,
  );
  expect(lightBg).not.toBe("rgb(13, 27, 42)");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);

  // --- Mobile 390x844 ---
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();

  await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
  const mobileNav = page.getByRole("navigation", {
    name: "Mobile bottom navigation",
  });
  await expect(mobileNav).toBeVisible();
  await expect(mobileNav.getByRole("link", { name: "Home" })).toBeVisible();
  await expect(mobileNav.getByRole("link", { name: "Analytics" })).toBeVisible();
  await expect(
    mobileNav.getByRole("button", { name: "Add Transaction" }),
  ).toBeVisible();
  await expect(
    mobileNav.getByRole("button", { name: "AI Accountant" }),
  ).toBeVisible();
  await expect(mobileNav.getByRole("link", { name: "Profile" })).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);

  // Cleanly exit Demo Mode if active
  const exitDemo = page.getByRole("button", { name: /Exit/i });
  if (await exitDemo.isVisible()) {
    await exitDemo.click();
    await expect(page.getByText("DEMO MODE:")).toBeHidden();
  }

  expect(pageErrors).toEqual([]);
});
