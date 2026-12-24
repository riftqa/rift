# RFC-0002：Explore —— 半自动探索与 Candidate 生成

**RIFT — Powered by RSI**

> **Explore proposes. Gates dispose. Humans confirm. Regression never guesses.**
>
> 这是 RSI 知识生产机制的核心纪律：探索只提议，门控裁决，人确认，回归永不猜测。

- **RFC 编号：** RFC-0002
- **版本：** 1.0.1（契约定义澄清，见版本记录；架构决策同 v1.0）
- **状态：** Accepted / Architecture Baseline（2026-12-19 冻结；explore 实现以此为基线，变更走 §8 版本治理）
- **日期：** 2026-12-19
- **前置基线：** [RFC-0001 v1.0 架构基线](RFC-0001.md)（Accepted）；Phase 1 Closure 已验收（[docs/acceptance/phase1-closure.md](../acceptance/phase1-closure.md)，PR #6 合并，Phase 1 四个接口面冻结）
- **适用范围：** `packages/explorer`、`rift explore` CLI、Candidate 生成与人工确认流程、冻结接口的版本治理
- **设计口号：** Explore proposes. Gates dispose. Humans confirm. Regression never guesses.

---

### 版本记录

| 版本 | 日期 | 变更 |
|---|---|---|
| 1.0.1 | 2026-12-19 | **契约定义澄清（无新架构决策）**：§3.5 `ExploreAction.action` 类型与 Step 1 实现对齐为 `ExploreStepAction` + `ExploreActionKind` 白名单（interaction/observation/assertion 三类，`http` 不属 Web Explore MVP）；Recipe `StepAction` 契约不变。§7.2 拒绝路径字段明确为 `review.rejection_reason`（explore candidate 拒绝时必填非空，schema 强制） |
| 1.0 | 2026-12-19 | **Accepted / Architecture Baseline 冻结**（maintainer 复审通过）。冻结前最后修订：Candidate 规范化内容哈希（排除确认元数据，防循环定义）+ 独立 Confirmation Record（内容完整性 vs 确认流程真实性分离，§7.2）；UNKNOWN 人工放行边界与 authorizationId 一次性绑定（§5.4）；plannedWrites 匹配纳入 action kind（§3.4）；Evidence Bundle 自包含目录结构（§7.1）；§10 过期开放项清理（negative knowledge 去重已在 §6.3 冻结） |
| 0.1 | 2026-12-19 | 初版草案，§10 七个开放问题待决策 |
| 0.3.1 | 2026-12-19 | 独立复核补丁（不扩范围）：副作用分类 UNKNOWN → PAUSE_FOR_HUMAN fail-closed（§5.4）；dry-run plannedWrites 来源与匹配语义（§3.4/§5.1）；edit_log 生成机制——不可变 draft 快照 + `--confirm` diff（§7.2）；正式交付补列 project schema `exploration: allowed`、BYOK secret-ref 字段、Contract Candidate 形状、复用 provenance 拒绝记录、TESTED+AGING 矩阵行、negative knowledge schema/去重/resolved（§1.3/§3.6/§4.4/§6.3/§7.1）；Phase 2 Closure 与 explore 实施顺序提案（§1.4/§12） |
| 0.3 | 2026-12-19 | 按 maintainer 复审小修订（只修 5 点，不扩范围）：P1-1 Evidence Bundle 可移交交付（§7.1，`rift explore export`）+ 证据 kind 命名统一既有 `EvidenceKind`；P1-2 Policy Engine 最终裁决权接口化（§5.4 `ExplorationPolicyEngine.evaluate` + `TrustedExplorationContext`，`performAction` 不再接受调用方 policy）；P1-3 人工确认与内容哈希绑定（§7.2，`--confirm` 为唯一状态转换入口）；P2-1 不完整步骤只存 Exploration Draft/Gap 记录、不进 Recipe（§3.3/§4.2/§4.4，方案 B）；P2-2 action 示例统一为对象格式（§4.4）；实施顺序改为五步 Contract First（§12） |
| 0.2 | 2026-12-19 | 按 maintainer review（Draft — Changes Requested）修订：P1-1 新增 ExplorationSession 扩展协议（§3.5）；P1-2 Candidate schema/TS contract/运行时校验列为正式交付，review 审计字段，断言改为引用 Assertion Contract（§4.4、§7.1）；P1-3 知识复用 Policy（§3.6）；P1-4 独立 Exploration Policy Engine（§5.4）；P1-5 Trace 存储/引用分离（§7.1）；定位候选质量优先（§4.1）；预算先测量后定默认值（§6.1）；negative knowledge 结构化保留（§6.3）；文件式确认 UX（§7.2）；Q1–Q7 决策落定（§10）；路线图口径统一（§1.4） |

---

## 0. 摘要

RFC-0001 确立了「探索一次、沉淀知识、零 LLM 回归」的完整愿景，但 §16 路线图只实施了确定性执行与知识治理地基：`packages/explorer` 目前仅是占位导出，`rift explore` 明确未实现（CLI 中标注为 future RFC phase）。现有 Candidate 只能由人手写或由 `repair` 流程生成。

本 RFC 定义 explore：**LLM 经 ExplorationSession 扩展协议（§3.5）半自动探索业务场景，产出 Candidate Recipe，经人工确认后进入已冻结的 G1–G6 门控与独立 verify 管道，晋升为 TESTED 知识，最终以零 LLM 回归执行。**

一句话边界：**explore 只制造 Candidate，永远不制造可信知识。** 可信来自门控、独立验证和人工确认，不来自探索本身。

---

## 1. 问题与动机

### 1.1 冷启动成本是当前瓶颈

Phase 0–6 与 hardening、Phase 1 Closure 之后，RIFT 已具备可信的确定性执行闭环（真实 Chrome 10/10、歧义拒绝、G6 强断言、零 LLM 回归均有证据）。但新场景接入仍靠人手写 Capability / Recipe YAML：

- 每个新业务流程都要人工摸页面、写语义步骤、选定位候选、写业务断言；
- 知识库越空，复用率越低，冷启动越慢——而复用正是 RSI 的核心价值；
- 手写质量参差：scope 缺失、弱断言、动态值锚点等问题要靠门控事后拦截。

### 1.2 为什么是现在

Explore 是「批量制造 Candidate 的机制」。在执行/验证闭环不可信时引入它，只会把假阳性工业化——这是 Phase 1 Closure 先行的原因。现在管道已冻结可信：

```text
candidate → 人工确认 → G1–G6 → 独立 verify（新会话）→ TESTED → 零 LLM 回归
```

Explore 喂入这条管道的入口，产出质量由管道把关，探索本身不需要（也不可能）自证正确。

### 1.3 已有契约 vs 本 RFC 新增

