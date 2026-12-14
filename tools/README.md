# 调试工具

开发期逆向/联调用脚本，均不进入正式构建。需要先 `npm install`。

## 网络探测（离线 curl + 解密）

```bash
node tools/probe_api.mjs  "<cookie>"   # 词书/statuses/今日词/词义 一览
node tools/probe2.mjs     "<cookie>"   # 聚焦 envelope 与 item 结构
node tools/probe3.mjs     "<cookie>"   # sync 基线 / learning_items 映射
```

## CDP 驱动（驱动正在运行的应用做端到端测试）

启动应用时开启远程调试口：

```bash
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222" ./src-tauri/target/release/shanbei-moyu-desktop.exe
```

```bash
node tools/cdp_driver.mjs    "<cookie>"   # invoke 导入→登录→loadSession 全链路
node tools/ui_flow_test.mjs  "<cookie>"   # 真实 DOM 点击走完整 UI 流程
```

`<cookie>` 指浏览器复制的 `Cookie:` 请求头整串，仅在本机使用，不会写入仓库。
