# Claude Code 设计分析

研究快照为 2026-11-27 的 `102fafb0953d90cff472b438e443485e7d131d36`。这份目录提供终端演示、随产品发布的七个 mod 的实现、宿主事件声明、配置示例和发布记录。核心 CLI 源码、桌面客户端源码和线上存储服务的实现没有包含在快照中。下文用“实现”“契约”“观察”“推断”标明证据强度。图中的箭头表示责任与信息流。[仓库说明](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/README.md) · [mod 源码与生成声明的来历](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/README.md)

## 一次请求如何变成一次代码修改

设想用户在项目里提出“读一下实现，再修改一处字段”。一次用户输入开启一个 turn。模型先请求读文件，看到结果后才有依据提出编辑。一次 turn 因此可以包含多个 step，每个 step 都可能带回若干工具请求。用户只需沿一条时间线观察这项工作。公开类型中，turn 有自己的 ID，step 有从零开始的序号、解析后的模型、消息数、返回文本、工具请求和停止原因。工具的参数可以分片到达。把尚未收齐的 JSON 当作命令执行，会让模型尚在生成时就产生副作用。以上是契约，下面的主流程是据此重建的教学模型。[TurnStepInput、TurnStepInputChunk、TurnStepResult](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/types/claude-code.d.ts#L21551)

```mermaid
sequenceDiagram
    actor U as 用户
    participant V as 交互界面
    participant E as 会话与回合引擎
    participant M as 模型服务
    participant T as 工具宿主
    U->>V: 提交任务
    V->>E: 输入、当前目录、会话
    E->>M: 上下文、历史、工具描述
    M-->>E: 文本或工具调用分片
    E-->>V: 增量文本与工作状态
    loop 模型需要本地结果
        E->>T: 完整工具参数、调用标识
        opt 策略要求询问
            T->>V: 操作与参数
            U->>V: 接受或拒绝
            V->>T: 本次决定
        end
        T-->>E: 对应调用的结果或失败
        E->>M: 追加结果，继续推理
        M-->>E: 下一步或最终回复
    end
    E-->>V: 本轮结束
```

## UI 与交互

| 用户看到的元素 | 对应的设计责任 | 依据 |
| --- | --- | --- |
| 顶部的产品、版本、模型和项目目录 | 把“谁在回答”和“在哪个目录工作”放在输入之前。目录决定读取和修改的对象 | 演示首帧直接可见。[终端演示](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/demo.gif) |
| 输入区、滚动记录、状态行 | 草稿、已提交消息、生成进度属于三类状态。滚动与输入法组合文字需要独立于生成刷新 | 演示和发布记录可观察到重绘、滚动及输入法问题。[更新日志](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L556) |
| 命令与选择器 | `/model`、`/resume` 和配置屏是本地操作。打开面板、选择结果和发起推理需要不同的动作。只打开面板的空会话可以从恢复列表排除 | 发布行为及命令对调用来源和展示尺寸的声明。[恢复列表](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L387) · [命令契约](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/types/claude-code.d.ts#L2366) |
| 文件差异与权限交互 | 写入前的询问帮助决定是否执行。已经发生的更改还可以按文件、区块和 turn 回看。窄终端适合聚焦单个列表，宽终端可以把差异放在记录旁 | `diff` 插件源码与交互说明可以直接检查。[diff 实现与布局条件](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/diff/README.md) |
| 中断及错误 | 用户按 Esc 时，正在输入、选择文件、等待许可和生成回复需要消费不同的事件。许可被拒、工具失败、请求取消各有不同的可见结果 | 更新日志记录了 Esc、焦点和“未执行却显示完成”的实际缺陷。[权限事件](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L27) · [Esc 与焦点](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L262) |

桌面参考截图补充的是另一种呈现方式。左栏的“新建、搜索、置顶、最近会话”承担持续导航，左下角承载账号，右侧首页用问候和输入区作为焦点。图中的套餐、组织状态和既有聊天标题属于该用户当时的数据。knomi 采用导航、留白与输入区的位置关系，改用自己真实的模型、工作区、记录和账号状态。桌面截图提供了视觉依据，仓库中的终端 GIF 提供了 CLI 交互依据。

## 通讯的四条路径

1. **界面与引擎。** `session.start` 会携带 surface、是否交互及工作目录。命令调用还带来来源和可展示空间。插件提交可绘制节点、打开面板或使其失效，由宿主呈现。在测试中可以模拟用户按下 Button 并断言结果。宿主实现可以随平台改变，命令本身仍用同一契约。公开材料不足以确定官方桌面端使用了哪一种本机 IPC。[mod 测试示例](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/README.md) · [UI 类型](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/types/claude-code.d.ts#L1934)
2. **引擎与模型。** 会话可以投影为 Messages API 形状的消息及内容块。文本增量驱动界面刷新，工具参数的分片按序号组装。一次 step 的结果包含最终文本、工具请求和停止原因。宣布工具请求、完成实际工作和将结果送回模型是三个不同时间点。这里能验证消息语义，完整的厂商传输、缓存调度与重试算法仍在宿主内部。[API 消息形状](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/types/claude-code.d.ts#L1010) · [文本流](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/types/claude-code.d.ts#L9258) · [step 结束](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/types/claude-code.d.ts#L21618)
3. **引擎与本地工具或 MCP。** 工具请求有名字、输入及调用标识。权限判断和实际执行拥有各自的事件。MCP 把外部工具接入这条链，发布记录分别讨论了 stdio 服务和 SSE 连接中断后的恢复。断线恢复需要考虑已发出的调用能否重放，尤其当调用可能已经产生写入。此处的恢复要求是推断，仓库能证明相关故障确实发生过。[ToolCheckInput](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/types/claude-code.d.ts#L20498) · [SSE 重连](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L23) · [stdio 服务](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L365)
4. **外部宿主与自动化。** `stream-json` 为脚本和 SDK 提供结构化输入输出。多段输入的边界、字符串转义和子会话事件对消费者都有意义。企业网关示例还展示了另一层连接，示例用 AWS 网关接 Bedrock 和身份提供方。它说明部署可以有中间层，不能据此确定每个本地会话的网络拓扑。[结构化输出](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L2446) · [输入合并](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L3067) · [网关示例](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/examples/gateway/aws/README.md)

## 宿主架构与扩展

`mods/` 的七个实现让一部分架构可以在代码中验证。mod 通过注册入口订阅具名事件，处理器可以检查输入、调整支持修改的字段、委托后续处理或返回结果。宿主把 session、tool、ui、process 等能力交给扩展。多个处理器的排列顺序会影响策略、上下文和最终观察到的结果。宿主类型里保留了扩展层次、事件来源、调用 ID 以及不可覆盖的字段，令不同插件能够解释同一次请求。[注册模型与模块清单](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/README.md) · [项目规则插件入口](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/agents-md/hooks/register.ts)

以 diff 面板为例，插件要知道目前是不是仓库、文件是否变更、窗口是否足够宽，以及用户是否主动关闭过面板。仓库状态提供内容，环境尺寸决定呈现，用户操作决定是否再次自动打开。源码说明还约束并发刷新、延迟返回和切换会话后的处理。这些条件说明，单靠“文件发生变化就打开面板”会夺走焦点，或把过期结果画在另一个会话上。[diff 刷新行为](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/diff/README.md)

配置文件示例展示了组织策略、用户或项目规则、工具权限和沙箱。一次模型请求的成功不能代替宿主对某个文件操作的许可。对学习版而言，可复用其中的责任划分，把“请求修改”“展示预览”“执行写入”“结果入历史”做成单独步骤；为七种 mod 建立兼容宿主则会显著扩大接口面。[配置层次与示例覆盖范围](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/examples/settings/README.md)

## 记忆和上下文

| 层次 | 内容、读取时机与生命周期 | 工程后果 |
| --- | --- | --- |
| 项目和个人说明 | `prompt.context` 暴露按顺序加载的说明文件，带路径、来源和内容。agents-md 插件按配置决定是否补入祖先目录中的 AGENTS.md。进入子目录读文件时还可附加更具体的约定 | 需要明确来源、优先级、重复加载的判定，以及项目规则改变后的重读时机。[规则加载实现](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/agents-md/README.md) · [上下文契约](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/types/claude-code.d.ts#L12945) |
| 长期记忆 | 发布记录描述了 MEMORY.md 索引、记忆笔记召回、索引上限和读取截断。索引过大时已有显式提示。具体阈值随快照变化 | 全量索引会挤占上下文。保留来源和可编辑入口，可以定位是哪一条记忆影响了回复。[索引边界](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L9498) · [记忆加载](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L4271) |
| 会话历史 | 会话消息查询可取记录，也可取 API 形状，在主循环和子 agent 中指定读取范围。回顾用户见过的操作与拼装 API 请求有不同的数据需求 | 完整记录便于回看、审计和恢复。模型输入可以只包含相关内容。[会话消息接口](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/types/claude-code.d.ts#L17303) |
| 本轮工作上下文 | 当前输入、上下文块、工具调用结果形成后续 step 的依据。长对话可手动或自动 compact，摘要自身的完整性和压缩后的规则刷新都影响后续回复 | 重新打开对话、恢复原始展示和重建模型可见上下文是三个可分别验证的行为。[摘要边界问题](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L173) · [规则刷新问题](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L2386) |

例如，用户在项目里修改了编码约定后，历史回复仍应保留当时的语义，下一轮推理则需要读到当前文件；压缩摘要如果保留了旧约定，就可能抵消这次修改。这个例子解释了为什么发布记录同时涉及历史、记忆和 compact 的一致性。

## 会话管理与恢复

公开钩子输入包含 transcript_path。更新日志还分别记录了 history.jsonl 输入历史损坏、恢复时 parentUuid 链分叉以及循环、fork 后继承关系丢失等问题。由此能区分“向上翻找曾输入过的命令”和“重放某一会话中的消息及分支”。这些线索支持消息具有身份和关联的推断；它们不足以还原官方存储的完整文件布局、事务策略或云端数据库。[钩子路径](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/mods/types/claude-code.d.ts#L1222) · [输入历史](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L6162) · [父链恢复](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L9466) · [fork 与 compact](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L6762)

一次“恢复”要回答四个问题：打开的是哪个会话，用户上次看到了什么，下一次请求应带哪些上下文，以及当前绑定哪个项目。fork 还需要记录共同起点，之后的修改才不会回写到另一条分支。权限拒绝和取消同样要留下终态，否则恢复后的列表可能把它们算作已完成。knomi 首版采用稳定 ID、显式消息状态、独立副本和显式工作区关联来覆盖其中与学习和迁移直接相关的部分。[恢复与分支入口](https://github.com/anthropics/claude-code/blob/102fafb0953d90cff472b438e443485e7d131d36/CHANGELOG.md#L10798)

## 对 knomi 的取舍

| 从参考项目提炼的原则 | knomi v0.1 的具体落点 |
| --- | --- |
| 同一条记录可供人回顾，也要能投影给模型 | SQLite 保留消息与工具记录，推理前按完整回合选择近期历史 |
| 界面、推理循环、工具具有不同生命周期 | React 负责呈现与输入，Electron 主进程持有模型请求、许可和本地 I/O |
| 每次外部动作能追溯到用户的任务 | 操作预览列出目标路径和完整前后文本，结果作为工具记录保存 |
| 身份、模型供应商和项目目录服务于不同目的 | 本地账号 me、当前模型及工作区分别选择，归档只携带可迁移的聊天数据 |
| 恢复需要稳定边界 | 全库、账号、会话和单条消息共享一套有版本的导入格式，重复导入可计数与去重 |

具体字段、合并冲突例子、接口契约及验证步骤见 [knomi v0.1 技术方案](./knomi-v1.md)。
