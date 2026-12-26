# Manao JavaScript Web 服务

运行环境：Node.js 24 LTS、pnpm 10。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm start
```

默认监听 3000 端口，平台通过 MANAO_PRIMARY_PORT 指定实际端口。浏览器以 HTML 方式访问 GET / 时展示 src/index.html。无 HTML Accept 头时仍返回原 JSON 欢迎响应，GET /api/demo 显式返回同一 JSON。GET /health/ready 检查服务及所选 MySQL / Redis 的连接。公网端口由创建项目时配置，范围 30000–31000。

网页嵌入到 Manao 项目预览时，src/element-picker.js 只在父页面明确开启后允许点击选择元素。退出选取后会立即移除点击监听。独立打开时项目页和按钮正常显示，不会主动发送页面内容。

AI 支持读取和修改 src、package.json、pnpm-lock.yaml 与 tsconfig.json；构建、测试和打包在隔离副本中执行。
