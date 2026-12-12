# dsh-prompt-discipline

给 DSH 内置提示词打补丁的插件。它改四段工具指引、加一段探索纪律，解决「读一点就长思考、回头补读、最后才发现漏」这一串行为。

还没安装启用。下面是它改了什么、为什么这么改、以及启用和回滚的办法。

## 适配版本

不声明 `engines.dsh`。版本门槛一旦写进 manifest，宿主升级时会把整个 bundle 跳过（`skipping profile bundle ... is incompatible with dsh ...`），插件做的一切当场归零，而错误信息只在启动日志里出现一次。宁可在运行时降级，也不要在加载时被拒。

| DSH 版本 | 状态 | 证据 |
|---|---|---|
| `0.2.3-alpha.4` | 已适配 | 47 条用例全过 |
| `0.3.0-rc.1` | 已适配 | 47 条用例全过 |

「适配」只覆盖它用到的面：`system-prompt/assemble`、`tools/post-execute`、`ctx.systemPrompt.section` / `getSectionOrder`、`connection.rpc`（通道注册要同时注入 `webServer`）、`sidebar.panellist` 与 `main` 两个 slot。这些面没有变，插件就在；哪个面没了，对应的功能自己退场，不会把宿主带崩——四段覆盖按原文精确匹配，原文变了就不动；`post-execute` 变换整体包在 try/catch 里；通道注册失败只记一条 warning。

新版本上来之后先跑一遍 `node --import tsx/esm --test test/integration.spec.mts test/client.spec.mts`：47 条用例跑在真的 `@deepseek-ai/dsh-system-prompt` 上，面一变就会红。

## 它改了什么

四段覆盖，一段新增。覆盖只对「原文仍是内置那段」的 section 生效（`strict`），上游哪天改写了措辞，这里就自动让路，不会把旧口径再盖回去。

### `tool:read`

原文只教「大文件用 offset/limit 分段读」，没教先判断该读哪一段：

> Use the read tool — not shell commands like cat, sed, head, or tail — to inspect text files. Use offset and limit to read a line range or continue a large file.

换成先定位再读，并把「分页未完」当成硬事实：

> Use the read tool — not shell commands like cat, sed, head, or tail — to inspect text files. Locate the region before opening a file you have not read in this session: grep for the symbol or glob for the path, then read the whole region a change depends on in one call. A footer reading `Use offset=N to continue` means the file is not fully read; read the rest before reasoning from it.

保留「用 read 别用 cat」——删掉这句，`fs-observation-policy` 会因为「没观察过」拒绝后续的 `edit`。

### `tool:grep`

原文官方背书「命中就读周围一圈」：

> Use the grep tool — not shell grep or rg — to search file contents. Use read on a matched file when you need surrounding context.

改成先聚合改动面：

> Use the grep tool — not shell grep or rg — to search file contents. Build the reference set before changing a definition: search its name across the repository, collect the declaration, callers, implementations, tests, configuration, and type declarations, and read those hits together. The first match is an entry point, not the answer.

### `tool:edit`

原文只要「读过一次」，而 `fs-observation-policy` 也只在完全没读过时才拦：

> Read a file before editing it unless you just created or edited it in this session.

改成读要改的区间与依赖它的地方：

> Read the exact region you are about to edit, and every place that depends on it, before editing. A file read only in part is not a read file.

### `tool:lsp`

原文把 lsp 降级成「文本匹配含糊时才用」，所以改公共符号前没人会先去拿引用集：

> Use search/read for ordinary navigation. Use lsp when textual matches are ambiguous ...

改成改符号之前先用它：

> Use lsp when a change touches a symbol: goToDefinition and findReferences give the exact set of places the change must cover, and a text search cannot. Use grep for text that is not a symbol. Positions are one-based line and character (UTF-16) at the cursor; an off-symbol position may return no results. findReferences always includes the declaration.

### 新增：探索纪律（`prompt-discipline:exploration`，order 400）

原件里没有任何一条在讲「怎么探索」，只有二十来条操作规范。这一段补三样东西：并发、参考面、结论前自检。

> Your first read decides where to look; it is not a sample of the file. ...
>
> Send independent calls in one message. A read, a search, and a second read that do not depend on each other's results run concurrently when they share one assistant message; sent one per message they cost a reasoning pass each. ...
>
> Collect the reference set before changing a definition ...
>
> An incomplete result is not evidence. ...
>
> Name the evidence in a conclusion ...
>
> Keep a todo_write list for work spanning several steps ...