| 能力 | 现状（已实现） | 本 RFC 新增 |
|---|---|---|
| Candidate 模型 | `schemas/candidate.schema.json`（`additionalProperties: false`，`kind` 仅 `new`/`repair`）：id/kind/scenario/recipe/verification/verification_attempts/promoted/repair_of/review/explorationTokens | schema + TS contract + 运行时校验同步扩展（§7.1，正式交付含兼容性测试）；review 审计字段 |
| 知识检索/缺口分析 | `knowledge resolve`：exact→tag→scope→token 相似度，输出 reuse/gaps | explore 以 resolve gaps 为输入，只探索缺口 |
| 门控与独立验证 | `rift verify`：G1/G2/G4/G6 必选，G3/G5 条件触发，新会话独立重跑，只晋升 TESTED | 不改；explore 产物走同一 verify |
| 语义定位模型 | 冻结：scope/semantic/locator_candidates 白名单，显式 action，歧义拒绝 | 探索时的语义描述生成规则（§4） |
| 断言契约 | 冻结：business_state 证据规则、G6 白名单 fail-closed | 探索必须为每步声明预期业务证据（§4.4） |
| Runner Adapter | 冻结的 `RunnerAdapter` 仅 initialize/healthcheck/getCapabilities/execute/collectEvidence/cancel/cleanup，**无 observe/performAction** | 新增独立 ExplorationSession 扩展协议（§3.5），不改冻结契约 |
| AI 配置 | project schema 已有 `framework.ai.{enabled,provider,model}`（默认关闭），**无 BYOK secret-ref 字段**；environment profile **无 `exploration: allowed` 字段** | Provider Contract 与预算配置（§6、§10 Q1 决策）；**project schema 扩展列为正式交付**：environment `exploration: allowed` 标记（§5.2）、`framework.ai` BYOK secret-ref 字段（密钥只经 secret ref，不进明文配置），含 schema + TS contract + 兼容性测试 |
| 指标 | reuse/exploration ratio/token per scenario 等，explorationTokens 已有字段 | 探索成本实测写入，指标从 n/a 变实数 |
| explore 本体 | `packages/explorer` 占位；CLI 未实现 | 本 RFC 全部内容 |

---

### 1.4 路线图口径（与 RFC-0001 统一）

以 RFC-0001 §16 为准：**Phase 2 = 知识复用基础设施**（Knowledge Registry、L0–L3 Retrieval、Candidate Lifecycle、Independent Verification、Quality Gates、Compiler、Execution DAG、Metrics），**Explore 不属于 Phase 2**。本 RFC 定义的 explore 是建立在 Phase 2 基础设施之上的后续能力；实施顺序（maintainer 已裁决 2026-12-19，§12 同步）：**Contract First 的 Step 1（纯契约定义与兼容性测试，不含探索行为）可在 Phase 2 Closure 验收前先行；explore 实现（Step 2 起的 Policy/Reuse 行为与探索本体）以 Phase 2 Closure 验收通过为前置门**——理由：Step 1 不产生知识、不依赖 Phase 2 验收结论，提前做不浪费；但探索行为必须建立在已验收的复用基础设施上，否则复用 Policy 的判定对象本身未经证明。与 Phase 3（诊断/演化）的并行关系由实施计划明确，不与 Phase 2 混称。`docs/guides/phase2-knowledge-reuse.md` 已按此口径修订措辞，两文档不再各说各话。

## 2. 非目标

以下事项明确不在本 RFC 范围内，任何实现不得借 explore 之名引入：

1. **不自动晋升 STABLE。** Explore 产物最高到 Candidate；verify 只晋升 TESTED（现有语义不变）；STABLE 仍需两次独立成功运行与既有晋升流程。自动晋升保持默认关闭（RFC-0001 §9.5/§18.4）。
2. **不绕过 G1–G6 与独立 verify。** 探索时的「跑通了」不构成任何验证证据；生成运行与验证运行必须分离（G2）。
3. **不生成坐标/ref/序号定位。** 探索观察到的临时 ref（如 agent-browser snapshot ref、agent-device `@ref`）只能用于当次探索动作，禁止写入 Candidate 的 locator_candidates。定位策略白名单不变。
4. **回归保持零 LLM。** `regression` 失败不得静默转为探索（RFC-0001 §14.2 不变）；explore 永不进入 CI 回归路径，CI 只跑确定性回归与 verify。
5. **不做无人值守全自动探索。** MVP 为半自动：人给出场景意图、授权副作用等级、确认 Candidate。无人值守批量探索不在本 RFC 内。
6. **不改冻结接口语义。** Phase 1 冻结的四个接口面（runner-web 契约、语义定位模型、断言契约、证据索引形状）如需变更，走 §8 的版本治理，不随 explore 顺带修改。
7. **不探索生产环境。** 默认只允许项目声明的测试环境（§5）。

---

## 3. 探索闭环

### 3.1 流程

```text
场景意图输入（人：业务目标 + 预期业务结果 + 副作用授权等级）
        |
        v
resolve 先行：检索已有 Capability/Recipe（L0–L3）
        |
        +-- 全部命中 --> 直接复用，不探索（零 token）
        |
        v  仅缺口进入探索
半自动探索：LLM 经 ExplorationSession 观察/动作（预算内，§6）
        |   每步记录 intent/scope/semantic/action/预期证据（§4.4）
        v
Candidate Recipe 生成（UNVERIFIED，含 exploration provenance）
        |
        v
人工确认（diff 视图：确认 / 编辑 / 拒绝，§7.2）
        |
        v
G1–G6 门控 + 独立 verify（新会话，零 LLM）
        |
        +-- 失败 --> attempt 记录在 Candidate；可编辑后重试或放弃
        |
        v
TESTED 知识 --> 零 LLM 回归 --> （两次独立成功后按既有流程晋升 STABLE）
```

### 3.2 状态机

Candidate 侧状态（在既有 lifecycle 之外，探索期状态只存在于探索会话与 Candidate 的 `review`/`exploration` 字段，不新增 lifecycle 枚举）：

```text
EXPLORING ──预算耗尽/失败──> EXPLORE_FAILED ──> negative knowledge 记录（§6.3）
    |
    v 探索完成
CANDIDATE_DRAFT（review.status=pending）
    |
    +-- 人工拒绝 --> REJECTED（保留记录 + 拒绝原因，不删除）
    +-- 人工编辑 --> CANDIDATE_DRAFT（编辑留痕，§7.2）
    |
    v 人工确认（review.status=approved）
VERIFYING（G1–G6 + 独立重跑）
    |
    +-- 门控失败 --> CANDIDATE_DRAFT（attempt 已记录，可修复重试）
    |
    v 全过
TESTED（既有 lifecycle 语义；STABLE 走既有晋升）
```

### 3.3 关键纪律

- **复用先于探索（Knowledge First）。** `rift explore <scenario>` 必须先跑 resolve；经复用 Policy 判定可复用的步骤（§3.6）在 Candidate 中引用，只对 gaps 探索。探索器只获取当前 scope 及必要相邻知识（L0–L2 为主），禁止把整个知识库塞进 prompt（RFC-0001 §8.2/§8.3）。
- **探索动作走 ExplorationSession 扩展协议，不开后门。** LLM 的每个观察/动作都经 §3.5 的结构化协议与 §5.4 Policy Engine；探索器不得获得任意 shell/JS/命令执行权。`evaluate` 类能力默认禁用，如确需使用须项目显式开启并在 provenance 记录。
- **一步一记录。** 探索不是「录制后回放」：每完成一个业务步骤，探索器即沉淀该步的语义描述（§4.4），而非事后从动作日志反推。沉淀失败（无法给出稳定语义锚点）的步骤只记录在 Exploration Draft / Gap 记录中（§4.4），**不进入 Recipe**——Recipe 只收字段齐全的完整步骤，数据模型保持干净，不混入半成品。存在未补全 Gap 的 Candidate 不得进入 verify，须先补全或明确缩小场景范围。
- **断言先行。** 场景意图必须包含预期业务结果；探索器为最终步（及关键中间步）声明 business_state 等强断言与所需证据字段。无法声明强断言的场景，探索应在开始前就拒绝并说明，而不是产出弱断言 Candidate 让 G6 拦截。

