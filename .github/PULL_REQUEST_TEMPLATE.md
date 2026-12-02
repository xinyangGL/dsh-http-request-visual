# 变更说明

<!-- 用一两句话说明「改了什么、为什么」 -->

## 类型

- [ ] 缺陷修复
- [ ] 新功能
- [ ] 重构（不改变行为）
- [ ] 文档
- [ ] 构建 / CI

## 验证

<!-- 贴出实际执行的命令与结果，例如： -->

```
npm test             # 215/215
npm run test:fixture # 8 accepted / 19 rejected / 30 values
npm run smoke        # 8/1
```

## 检查项

- [ ] 改了 `src/client/**` 并重新执行 `npm run build`（`client.js` 已一并提交）
- [ ] 改了行为并同步更新了 `CHANGELOG.md` 与对应文档（USAGE / TOOLS / ROUTES / DATA-MODEL）
- [ ] 改了输出契约并在真实宿主上验证过（`npm run test:host`）
- [ ] 没有引入运行时依赖
- [ ] 没有提交 `node_modules/`、`*.tgz`、`.tmp-*`

## 关联

<!-- Closes #123 -->
