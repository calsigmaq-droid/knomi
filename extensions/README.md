# knomi extensions

| 资源 / Resource | 用法 / Use |
| --- | --- |
| [map-project](skills/map-project/SKILL.md) · [English](skills/map-project/SKILL.en.md) | knomi 实际加载的内置 Skill。要做自己的版本，使用新的 frontmatter 名称，在 Skills 页面导入 Markdown。 / This is the built-in Skill loaded by knomi. Change its frontmatter name to import a personal variant from the Skills page. |
| [Claude Code graph](graphs/claude-code/graph.json) · [组件说明](graphs/claude-code/components.md) | 从实际本地分析提取的 19 个节点和 43 条关系。证据路径相对参考仓库，说明为 knomi 原创。 / A portable example derived from a local analysis, with 19 nodes, 43 relationships, relative evidence paths and original descriptions. |

在 knomi 源码根目录安装依赖后，以下命令将样例绑定到指定的本地参考工程。工程代码保持原样，资料写入 knomi 自己的用户目录；已有图谱会受到保护。

From the knomi source checkout after installing dependencies, seed the example into the selected reference project's local knomi library. The importer requires a project with no existing graph.

```sh
npm run example:graph -- "/path/to/claude-code"
```

打开 knomi，选择同一个工作区，点击「项目知识图谱」。Open the same workspace in knomi and choose **Project graph**. Evidence refers to [reference revision 102fafb](https://github.com/anthropics/claude-code/tree/102fafb0953d90cff472b438e443485e7d131d36).
