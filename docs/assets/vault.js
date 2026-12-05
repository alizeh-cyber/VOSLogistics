/* VOS vault: extra encryption for SSNs and driver's license numbers.
   - Associates' browsers ENCRYPT with the VOS public key (anyone logged in can read the public key).
   - Only an admin who types the vault passphrase can DECRYPT: the private key is stored encrypted with a key
     derived from the passphrase (PBKDF2-SHA256), and is unlocked in memory only, in this browser tab.
   Format: each item gets its own random AES-256-GCM key, which is wrapped with RSA-OAEP-3072 (SHA-256). */
(function (root) {
  "use strict";
  var S = crypto.subtle, enc = new TextEncoder(), dec = new TextDecoder();
  var RSA = { name: "RSA-OAEP", hash: "SHA-256" };
  var ITER = 600000, MAGIC = "VOSENC1\n", IDLE_MS = 30 * 60 * 1000;
  var priv = null, lockTimer = null, pubCache = null;

  function b64(buf) { var s = "", b = new Uint8Array(buf); for (var i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(s) { var x = atob(s), b = new Uint8Array(x.length); for (var i = 0; i < x.length; i++) b[i] = x.charCodeAt(i); return b; }
  function rand(n) { return crypto.getRandomValues(new Uint8Array(n)); }
  async function passKey(pass, salt, iter) {
    var base = await S.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]);
    return S.deriveKey({ name: "PBKDF2", salt: salt, iterations: iter, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function importPub(b64key) { return S.importKey("spki", unb64(b64key), RSA, false, ["encrypt"]); }

  async function publicKey(sb) {
    if (pubCache) return pubCache;
    var r = await sb.rpc("vault_public_key");
    if (r.error) throw r.error;
    if (!r.data) { var e = new Error("vault_missing"); e.code = "vault_missing"; throw e; }
    pubCache = await importPub(r.data);
    return pubCache;
  }
  async function seal(pub, bytes) {
    var k = await S.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
    var iv = rand(12);
    var c = await S.encrypt({ name: "AES-GCM", iv: iv }, k, bytes);
    var wrapped = await S.encrypt(RSA, pub, await S.exportKey("raw", k));
    return { k: b64(wrapped), iv: b64(iv), c: new Uint8Array(c) };
  }
  async function open(env, cbytes) {
    if (!priv) { var e = new Error("vault_locked"); e.code = "vault_locked"; throw e; }
    touch();
    var raw = await S.decrypt(RSA, priv, unb64(env.k));
    var k = await S.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    return new Uint8Array(await S.decrypt({ name: "AES-GCM", iv: unb64(env.iv) }, k, cbytes));
  }

  // ----- text (DL numbers) -----
  async function encryptText(sb, text) {
    var s = await seal(await publicKey(sb), enc.encode(text));
    return JSON.stringify({ v: 1, k: s.k, iv: s.iv, c: b64(s.c) });
  }
  async function decryptText(envJson) {
    var env = JSON.parse(envJson);
    return dec.decode(await open(env, unb64(env.c)));
  }

  // ----- files (ID photos, W-9 PDFs, old agreement PDFs) -----
  async function encryptBlob(sb, blob, meta) {
    var s = await seal(await publicKey(sb), new Uint8Array(await blob.arrayBuffer()));
    var head = enc.encode(JSON.stringify({ v: 1, k: s.k, iv: s.iv, type: blob.type || (meta && meta.type) || "application/octet-stream", name: (meta && meta.name) || "" }));
    var len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, head.length);
    return new Blob([enc.encode(MAGIC), len, head, s.c], { type: "application/octet-stream" });
  }
  async function isEncryptedBlob(blob) {
    return dec.decode(new Uint8Array(await blob.slice(0, MAGIC.length).arrayBuffer())) === MAGIC;
  }
  async function decryptBlob(blob) {
    var b = new Uint8Array(await blob.arrayBuffer());
    if (dec.decode(b.subarray(0, MAGIC.length)) !== MAGIC) return blob; // not encrypted (older file)
    var n = new DataView(b.buffer, b.byteOffset + MAGIC.length, 4).getUint32(0);
    var head = JSON.parse(dec.decode(b.subarray(MAGIC.length + 4, MAGIC.length + 4 + n)));
    var plain = await open(head, b.subarray(MAGIC.length + 4 + n));
    return new Blob([plain], { type: head.type || "application/octet-stream" });
  }

  // ----- admin: set up, unlock, lock, change passphrase -----
  async function setup(sb, pass) {
    var kp = await S.generateKey(Object.assign({ modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, RSA), true, ["encrypt", "decrypt"]);
    var salt = rand(16), iv = rand(12);
    var pk = await passKey(pass, salt, ITER);
    var encPriv = await S.encrypt({ name: "AES-GCM", iv: iv }, pk, await S.exportKey("pkcs8", kp.privateKey));
    var row = { id: 1, public_key: b64(await S.exportKey("spki", kp.publicKey)), enc_private_key: b64(encPriv), kdf_salt: b64(salt), kdf_iterations: ITER, key_iv: b64(iv) };
    var r = await sb.from("vault_keys").insert(row);
    if (r.error) throw r.error;
    pubCache = null;
    await unlock(sb, pass);
  }
  async function loadPriv(row, pass) {
    var pk = await passKey(pass, unb64(row.kdf_salt), row.kdf_iterations);
    var raw;
    try { raw = await S.decrypt({ name: "AES-GCM", iv: unb64(row.key_iv) }, pk, unb64(row.enc_private_key)); }
    catch (e) { var x = new Error("wrong_passphrase"); x.code = "wrong_passphrase"; throw x; }
    return { raw: raw, key: await S.importKey("pkcs8", raw, RSA, false, ["decrypt"]) };
  }
  async function unlock(sb, pass) {
    var r = await sb.from("vault_keys").select("*").eq("id", 1).maybeSingle();
    if (r.error) throw r.error;
    if (!r.data) { var e = new Error("vault_missing"); e.code = "vault_missing"; throw e; }
    priv = (await loadPriv(r.data, pass)).key;
    touch(); fire();
  }
  async function changePassphrase(sb, oldPass, newPass) {
    var r = await sb.from("vault_keys").select("*").eq("id", 1).single();
    if (r.error) throw r.error;
    var got = await loadPriv(r.data, oldPass);
    var salt = rand(16), iv = rand(12);
    var pk = await passKey(newPass, salt, ITER);
    var encPriv = await S.encrypt({ name: "AES-GCM", iv: iv }, pk, got.raw);
    var u = await sb.from("vault_keys").update({ enc_private_key: b64(encPriv), kdf_salt: b64(salt), kdf_iterations: ITER, key_iv: b64(iv), updated_at: new Date().toISOString() }).eq("id", 1);
    if (u.error) throw u.error;
    priv = got.key; touch(); fire();
  }
  function lock() { priv = null; clearTimeout(lockTimer); fire(); }
  function touch() { clearTimeout(lockTimer); lockTimer = setTimeout(lock, IDLE_MS); }
  var listeners = [];
  function fire() { listeners.forEach(function (f) { try { f(!!priv); } catch (e) {} }); }

  function mask(idNumber) {
    var s = String(idNumber || "").replace(/\s+/g, "");
    return "****" + s.slice(-4);
  }

  root.VosVault = {
    publicKey: publicKey, encryptText: encryptText, decryptText: decryptText,
    encryptBlob: encryptBlob, decryptBlob: decryptBlob, isEncryptedBlob: isEncryptedBlob,
    setup: setup, unlock: unlock, lock: lock, changePassphrase: changePassphrase,
    isUnlocked: function () { return !!priv; }, onChange: function (f) { listeners.push(f); }, mask: mask
  };
})(this);
