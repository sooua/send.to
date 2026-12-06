# 交接

## 产品任务

无账号把文件交给别人：对方打开链接拿到原文件，发送方还能删除。集合链接是一次交出多个文件的同一条路。

## 已完成

- 集合页里的单个文件改为 `/get/...`，不再用预览地址。从集合页点文件名会保存文件字节。密码文件仍打开预览页，以便输入密码。位置：`web/src/lib/share.ts` 的 `fileDownloadURL`，`web/src/components/CollectionView.tsx`。
- 失效的集合链接对浏览器返回集合页并标 404，页面说明不可用并提供返回首页。`Accept: application/json` 和打包下载仍是纯文本 404。位置：`server/collection.go` 的 `missingCollection`。
- 复制集合链接失败时显示 `upload.copyFailed`。

## 不要重做

- 不要把端到端密钥放进 `/qr` 查询参数。带 fragment 的二维码在浏览器里绘制。
- 不要把密码文件打进集合压缩包。打包路由不会带 `X-Decrypt-Password`。
- 不要在用户关掉结果面板后，把上一批集合链接画回新的结果面板。已成功的上传仍要写入历史。

## 验证

- `go test ./server/ -count=1 -timeout 180s`
- `cd web && npm run test:unit`
- `cd web && npm run test:e2e`（8 条，真实本地 Go 服务和 Chromium）

## 后续

- 网页历史只在本机 `localStorage`。服务端已有 owner token 和 `/owner/files`，跨设备找回还没有产品决定。
- 大文件断点续传只在服务端和 CLI。网页仍是一次 PUT。
- 密码文件解密后直接下载，页内不预览图片。