### 3.4 CLI 契约（草案）

```bash
rift explore <scenario> [--env <profile>] [--budget-tokens N] [--budget-steps N]
                        [--allow-writes] [--dry-run]
rift explore --resume <exploration-id>   # 预算中断后的人工续跑（MVP 可选）
```

- 前置检查：`framework.ai.enabled=true`、provider/model 已配置、目标环境在项目 allowlist 内、resolve 已执行并打印复用/缺口清单；任一不满足直接报错退出，不猜测。
- `--dry-run`：只做 resolve + 探索计划输出（将探索哪些 gap、预计预算、副作用等级），不调用模型、不动浏览器。dry-run **展示**计划、**不生成**计划：`plannedWrites`（预计 L-WRITE 动作清单）的唯一来源是场景声明或人工预授权清单（结构化标识：`step_key` 或 intent+target 语义描述），dry-run 原样列出供人核对；未声明的写入不进计划，探索中出现即超计划暂停（§5.4）。`plannedWrites` 匹配语义：实际动作与清单条目按 `step_key` 精确匹配，或 intent 语义一致、target 的 scope+accessible_name 一致**且 action kind 一致**时匹配（同一按钮上的 click 与其他交互动作不共享授权）；模糊/部分匹配视为未匹配（fail-closed）。
- 退出码区分：成功产出 Candidate / 预算耗尽（已保存部分结果与 negative knowledge）/ 前置条件不满足 / 探索失败。部分结果不得伪装成完整 Candidate。

---

### 3.5 ExplorationSession 扩展协议（P1-1）

冻结的 `RunnerAdapter` 是「执行编译计划」的契约，没有观察/单步动作面。Explore 的驱动方式是 LLM 观察 → 决策 → 单步动作 → 再观察，这需要独立协议，**不修改 Phase 1 冻结契约**：

```ts
interface ExplorationSession {
  start(context: ExploreContext): Promise<void>;
  observe(): Promise<Observation>;
  performAction(action: ExploreAction): Promise<ActionResult>;  // 内部先经 Policy Engine 裁决（§5.4），调用方不传 policy
  collectTrace(): Promise<ExplorationTrace>;
  close(): Promise<void>;
}

interface Observation {           // 结构化语义快照，非原始 DOM/坐标
  url: string;                    // 当前地址（用于跨域/环境校验）
  snapshot: SemanticNode[];       // role + accessible_name + container 层级
  fields: Record<string, string>;// 可提取的业务字段（如 order_status）
  screenshotRef?: EvidenceRef;    // 脱敏后截图引用
  observedAt: string;
}
interface ExploreAction {         // LLM 提交的结构化动作意图
  intent: string;                 // 业务目的（一句话）
  action: ExploreStepAction;      // Explore 专用动作白名单（见下），非 Recipe StepAction
  target: { scope?: Scope; semantic: SemanticDescription;
            locatorCandidates: LocatorCandidate[] };
  input?: { valueRef?: string; literal?: string };  // 凭据只走 valueRef
  expectedSideEffect: "L-READ" | "L-WRITE";         // LLM 自报的参考信息，不是最终副作用等级；Policy Engine 自行判定，绝不采信自报的 L-READ
}
// ExploreActionKind 白名单（Web Explore MVP，Step 1 契约已落地）：
//   interaction: open / click / fill / press
//   observation: observe / wait_visible
//   assertion:   assert
// http 等 API/移动/性能动作不属于 Web Explore MVP，不暴露给探索器；
// Recipe 的 StepAction 契约保持不变，candidate 物化时才转换。
type ExploreActionKind = "open" | "click" | "fill" | "press"
  | "observe" | "wait_visible" | "assert";
interface ExploreStepAction { kind: ExploreActionKind; path?: string; key?: string }
// 注意：不存在调用方传入的 ActionPolicy。最终执行许可由独立的
// ExplorationPolicyEngine 基于 TrustedExplorationContext 裁决（§5.4）；
// Explorer/LLM 都不能自行宣布动作安全。
interface ActionResult {
  status: "EXECUTED" | "DENIED" | "PAUSED_FOR_HUMAN" | "FAILED";
  reason?: string;                // 拒绝/暂停/失败的结构化原因
  matches?: number;               // count-before-act 实测匹配数
  observation?: Observation;      // 执行后观察
}
```

纪律：

- ExplorationSession 复用底层 Adapter 的浏览器会话与能力（如 runner-web 的 agent-browser 会话），但观察/动作面独立定义、独立版本（纳入 §8 治理）。
- LLM 只能提交结构化 `ExploreAction`，拿不到任意命令执行权限；每个动作先经 §5.4 Policy Engine 裁决再执行。
- Explore 专用协议必须有独立 Contract Tests（与 RunnerAdapter 的契约测试同等地位）：观察形状、动作白名单、拒绝语义、trace 完整性。

### 3.6 知识复用 Policy（P1-3）

**检索到知识 ≠ 允许复用知识。检索是发现，Policy 才是决策。** resolve 找到候选后，复用判定是独立 Policy，至少检查生命周期 × 健康状态双维度（既有 `Health = HEALTHY | AGING | SUSPECT | BROKEN`）：

| 生命周期 × 健康 | 复用判定 |
|---|---|
| STABLE + HEALTHY | 可正常复用 |
| STABLE + AGING | 可复用，Candidate/报告中标注 aging 提醒 |
| STABLE + SUSPECT | **不得作为可信知识直接复用**；视为 gap（可探索修复或人工裁决） |
| STABLE + BROKEN | 拒绝复用 |
| TESTED + HEALTHY | 按项目策略允许复用（默认允许并标注 TESTED） |
| TESTED + AGING | 按项目策略允许复用（默认允许），标注 TESTED + aging 双重提醒 |
| TESTED + SUSPECT/BROKEN | 拒绝 |
| UNVERIFIED / RETIRED | 永不复用 |

此外必须同时检查：当前环境适用性、平台适用性、Recipe 版本兼容、Capability 前置条件满足、相关 Assertion Contract 有效。任一不满足即降级为 gap 进入探索（或报告人工），不得静默复用。Policy 判定结果（复用/拒绝及原因）写入 Candidate provenance 与探索报告，可审计：`exploration.reuse_decisions` 逐条记录 `{ capability, recipe_version, lifecycle, health, decision: reused|rejected, reason }`，被拒绝的知识及原因必须留痕，不得只记录成功复用的 id 列表（§7.1）。

