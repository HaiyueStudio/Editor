# 海月视觉小说编辑器

打开《霜月》可直接修改序章，沿剧情图追踪选择和合流，并试玩阿贝尔的正门、撤退和河堤路线。双击 [START.cmd](./START.cmd) 在 Windows 启动，终端会显示本机地址。保留终端即可继续编辑和接收外部调用。

## 构建和启动

使用 Node.js 22 或更新版本。首次在 Editor 仓库准备依赖与构建。

```powershell
npm ci
npm run build:foundations
npm run prepare:local -w ./visualNovelEditor
npm run build -w ./visualNovelEditor
npm run start:visual-novel
```

运行时使用 Engine 0.2.4 G06 的验收包。准备脚本会核对 `last-lantern-kit.tar.gz` 和 `haiyue-ui-0.2.3.tgz` 的 SHA-256，再独立放进本工作区。制品在其他位置时，可传入 `--kit`、`--ui`，使用已填充的 npm 缓存还可加 `--cache` 和 `--offline`。

默认访问 [http://127.0.0.1:4185](http://127.0.0.1:4185/)。工作区有《霜月》时自动打开。启动参数 `--empty`、`--project` 和 `--root` 可分别用于空工作台、指定工程和指定允许打开的目录。同一家工程只需运行一个服务，多个页面和外部调用共用该服务。

```powershell
node visualNovelEditor/src/server.mjs --project "D:\HaiyueStudio\霜月-视觉小说\project"
```

## 编写与试玩

- 点章节或场景定位事件。在属性区写对白、调整选择去向、给条件设置变量。点「应用修改」后才加入撤销历史，点「保存」才写入正式工程文件。编辑中的文本需要先应用。
- 在有下一步的事件后新增章节。下一事件的下拉框包含跨章引用。「剧情图」按选择、条件、演出和结局显示连接，并可跟进跳转。可在「诊断」登记变量或编辑具名路线的步骤。
- 在「演出」登记已有的项目素材，管理 HYA 共享预设及槽位的边界和层序。修改单个演出事件则在该事件的属性中编辑指令。当前行快照按所选路线定位，未经过此行的路线会提示原因。
- 「模拟」用台本工具检查路线，列出访问顺序、变量、等待和结局。「试玩」进入实际 WebGPU 播放器，支持从头试玩、按所选路线试玩、存读档和返回上次选择。播放器的设置和历史沿用 Engine 的界面。
- 「导出试玩包」在 `visualNovelEditor/artifacts/workspace/web-*` 生成静态文件。把整个目录交给静态 HTTP 服务，然后用支持 WebGPU 的浏览器打开 `index.html`。

未保存的已应用改动保存在项目草稿中。重新打开同一工程后可恢复。源文件若被其他编辑器更新，保存会提示重新载入。

## Codex 本地调用

启动编辑器并打开要编辑的项目后，添加独立的 [MCP 适配器](../../VisualNovelMcp/README.md)。适配器默认只读。开启写入后先用 `vn_project_query` 取 `revision`，再用 `expectedRevision` 提交 `vn_story_apply`。编辑器可撤销整批修改。切换项目后重新连接适配器才可编辑新项目。

验证命令为 `npm run typecheck -w ./visualNovelEditor`、`npm test -w ./visualNovelEditor` 和 `npm run check:boundaries`。集成测试以工作区内《霜月》为基准，可用 `VN_TEST_PROJECT` 指向同一项目的副本。

在路线旁勾选「多语言排版预检」，再打开试玩或当前行快照。预览宽度上限为 390 px，文本加长约 30%，回退翻译显示来源语言与词条键。可展开对白历史，测试选项、存读档及换行。预检存档与普通试玩分别存放。