order 400 落在人格前缀（0）之后、工具规则（1000 起）之前，读规则之前先读方法。

## 为什么走 assembly 而不是注册 section

工具指引是在 **agent preset 的 scope 里**注册的。prompt section 的规则是「更近的 scope 赢」：在根 scope 注册一个同名 `tool:read`，会被 preset 里那份盖掉，插件看上去完全没生效。

`system-prompt/assemble` 是全量装配上的 waterfall，拿到的已经是每个 scope 的胜出定义，返回的 sections 即权威。所以这里在 waterfall 里改文本，而不是去抢注册。

代价是：如果那个 scope 注册了 `complete: true` 的 section，装配完会把它还原成唯一 section，覆盖随之失效。你的配置里没有这一项。

## 启用

包在 `default-workspace/dsh-prompt-discipline`，是一个完整 bundle（`dsh.bundle.patch` → `cordis.patch.yml`，里面只有一条 insert）。

装进 profile：

```powershell
cd "$env:USERPROFILE\.dsh\profiles\web"
pnpm add file:C:\Users\xuany\Documents\deepseek-harness\default-workspace\dsh-prompt-discipline
```

再把包名加进同一个 `package.json` 的 bundles 列表：

```json
"dsh": {
  "profile": {
    "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-context-modes", "dsh-prompt-discipline"]
  }
}
```

重启 `dsh web`。

回滚：从 bundles 里删掉这一项，重启。plugins 目录里的包留着不影响。

## 配置

全部可省，`cordis.patch.yml` 里给的是默认值：

```yaml
- id: prompt-discipline
  name: 'dsh-prompt-discipline'
  config:
    strict: true            # 只覆盖仍是内置原文的 section
    overrides:
      read: true            # true 用本插件的替换文本
      grep: true
      edit: true
      lsp: false            # false 保持内置原文
      # 也可以直接给字符串，替换成你自己的那段
    discipline:
      enabled: true
      text: ''              # 空 = 用内置那段
      order: 400            # 空 = 400
```

profile patch 不深合并：按 id 覆盖要把整个 `config` 整块重写。

这份 `config` 只是**初始值**。侧栏面板保存过一次之后，`$DSH_HOME/prompt-discipline/config.json`（或 `configPath` 指的路径）里那份文件按 key 覆盖它；面板里的「恢复默认」删掉文件，回到 patch 配置。手改两边都能生效，文件优先。

## 面板

侧栏会多一项「读码纪律」，位置在「自动化任务」之后、「更多」之前（`sidebar.panellist` order 20）。点开是一个设置页：

- `read` / `grep` / `edit` / `lsp` 四行开关，每行右侧带实时状态。状态取自最近一次装配：`已替换` 是这份指引真的换掉了；`工具未挂载` 是这个 preset 根本没挂那个工具（比如默认 preset 里没有 lsp）；`原文不匹配` 是上游改写过措辞，`strict` 让覆盖让路了——这一行就是版本兼容性的可见面，不是静默失效。
- 状态是**最近一次装配**的结果，不会自己变。面板第一次打开时如果还没有模型请求过，五处都显示「尚未装配」并附一行说明；发过消息后回到面板（切回页面或点「刷新」）就会变成真实结果。
- 「只覆盖原样未改的提示词」：关掉后无论原文是什么都强制覆盖。
- 「探索纪律段」开关 + 可展开的文本框（留空 = 内置那段）。
- 保存后**下一次模型请求**就生效，不用重启；「恢复默认」删掉文件回到 patch 配置。

改动落在 `$DSH_HOME/prompt-discipline/config.json`，写入走临时文件加 rename，不会留下半份配置。文件坏了（不是合法 JSON、字段不认识）只会记一条加载警告并退回 patch 配置，面板顶部会把警告列出来——不会因为一个 UI 文件把插件带崩。

首次启用这一版需要重启一次 `dsh web`：Host 侧新增了 `/prompt-discipline` 通道，浏览器侧新增了 `client.js`，两者都在启动时装配。之后改配置就不用再重启了。

通道注册要注入 `webServer`，只注入 `connection` 不行：`connection.rpc` 按「读取者上下文」解析路由，看不到服务器时会抛 `connection: RPC channels require a WebServer`，而且这个异常被 Cordis 吞掉，表面症状只是通道不见了（请求落到静态兜底，POST 得到 405）。

