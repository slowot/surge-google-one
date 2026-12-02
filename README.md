# surge-google-one

Surge 模块：把 Google One 订阅页面里的商品 ID 替换为 **com.google.one.30tb.m**（网页版 + App 内 protobuf），并拦掉 Google 的 QUIC 让 MITM 生效。

## 安装

前提：Surge 已生成并信任 MITM 证书（Surge → 设置 → 证书 → 生成并安装，再到系统设置里信任）。

| 方式 | 链接 |
|---|---|
| 一键安装（装了 Surge 的设备上点） | surge:///install-module?url=https%3A%2F%2Fraw.githubusercontent.com%2Fslowot%2Fsurge-google-one%2Fmain%2FGoogleOneAI.sgmodule |
| 模块 raw 地址（Surge → 模块 → 从 URL 安装） | https://raw.githubusercontent.com/slowot/surge-google-one/main/GoogleOneAI.sgmodule |
| jsDelivr 镜像（raw 被墙时用，缓存有延迟） | https://cdn.jsdelivr.net/gh/slowot/surge-google-one@main/GoogleOneAI.sgmodule |

## 做了什么

- `[Rule]` — 拦截 google.com / googleapis.com 的 UDP 443（QUIC），App 退回 TCP HTTPS 后 MITM 才能生效
- `[Body Rewrite]` — 网页版 `one.google.com/ai`：已知 ID 精确替换 + 30tb 变体通配
- `[Script]` — App 内 `GetDynamicStorefrontInfo`（protobuf）：解析 wire format，替换商品 ID 并修正长度前缀
- `[MITM]` — one.google.com, subscriptionsmobile-pa.googleapis.com

## 映射规则（目标统一为 com.google.one.30tb.m）

| 源 ID | 目标 ID |
|---|---|
| g1.ios.30tb.ai.pro.m | com.google.one.30tb.m |
| g1.ios.20tb.m.v2 | com.google.one.30tb.m |
| g1.ios.*30tb*（通配） | com.google.one.30tb.m |
| com.google.one.*30tb*（通配） | com.google.one.30tb.m |

目标 ID 本身（com.google.one.30tb.m）不会被改动——替换为自身等于无操作，脚本不会计入命中。

脚本 `argument` 语法：`旧ID=新ID&旧ID2=新ID2`。带 `*` 的是叶子字符串子串匹配（`*` ≙ `[0-9A-Za-z._-]*`，不会越过 & " = 等分隔符），不带的是整字段精确匹配。
要连其它档位一起捕获，把 `*30tb*` 改成 `*tb*`（Body Rewrite 那行的 30tb 也一起改）。

## 日志

Surge → 脚本日志会打出命中的 ID 和次数：

```
g1-rewrite: g1.ios.*30tb* x2 | 48213 -> 48239 bytes
```

`nothing replaced` 表示账号返回的 SKU 不在规则里。

## 文件

- `GoogleOneAI.sgmodule` — 模块本体
- `g1-rewrite.js` — protobuf 替换脚本（模块通过 raw 地址引用，无需本地放置）