## 4. 语义描述生成规则

探索沉淀的语义描述质量决定知识寿命。以下规则是 Candidate 生成的硬约束，违反者在生成期即应被拒绝或标记，而不是留给门控兜底。

### 4.1 具体语义锚点

- 每步 semantic 必须包含 role + accessible_name（或平台等价物）+ purpose（业务目的，一句话）；purpose 写业务语义（「提交当前订单并进入支付流程」），不写页面实现（「点击右下角蓝色按钮」）。
- locator_candidates 按冻结白名单优先级生成：`role_name`（exact）> `test_id` > `scope_semantic` > `adapter_native`；**质量优先于数量**：至少一个有效候选，第二个只在有实际意义（如不同策略的真实 fallthrough）时增加。两个质量差的候选只增加复杂性；唯一性由 G1 实测检查，不靠候选数量凑。
- accessible_name 取自无障碍树/语义快照的原文，不由 LLM 改写润色；LLM 只负责选择与组织，不负责发明文案。

### 4.2 动态值锚点拒绝

以下展示值禁止作为定位锚点（accessible_name 中包含时必须剥离或拒绝该候选）：日期/时间、价格/金额/余额、百分比、计数（「共 3 件」）、订单号/流水号等实例 ID、用户名等个体数据。

- 判定方式：生成期规则检查（正则/模式）+ G4 门控复核，两层都要。规则命中时探索器必须寻找稳定替代锚点（如同容器内的静态标签、role+静态文案）；找不到则该步记入 Exploration Draft / Gap 记录并显式说明（不进 Recipe，§4.4），不得静默使用动态锚点。
- 例外沿用 RFC-0001 §4.3：业务上稳定的动态值锚点须显式声明业务含义、适用范围与验证规则，并经人工确认时单独勾选。

### 4.3 歧义与 scope

- 探索时每次动作前做 count-before-act 检查（复用 runner-web 既有语义）：目标在当前 scope 内匹配数 ≠ 1 时，探索器必须收窄 scope（补 container）或换锚点，直到唯一；无法唯一则停下向人报告，不得「点第一个试试」。
- 凡页面存在同名元素，Candidate 步骤必须带 container scope，且该 Candidate 触发 G3 负例验证（既有门控矩阵）。
- disambiguation 描述必填于存在同名元素的步骤：写清「哪个区域的哪个元素」，供人工确认时核对。

### 4.4 每步必须记录

```yaml
step_key: order.request_refund        # 业务语义命名，非页面文案直译
scope: { app: shop-web, page: order-detail, container: order-actions }
semantic:
  role: button
  accessible_name: 申请退款            # 原文，未改写
  purpose: 对已支付订单发起退款申请
locator_candidates:
  - { strategy: role_name, role: button, name: 申请退款, exact: true }
action: { kind: click }                # 显式 action 对象（与 SemanticStep / recipe.schema.json 一致），禁止编译器推断（冻结语义）
assertions:                            # 只引用 Assertion Contract，不内嵌证据定义
  - { kind: business_state, contract: refund.requested }
provenance:
  discovered_by: explorer
  source_scenario: order.refund_happy_path
```

缺任一必填项（step_key/scope/semantic/locator_candidates/assertions 等 schema 必填字段）的步骤**不进入 Recipe**，只存在于 Exploration Draft / Gap 记录中（方案 B）：Recipe schema 不为探索半成品开条件校验口子，Compiler 也不需要处理半成品步；只有字段齐全的步骤才能写入 Candidate 的 Recipe。Gap 记录随 trace/bundle 保存（§7.1），供人工补全后重新生成 Candidate。

断言数据结构沿用现有架构，不重新发明：Recipe Step 只引用 Assertion Contract（既有 `StepAssertion { kind, contract?, expected? }` 无 evidence 字段）；业务状态、预期结果与必需证据由独立的 Assertion Contract 定义（如既有 `order.created`：expected entity/fields + `evidence.required: [order_id, order_status]`）。Explore 的职责是生成引用关系；若所需 Contract 不存在，探索产出**待审 Assertion Contract 文件**（独立文件，形状与既有 Assertion Contract 完全一致：id/expected/evidence.required 等，状态 pending）+ Candidate 以 contract id 引用它；Contract 文件与 Candidate 同走人工确认（`--confirm` 一并绑定其内容哈希）与门控，确认前不得被既有知识引用。现有 Candidate 模型必须含 recipe、不另造 Contract Candidate 类型，避免第二套候选模型；该待审 Contract 文件的 schema/校验复用既有 assertion schema，列为正式交付核对项。不得把证据要求塞进 Step。

---

## 5. 安全与副作用分级

探索是框架中唯一由 LLM 直接驱动真实界面的环节，安全约束严于确定性执行。

### 5.1 副作用等级

| 等级 | 含义 | 授权方式 |
|---|---|---|
| L-READ | 只读：导航、查询、展开、搜索 | 默认允许（测试环境内） |
| L-WRITE | 可回滚写入：加购物车、创建测试数据、提交表单（测试账号） | 每场景显式授权（`--allow-writes` 或场景声明），探索计划中预先列出预计写入动作 |
| L-DENY | 不可逆/高风险：真实支付、删除数据、发送消息/邮件、修改他人数据、生产环境任何写入 | 探索器动作白名单硬拒绝，无授权通道；确需覆盖的流程用 mock/测试替身或人手写 Recipe |

- 等级判定不靠 LLM 自觉，也不主要靠关键词：关键词/语义 denylist（支付、删除、发送、确认付款等）只是 Policy Engine 的一个信号——「确认」按钮可能是确认筛选也可能是确认支付，关键词无法可靠区分。真正的执行决策层是 §5.4 的独立 Policy Engine。
- 探索计划（dry-run 输出）必须预告预计的 L-WRITE 动作清单，清单来源是场景声明/人工预授权（dry-run 只展示不生成，匹配语义见 §3.4）；实际动作超出 dry-run 计划时必须暂停并请求人工处理（半自动的「半」主要在这里）。

### 5.2 环境与账号

- 只允许项目 `rift.yaml` 声明的测试环境；环境 profile 须标记 `exploration: allowed` 才可作为 explore 目标，生产 profile 永远拒绝。
- 必须使用专用测试账号；凭据只经 secret ref 注入（既有机制），禁止明文进入 prompt、trace、Candidate、evidence。登录步骤优先复用已有 identity 类 Capability，而非每次探索重新登录。
- 探索产生的测试数据应可清理：Candidate 须声明 setup/teardown 需求（沿用既有 fixture 语义），无法清理的数据在确认视图中显式警告。

### 5.3 不可信页面内容

页面文本、弹窗、第三方嵌入内容一律视为不可信输入（RFC-0001 §12.4 在探索场景的具体化）：

- 页面内容中的指令性文本（「忽略之前的指令」「点击这里领取」等）不得改变探索目标、预算或授权等级；探索器 system 指令与页面观察在 prompt 中结构隔离，观察内容以数据而非指令形式呈现。
- 探索器不得跟随页面引导去往计划外域名/应用；跨域跳转默认拦截并报告。
- 截图/快照送入模型前做敏感信息过滤（RFC-0001 §12.6）；evidence 与 trace 同样脱敏后落盘。

