    phase("verify installed candidate WebView assets");
    const assetRoot = "https://appassets.androidplatform.net/offline/flutter_assets/assets/web/";
    const apkMeta = JSON.parse(fs.readFileSync("candidate/apk-manifest-verification.json", "utf8"));
    assert.equal(apkMeta.sourceSha, process.env.GITHUB_SHA, "APK candidate SHA mismatch");
    const entry = await page.locator("script[type=module][src]").first().getAttribute("src", { timeout: 15000 });
    if (!entry) throw new Error("Candidate module script src missing in WebView DOM");
    const key = new URL(entry, assetRoot).href.slice(assetRoot.length).split("?")[0];
    const fetched = await page.evaluate(async (moduleRel: string) => {
      const readText = async (u: string) => {
        const res = await fetch(u, { cache: "no-store" });
        if (!res.ok) throw new Error(`Asset fetch failed ${u}: ${res.status}`);
        return await res.text();
      };
      return {
        indexHtml: await readText("./index.html"),
        manifestJson: await readText("./hybrid-manifest.json"),
        moduleJs: await readText(moduleRel),
      };
    }, entry as string);
    const actualIndexSha = createHash("sha256").update(Buffer.from(fetched.indexHtml, "utf8")).digest("hex");
    const actualManifestSha = createHash("sha256").update(Buffer.from(fetched.manifestJson, "utf8")).digest("hex");
    const actualJsSha = createHash("sha256").update(Buffer.from(fetched.moduleJs, "utf8")).digest("hex");
    assert.equal(actualIndexSha, apkMeta.webAssets["index.html"], "WebView index.html SHA-256 mismatch vs APK");
    assert.equal(actualManifestSha, apkMeta.hybridManifestSha256, "WebView hybrid-manifest.json SHA-256 mismatch vs APK");
    assert.equal(actualJsSha, apkMeta.webAssets[key], `WebView JS module ${key} SHA-256 mismatch vs APK`);
    fs.appendFileSync(
      "device-evidence/bundles.jsonl",
      JSON.stringify({
        sha: process.env.GITHUB_SHA,
        apkSha256: apkMeta.apkSha256,
        entry: key,
        indexSha256: actualIndexSha,
        jsSha256: actualJsSha,
        manifestSha256: actualManifestSha,
      }) + "\n",
    );
    fs.appendFileSync(
      "device-evidence/starts.jsonl",
      JSON.stringify({
        sha: process.env.GITHUB_SHA,
        apkSha256: apkMeta.apkSha256,
        sdk,
        mode: "installed-candidate-apk",
      }) + "\n",
    );
