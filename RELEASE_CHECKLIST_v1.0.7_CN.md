# FBX 快速预览器 v1.0.7 发布清单

## 发布前确认

- [x] 当前版本号为 `1.0.7`，工作分支为 `release/v1.0.7`。
- [x] `npm test` 全部通过，其中 Electron smoke 验证 UV2 搜索、双标记布局和第二预览窗口。
- [x] `npm audit --audit-level=high` 报告 0 个已知漏洞。
- [x] `npm run dist` 成功生成安装版、便携版、`latest.yml` 和 blockmap。
- [x] 打包后的 `app.asar` 版本为 1.0.7，并包含 `main.js`、`preload.js`、`index.html` 等运行文件，不包含 `tests/`。
- [x] `latest.yml` 的安装包 SHA-512 与实际安装包一致。
- [x] 发布说明已准备：`RELEASE_NOTES_v1.0.7_CN.md`。
- [x] 真实 UV2 模型无需额外点击即可显示 UV2 标记。
- [x] 列表和缩略图模式下“临时”与 UV2 标记不会重叠。
- [x] 已安装 v1.0.6 保持运行时，开发版可使用独立缓存正常启动。
- [x] 最终便携版 smoke 验证 UV2 元数据搜索和双标记 DOM 行为，并以退出码 0 正常结束。
- [x] 已知并接受当前产物未进行商业代码签名，可能出现未知发布者或 SmartScreen 提示。

## 最终产物

- 安装版：`dist/fbx-quick-viewer.Setup.1.0.7.exe`
- 安装版 SHA-256：`1E34FED0E186C601C036414C8FF57E05933BC70A687E0EFF4F6C7ECDA1A1DF2D`
- 便携版：`dist/fbx-quick-viewer.1.0.7.exe`
- 便携版 SHA-256：`70B8E581FD0DBE0761C975612FD5B466A22A065A73F99F37B57D377764C426EF`
- 自动更新元数据：`dist/latest.yml`
- `latest.yml` SHA-256：`58D1FD04C8164F618CEDED8129C4FFE9226CD76FDFB5CB0261BC9482B44C976C`
- 安装版 blockmap：`dist/fbx-quick-viewer.Setup.1.0.7.exe.blockmap`
- blockmap SHA-256：`CC367ECE4877B4E2CEBAA65F52A006B5A24466C8528B776ECC42F78D5B458498`

## Git 收口

- [x] 检查 `git diff --check`、`git status` 和最终差异，确认没有缓存、日志、`dist` 或 `FBX_Data` 被纳入提交。
- [x] 将发布候选提交到 `release/v1.0.7`：`30f0ed9`。
- [x] 用户确认后将 `release/v1.0.7` 快进合并到稳定分支 `master`，tag 目标提交为 `2879e49`。
- [x] 在合并后的发布提交创建 annotated tag `1.0.7`。
- [x] 推送 `master`、release 分支和 tag。

## GitHub Release

- [x] 创建 Release，tag 为 `1.0.7`，标题为 `v1.0.7`：`https://github.com/Cherofre/fbx-quick-viewer/releases/tag/1.0.7`。
- [x] 正文使用 `RELEASE_NOTES_v1.0.7_CN.md`。
- [x] 上传安装版、便携版、`latest.yml` 和安装版 blockmap。
- [x] 核对四个附件的文件大小和 SHA-256，均与本地一致。

## 发布后验证

- [x] GitHub latest-release API 返回 `1.0.7`。
- [ ] 已安装的 1.0.6 在后台发现并下载 1.0.7，下载进度不阻塞当前操作。
- [ ] 1.0.6 重启安装后覆盖原目录、保留原数据并启动为 1.0.7。
- [x] 远程附件摘要与本地 SHA-256 逐项一致。
- [x] 将最终提交、tag、Release URL 和远程摘要记录到 `PROJECT_STATUS.md`。