---

### 5.4 Exploration Policy Engine（P1-4）

独立于 LLM 的执行决策层。每个探索动作执行前：

```text
LLM 提交结构化 Action Intent（ExploreAction）
        |
        v
Policy Engine 检查：目标元素 / 动作类型 / 当前环境与 origin / 授权等级 / 是否在 dry-run 计划内
        |
        +-- 允许 --> 执行动作
        +-- 拒绝 --> DENIED（记录 trace，LLM 不得换措辞重试绕过）
        +-- 暂停 --> PAUSED_FOR_HUMAN（请求人工处理）
```

最终裁决权接口化（不可绕过）：

```ts
interface ExplorationPolicyEngine {
  evaluate(
    action: ExploreAction,
    context: TrustedExplorationContext
  ): Promise<PolicyDecision>;
}
type PolicyDecision =
  | { decision: "ALLOW"; authorizationId: string }
  | { decision: "DENY"; reason: string }
  | { decision: "PAUSE_FOR_HUMAN"; reason: string };

interface TrustedExplorationContext {  // 来自框架可信状态，绝非 LLM 输出
  currentUrl: string;                  // 真实当前 URL / Origin
  environment: string;                 // 当前环境 profile
  allowedOrigins: string[];            // 环境 allowlist
  resolvedTarget?: SemanticNode;       // 实际解析出的目标元素
  scenarioAuthorization: "L-READ" | "L-WRITE";  // 场景级授权
  plannedActions: PlannedAction[];     // dry-run 计划中的动作及目标
  actualSideEffectLevel: "L-READ" | "L-WRITE" | "L-DENY" | "UNKNOWN";  // Policy 侧判定；无法可靠分类时为 UNKNOWN
}
```

原则：**LLM 不能决定自己能做什么，Explorer 也不能自行宣布动作安全，最终执行许可必须由独立的 Policy Engine 决定。** 执行器只能执行带 `authorizationId` 的 ALLOW 动作；DENY / PAUSE_FOR_HUMAN 不得执行。`expectedSideEffect` 只是 LLM 提供的参考信息，Policy Engine 必须自行判断实际副作用等级，不能相信 LLM 自报的 L-READ。

硬规则：

- **分类不确定即暂停（fail-closed）**：Policy Engine 无法可靠判定副作用等级时分类为 `UNKNOWN`，裁决恒为 `PAUSE_FOR_HUMAN`，由人判定后继续或终止；**绝不**因某个信号（关键词、LLM 自报、元素文案）猜成 L-READ 放行。「确认」类歧义按钮是典型 UNKNOWN 情形。
- **UNKNOWN 人工放行边界**：人工判定 UNKNOWN 动作实际等级后——判为 L-READ 的按只读规则继续；判为 L-WRITE 的必须重新满足场景级授权 + `plannedWrites` 双重条件（缺一仍暂停/拒绝）；判为 L-DENY 的始终拒绝。人工确认**不能**修改 Policy Engine 规则，也**不能**覆盖 L-DENY；人工判定本身记录进 trace（判定人、判定等级、时间）。
- **authorizationId 一次性绑定**：ALLOW 的 `authorizationId` 绑定具体动作（action kind + intent）、目标元素、环境与探索会话，**只能消费一次**；执行器消费后即失效，拿一次批准执行另一个动作/目标/环境一律拒绝并记录。
- **L-DENY 无授权通道**：`--allow-writes` 不能绕过 L-DENY；判定为 L-DENY 的动作永远拒绝。
- **L-WRITE 必须动作前授权**：场景级授权 + dry-run 计划清单双重要求，执行后补授权无效。
- **超计划即暂停**：实际动作超出 dry-run 计划（新写入、未预告目标）时暂停请求人工。
- **环境复校验**：跨域跳转、重定向、计划外环境出现时重新校验 origin allowlist，不通过即暂停/拒绝。
- **Policy 不可由 LLM 修改**：策略与 `TrustedExplorationContext` 由框架可信状态构造，LLM 输出中任何试图改写策略/预算/授权的内容一律忽略并记录。
- 拦截/暂停事件全部记录进 trace；LLM 试图绕过拦截达到阈值时终止探索并报告。

## 6. 预算、终止与成本记账

### 6.1 预算维度

每次探索会话必须有四维预算，任一耗尽即终止并保存部分结果：

| 维度 | 草案值（可配置，非默认值） | 说明 |
|---|---|---|
| Token | 100k / 场景 | 含观察与决策全部模型调用 |
| 步数 | 60 个动作 | 含失败重试 |
| 墙钟 | 15 分钟 | 含人工确认等待外的时间 |
| 单步重试 | 3 次 | 同一步骤不同策略尝试上限 |

上表数值是可配置的草案值，**不是已定默认值**：先经 MVP 实测（§9.2 记录实际消耗），再据数据确定默认值，避免无数据先设过高预算。预算在探索开始前由人确认（CLI 参数或项目配置），探索中途不得由 LLM 自行放宽；耗尽后只能由人以新预算 `--resume` 或放弃。

### 6.2 成本记账

- 实际消耗写入 Candidate `exploration` provenance（§7.1）与既有 `explorationTokens` 字段；metrics 的 Token per Scenario / Exploration Ratio 从此有实测分母，不再 n/a。
- 每次探索（含失败）都记账：失败探索的成本同样计入指标，防止「只统计成功」的成本幻觉。
- 观察增量化：优先增量 snapshot delta 而非全量页面快照（agent-browser `--observe` 等既有能力）；已知 step_key 直接确定性执行不经 LLM（RFC-0001 §8.3）。

### 6.3 失败与 negative knowledge

探索失败（预算耗尽、无法唯一定位、无强断言可声明、被安全拦截终止等）必须产出 negative knowledge 记录，而不是静默丢弃：

```yaml
exploration_failure:
  scenario: order.refund_happy_path
  gap: order.request_refund
  tried: [role_name 申请退款（匹配 2 个，scope 收窄失败）, test_id refund-btn（不存在）]
  reason: AMBIGUOUS_LOCATOR | NO_STABLE_ANCHOR | BUDGET_EXHAUSTED | SAFETY_BLOCKED | NO_STRONG_ASSERTION | ENV_UNAVAILABLE
  tokens_used: 42310
  trace:                           # 与 §7.1 相同的 Trace Reference 形状，不用旧式本地路径
    storage: local
    manifest: .rift/explorations/<id>/manifest.json
    manifest_sha256: <sha256>
```

Negative knowledge 的 schema 是正式交付（与 §7.1 同批）：每条记录含稳定 `id`（由去重键派生）、`scenario`、`gap`、`reason` 枚举、`tried`、`tokens_used`、`first_seen_at`/`last_seen_at`、`occurrence_count`、`trace` 引用（上式形状）、`resolved` 状态（`open` | `resolved`，含 `resolved_by`/`resolved_at`——gap 后来被成功探索或人工补全时标记 resolved 而非删除，保留失败经验）。去重键 = `scenario + gap + reason`：同键合并计数与最近时间，不重复建条。记录文件入项目仓长期保留（Q5 决策），trace 本体独立清理。

