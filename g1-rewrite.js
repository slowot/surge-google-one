/*
 * Surge 脚本：在 protobuf 响应里替换商品 ID，并自动修正长度字段
 *
 * argument 写法："旧ID=新ID&旧ID2=新ID2"
 *   - 不带 * 的 pattern：整字段精确匹配（字节级）
 *   - 带 * 的 pattern ：对叶子字符串字段做子串匹配，* 等价于 [0-9A-Za-z._-]*
 *                       （例：g1.ios.*30tb* 可捕获未知变体，以及嵌在 URL / JSON 字符串里的 ID）
 *   - 子消息只递归、不做子串替换，保证不会跨长度边界破坏 protobuf
 * 需要 requires-body=1, binary-body-mode=1
 */

function enc(s) {
  var out = [];
  for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff);
  return out;
}

function latin1(buf, s, e) {
  var out = "";
  for (var i = s; i < e; i++) out += String.fromCharCode(buf[i]);
  return out;
}

function escRe(s) {
  return s.replace(/[\\^$|.*+?()[\]{}]/g, "\\$&");
}

function parseMap(arg) {
  var map = [];
  (arg || "").split("&").forEach(function (pair) {
    var i = pair.indexOf("=");
    if (i <= 0) return;
    var from = pair.slice(0, i).trim(), to = pair.slice(i + 1).trim();
    if (!from || !to) return;
    var item = { raw: from, from: enc(from), to: enc(to), toStr: to, hits: 0 };
    if (from.indexOf("*") >= 0) {
      item.glob = true;
      item.re = new RegExp(from.split("*").map(escRe).join("[0-9A-Za-z._-]*"), "g");
    }
    map.push(item);
  });
  return map;
}

function readVarint(buf, p, end) {
  var v = 0, mul = 1;
  for (var i = 0; i < 10; i++) {
    if (p >= end) return null;
    var b = buf[p++];
    v += (b & 0x7f) * mul;
    mul *= 128;
    if (!(b & 0x80)) return { v: v, p: p };
  }
  return null;
}

function writeVarint(n, out) {
  while (n >= 128) { out.push((n % 128) | 0x80); n = Math.floor(n / 128); }
  out.push(n);
}

function sameBytes(buf, s, e, arr) {
  if (e - s !== arr.length) return false;
  for (var i = 0; i < arr.length; i++) if (buf[s + i] !== arr[i]) return false;
  return true;
}

// 整字段精确匹配
function matchExact(buf, s, e, map) {
  for (var k = 0; k < map.length; k++) {
    var m = map[k];
    if (!m.glob && sameBytes(buf, s, e, m.from)) { m.hits++; return m.to; }
  }
  return null;
}

// 叶子字符串字段的子串通配匹配
function matchGlob(buf, s, e, map) {
  var text = null, changed = false;
  for (var k = 0; k < map.length; k++) {
    var m = map[k];
    if (!m.glob) continue;
    if (text === null) text = latin1(buf, s, e);
    var t2 = text.replace(m.re, function () { return m.toStr; });
    if (t2 !== text) { m.hits++; text = t2; changed = true; }
  }
  return changed ? text : null;
}

// 返回 null 表示这段不是合法的 protobuf 消息；否则返回 { changed, out }
function rewriteMsg(buf, start, end, map, depth) {
  var p = start, fields = [], changed = false;
  while (p < end) {
    var tagStart = p;
    var t = readVarint(buf, p, end);
    if (!t || t.v < 8) return null;
    p = t.p;
    var wt = t.v % 8, f = { tagStart: tagStart, tagEnd: p };
    if (wt === 0) {
      var v = readVarint(buf, p, end); if (!v) return null; p = v.p;
    } else if (wt === 1) {
      p += 8;
    } else if (wt === 5) {
      p += 4;
    } else if (wt === 2) {
      var l = readVarint(buf, p, end); if (!l) return null;
      var s = l.p, e = l.p + l.v;
      if (e > end) return null;
      p = e;
      f.repl = matchExact(buf, s, e, map);
      if (!f.repl) {
        var sub = (depth < 64) ? rewriteMsg(buf, s, e, map, depth + 1) : { changed: false };
        if (sub) {
          if (sub.changed) f.repl = sub.out;           // 合法子消息：只递归
        } else {
          var g = matchGlob(buf, s, e, map);            // 非法 protobuf：叶子字符串，子串替换
          if (g !== null) f.repl = enc(g);
        }
      }
      if (f.repl) changed = true;
    } else {
      return null;
    }
    if (p > end) return null;
    f.end = p;
    fields.push(f);
  }
  if (!changed) return { changed: false };
  var out = [];
  fields.forEach(function (f) {
    if (f.repl) {
      for (var i = f.tagStart; i < f.tagEnd; i++) out.push(buf[i]);
      writeVarint(f.repl.length, out);
      for (var j = 0; j < f.repl.length; j++) out.push(f.repl[j]);
    } else {
      for (var i2 = f.tagStart; i2 < f.end; i2++) out.push(buf[i2]);
    }
  });
  return { changed: true, out: out };
}

function rewriteBody(body, arg) {
  if (!body) return null;
  if (!(body instanceof Uint8Array)) body = new Uint8Array(body);   // 兜底 ArrayBuffer / 普通数组
  var map = parseMap(arg);
  var r = rewriteMsg(body, 0, body.length, map, 0);
  if (!r || !r.changed) return null;
  var hits = map.filter(function (m) { return m.hits > 0; })
                .map(function (m) { return m.raw + " x" + m.hits; });
  console.log("g1-rewrite: " + hits.join(", ") + " | " + body.length + " -> " + r.out.length + " bytes");
  return new Uint8Array(r.out);
}

if (typeof $done !== "undefined") {
  var res = rewriteBody($response.body, typeof $argument !== "undefined" ? $argument : "");
  if (res) $done({ body: res });
  else { console.log("g1-rewrite: nothing replaced"); $done({}); }
} else if (typeof module !== "undefined") {
  module.exports = { rewriteBody: rewriteBody };
}
