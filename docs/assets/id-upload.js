/* Upload a driver's license / state ID photo (front, optional back) to the private "ids" bucket
   and record it in id_documents. Photos are shrunk to max 1600px JPEG, then encrypted with the
   VOS vault public key (assets/vault.js) before they leave the phone. */
(function (root) {
  "use strict";
  var MAX = 1600, MAX_BYTES = 10 * 1024 * 1024;

  function shrink(file) {
    return new Promise(function (resolve) {
      if (!file || !/^image\/(jpeg|png|webp)$/i.test(file.type) || !window.createImageBitmap) return resolve(file);
      createImageBitmap(file).then(function (bmp) {
        var s = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
        var c = document.createElement("canvas");
        c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
        c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
        c.toBlob(function (b) { resolve(b && b.size < file.size ? new File([b], "id.jpg", { type: "image/jpeg" }) : file); }, "image/jpeg", 0.82);
      }).catch(function () { resolve(file); });
    });
  }
  function ext(f) {
    if (f.type === "image/jpeg") return "jpg";
    if (f.type === "application/pdf") return "pdf";
    var m = /\.([a-z0-9]{2,5})$/i.exec(f.name || ""); return m ? m[1].toLowerCase() : (f.type.split("/")[1] || "jpg");
  }
  function check(f) {
    if (!f) return null;
    if (!/^(image\/|application\/pdf)/.test(f.type) && !/\.(heic|heif)$/i.test(f.name || "")) return "Please choose a photo or PDF of your ID.";
    if (f.size > 25 * 1024 * 1024) return "That file is too big. Please choose a smaller photo.";
    return null;
  }
  async function upOne(sb, uid, file, side) {
    var f = await shrink(file);
    if (f.size > MAX_BYTES) throw new Error("That photo is over 10 MB. Please take a smaller one.");
    var type = f.type || (/\.(heic|heif)$/i.test(file.name || "") ? "image/heic" : "image/jpeg");
    var sealed = await window.VosVault.encryptBlob(sb, new Blob([f], { type: type }), { name: side + "." + ext(f), type: type });
    var path = uid + "/" + Date.now() + "-" + side + ".enc";
    var r = await sb.storage.from("ids").upload(path, sealed, { contentType: "application/octet-stream", upsert: false });
    if (r.error) throw r.error;
    return path;
  }
  // Returns { front_path, back_path }. Throws on failure.
  root.vosUploadId = async function (sb, uid, front, back) {
    var e = check(front) || check(back);
    if (e) throw new Error(e);
    var row = { user_id: uid, encrypted: true, front_path: await upOne(sb, uid, front, "front"), back_path: back ? await upOne(sb, uid, back, "back") : null };
    var r = await sb.from("id_documents").upsert(row).select().single();
    if (r.error) throw r.error;
    return r.data;
  };
  root.vosCheckIdFile = check;
})(this);