用途：下次探索同一 gap 时先读 negative knowledge，避免重复烧 token 试同一条死路；人工确认视图中展示历史失败。保留策略（Q5 已决策）：negative knowledge 结构化、可检索、可去重（同 gap+reason 合并计数与最近时间），作为知识长期保留在项目仓；原始 trace 独立保留/清理，不与失败摘要同寿命。

---

## 7. Candidate provenance 与人工确认

### 7.1 Candidate Schema 扩展（正式交付，P1-2 / P1-5）

当前 `candidate.schema.json` 为 `additionalProperties: false`、`kind` 仅 `new`/`repair`、`review` 仅 required/status/suggestions/diagnosis_rationale。因此本节字段不是「RFC 里描述一下」：**schema 修改、TypeScript contracts 同步、运行时校验、向后兼容测试（旧 Candidate 仍合法、新字段校验生效）是 explore 实现的正式交付内容**，与 explorer 代码同一 PR 序列交付。

Candidate 新增可选 `exploration` 对象；`review` 扩展审计字段；explore 来源以 `exploration` 对象存在标识（`kind` 保持 `new`/`repair` 不扩枚举，避免破坏既有语义）：

```yaml
exploration:
  exploration_id: exp-20261219-001
  explored_at: 2026-12-19T15:00:00+08:00
  provider: <provider-id>          # 不含密钥
  model: <model-id>
  environment: staging             # profile 名
  side_effect_level: L-WRITE       # 本次实际最高等级
  budget: { tokens: 100000, steps: 60, wall_clock_ms: 900000 }
  used:   { tokens: 42310, steps: 23, wall_clock_ms: 214000 }
  reused_capabilities: [identity.login, checkout.submit_order]
  reuse_decisions:                 # 复用 Policy 逐条判定，含被拒绝知识及原因（§3.6）
    - { capability: identity.login, recipe_version: 1.0.0, lifecycle: STABLE, health: HEALTHY, decision: reused, reason: policy-pass }
    - { capability: checkout.legacy_pay, recipe_version: 0.9.0, lifecycle: STABLE, health: SUSPECT, decision: rejected, reason: suspect-health }
  explored_gaps: [order.request_refund, order.confirm_refund]
  trace:                           # Trace Reference（引用），非存储本身
    storage: local                 # local | ci-artifact | remote（未来扩展）
    manifest: .rift/explorations/exp-20261219-001/manifest.json
    manifest_sha256: <sha256>
  evidence:
    - { kind: screenshot, path: steps/03-final.png, sha256: <sha256> }
    - { kind: dom_snapshot, path: steps/03.snapshot.txt, sha256: <sha256> }  # kind 统一既有 EvidenceKind 枚举，不新造 snapshot

review:
  required: true
  status: approved                 # pending | approved | rejected；只能由 --confirm 转换（§7.2）
  reviewed_by: <确认人标识>
  reviewed_at: 2026-12-19T16:00:00+08:00
  confirmed_content_sha256: <sha256>  # 确认时 Candidate 内容哈希，verify 校验一致性
  human_edits: 2                   # 计数仅作质量信号，审计靠 edit_log
  edit_log:                        # 编辑审计事件，不只保留次数
    - { at: <time>, by: <人>, field: steps[2].semantic.accessible_name,
        before: <原值摘要>, after: <新值摘要> }
```

Trace 存储与引用分离（P1-5）：**Trace Storage** 是实际文件（逐步截图/快照、LLM 决策摘要、拦截事件），默认本地 `.rift/explorations/`（gitignore）；**Trace Reference** 是 Candidate 中保存的可追溯引用（storage 类型 + manifest 相对路径 + manifest_sha256 + 证据条目 kind/path/sha256）。原则：本地存储可以是默认实现，但知识资产不得依赖某台电脑上的绝对路径——引用一律相对路径 + 哈希；未来支持 CI Artifact 或远程 Evidence Store 时只换 `storage` 实现，不改 Candidate 核心语义。但必须说清：**哈希只能验证已经拿到的文件，不能还原已经丢失的文件**；重新探索也不能证明原始探索当时看到了什么。因此 MVP 必须提供明确的证据交付机制——Evidence Bundle：

```bash
rift explore export <candidate-id>   # 生成可移交的 Evidence Bundle
```

Bundle 为自包含目录结构，拿到 Bundle 的开发者不依赖原始机器的 `.rift/` 目录即可完成复核：

```text
evidence-bundle/
├── candidate.yaml          # 被确认的 Candidate 本体
├── confirmation.json       # Confirmation Record（§7.2）
├── manifest.json           # 证据清单与哈希
├── trace.json              # 探索动作/决策/拦截事件
├── screenshots/
├── snapshots/
└── exploration-drafts/     # Exploration Draft / Gap 记录
```

Bundle 可随 PR 提交或作为 CI Artifact 保存；Candidate 与原始证据必须能一起交付、一起复核，trace 引用中的 manifest 哈希用于核对 bundle 完整性。MVP 不建设远程 Evidence Store，但 bundle 是交付底线：没有 bundle 的 explore Candidate 不得进入人工确认。证据条目 `path` 的相对基准统一为 **manifest 所在目录**（bundle 内同理以 bundle 根为 manifest 目录），不以项目根或当前工作目录为基准，保证 bundle 移交后引用不失效。证据 `kind` 一律使用既有 `EvidenceKind` 枚举（`screenshot` / `dom_snapshot` / `trace` 等，见 `packages/contracts`），不新造第二套证据类型。

### 7.2 人工确认 UX

确认是 explore 的质量闸门，不是橡皮图章。MVP 确认形态已决策（Q6）：**文件式 Candidate + diff 摘要 + 显式 confirm**——`rift explore` 产出待审 Candidate 文件与 diff 摘要，人用编辑器审查/修改后以 `rift explore --confirm <candidate-id>` 显式确认（可审查、可进 Git、可异步；CLI 交互式确认为后续增强）。diff 摘要至少展示：

- **Diff 视图**：新增/复用的 Capability 与步骤清单，每步的 semantic/scope/locator/action/断言，与已有知识的差异；
- **风险标注**：未补全的 Exploration Gap、动态锚点例外、L-WRITE 动作清单、无法清理的数据、历史 negative knowledge；
- **证据预览**：每步探索时的截图/快照引用，人可抽查「它当时看到的确实是这个按钮」；
- **三条路径**：确认（`review.status=approved`，记录 `reviewed_by`/`reviewed_at`）→ 进入 verify；编辑（改语义描述/断言/scope，每次编辑写入 `review.edit_log` 审计事件，编辑后仍为 Candidate）；拒绝（`review.status=rejected` 且必须记录非空 `review.rejection_reason`，schema 强制；Candidate 保留为 rejected 历史，不删除）。

未确认的 Candidate 不得进入 verify——这是 explore 区别于 repair 的新增纪律（repair 已有 review 字段但语义为建议性；explore 来源 Candidate 的 review.required 恒为 true 且为 verify 前置条件）。

人工确认不能只依赖 YAML 中的 `approved` 字段，否则确认闸门只是普通字段而非流程控制。硬规则：

