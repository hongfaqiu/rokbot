# Bytepatch runtime 模式设计（Host 配方重构）

> 状态：设计冻结于 2026-11-29（PR #59，分支 `chore/box-7891cb0`）。本文是 `host/release/bytepatch.py`、
> `host/release/patch-host.py` 与配方生成器共同遵守的格式约定。

## 1. 背景与约束

`rokbot-bytepatch/v1` 配方目前只有 `["copy", start, len]` 与 `["add", base64]` 两种操作，
`patch-host.py` 的保证是「源文件逐字节保留 + 只追加」。这条不变量很好，但它**表达不了源码中间的修改**：

- Host 侧要把 `host-main.cjs` / `sand-eval-runner.cjs` 中被内联进 bundle 的 `piscina`、`tree-sitter`、
  `tree-sitter-bash` 改成「缺失时降级」，还要在版本号片段上做替换（`2bb5e41 → 7891cb0`）；
- 这些位置在 37 MB 源文件的中间，用 append 只能把旧行留在原处，只能靠「后面追加覆盖」的胶水，
  一旦有下游引用就不可靠。

结论：需要一个**受控的原地替换**模式，同时保持 fail-closed。

## 2. 格式（向后兼容）

配方仍是 gzip 后的 JSON，`schema` 仍为 `rokbot-bytepatch/v1`（读取端语义唯一，不新增 schema 版本），
字段 `sourceSha256 / targetSha256 / sourceBytes / targetBytes / ops` 含义完全不变：

| 字段 | runtime 模式下的含义 |
| --- | --- |
| `sourceSha256` | **原始源文件整体**的 sha256（与 append 配方同一口径，同一源文件的所有配方共用） |
| `sourceBytes` | 原始源文件字节数 |
| `ops` | 仍然只允许 `copy` / `add`；`ops` 是**目标文件的完整重建序列**（copy 按下标取源字节，add 取字面字节） |
| `targetSha256` | **按 `ops` 重建出的目标文件**的 sha256（= 生成器产出的新文件本身） |
| `targetBytes` | 该目标文件字节数 |
| `replacements`（新增，可选） | 源文件的原地替换声明，见下 |

`replacements` 是数组，每一项：

```json
{ "from": [start, end], "store": opIndex, "bytes": length }
```

- `from`：被替换的**源文件**字节区间 `[start, end)`，半开区间；
- `store`：`ops[store]` 必须是 `["add", base64]`，其解码后的字节**就是**替换区间的替换内容（不重复存 payload）；
- `bytes`：该替换内容的长度（= `decode(ops[store][1])` 的长度），便于校验与审阅。

**向后兼容**：任何配方没有 `replacements` 字段（或为空数组）时，`write_verified` 与现状逐字节等价
——不做任何额外检查，不改变任何错误信息。旧配方与旧生成器不受影响。

## 3. 语义与校验链（fail-closed）

`PatchSource.write_verified(recipe, stream)` 在 runtime 模式下按下列顺序检查，任何一步失败都抛出
`ValueError`，且调用方（`patch-host.py`）只在所有产物都验证通过后才把 staging 目录 move 到输出位置，
失败时输出目录不会被创建：

1. **schema**：`schema` 必须在 `ACCEPTED_SCHEMAS` 内。
2. **源文件 pin**：`len(source) == sourceBytes` 且 `sha256(source) == sourceSha256`，
   否则 `Unsupported original: SHA-256 mismatch`（与 append 一致）。
3. **源文件 sha256 二次确认**（`patch-host.py`）：manifest 里的 `sourceSha256[source]` 也必须在解包后立即核对。
4. **输出尺寸**：`targetBytes` 必须是非负整数且 ≤ `MAX_BYTES`。
5. **`replacements` 结构**：必须是 list；每项是 dict 且键恰为 `{from, store, bytes}`；
   `from` 是两个非负整数、`0 <= start <= end <= len(source)`（越界即拒：`Replacement range outside the original`）；
   `store` 是整数且 `0 <= store < len(ops)`；`ops[store]` 是 `["add", base64]`；`bytes == len(decoded)`。
6. **不重叠且有序**：按原始顺序应用时每个 `from` 必须从上一次区间结束处开始或之后，
   `from[0] < previousEnd` 即拒（`Overlapping replacement`）。相等区间（空区间替换）允许。
7. **ops 合法**：每个 op 都要通过与 append 相同的检查（copy 区间在源文件内且 len ≥ 1；add base64 合法）。
8. **结构不变量（等价于「未替换处逐字节保留」）**：
   - `replacements` 按 `from[0]` 升序；从头遍历 `ops`，维护「下一个待复制/替换的源偏移 `s`」与「目标偏移 `d`」：
     若下一个 replacement 的 `from[0] == s`，则要求 `ops` 下一项就是它的 `store`（且 `ops[store]` 解码长度等于 `bytes`），
     然后 `s = from[1]`、`d += bytes`；否则要求当前 op 是 `copy`，且 `op[1] == s`（copy 串行覆盖）。
   - 全部 ops 用完后必须满足 `s == sourceBytes`、`d` 不超过 `targetBytes`（即每个源字节要么被原样复制、要么被某个
     replacement 覆盖，且 ops 的顺序就是目标文件的顺序）。任何跳位、重复、漏复制都在这里被拒
     （`Patch does not reconstruct the original in order`）。
9. **整体摘要**：`written == targetBytes` 且 `sha256(output) == targetSha256`，否则 `Patch output verification failed`。

第 8 步保证「没有替换的地方就是原字节」这条不变量在 runtime 模式下仍然成立；第 9 步保证产物就是被审阅、
被提交进仓库的那份字节。即便有人手工改坏 `ops` 或 `replacements`，要么第 8 步拒，要么第 9 步拒。

## 4. targetSha256 的来源

- **append 配方**：source + 尾部胶水（不变）。
- **runtime 配方**：生成器读入 pinned 源文件，在**源码文本层面**做替换得到新文件内容，写入 `ops`
  （`copy` 原样段、`add` 新内容），再计算这个新文件内容的 sha256 作为 `targetSha256`。
  也就是说 `targetSha256` 永远等于「用户最终拿到的那个文件」的 sha256，与 append 语义一致。

## 5. 生成器（locator）约束

生成器不按函数名、也不按手写词法状态机定位，而是：

1. 把源文件按 `// src/<module>.ts` 单元切成**顶层单元**（old 版源文件里每个单元恰好唯一出现一次：host-main.cjs 1047 个、
   sand-eval-runner.cjs 300 个），单元里可以有任意嵌套结构（正则、模板串、`/* @__PURE__ */`），但单元边界由
   Rollup 的 `// src/` 标记给出，不靠括号计数；
2. 每个配方声明自己的**原文引文（quote）**：一段连续、唯一的源文本（含足够上下文），
3. 用 `@babel/parser`（`sourceType: script`，`errorRecovery: false`）解析源文件建立 token/节点索引，
   在 quote 命中位置做语法上下文校验（命中必须落在同一个表达式/语句边界内），
4. **必须唯一命中**：零命中或多命中都直接失败，错误信息里列出候选偏移与所在 `// src/` 单元。绝不猜。

## 6. 未决事项

- Host 镜像构建阶段没有 `@babel/parser`（`Dockerfile.base` 是 `node:22-bookworm-slim`）。二选一：
  在生成器里校验、在构建阶段只用 Python 的字节级检查（第 3 节全部在 `bytepatch.py`，不依赖解析器）；
  或者把 `patch-host.py` 的定位检查也搬进镜像（需新增依赖）。当前设计取前者：**解析器只在生成时使用**。
