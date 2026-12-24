<div align="center">

# disprove

**自分が書いていないコードのための、プロパティベーステスト。**

[English](README.md) · 日本語

<img src="assets/demo.svg" alt="中央値の性質が1000件の入力で成り立ったあと、undefined を返す実装でも通ってしまうことを disprove が報告している端末画面" width="860">

</div>

エージェントが関数を書き、テストも書き、すべてグリーンになりました。
そのグリーンは何を保証しているのでしょうか。

`disprove`は、コードが間違っていることを2段階で示そうとします。

1. **コードを攻撃します。** [fast-check](https://fast-check.dev)で1000件の入力を生成し、性質を破る入力を最小の反例まで縮めます。
2. **テストを攻撃します。** 反例が見つからなければ、関数にバグを1つずつ注入し、同じ入力で性質を検査し直します。バグ入りの実装でも通ってしまう性質は、見逃したバグの一覧つきで失敗になります。

人間が読むのは、300行の実装ではなく3行の性質です。
その3行が本当にバグを捕まえられるかどうかは、`disprove`が確かめます。

- **準備が要りません。** 設定ファイルもプラグインもビルドも不要で、いま使っているテストランナーの中で関数を1つ呼ぶだけです。
- **すぐ終わります。** 2段階あわせて、1関数あたりおよそ0.1〜0.5秒です。
- **エージェントが読む前提の出力です。** 短く、該当行を示し、次にすることを書きます。同じコードには同じ判定を返します。
- **新しい語彙を覚える必要がありません。** 入力の生成にはfast-checkをそのまま使います。

## インストール

```sh
npm install --save-dev fast-check https://github.com/karamage/disprove/releases/download/v0.1.0/disprove-0.1.0.tgz
```

Node.js 22.12以降のVitest、`node:test`、Jestで動きます。
fast-checkは4.11以降と5に対応しています。

コーディングエージェントに使い方を教えるには、[スキル](skills/disprove/SKILL.md)を追加します。

```sh
npx skills add karamage/disprove
```

## コードへの攻撃

カートの商品に割引を按分する関数です。
キリのいい金額で書いたユニットテスト2本は通ります。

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

1円の商品が2つあるカートから1円を引くと、割引が消えます。
`cases`の行をオプションに貼り付ければ、次回からこの入力を最初に試します。

## テストへの攻撃

次の性質は、中央値の教科書的な定義です。
中央値より小さい値も大きい値も、全体の半分以下になります。

```ts
await disprove(median, {
  given: [fc.array(fc.integer(), { minLength: 1 })],
  holds: {
    "splits the list in half": (m, xs) =>
      xs.filter((x) => x < m).length <= xs.length / 2 && xs.filter((x) => x > m).length <= xs.length / 2,
  },
});
```

`median`の実装は正しく、1000件の入力すべてで性質が成り立ちます。
通常のプロパティベーステストなら、ここでグリーンになります。

```text
DisproveError: median passed 1000 inputs, but so did broken versions of it: 15 of 18 injected bugs were caught (83%, but even returning undefined goes unnoticed).

Everything still passed with the code changed like this:
  examples/median.ts:3  sorted.length / 2  →  sorted.length * 2
  examples/median.ts:4  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - ...  →  return undefined
  examples/median.ts:4  sorted.length % 2 === 1  →  true

Tighten the checks so that these would fail, or widen the inputs to reach the code.
```

`x < undefined`は常に偽なので、何も返さない`median`でもこの性質を満たします。
もっともらしいのに何も検証していないテストは、こうして生まれます。
性質を弱めてグリーンにする抜け道も、同じ仕組みで塞がります。

## 素朴な仕様との突き合わせ

遅くても明らかに正しい版を人間が書き、速い版をエージェントに書かせ、両者の一致を要求します。

```ts
function countEveryUnit(intervals: [number, number][]) {
  const covered = new Set<number>();
  for (const [start, end] of intervals) for (let t = start; t < end; t++) covered.add(t);
  return covered.size;
}

await disprove(totalCovered, { given: [fc.array(interval)], matches: countEveryUnit });
```

`totalCovered`がどれだけ複雑になっても、レビューするのは仕様の数行で済みます。
変数名を変えただけの実装の写しを`matches`に渡すと、同じバグを共有してしまうため拒否します。

状態を持つクラスには`disproveModel`を使います。
単純なモデルと食い違う最短の操作列を探します（[在庫クラスの例](examples/inventory.test.ts)）。

既存のテストを採点するには`audit`を使います。

```ts
await audit(() => { /* いつものexpect */ }, { targets: [allocateDiscount] });
```

## 仕組み

`disprove`は、ファイルも、読み込み済みの関数も書き換えません。
V8からは、関数が閉じ込めている変数を読み取れます。
この情報を使って同じ環境で関数をもう一度評価し、すべてのバグをスイッチつきで埋め込んだ「双子」を作ります。

```js
if (left <= 0) break;                                   // 元のコード
if (__disprove__(7) ? left < 0 : left <= 0) break;      // 双子
```

バグを1つ試す作業は、スイッチを切り替えて記録済みの入力を流し直すだけです。
モジュールレベルのデータも双子用に複製するため、注入したバグが本物のキャッシュを汚すことはありません。

## 限界

- 通過は強い証拠ですが、証明ではありません。それで足りない1%のコードには[Lean](https://lean-lang.org)があります。
- 要件そのものの書き間違いは検出できません。性質は短いので、人間が読んで確かめてください。
- バグを注入する範囲は、対象の関数と、同じファイル内でそこから呼ばれる関数です。ほかの関数は`targets`に指定します。
- BunにはV8のinspectorがないため、2段階目を警告つきで省略します。

オプションの一覧、Strykerとの比較、Jestの設定は[英語版](README.md#options)にあります。

[MIT](LICENSE)