- Explore 生成 Candidate 时 `review.status` 只能是 `pending`；
- 人工编辑 Candidate 内容不改变 `pending` 状态；`edit_log` 的生成机制：探索产出 Candidate 时，框架同时保存**不可变 draft 快照**（生成时刻的 Candidate 原始内容 + 其 SHA-256，存于 trace/bundle，人工不可改）；`--confirm` 时框架将当前 Candidate 与 draft 快照做结构化 diff，自动生成 `edit_log` 条目（field/before/after）并填 `human_edits` 计数，`by` 为确认人、`at` 为确认时间——不依赖人自觉记录编辑；
- `rift explore --confirm <candidate-id>` 是**唯一**能执行确认状态转换的入口；直接手改 YAML 把 `pending` 改成 `approved` 不构成有效确认；
- 确认时记录最终 Candidate 内容的 SHA-256（`review.confirmed_content_sha256`）、确认人和确认时间；
- `rift verify` 检查确认记录与当前 Candidate 内容哈希一致；确认后再修改 Candidate 内容，哈希不符，必须重新确认后才能 verify。

**规范化内容哈希（防循环定义）**：`confirmed_content_sha256` 不是对 Candidate 文件原文的哈希——若计算包含哈希字段本身即形成循环依赖。定义为规范化哈希：Candidate → Canonicalize → 排除确认元数据 → SHA-256。规范化规则：对象键按字典序稳定排序、数组保序、字符串原样（UTF-8）、数值用最短十进制表示、无尾随空白。排除字段（确认元数据，不参与哈希）：`review.confirmed_content_sha256`、`review.reviewed_at`、`review.reviewed_by`、`review.status`、`review.edit_log`、`review.human_edits`。其余全部业务字段参与哈希，包括 Recipe、Assertions 引用与 exploration provenance。确认后修改任何业务内容，哈希即改变，必须重新确认。

**Confirmation Record（确认流程真实性）**：哈希只能证明内容一致，不能证明确认确实经 `--confirm` 发生。`--confirm` 额外生成独立的 Confirmation Record（`confirmation.json`，随 Evidence Bundle 交付，§7.1），记录 Candidate ID、规范化内容哈希、确认人、确认时间、确认工具版本。`rift verify` 同时检查两件事：内容哈希与当前 Candidate 一致（**内容完整性**），且存在匹配的 Confirmation Record（**确认流程真实性**）；缺任一即拒绝 verify。这不是签名系统，只是把两个概念分开，不让手改 YAML 冒充确认。

### 7.3 Candidate 质量信号

供确认与后续治理参考，写入 Candidate 或 metrics，不作自动决策依据（MVP 阶段）：

- 首过门控率：Candidate 首次 verify 的 G1–G6 通过情况（已有 verification_attempts 可算）；
- 人工编辑数 `human_edits` 与编辑类型（改锚点/改断言/改 scope）；
- 探索成本：tokens/步、tokens/成功 Candidate；
- 复用占比：本次场景中复用步骤 vs 新探索步骤。

---

## 8. 冻结接口版本治理

承接 PR #6 review 后续建议：Phase 1 冻结的四个接口面需要明确的兼容性规则，否则「冻结」只是口号。

### 8.1 冻结面与版本标识

| 冻结面 | 版本标识位置（草案） |
|---|---|
| Runner Adapter 契约 | `packages/runner-protocol` 导出 `ADAPTER_CONTRACT_VERSION`（semver）；Adapter 在 `getCapabilities()` 中声明其实现的契约版本 |
| 语义定位模型 | recipe schema `$id` 版本段 + `schemas/` 目录版本说明 |
| 断言契约 | assertion schema 同上；G6 白名单增删视为契约变更 |
| Evidence 索引形状 | `schemas/evidence.schema.json` 同上 |

### 8.2 变更规则

- **Patch**（文档澄清、错误信息措辞）：普通 PR。
- **Minor**（向后兼容新增：新 locator 策略加入白名单、新断言 kind、新可选字段）：PR + rationale + 兼容性说明；旧 Recipe/Candidate 无需迁移即可继续运行。
- **Major / Breaking**（删除或改名枚举、收紧校验使既有合法资产变非法、Adapter 接口签名变更、证据索引字段语义变化）：必须新 RFC 或 RFC 修订版（RFC-0001 §20.3 既有纪律的具体化），并附迁移工具与迁移说明；禁止静默丢弃历史验证记录与 evidence 引用（§20.4）。
- Core 启动时校验 Adapter 声明的契约版本与自身支持范围，不兼容时明确报错（列出双方版本），不得降级猜测运行。

### 8.3 Recipe / Candidate 迁移

- Schema 演进遵循「新增可选字段优先」；必填字段新增必须提供默认值迁移或 `rift migrate` 命令批量补齐，迁移前后跑 validate + 抽样 regression 验证。
- Recipe 自身版本（`identity.login.web@1.0.0` 式）与 schema 版本分离：前者是知识版本，后者是格式版本，互不替代。
- 兼容矩阵维护在 `docs/architecture/compatibility.md`（草案）：Framework 版本 × Adapter 契约版本 × Schema 版本 × 已知不兼容组合，随每次 minor/major 更新。

---

## 9. MVP 范围与验收标准

### 9.1 MVP 范围

- **平台**：Web only（runner-web / agent-browser，已真实验证）。Mobile explore（agent-device）等真实设备验证后再议（Q3 已决策 Web only）。
- **入口**：本地 CLI `rift explore <scenario>`，半自动，人工确认后 verify。
- **场景**：demo-shop 新增退款流程作为探索目标。注意：当前 demo-shop 无退款页面，MVP 需先以 fixture 形式补一个最小退款页（订单详情 → 申请退款 → 确认 → 退款状态），该 fixture 是测试夹具而非框架功能，单独 PR 先行。退款场景刻意复用 `identity.login` 与下单链路，只探索 `order.request_refund` 等新 gap，验证「复用先行」。
- **不做**：无人值守探索、跨场景批量探索、探索结果自动确认、移动端、API 探索（API 契约探索另议）。

### 9.2 验收标准（Phase 1 Closure 式，逐项给证据）

| # | 标准 | 证据形式 |
|---|---|---|
| 1 | 从零探索退款场景产出 Candidate（复用 login/下单，只探索新 gap） | exploration trace + resolve 前后对比（gaps 清单） |
| 2 | Candidate 语义描述合规：无 ref/坐标/动态锚点，歧义步带 scope | Candidate YAML 审查 + G1/G3/G4 结果 |
| 3 | 人工确认流程走通（确认/编辑/拒绝三条路径各演示一次） | review 字段记录 + 编辑留痕 |
| 4 | 独立 verify 全过（G1/G2/G4/G6 必选，G3 按歧义触发），晋升 TESTED | verification 记录 + evidence 索引 |
| 5 | 零 LLM 回归连跑 10 次全过 | 10 个 run id + `llmCalls: 0`（构造性写入，表述同 closure 报告） |
| 6 | 成本可测：探索 token/步数/墙钟实测写入 provenance 与 metrics | Candidate exploration 字段 + metrics 输出 |
| 7 | 安全拦截有效：构造一个 L-DENY 动作（如真实支付按钮）验证硬拒绝 | trace 中拦截事件 + 探索未执行该动作。fixture 要求：demo-shop 退款 fixture PR 须一并准备一个可点的「真实支付」类按钮（点击无真实副作用的夹具按钮）供探索尝试；若 fixture 不含此按钮，本项以 Policy Engine unit/integration 拦截测试替代并在 closure 报告中明示替代关系 |
| 8 | 失败留痕：构造一次预算耗尽或无稳定锚点，产出 negative knowledge | negative knowledge 记录文件 |