## 读结果里的「没读完」

提示词教模型怎么读页脚，这一条把事实直接放进结果里。`read` 停在文件中间时，结果的最后一个文本块变成：

```
...（原来的行内容与外层信封都不动）

(Showing lines 1-2000 of 5000. Use offset=2001 to continue.)

[This read is incomplete: 3000 of 5000 lines were not returned.]
</content>
```

字节上限截断的那一种（页脚是 `Output capped.`）不编造行数，只写 `output was capped before the end of the file.`。读到文件末尾（`End of file - total N lines`）时什么都不加。

写进**同一个信封内部**、而不是另起一个 content block，是有原因的：`read` 的展示器要求 `content.length === 1` 且文本仍是那个信封，否则整张 read 卡片会降级成通用卡片。加在信封里，模型看得见，卡片也不变形。

兼容性靠四道闸：

- 只认 `exec.name === 'read'`、非错误结果、单文本块、且信封形状完全对得上；任何一条不满足就原样放行。
- 页脚按字面匹配；上游哪天改了措辞，这里就不动（不是覆盖成旧格式）。
- 已经加过就跳过（标记本身就是幂等键）。
- 整个变换包在 try/catch 里，抛错也返回下游原本的决定——工具结果永远照常到达模型。

面板上「读结果补一行『没读完』」可以关掉；`config.unreadNotice: false` 同理。

## 验证

```powershell
cd C:\Users\xuany\Documents\deepseek-harness\default-workspace\dsh-prompt-discipline
node --import tsx/esm --test test/integration.spec.mts test/client.spec.mts
node --import tsx/esm scripts/preview.mts   # 打印启用后模型看到的 section 顺序与文本
```

用例跑在真的 `@deepseek-ai/dsh-system-prompt` 上：在子 scope 里注册内置原文（模拟 agent preset 把工具挂进 agent scope），插件跑在根 scope，断言覆盖确实赢过更近的那份定义。也测了：未注册的工具不会凭空多出 section、`strict` 让改写过的文本原样保留、配置项逐个生效、非法配置在加载时抛错。

设置通道单独测：owner 能读能写、非 owner 被拒、保存后下一次装配立即用新值（不重载插件）、恢复默认删掉文件并回到 patch 配置、非法保存不落盘。

浏览器半用桩 loader + 桩 React 做装配级冒烟：`inject` 列表、两项 slot 注册（`sidebar.panellist` / `main`）、首帧渲染、缺 slot 时降级不抛。

读结果标记测到两层：纯函数覆盖「有多少行没回来」「字节截断」「读完了不加」「重复调用不加」「不是信封就不碰」；再从真的 Cordis 事件 `tools/post-execute` 发一遍，断言改后的决定确实带着那句话，关掉开关时决定里没有 content。

另有一组「匹配面漂移」检查：直接核对 checkout 里那四个源文件是否仍含本插件匹配的原文。哪天上游改写了措辞，`strict` 会让覆盖自动失效，这组检查先一步失败，提醒你重读源码再更新 `lib/texts.js`。

启用后看会话日志里的三个数，跟启用前对比：

1. 一条 assistant 消息里出现 ≥2 个工具调用的比例——改前应接近 0。
2. 同一 path 被 `read` 的次数——改前常在 3 次以上（首读、补读、复核）。
3. 给出结论后又被推翻的次数。

第 1 项没动，说明模型没读到纪律那段，先查它是否真的进了 system prompt。

## 边界

这几样插件管不到，得动配置：

- `readLimit` 是 `tool-fs` 的加载期配置（默认 2000 行，同时是默认值和上限），插件改不了。
- `tool-result-pruner` 的头尾裁剪（8192 / 4096 / 1024）同样在 preset 里，改它要整块重写 `preset-standard` 的 `config.plugins`，不推荐手写。
- `repeat-tool-reminder` 的 `exclude` 在 base 层，能被 profile patch 直接覆盖，但它是顶层项、不深合并，得把 thresholds 一起写上：

```yaml
- id: repeat-tool-reminder
  name: '@deepseek-ai/dsh-repeat-tool-reminder'
  config:
    thresholds: [3, 5, 8]
    exclude: [todo_write, team_task_update, update_goal, read]
```

- 每轮多约 1.2k 字符的纪律段。它稳定在缓存前缀里，不逐轮重算。
- 子 AGENT 也会拿到这一段（同一个 assembly waterfall），除非它们用的是另一套 prompt 装配。
