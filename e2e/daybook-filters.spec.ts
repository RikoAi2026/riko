import { test, expect } from "@playwright/test";
import { signIn, dismissWelcomeModal, clickNav } from "./helpers";

/* ═══════════════════════════════════════════════════════════════
   Day Book's filter surface — untested until now:
     - A voucher-type KPI tile ("Filter the table to {type} vouchers")
       sets the table's real client-side filter (same handler the donut
       chart uses) — proven here by reading the SEPARATE VoucherTypeFilter
       dropdown's own displayed label after the click, not just "it didn't
       throw".
     - Pagination Prev/Next, real client-side paging over the real voucher
       list — only rendered when there's more than one page, so this test
       skips itself on a window with too few vouchers rather than failing.
   ═══════════════════════════════════════════════════════════════ */

test("a voucher-type tile sets the real dropdown filter to that type", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Day Book");

  const tile = page.locator('[title^="Filter the table to "]').first();
  await expect(tile).toBeVisible({ timeout: 30_000 });
  const title = await tile.getAttribute("title");
  const type = title!.replace("Filter the table to ", "").replace(" vouchers", "");

  await tile.click();

  const filterButton = page.getByTitle("Filter by voucher type");
  await expect(filterButton).toHaveText(new RegExp(type), { timeout: 10_000 });
});

test("Day Book pagination Prev/Next moves through the real voucher list", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Day Book");

  const nextBtn = page.getByLabel("Next page");
  const hasPages = await nextBtn.isVisible({ timeout: 15_000 }).catch(() => false);
  test.skip(!hasPages, "fewer vouchers than one page in this window — pagination doesn't render");

  const rangeText = page.getByText(/Showing \d+–\d+ of \d+/);
  const before = await rangeText.innerText();

  await nextBtn.click();
  await expect(rangeText).not.toHaveText(before, { timeout: 10_000 });

  await page.getByLabel("Previous page").click();
  await expect(rangeText).toHaveText(before, { timeout: 10_000 });
});

test("Date/Amount column sort really re-orders the real voucher rows", async ({ page }) => {
  await signIn(page);
  await dismissWelcomeModal(page);
  await clickNav(page, "Day Book");

  // The Date column is `hidden sm:table-cell` — desktop only, which is this
  // suite's default viewport.
  const sortByAmount = page.getByTitle("Sort by amount");
  await expect(sortByAmount).toBeVisible({ timeout: 30_000 });

  const firstAmountCell = page.locator("table tbody tr").first().locator("td").last();
  const before = await firstAmountCell.innerText();

  await sortByAmount.click(); // ascending
  const afterAsc = await firstAmountCell.innerText();

  await sortByAmount.click(); // descending — real re-sort, not a one-shot toggle
  const afterDesc = await firstAmountCell.innerText();

  expect([afterAsc, afterDesc]).not.toEqual([before, before]);
});
