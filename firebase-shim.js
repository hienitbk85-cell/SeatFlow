/* SeatFlow: cầu nối Firebase thay cho hệ thống dữ liệu của Claude.
   Chỉ chạy khi trang KHÔNG nằm trong Claude (không có window.claude) và đã điền firebase-config.js */
(function () {
  if (window.claude) return;
  var cfg = window.FIREBASE_CONFIG;
  if (!cfg || !cfg.apiKey || String(cfg.apiKey).indexOf("DIEN_") === 0 || !window.firebase) return;
  firebase.initializeApp(cfg);
  var fs = firebase.firestore(), au = firebase.auth();
  // Lưu bộ nhớ đệm trong trình duyệt: lần mở lại chỉ tải phần thay đổi, giảm số lượt đọc (tiết kiệm hạn mức).
  try { fs.enablePersistence({ synchronizeTabs: true }).catch(function () {}); } catch (e) {}

  function banner(t) {
    var d = document.createElement("div");
    d.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:98;background:#c0525e;color:#fff;padding:8px 12px;font:13px system-ui";
    d.textContent = t;
    (document.body ? Promise.resolve() : new Promise(function (r) { document.addEventListener("DOMContentLoaded", r); })).then(function () { document.body.appendChild(d); });
  }
  window.addEventListener("unhandledrejection", function (e) {
    var c = e.reason && e.reason.code;
    if (c && String(c).indexOf("permission-denied") >= 0) banner("Firestore từ chối quyền (kiểm tra Rules đã Publish chưa).");
    if (c && String(c).indexOf("resource-exhausted") >= 0) banner("Firestore đã hết hạn mức miễn phí trong ngày (Quota exceeded). Cần nâng cấp gói Blaze hoặc chờ hạn mức làm mới.");
  });
  // Trình duyệt trong Zalo/Messenger hay chặn bộ nhớ lưu phiên, nên khách dùng phiên tạm trong bộ nhớ.
  // Riêng trang quản trị giữ phiên bình thường để đăng nhập email không bị mất sau khi tải lại.
  var persist = location.hash === "#quan-tri" ? firebase.auth.Auth.Persistence.LOCAL : firebase.auth.Auth.Persistence.NONE;
  var ready = Promise.resolve().then(function () { return au.setPersistence(persist); }).catch(function () {}).then(function () { return new Promise(function (res) {
    var off = au.onAuthStateChanged(function (u) {
      if (u) { off(); res(u); }
      else au.signInAnonymously().catch(function (e) { off(); banner("Không đăng nhập ẩn danh được Firebase: " + (e && e.code || e)); res(null); });
    });
  }); });

  function docWrap(ref) {
    return {
      get: function () { return ref.get(); },
      set: function (d) { return ref.set(d); },
      delete: function () { return ref.delete(); },
      onSnapshot: function (a, b) { return ref.onSnapshot(a, b); },
      acquire: function (o) {
        return fs.runTransaction(function (t) {
          return t.get(ref).then(function (s) {
            if (s.exists) return { acquired: false };
            t.set(ref, o.data);
            return { acquired: true };
          });
        });
      }
    };
  }
  // GIẢM LƯỢT ĐỌC: toàn bộ ghế đã đặt gom trong MỘT tài liệu seatmap/all (trường s: {mã ghế: thông tin}).
  // Mở trang chỉ tốn 1 lượt đọc thay vì hàng trăm. Ghế cũ (bộ sưu tập "seats") được chuyển sang một lần khi chưa có seatmap/all.
  var AGG = fs.doc("seatmap/all");
  var legacyMode = false;
  function migrate() {
    return AGG.get().then(function (s) {
      if (s.exists) return;
      return fs.collection("seats").get().then(function (q) {
        var m = {};
        q.forEach(function (d) { var v = d.data(); if (v && v.uid) m[d.id] = v; });
        return fs.runTransaction(function (t) {
          return t.get(AGG).then(function (x) { if (!x.exists) t.set(AGG, { s: m }); });
        });
      });
    });
  }
  var migrated = null;
  // Nếu Rules chưa cho phép seatmap thì tự quay về cách cũ (mỗi ghế một tài liệu) để trang vẫn chạy.
  function ensure() {
    return migrated || (migrated = migrate().catch(function (e) {
      if (e && e.code === "permission-denied") { legacyMode = true; banner("Chưa cập nhật Firestore Rules mới (seatmap) – đang dùng chế độ cũ, tốn nhiều lượt đọc."); }
      else migrated = null;
    }));
  }
  var legacyC = fs.collection("seats");
  var legacyCol = {
    doc: function (id) { return docWrap(legacyC.doc(id)); },
    onSnapshot: function (a, b) { return legacyC.onSnapshot(a, b); }
  };
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function txRetry(fn, n) {
    return fs.runTransaction(fn).catch(function (e) {
      if (n > 0 && e && (e.code === "aborted" || e.code === "failed-precondition" || e.code === "unavailable")) return sleep(150 + Math.random() * 450).then(function () { return txRetry(fn, n - 1); });
      throw e;
    });
  }
  var seatsCol = {
    doc: function (id) {
      return {
        get: function () { return AGG.get().then(function (s) { var v = s.exists && (s.data().s || {})[id]; return { exists: !!v, data: function () { return v; } }; }); },
        delete: function () {
          return ensure().then(function () {
            if (legacyMode) return legacyCol.doc(id).delete();
            return txRetry(function (t) {
              return t.get(AGG).then(function (x) {
                if (!x.exists) return;
                var m = Object.assign({}, x.data().s || {}); delete m[id]; t.set(AGG, { s: m });
              });
            }, 6);
          });
        },
        acquire: function (o) {
          return ensure().then(function () {
            if (legacyMode) return legacyCol.doc(id).acquire(o);
            return txRetry(function (t) {
              return t.get(AGG).then(function (x) {
                var m = x.exists ? Object.assign({}, x.data().s || {}) : {};
                if (m[id]) return { acquired: false };
                m[id] = o.data; t.set(AGG, { s: m });
                return { acquired: true };
              });
            }, 6);
          });
        }
      };
    },
    clearAll: function () {
      return ensure().then(function () {
        if (legacyMode) return legacyC.get().then(function (q) { var ps = []; q.forEach(function (d) { ps.push(d.ref.delete()); }); return Promise.all(ps); });
        return AGG.set({ s: {} });
      });
    },
    onSnapshot: function (a, b) {
      var off = function () {}, dead = false;
      ensure().then(function () {
        if (dead) return;
        if (legacyMode) { off = legacyCol.onSnapshot(a, b); return; }
        off = AGG.onSnapshot(function (snap) {
          var m = snap.exists ? (snap.data().s || {}) : {};
          a({ docs: Object.keys(m).map(function (id) { return { id: id, data: function () { return m[id]; } }; }) });
        }, b);
      });
      return function () { dead = true; off(); };
    }
  };
  var db = {
    collection: function (n) {
      if (n === "seats") return seatsCol;
      var c = fs.collection(n);
      return {
        doc: function (id) { return docWrap(c.doc(id)); },
        onSnapshot: function (a, b) { return c.onSnapshot(a, b); }
      };
    },
    doc: function (p) { return docWrap(fs.doc(p)); }
  };

  function adminLogin() {
    var o = document.createElement("div");
    o.style.cssText = "position:fixed;inset:0;z-index:99;background:rgba(0,0,0,.5);display:grid;place-items:center;padding:16px";
    o.innerHTML = '<form style="background:#fff;color:#1b2333;border-radius:16px;padding:20px;width:100%;max-width:340px;font:15px system-ui">' +
      '<b style="font-size:18px">Đăng nhập quản trị</b>' +
      '<input id="sfe" type="email" placeholder="Email quản trị" style="width:100%;margin-top:12px;padding:10px;border:1px solid #ccc;border-radius:10px">' +
      '<input id="sfp" type="password" placeholder="Mật khẩu" style="width:100%;margin-top:8px;padding:10px;border:1px solid #ccc;border-radius:10px">' +
      '<div id="sfm" style="color:#c0525e;font-size:13px;min-height:18px;margin-top:6px"></div>' +
      '<button style="width:100%;margin-top:6px;padding:12px;border:0;border-radius:10px;background:#4f46c8;color:#fff;font-weight:600">Đăng nhập</button>' +
      '<button type="button" id="sfc" style="width:100%;margin-top:8px;padding:10px;border:1px solid #ccc;border-radius:10px;background:none">Đóng</button></form>';
    document.body.appendChild(o);
    o.querySelector("#sfc").onclick = function () { o.remove(); };
    o.querySelector("form").onsubmit = function (e) {
      e.preventDefault();
      au.signInWithEmailAndPassword(o.querySelector("#sfe").value.trim(), o.querySelector("#sfp").value)
        .then(function () { location.reload(); })
        .catch(function () { o.querySelector("#sfm").textContent = "Sai email hoặc mật khẩu."; });
    };
  }

  var user = {
    id: function () { return ready.then(function (u) { return u ? u.uid : null; }); },
    canEdit: function () {
      return ready.then(function (u) {
        var admin = !!(u && u.email);
        if (!admin && location.hash === "#quan-tri") {
          if (document.body) adminLogin(); else document.addEventListener("DOMContentLoaded", adminLogin);
        }
        return admin;
      });
    }
  };

  var downloads = {
    save: function (r) {
      var blob = r.data instanceof Blob ? r.data : new Blob([r.data]);
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = r.filename;
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      return Promise.resolve({ status: "saved" });
    }
  };

  window.claude = {
    use: function (n) {
      return ready.then(function () {
        return n === "db" ? db : n === "user" ? user : n === "downloads" ? downloads : null;
      });
    }
  };
})();
