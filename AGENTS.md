# 加密资源维护

- `.stars` 是构建输入。普通改动不需要手动解密，不要删除资源、重置密钥或绕过打包检查。
- 按 [README](./README.md#加密资源) 用 `npm run stars:decrypt` 和 `npm run stars:encrypt` 编辑。已有草稿先问作者，不要覆盖。不要打印或提交密钥和明文。
- 有密钥时运行 `npm run build:release`。无密钥时 `npm run build` 只能验证普通预览，交付时说明未验证加密资源。配置见 [DEPLOY.md](./DEPLOY.md#workers-builds)。