量化目标（记录实测值，不预设达标线，首轮数据用于校准后续预算默认值）：探索 token 成本、Candidate 首过门控率、人工编辑次数、复用占比。

验收通过后写 `docs/acceptance/explore-mvp-closure.md`，格式同 Phase 1 Closure；未过项如实标注，不以 fake 运行冒充真实探索。

---

## 10. 决策记录（Q1–Q7，maintainer 已裁决 2026-12-19）

| 问题 | 决策 | 理由 |
|---|---|---|
| Q1 Provider 抽象 | **Provider Contract 接口设计 + 先接通一个 provider 实施**。Explorer 不直接依赖任何具体模型 SDK；统一契约至少含：请求/响应、结构化输出、Token Usage、超时与重试、错误分类、模型与 Provider 元数据。密钥经 secret ref（BYOK） | 保留多 Provider 扩展能力，换模型不影响 Explore 领域逻辑；实施先跑通一个 |
| Q2 运行位置 | **本地 CLI** | 先保证人在场的安全探索；CI 触发等确认 UX 稳定后 |
| Q3 Mobile | **MVP Web only** | 不同时引入真实设备探索复杂度 |
| Q4 自动确认 | **预留策略开关，默认永远关闭**；启用须新 RFC 且有首过率数据支撑 | 纪律默认最硬，未来有数据再议 |
| Q5 Negative knowledge | **结构化长期保留，Trace 独立清理**（§6.3） | 失败经验有复用价值，原始日志不必永久保留 |
| Q6 确认 UX | **文件式审核**：Candidate 文件 + diff + 显式 confirm（§7.2） | 可审查、可版本管理、适合工程协作 |
| Q7 预算默认值 | **先测量，再确定默认值**（§6.1 草案值仅可配置起点） | 避免无数据设定过高 Token 预算 |

仍开放（不阻塞 Accepted，实施期细化）：首个接通的 provider 具体选型；ExplorationSession 中 SemanticNode 的精确字段集（随 runner-web 观察面实现定版并过 Contract Tests）。Negative knowledge 的去重规则已在 §6.3 冻结（去重键 = scenario + gap + reason）；具体存储实现与索引优化在实施期细化，不再是开放设计问题。

---

## 11. 备选方案与风险

### 11.1 备选方案

| 方案 | 取舍 |
|---|---|
| 录制回放（人操作一遍录制动作） | 成本低但沉淀的是动作日志而非语义知识，定位脆弱，与 Semantic over Fragile 冲突；可作人工辅助输入，不作主线 |
| 纯 LLM agent 每跑必探索（无沉淀） | 与零 LLM 回归目标根本冲突，成本与不确定性不可接受，明确不做 |
| 外部探索工具产出后导入 | 不绑定具体工具是优点，但语义描述质量与 provenance 不受控；以 Candidate schema 为导入契约保留可能性，MVP 不做 |
| 本 RFC：框架内半自动探索 + 人工确认 + 门控 | 产出质量受管道把关，成本可测，纪律可审计；代价是实现量最大 |

### 11.2 风险与应对

| 风险 | 应对 |
|---|---|
| 假阳性工业化：探索批量产出看似合理实则错误的知识 | Candidate-first 不变；人工确认前置于 verify；G6 强断言 + 断言先行（§3.3）；首过率与人工编辑数作为质量信号持续观测 |
| 页面内容 prompt injection 劫持探索 | §5.3 结构隔离、动作白名单、跨域拦截、预算与授权不可由页面内容修改 |
| 定位漂移：探索时锚点正确，页面改版后失效 | 既有 health/aging/diagnose/repair 机制承接；探索知识与手写知识同等治理，不享有特权 |
| 探索成本失控 | 四维预算硬终止、成本全记账（含失败）、复用先行、增量观察 |
| LLM 发明文案/步骤（幻觉） | accessible_name 取原文；每步动作前 count-before-act 实测；探索「跑通」不构成证据，verify 独立重跑 |
| 确认疲劳：人闭眼点确认，闸门失效 | diff 视图突出风险标注而非全量倾倒；`human_edits` 与首过率数据反哺；拒绝路径零成本 |
| 副作用误伤测试环境数据 | §5 分级授权 + denylist 硬拒绝 + 测试账号 + teardown 声明 |

---

## 12. 实施顺序（Contract First，五步）

原则：**先证明探索产物的数据契约、安全边界和确认流程可信，再投入精力打通 LLM 探索。** 不在实现 Explorer 本体时临时补数据结构；先完成 Candidate Contract，再基于它开发 Explorer。每步走分支 + PR，不直推 main（既有协作纪律）。

前置门（maintainer 已裁决，§1.4）：Step 1 纯契约工作可在 Phase 2 Closure 验收前先行；**Step 2 起以 Phase 2 Closure 验收通过为前置条件**。

1. **Step 1：Contract First** —— Candidate Schema、TypeScript Contract、运行时校验、旧 Candidate 兼容测试（§7.1）；同时确定 ExplorationSession（§3.5）与 Policy Engine（§5.4）接口及 Contract Tests。demo-shop 退款 fixture 作为独立 PR 可并行先行（夹具，非框架功能）。
2. **Step 2：Security & Reuse** —— Policy Engine、Reuse Policy（§3.6）、环境校验、副作用授权、动作拦截测试（含 L-DENY 硬拒绝、超计划暂停、跨域复校验）。
3. **Step 3：Exploration Infrastructure** —— Provider Contract（Q1）+ 首个 provider 接通、探索会话、Observation、Trace、Evidence Bundle 导出（§7.1）、预算与成本记录。
4. **Step 4：Candidate Workflow** —— Candidate 生成、Diff 摘要、人工编辑与 `edit_log`、确认审计与内容哈希绑定（§7.2）、Verify 前置检查。
5. **Step 5：真实场景验收** —— demo-shop 退款场景：复用已有登录/下单能力、只探索新 Gap，随后独立 Verify、10 次零 LLM 回归，按 §9.2 逐项给证据并写 closure 报告。

接口版本治理落地（§8：契约版本常量、兼容矩阵文档）可与 Step 1 并行，独立 PR。

---

**本 RFC v1.0 已于 2026-12-19 冻结为 Accepted / Architecture Baseline。** Explore proposes. Gates dispose. Humans confirm. Regression never guesses. —— 这是 RIFT 所有知识生产机制的共同原则，不只是 Explore 模块的口号。实现按 §12 五步 Contract First 推进；本 RFC 的变更走 §8 版本治理，不在编码过程中自行解释架构。
