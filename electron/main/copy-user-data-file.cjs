const { path, fs } = require("./00-requires.cjs");


async function copyUserDataFile(parentUserData, childUserData, relativePath) {
  const src = path.join(parentUserData, relativePath);
  const dest = path.join(childUserData, relativePath);
  try {
    await fs.promises.access(src);
  } catch {
    return false;
  }
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  await fs.promises.copyFile(src, dest);
  return true;
}


async function copyProxyConfigToChild(parentUserData, childUserData) {
  // Prefer loading via proxy store API so accounts/keys/routes/tokens all transfer.
  const proxyStore = require("../proxy/store.cjs");
  try {
    const parentStore = await proxyStore.load(parentUserData);
    const accountCount = Array.isArray(parentStore.accounts) ? parentStore.accounts.length : 0;
    const keyCount = Array.isArray(parentStore.keys) ? parentStore.keys.length : 0;
    console.log(
      `[new-window] copying proxy store from ${parentUserData} → ${childUserData} (accounts=${accountCount}, keys=${keyCount})`
    );

    // Keep credentials/accounts, but don't auto-bind the child to the parent's listening proxy.
    const childStore = {
      ...parentStore,
      enabled: false,
      autoStart: false,
      updatedAt: Date.now(),
    };
    await proxyStore.save(childUserData, childStore);

    // Verify accounts landed on disk (empty child stores were the previous bug report).
    const verify = await proxyStore.load(childUserData);
    const verifyAccounts = Array.isArray(verify.accounts) ? verify.accounts.length : 0;
    if (accountCount > 0 && verifyAccounts === 0) {
      throw new Error(
        `proxy accounts failed to copy (source had ${accountCount}, dest has ${verifyAccounts})`
      );
    }
    console.log(`[new-window] proxy store ready in child (accounts=${verifyAccounts})`);
    return { copied: true, accounts: verifyAccounts, keys: keyCount };
  } catch (error) {
    console.error("[new-window] proxy store API copy failed, trying raw file copy:", error?.message || error);
  }

  // Fallback: raw file copy of proxy/store.json
  const relative = path.join("proxy", "store.json");
  const copied = await copyUserDataFile(parentUserData, childUserData, relative);
  if (!copied) {
    console.warn("[new-window] no proxy store found at", path.join(parentUserData, relative));
    return { copied: false, accounts: 0 };
  }
  try {
    const dest = path.join(childUserData, relative);
    const raw = await fs.promises.readFile(dest, "utf8");
    const store = JSON.parse(raw);
    store.enabled = false;
    store.autoStart = false;
    store.updatedAt = Date.now();
    await fs.promises.writeFile(dest, JSON.stringify(store, null, 2), "utf8");
    return {
      copied: true,
      accounts: Array.isArray(store.accounts) ? store.accounts.length : 0,
      keys: Array.isArray(store.keys) ? store.keys.length : 0,
    };
  } catch (error) {
    console.warn("[new-window] proxy store tweak failed:", error?.message || error);
    return { copied: true, accounts: null };
  }
}
module.exports = { copyUserDataFile, copyProxyConfigToChild };
