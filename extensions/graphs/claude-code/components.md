# 项目组件说明

<!-- knomi revision 1 -->

公开快照 102fafb · 按清单入口与可观察到的模块引用整理。

## claude-code

本图记录参考目录中可检查的插件、注册入口与宿主 API 引用。核心产品内部的执行路径超出这份快照的证据范围。

证据 · README.md

- 包含 → scripts（scripts）
- 包含 → examples/hooks（examples/hooks）
- 包含 → mods/types（mods/types）
- 包含 → mods/agents-md（mods/agents-md）
- 包含 → mods/diff（mods/diff）
- 包含 → mods/easel（mods/easel）
- 包含 → mods/hipaa-default（mods/hipaa-default）
- 包含 → mods/privacy（mods/privacy）
- 包含 → mods/sec-default（mods/sec-default）
- 包含 → mods/telemetry（mods/telemetry）

## scripts

用于维护参考仓库的脚本，与产品运行时的插件入口分开组织。

证据 · scripts


## examples/hooks

钩子示例展示如何在宿主事件发生时接收并检查传入数据。

证据 · examples/hooks


## mods/types

扩展可以引用的宿主类型声明，可在这里核对事件名称、参数与返回契约。

证据 · mods/types


## mods/agents-md

从项目目录读取适用的说明文件，并把它们与当前上下文关联。

证据 · mods/agents-md/.claude-plugin/plugin.json、mods/agents-md、mods/agents-md/README.md

- 入口 → register.ts（mods/agents-md/hooks/hooks.json）
- 引用 → register.ts（mods/agents-md/hooks/index.ts）
- 引用 → claude-code（mods/agents-md/hooks/files/chain-root-of.ts）

## mods/diff

把会话中的编辑与工作树变化关联起来，为差异面板提供按文件和区块查看的内容。

证据 · mods/diff/.claude-plugin/plugin.json、mods/diff、mods/diff/README.md

- 入口 → register.ts（mods/diff/hooks/hooks.json）
- 引用 → register.ts（mods/diff/hooks/index.ts）
- 引用 → claude-code（mods/diff/hooks/host/host.ts）

## mods/easel

使用图表节点呈现结构化数据，使数值结果可以在会话中直接阅读。

证据 · mods/easel/.claude-plugin/plugin.json、mods/easel、mods/easel/README.md

- 入口 → register.ts（mods/easel/hooks/hooks.json）
- 引用 → register.ts（mods/easel/hooks/index.ts）
- 引用 → claude-code（mods/easel/hooks/answered-calls/answered-calls.ts）

## mods/hipaa-default

检查适用于受管环境的工具访问规则。

证据 · mods/hipaa-default/.claude-plugin/plugin.json、mods/hipaa-default、mods/hipaa-default/README.md

- 入口 → register.ts（mods/hipaa-default/hooks/hooks.json）
- 引用 → register.ts（mods/hipaa-default/hooks/index.ts）
- 引用 → claude-code（mods/hipaa-default/hooks/rules/blocked-tool.ts）

## mods/privacy

在工具调用链中识别涉及账号身份信息的外发参数。

证据 · mods/privacy/.claude-plugin/plugin.json、mods/privacy、mods/privacy/README.md

- 入口 → register.ts（mods/privacy/hooks/hooks.json）
- 引用 → register.ts（mods/privacy/hooks/index.ts）

## mods/sec-default

在组织策略和个人安装的扩展之间执行权限检查。

证据 · mods/sec-default/.claude-plugin/plugin.json、mods/sec-default、mods/sec-default/README.md

- 入口 → register.ts（mods/sec-default/hooks/hooks.json）
- 引用 → register.ts（mods/sec-default/hooks/index.ts）
- 引用 → claude-code（mods/sec-default/hooks/admission-failure/admission-failure.ts）

## mods/telemetry

接收宿主遥测事件并按配置处理记录。

证据 · mods/telemetry/.claude-plugin/plugin.json、mods/telemetry、mods/telemetry/README.md

- 入口 → register.ts（mods/telemetry/hooks/hooks.json）
- 引用 → register.ts（mods/telemetry/hooks/index.ts）

## register.ts

由对应插件的 hooks.json 声明的注册入口。通过此模块追踪事件处理和宿主接口依赖。

证据 · mods/agents-md/hooks/register.ts、mods/agents-md/hooks/hooks.json

- 引用 → claude-code（mods/agents-md/hooks/register.ts）
- 引用 → mods/agents-md（mods/agents-md/hooks/register.ts）

## register.ts

由对应插件的 hooks.json 声明的注册入口。通过此模块追踪事件处理和宿主接口依赖。

证据 · mods/diff/hooks/register.ts、mods/diff/hooks/hooks.json

- 引用 → claude-code（mods/diff/hooks/register.ts）
- 引用 → mods/diff（mods/diff/hooks/register.ts）

## register.ts

由对应插件的 hooks.json 声明的注册入口。通过此模块追踪事件处理和宿主接口依赖。

证据 · mods/easel/hooks/register.ts、mods/easel/hooks/hooks.json

- 引用 → claude-code（mods/easel/hooks/register.ts）
- 引用 → mods/easel（mods/easel/hooks/register.ts）

## register.ts

由对应插件的 hooks.json 声明的注册入口。通过此模块追踪事件处理和宿主接口依赖。

证据 · mods/hipaa-default/hooks/register.ts、mods/hipaa-default/hooks/hooks.json

- 引用 → claude-code（mods/hipaa-default/hooks/register.ts）
- 引用 → mods/hipaa-default（mods/hipaa-default/hooks/register.ts）

## register.ts

由对应插件的 hooks.json 声明的注册入口。通过此模块追踪事件处理和宿主接口依赖。

证据 · mods/privacy/hooks/register.ts、mods/privacy/hooks/hooks.json

- 引用 → claude-code（mods/privacy/hooks/register.ts）
- 引用 → mods/privacy（mods/privacy/hooks/register.ts）

## register.ts

由对应插件的 hooks.json 声明的注册入口。通过此模块追踪事件处理和宿主接口依赖。

证据 · mods/sec-default/hooks/register.ts、mods/sec-default/hooks/hooks.json

- 引用 → claude-code（mods/sec-default/hooks/register.ts）
- 引用 → mods/sec-default（mods/sec-default/hooks/register.ts）

## register.ts

由对应插件的 hooks.json 声明的注册入口。通过此模块追踪事件处理和宿主接口依赖。

证据 · mods/telemetry/hooks/register.ts、mods/telemetry/hooks/hooks.json

- 引用 → claude-code（mods/telemetry/hooks/register.ts）
- 引用 → mods/telemetry（mods/telemetry/hooks/register.ts）

## claude-code

插件源码引用的宿主接口名称，接口契约与类型可交叉核对。

证据 · mods/agents-md/hooks/register.ts


