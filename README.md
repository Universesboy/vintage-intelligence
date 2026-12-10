# vintage-intelligence

AI Vintage Intelligence Platform：先做手表 MVP。当前进度是阶段 2 第 0 周的**数据探针**，这一周不写 UI。

设计文档放在项目文件夹 `vintage-platform/` 下：
- `phase0-data-source-report.md`：数据源矩阵与条款核实
- `phase1-prd-architecture.md`：PRD、架构、Schema、API、成本、决策检查

## 数据探针

要回答的问题：只用合法的挂牌价来源（eBay Browse 和乐天市场），能否让 ≥ 60% 的 A 级 reference 拿到 ≥ 5 条“完全同款”？
- 能：按原计划开发。
- 不能：先改价格模块，再做 UI。

```bash
npm i
npm test                 # 匹配规则单元测试
EBAY_CLIENT_ID=... EBAY_CLIENT_SECRET=... \
RAKUTEN_APP_ID=... RAKUTEN_ACCESS_KEY=... RAKUTEN_REFERER=... YAHOO_CLIENT_ID=... \
npm run probe            # 输出 out/probe-<date>.md 和 .json
PROBE_LIMIT=3 npm run probe   # 只跑前 3 个 ref，用于冒烟测试
```

## 代码结构

- `src/connectors/ebay.ts`：Browse API，只返回挂牌价；用 client credentials 获取 token；通过 Taxonomy 核实手表类目 ID
- `src/connectors/rakuten.ts`：Ichiba Item Search 2026-07-01 版本，遇到 429 自动退避重试
- `src/fx/ecb.ts`：ECB 每日参考汇率，商用须注明“Source: ECB statistics”
- `src/match/classify.ts`：完全同款、近似、相似、排除四级分类，以及剔除异常值后的分位数统计
- `src/kb/probe-references.ts`：探针用的查询清单。只作搜索词使用，不是知识库事实

## 数据规则

- 所有价格都是**挂牌价**（`priceType: 'asking'`），报告中不得写成成交价。
- 不接入条款禁止的平台：Chrono24、Grailed、StockX 等，详见阶段 0 报告。
- Etsy 的数据最多展示 24 小时，且不得用于分析，因此不进入价格库。

## 到手成本（src/cost/landed.ts）

规则文件在 `rules/tax/*.json`，每个文件都写明生效日期、官方来源和原文摘录。
- 关税按**原产国**计算：瑞士表适用 SLT 税率，日本表适用 CPTPT 税率，两者都是零关税；香港或中国原产按 MFN 5%。
- 报告同时给出“优惠零关税”和“MFN 5%”两个合计。
- 保养费只用用户输入的数字，系统不自行估算。
- 示例：`npx tsx scripts/example-landed.ts`

## 知识库（migrations/、kb/seed/）

- D1 迁移文件分 3 个库：kb、market、app。
- 种子数据每一行都有引用；已录入和待核实的清单见 `kb/seed/README.md`。
- `src/kb/serial.ts`：Rolex 序列号按来源分别解码，再取年份区间的并集，并标记数据自相矛盾的来源。

## 视觉模型评测（scripts/bench-vision.ts）

```bash
BENCH_DRY_RUN=1 npx tsx scripts/bench-vision.ts ./photos      # 只校验数据集
BENCH_PROVIDER=workers-ai CF_ACCOUNT_ID=... CF_API_TOKEN=... BENCH_PRICE_IN=0.27 BENCH_PRICE_OUT=0.85 npx tsx scripts/bench-vision.ts ./photos
BENCH_PROVIDER=anthropic ANTHROPIC_API_KEY=... npx tsx scripts/bench-vision.ts ./photos
```

`photos/labels.csv` 的列为：`file,brand,ref,year_from,year_to,engraving`。只能放真实拍摄、已人工标注的照片。
