import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import jsQR from "jsqr";
import { PNG } from "pngjs";

function file(name: string, body: string) {
  return { name, mimeType: "text/plain", buffer: Buffer.from(body) };
}

function decodeQr(dataUrl: string): string | null {
  const base64 = dataUrl.split(",")[1];
  if (!base64) return null;
  const png = PNG.sync.read(Buffer.from(base64, "base64"));
  const pixels = new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length);
  return jsQR(pixels, png.width, png.height)?.data ?? null;
}

async function expectLocalQr(page: Page, payload: string) {
  const qr = page.getByRole("img", { name: "QR code for the share link" });
  await expect(qr).toHaveAttribute("src", /^data:image\/png/);
  expect(decodeQr((await qr.getAttribute("src")) ?? "")).toBe(payload);
}

test("upload, reopen, download, then delete survives a reload", async ({ page }) => {
  const body = "hello send.to\n";
  await page.goto("/");

  const drop = page.getByRole("button", { name: "Drop files here" });
  await expect(drop).toBeVisible();
  const box = await drop.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeLessThan(320);

  await page.locator('input[type="file"]').setInputFiles(file("notes.txt", body));
  await expect(page.getByRole("heading", { name: "Upload complete" })).toBeVisible();

  const share = (await page.locator("code", { hasText: "/notes.txt" }).first().innerText()).trim();
  expect(share).toMatch(/^http:\/\/127\.0\.0\.1:18081\/[A-Za-z0-9]+\/notes\.txt$/);

  await page.reload();
  await expect(page.getByRole("link", { name: "notes.txt" })).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.goto(share);
  await expect(page.getByRole("heading", { name: "notes.txt" })).toBeVisible();
  await page.getByRole("link", { name: "Download file" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("notes.txt");
  expect(fs.readFileSync(await download.path(), "utf8")).toBe(body);

  await page.goto("/");
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Delete this file from the server?")).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("link", { name: "notes.txt" })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("link", { name: "notes.txt" })).toHaveCount(0);
  await page.goto(share);
  await expect(page.getByText("This file is no longer available")).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to home" })).toBeVisible();
});

test("a wrong password is kept and does not consume the only download", async ({ page }) => {
  const body = "secret notes";
  await page.goto("/");
  await page.getByRole("button", { name: "Options" }).click();
  await page.getByLabel("Expire after (days)").fill("");
  await page.getByLabel("Download limit").fill("1");
  await page.getByLabel("Encrypt with password").fill("s3cret");
  await page.locator('input[type="file"]').setInputFiles(file("secret.txt", body));

  await expect(page.getByRole("heading", { name: "Upload complete" })).toBeVisible();
  await expect(page.locator("code", { hasText: "X-Decrypt-Password: <password>" })).toBeVisible();
  await expect(page.locator("code", { hasText: "s3cret" })).toHaveCount(0);
  const share = (await page.locator("code", { hasText: "/secret.txt" }).first().innerText()).trim();

  await page.goto(share);
  await expect(page.getByText("Password protected")).toBeVisible();
  await page.getByRole("button", { name: "Decrypt and download" }).click();
  await expect(page.getByRole("alert")).toHaveText("Enter the password.");

  const password = page.getByRole("textbox", { name: "Password" });
  await password.fill("nope");
  await page.getByRole("button", { name: "Decrypt and download" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Could not decrypt. Check the password and try again."
  );
  await expect(password).toHaveValue("nope");

  await password.fill("s3cret");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Decrypt and download" }).click();
  const download = await downloadPromise;
  expect(fs.readFileSync(await download.path(), "utf8")).toBe(body);

  await page.reload();
  await expect(page.getByText("This file is no longer available")).toBeVisible();
});

test("end-to-end upload keeps the key in the link, the command, and the qr code", async ({
  page,
}) => {
  const body = "only the link can read this";
  const qrRequests: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/qr") qrRequests.push(req.url());
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Options" }).click();
  await page.getByLabel("Encrypt with password").fill("should-not-be-sent");
  await page.getByRole("checkbox", { name: /End-to-end encrypt/ }).check();
  await expect(page.getByLabel("Encrypt with password")).toBeDisabled();

  await page.locator('input[type="file"]').setInputFiles(file("sealed.txt", body));
  await expect(page.getByRole("heading", { name: "Upload complete" })).toBeVisible();

  const share = (await page.locator("code", { hasText: "#k=" }).first().innerText()).trim();
  expect(share).toContain("#k=");
  const command = page.locator("code", { hasText: "send get" });
  await expect(command).toContainText(share);
  await expect(command).not.toContainText("X-Decrypt-Password");

  await page.getByRole("button", { name: "Show QR code" }).click();
  await expectLocalQr(page, share);

  const downloadPromise = page.waitForEvent("download");
  await page.goto(share);
  await page.getByRole("button", { name: "Show QR code" }).click();
  await expectLocalQr(page, share);
  expect(qrRequests).toEqual([]);
  await page.getByRole("button", { name: "Decrypt and download" }).click();
  const download = await downloadPromise;
  expect(fs.readFileSync(await download.path(), "utf8")).toBe(body);

  await page.goto("about:blank");
  await page.goto(`${share.split("#")[0]}#k=`);
  await expect(page.getByText("This link is missing its key")).toBeVisible();
});

test("several files share one link that still lists each file", async ({ page }) => {
  await page.goto("/");
  await page
    .locator('input[type="file"]')
    .setInputFiles([file("alpha.txt", "alpha"), file("beta.txt", "beta")]);

  const bundleCode = page.locator("code", { hasText: "/c/" });
  await expect(bundleCode).toBeVisible();
  const bundle = (await bundleCode.innerText()).trim();
  expect(bundle).toMatch(/\/c\/[A-Za-z0-9]+$/);

  await page.goto(bundle);
  const alpha = page.getByRole("link", { name: /alpha\.txt/ });
  await expect(alpha).toBeVisible();
  await expect(alpha).toHaveAttribute("href", /\/get\//);
  await expect(page.getByRole("link", { name: /beta\.txt/ })).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await alpha.click();
  const download = await downloadPromise;
  expect(fs.readFileSync(await download.path(), "utf8")).toBe("alpha");

  const zip = page.getByRole("link", { name: "Download all as a zip" });
  const zipRes = await page.request.get((await zip.getAttribute("href")) ?? "");
  expect(zipRes.ok()).toBeTruthy();
  expect((await zipRes.body()).subarray(0, 2).toString()).toBe("PK");
});

test("a dead collection link explains itself and offers a way home", async ({ page }) => {
  await page.goto("/c/missingcollection");
  await expect(page.getByText("This collection is no longer available")).toBeVisible();
  await page.getByRole("link", { name: "Back to home" }).click();
  await expect(page.getByRole("button", { name: "Drop files here" })).toBeVisible();
});

test("password-protected files are not bundled into an unreadable zip", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Options" }).click();
  await page.getByLabel("Encrypt with password").fill("s3cret");
  await page
    .locator('input[type="file"]')
    .setInputFiles([file("alpha.txt", "alpha"), file("beta.txt", "beta")]);

  await expect(page.getByRole("heading", { name: "Upload complete" })).toBeVisible();
  await expect(page.getByText("One link for these files")).toHaveCount(0);
  await expect(page.locator("code", { hasText: "X-Decrypt-Password: <password>" })).toHaveCount(2);
  await expect(page.locator("code", { hasText: "s3cret" })).toHaveCount(0);
  await expect(page.locator("code", { hasText: "/alpha.txt" }).first()).toBeVisible();
  await expect(page.locator("code", { hasText: "/beta.txt" }).first()).toBeVisible();
});

test("closing the panel keeps a finished upload and drops a late bundle", async ({ page }) => {
  let puts = 0;
  let releaseSecond: () => void = () => {};
  const secondHeld = new Promise<void>((resolve) => {
    releaseSecond = resolve;
  });
  await page.route("**/*", async (route) => {
    if (route.request().method() !== "PUT") {
      await route.continue();
      return;
    }
    puts += 1;
    if (puts > 1) await secondHeld;
    await route.continue();
  });

  await page.goto("/");
  await page
    .locator('input[type="file"]')
    .setInputFiles([file("alpha.txt", "alpha"), file("beta.txt", "beta")]);
  await expect(page.getByRole("heading", { name: "Upload complete" })).toBeVisible();
  await page.getByRole("button", { name: "Upload another file" }).click();
  await expect(page.getByRole("heading", { name: "Upload complete" })).toHaveCount(0);

  releaseSecond();
  await expect(page.getByRole("link", { name: "beta.txt" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Upload complete" })).toHaveCount(0);

  let releaseBundle: () => void = () => {};
  const bundleHeld = new Promise<void>((resolve) => {
    releaseBundle = resolve;
  });
  await page.unroute("**/*");
  await page.route("**/collection", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    await bundleHeld;
    await route.continue();
  });

  await page
    .locator('input[type="file"]')
    .setInputFiles([file("one.txt", "one"), file("two.txt", "two")]);
  await expect(page.getByText("Making one link…")).toBeVisible();
  await page.getByRole("button", { name: "Upload another file" }).click();
  releaseBundle();
  await expect(page.getByRole("link", { name: "One link for these files" })).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles(file("gamma.txt", "gamma"));
  await expect(page.getByRole("heading", { name: "Upload complete" })).toBeVisible();
  await expect(page.getByRole("status").getByText("One link for these files")).toHaveCount(0);
});

test("the upload is reachable from a phone width and from the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const drop = page.getByRole("button", { name: "Drop files here" });
  await expect(drop).toBeVisible();
  const box = await drop.boundingBox();
  expect(box!.y).toBeLessThan(500);
  expect(box!.width).toBeLessThanOrEqual(390);

  await page.getByRole("button", { name: "Options" }).focus();
  await page.keyboard.press("Enter");
  const expiry = page.getByLabel("Expire after (days)");
  await expect(expiry).toBeVisible();
  await expiry.focus();
  await page.keyboard.type("0");
  await page.locator('input[type="file"]').setInputFiles(file("nope.txt", "x"));
  await expect(page.getByRole("alert")).toHaveText(
    "Expiry must be a whole number of days, from 1 to 36500."
  );
  await expect(page.getByRole("heading", { name: "Upload complete" })).toHaveCount(0);
});
