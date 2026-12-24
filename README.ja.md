<div align="center">

# disprove

**自分が書いていないコードのための、プロパティベーステスト。**

*TypeScript / JavaScript 向けプロパティベーステスト＋インメモリ・ミューテーションテスト。Vitest・Jest・`node:test` の中でそのまま動き、AI生成コードとテストの両方を検証します。*

[![CI](https://github.com/karamage/disprove/actions/workflows/ci.yml/badge.svg)](https://github.com/karamage/disprove/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.12-339933?logo=node.js&logoColor=white)](package.json)
[![fast-check](https://img.shields.io/badge/fast--check-4.11%2B%20%7C%205-141413)](https://fast-check.dev)
[![Dependencies](https://img.shields.io/badge/dependencies-1%20(acorn)-52504A)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-C23020)](LICENSE)

[**公式サイト＆インタラクティブ体験**](https://karamage.github.io/disprove/ja/) · [**English README**](README.md) · [**Agent Skill**](skills/disprove/SKILL.md) · [**サンプル集**](examples)

<img src="assets/demo.svg" alt="中央値の性質が1000件の入力で成り立ったあと、undefined を返す実装でも通ってしまうことを disprove が報告している端末画面" width="860">

</div>

---

エージェントが関数を書き、テストも書き、すべてグリーンになりました。
そのグリーンは何を保証しているのでしょうか。

`disprove`は、コードが間違っていることを2段階で示そうとします。いま使っているテストランナーの中で、関数を1つ呼ぶだけです。

1. **コードを攻撃します（プロパティベーステスト）。** [fast-check](https://fast-check.dev)で1000件の入力を生成し、性質を破る入力を最小の反例まで縮めます。
2. **テストを攻撃します（インメモリ・ミューテーションテスト）。** 反例が見つからなければ、関数にバグをスイッチつきで埋め込んだ「双子」をV8上で1回だけコンパイルし、同じ入力で性質を検査し直します。バグ入りの実装でも通ってしまう性質は、見逃したバグの一覧つきで失敗になります。

人間が読むのは、300行の実装ではなく3行の性質です。
その3行が本当にバグを捕まえられるかどうかは、`disprove`が確かめます。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/architecture-light.svg">
    <img src="assets/architecture-light.svg" alt="2段階反証パイプラインの図：第1段階でfast-checkが1000件の入力でコードを攻撃し、第2段階でV8上の双子関数にバグを注入してテストの強さを検証する" width="860">
  </picture>
</p>

## なぜ disprove か

- **準備が要りません。** 設定ファイルもプラグインもビルドも不要で、ファイルを書き換えることもありません。実行時依存は`acorn`の1つだけです。
- **0.1〜0.5秒で終わります。** 2段階あわせても1関数あたりコンマ数秒。保存ごとやPRごとのテストにそのまま組み込めます。
- **AIコーディングエージェントが読む前提の出力です。** 短く、該当行と見逃した変更点を示し、次に取るべき行動を書きます。同じコードには同じ判定を返します。
- **テストのごまかし（報酬ハッキング）を塞ぎます。** 性質を緩めてグリーンにしようとしても第2段階で落ちます。`matches`に実装の写しを渡すと`verdict: "copied"`で拒否します。
- **新しい語彙を覚える必要がありません。** 入力の生成はすべて標準の`fast-check`です。開発者もLLMもそのまま書けます。

## 目次

- [インストールとエージェントスキル](#インストールとエージェントスキル)
- [第1段階：コードへの攻撃（プロパティベーステスト）](#第1段階コードへの攻撃プロパティベーステスト)
- [第2段階：テストへの攻撃（インメモリ・ミューテーションテスト）](#第2段階テストへの攻撃インメモリミューテーションテスト)
- [素朴な仕様との突き合わせ（差分テスト）](#素朴な仕様との突き合わせ差分テスト)
- [状態を持つクラス・ステートマシンの検証](#状態を持つクラスステートマシンの検証)
- [既存のVitest・Jest・node:testテストの採点](#既存のvitestjestnodetestテストの採点)
- [Claude Code・Cursor・Codexとの連携](#claude-codecursorcodexとの連携)
- [比較：disprove vs fast-check vs Stryker](#比較disprove-vs-fast-check-vs-stryker)
- [API・オプション一覧](#apiオプション一覧)
- [仕組み：V8の双子エンジン](#仕組みv8の双子エンジン)
- [よくある質問と限界](#よくある質問と限界)

## インストールとエージェントスキル

```sh
npm install --save-dev fast-check https://github.com/karamage/disprove/releases/download/v0.1.0/disprove-0.1.0.tgz
```

**Node.js 22.12以降**の **Vitest**・**`node:test`**・**Jest** で動きます。`fast-check`は **4.11以降** と **5** に対応しています。

Claude Code・Codex・Cursor などのコーディングエージェントに使い方と失敗時の修正手順を教えるには、同梱の[スキル](skills/disprove/SKILL.md)を追加します。

```sh
npx skills add karamage/disprove
```

## 第1段階：コードへの攻撃（プロパティベーステスト）

カートの商品に割引を按分する関数です。キリのいい金額で書いたユニットテスト2本は通ります。

```ts
export function allocateDiscount(prices: number[], discount: number): number[] {
  const total = prices.reduce((sum, p) => sum + p, 0);
  return prices.map((price) => Math.max(0, price - Math.floor((price * discount) / total)));
}
```

どんなカートでも成り立つべき性質を書いて渡します。

```ts
import * as fc from "fast-check";
import { disprove } from "disprove";
import { test } from "vitest";

test("allocateDiscount", async () => {
  await disprove(allocateDiscount, {
    given: [fc.array(fc.nat(100_000)), fc.nat(100_000)],
    holds: {
      "the total drops by exactly the discount": (after, prices, discount) =>
        sum(after) === Math.max(0, sum(prices) - discount),
    },
  });
});
```

```text
DisproveError: allocateDiscount broke a law: the total drops by exactly the discount

  call      allocateDiscount([1,1], 1)
  returned  [1,1]
  law       (after, prices, discount) => sum(after) === Math.max(0, sum(prices) - discount)

Found after 0 passing inputs, simplified in 67 steps. Unless the law itself is wrong, fix the code. Then keep the input:
  cases  [[[1,1], 1]]
  seed   -325311304
```

1円の商品が2つあるカートから1円を引くと、丸め誤差で割引が丸ごと消えます。
出力された`cases`の行をオプションに貼り付ければ、次回からこの反例を最初に試します。

## 第2段階：テストへの攻撃（インメモリ・ミューテーションテスト）

次の性質は、中央値の教科書的な定義です。中央値より小さい値も大きい値も、全体の半分以下になります。

```ts
await disprove(median, {
  given: [fc.array(fc.integer(), { minLength: 1 })],
  holds: {
    "splits the list in half": (m, xs) =>
      xs.filter((x) => x < m).length <= xs.length / 2 && xs.filter((x) => x > m).length <= xs.length / 2,
  },
});
```

`median`の実装は正しく、1000件の入力すべてで性質が成り立ちます。通常のプロパティベーステストならここでグリーンになります。`disprove`ではこうなります。

```text
DisproveError: median passed 1000 inputs, but so did broken versions of it: 15 of 18 injected bugs were caught (83%, but even returning undefined goes unnoticed).

Everything still passed with the code changed like this:
  examples/median.ts:3  sorted.length / 2  →  sorted.length * 2
  examples/median.ts:4  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - ...  →  return undefined
  examples/median.ts:4  sorted.length % 2 === 1  →  true

Tighten the checks so that these would fail, or widen the inputs to reach the code.
```

JavaScriptでは`x < undefined`が常に`false`になるため、何も返さない`median`でもこの性質を満たしてしまいます。急いだエージェントや人間が書いた「もっともらしいのに何も検証していないテスト」はこうして生まれます。性質を弱めてグリーンにする抜け道も、この仕組みで塞がります。

## 素朴な仕様との突き合わせ（差分テスト）

遅くても明らかに正しい版を人間が書き、速い版をエージェントに書かせ、両者の一致を要求します。

```ts
function countEveryUnit(intervals: [number, number][]) {
  const covered = new Set<number>();
  for (const [start, end] of intervals) for (let t = start; t < end; t++) covered.add(t);
  return covered.size;
}

await disprove(totalCovered, { given: [fc.array(interval)], matches: countEveryUnit });
```

`totalCovered`がどれだけ複雑になっても、レビューするのは仕様の6行で済みます。変数名を変えただけの実装の写しを`matches`に渡すと、同じバグを共有してしまうため`verdict: "copied"`で拒否します。

## 状態を持つクラス・ステートマシンの検証

`disproveModel`は、状態を持つクラスと素朴なモデル（`Map`や配列や数値）が食い違う最短の操作列を探し、そのままミューテーション検査まで通します。

```ts
await disproveModel({
  real: () => new Inventory(),
  model: () => ({ stock: 0, reserved: new Map<string, number>() }),
  actions: {
    restock: { given: [quantity], real: (r, n) => r.restock(n), model: (m, n) => void (m.stock += n) },
    reserve: { given: [order, quantity], real: (r, id, n) => r.reserve(id, n), model: (m, id, n) => { /* … */ } },
    cancel: { given: [order], real: (r, id) => r.cancel(id), model: (m, id) => { /* … */ } },
  },
  holds: { "stock agrees": (r, m) => r.stock === m.stock },
});
```

```text
DisproveError: Inventory broke a law: reserve returns what the model says

  steps     1. reserve("a", 0)
            2. cancel("a")
            3. reserve("a", 0)
  returned  false
  expected  true
  model     {"stock":0,"reserved":new Map([["a",0]])}
```

動く全体コードは[examples/inventory.test.ts](examples/inventory.test.ts)にあります。その他の例も[examples/](examples)に揃っています。

## 既存のVitest・Jest・node:testテストの採点

既存のユニットテストがあるなら、`audit`で第2段階だけを通せます。冒頭の割引関数に対するユニットテスト2本を採点した例です。

```ts
await audit(
  () => {
    expect(allocateDiscount([1000, 1000], 200)).toEqual([900, 900]);
    expect(allocateDiscount([1000, 3000], 400)).toEqual([900, 2700]);
  },
  { targets: [allocateDiscount], minScore: 0.9 },
);
```

```text
DisproveError: allocateDiscount passed, but so did broken versions of it: 9 of 11 injected bugs were caught (81%, need 90%).

Everything still passed with the code changed like this:
  examples/discount.ts:5  Math.floor(price * discount / total)  →  Math.ceil(price * discount / total)
  examples/discount.ts:6  0  →  1

Tighten the checks so that these would fail, or widen the inputs to reach the code.
```

5行目がまさに本物のバグがある行です。ただし81%というスコアに注目してください。スコアが高く見えても、すでに潜んでいるバグを見逃すことはあります。注入バグはテストを測るもの、生成入力はコードを探すもの。だから`disprove`は両方を実行します。

## Claude Code・Cursor・Codexとの連携

`DisproveError`は6種類の`verdict`、`counterexample`、`evidence`を持ちます。エージェントが判定を見て迷わず修正ループを回せる設計です。

| `verdict` | 意味 | 次のアクション |
| --- | --- | --- |
| `disproved` | コードが性質を破った | 実装を修正し、表示された`cases`をオプションへ残す |
| `weak` | バグ入り実装や`return undefined`でも通った | `holds`や`matches`を強めるか、`given`を広げて未到達行を通す |
| `flaky` | 同じ入力で結果が変わった | 時刻・乱数・共有状態を引数で外から渡す |
| `starved` | `when`や`fc.pre`でほとんどの入力が捨てられた | `.map()`や`.chain()`で最初から有効な入力を作る |
| `copied` | `matches`がテスト対象と同じアルゴリズムになっている | 総当たりなどの別アルゴリズムで仕様を書き直す |
| `untestable` | 変異可能なロジックに到達しなかった | 本体の関数やクラスを`targets`に指定する |

`DISPROVE_REPORT=1`をつけるとPRにそのまま貼れる1行のエビデンスを出力します。ナイトリージョブで毎回新しい入力を試したい場合は`DISPROVE_SEED=random`を指定します。

## 比較：disprove vs fast-check vs Stryker

| 項目 | `disprove` | `fast-check` | `Stryker` | 手書きユニットテスト |
| --- | --- | --- | --- | --- |
| 自動生成入力でエッジケースを発見 | あり（`fast-check`利用） | あり | なし | なし |
| ミューテーションテストでテストを監査 | あり（第2段階で自動実行） | なし | あり | なし |
| 空虚な性質（`return undefined`通過）を検出 | あり（必須ミュータント） | なし | スコアのみ | なし |
| 設定ファイル・ソース書き換え | **不要**（メモリ内V8双子） | 不要 | 必要（`stryker.config`） | 不要 |
| [`allocateDiscountFixed`](examples/discount.ts)での実行時間 | **0.7秒**（`vitest run`・36バグ） | 0.2秒未満（監査なし） | 2.7秒（`stryker run`・26変異） | 0.1秒未満 |
| コピー仕様（`matches`の使い回し）の検出 | あり（`verdict: "copied"`） | なし | なし | なし |
| 向いている用途 | 純粋ロジック・状態機械・AI生成コード検証 | 競合状態・UI・独自ジェネレータ | リポジトリ全体の網羅的監査 | 個別の回帰ケース |

- 競合状態やUIテストなど対象関数を1つに絞れない場面では[fast-check](https://fast-check.dev)を直接使ってください。`disprove`はその上に第2段階を重ねています。
- プロジェクト全体の大きな見取り図には[Stryker](https://stryker-mutator.io)が向いています。`disprove`は1つの関数に対する答えを、いま走っているテストの中で即座に返します。

## API・オプション一覧

公開API：`disprove`、`disproveModel`、`audit`、`DisproveError`、`summarize`。

### `disprove(fn, options)`

| オプション | 説明 |
| --- | --- |
| `given` | 引数ごとの`fast-check`ジェネレータ配列、または引数リスト全体を返すジェネレータ1つ |
| `holds` | 名前つきの性質：`(result, ...args) => boolean`。例外を投げても失敗扱いなので`expect`も使える。`async`対応 |
| `matches` | 常に一致すべき素朴な参照実装。深い同値比較（`0`と`-0`は同値、`equal`で上書き可） |
| `equal` | `matches`の比較関数：`(actual, expected) => boolean` |
| `throws` | `(error, ...args) => boolean`。仕様として許容する例外を定義 |
| `when` | 条件を満たさない入力をスキップ（可能な限り最初から有効な入力を生成する方が速い） |
| `mutates` | 引数を破壊的に変更する関数なら`true`。未指定時に引数を書き換えると失敗になる |
| `allowCopy` | `matches`が意図的に実装とほぼ同一である場合のみ`true` |

### 共通オプション（`disprove` / `disproveModel`）

| オプション | デフォルト | 説明 |
| --- | --- | --- |
| `cases` | — | 生成入力より先に毎回試す入力（過去の反例や本番ログなど） |
| `runs` | `1000` | 生成する入力の件数 |
| `minScore` | `0.8` | 捕まえる必要がある注入バグの割合（`0`〜`1`） |
| `targets` | `fn` | `fn`がラッパーのとき、バグを注入する本体の関数やクラス |
| `audit` | `true` | `false`で第2段階をスキップ |
| `timeout` | `1000` | 1回の呼び出しをハングとみなすミリ秒（`while (true)`も中断） |
| `budget` | `2000` | 各段階の上限時間（ミリ秒） |
| `seed` | 自動算出 | ソースコードから決定的に算出（`DISPROVE_SEED=random`で毎回ランダム探索） |
| `maxSteps` | `30` | *（`disproveModel`のみ）* 生成する操作列の最大長 |

## 仕組み：V8の双子エンジン

従来のミューテーションテストはファイルを書き換え、テストランナーを再起動し、コーヒーを1杯淹れるほど待たされます。`disprove`はファイルも、読み込み済みの関数も一切書き換えません。

V8のinspectorからは、関数が閉じ込めている変数を読み取れます。この情報を使って`acorn`で構文木を書き換え、同じクロージャ環境で関数を一度だけ評価し、すべてのバグをスイッチつきで埋め込んだ「双子」を作ります。

```js
if (left <= 0) break;                                   // 元のコード
if (__disprove__(7) ? left < 0 : left <= 0) break;      // 双子
```

バグを1つ試す作業は、整数スイッチを切り替えて記録済みの入力を流し直すだけです。モジュールレベルのデータも双子用に複製するため、注入したバグが本物のキャッシュを汚すことはありません。

**実在ライブラリでの検証結果：** `lodash-es`・`date-fns`・`Ramda`・`semver`・`change-case`からプレーンデータを扱う**865関数**を対象に検証したところ、変異可能なロジックに到達した**794関数すべて**で双子が元の関数と同一に動作しました（Node.js 22・24・26）。

## よくある質問と限界

- **通過すれば数学的な証明になりますか？**
  強い証拠ですが証明ではありません。それで足りない1%のコードには[Lean](https://lean-lang.org)があります。
- **要件そのものの書き間違いは見つけられますか？**
  いいえ。どのツールにもできません。性質は短いので、人間が読んで確かめてください。
- **どの範囲のコードにバグが注入されますか？**
  `fn`と、同じファイル内でそこから呼ばれる関数です。別ファイルの関数やクラスは`targets`に指定します。privateメソッドやクロージャは動作します。クラスメソッド単体ではなくクラス自体を渡してください。双子の外と共有された状態により挙動が変わる場合は、`disprove`が検知して監査不可と報告します。
- **BunやJestでも使えますか？**
  BunにはV8のinspectorがないため、第1段階のみ動作し第2段階は警告つきで省略されます。Jestでは`fast-check` 5と同様にESM変換設定が必要です：`transformIgnorePatterns: ["/node_modules/(?!(disprove|fast-check|pure-rand)/)"]`。

## 謝辞

このライブラリの土台である[fast-check](https://github.com/dubzzz/fast-check)の作者Nicolas Dubien氏、そしてQuickCheck・Hypothesis・ミューテーションテストを切り拓いてきた先人たちに感謝します。

## ライセンス

[MIT](LICENSE)
